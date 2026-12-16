import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { SYNC_PRICES, TERMS_VERSION } from '@mintmusic/shared';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { micros } from '../../lib/money.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, id, member, page, pageQuery, paging, text } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';
import { environment, post, royalties, wallet } from '../../services/ledger.js';
import { receiptHash, renderReceipt } from '../../services/license-receipt.js';
import { offering } from '../../services/rights.js';
import { mutation } from './mutation.js';

export const syncRouter = Router();
const tier = z.enum(['creator', 'commercial']);
const terms = z.literal(TERMS_VERSION);
const termsByTier = { creator: 'Non-exclusive social or podcast use', commercial: 'Non-exclusive small business web use' };
const summary = { id: true, releaseId: true, trackId: true, tier: true, priceCents: true, licenseCode: true, issuedAt: true } as const;
const withPath = <License extends { id: string }>(row: License) => ({ ...row, receiptPath: `/v1/sync/licenses/${row.id}/receipt.pdf` });

syncRouter.get('/sync/offers/:id', ensureDatabase, async (req, res) => {
  const release = await (await getPrisma()).release.findFirst({ where: { id: id.parse(req.params.id), published: true, syncEnabled: true,
    rightsAttestedAt: { not: null }, creator: { creatorStatus: 'approved', verifications: { some: { status: 'approved' } } } } });
  if (!release) throw new NotFoundError();
  res.json({ releaseId: release.id, termsVersion: TERMS_VERSION, tiers: release.syncTiers.map(value => ({ tier: value, priceCents: SYNC_PRICES[value], grant: termsByTier[value] })) });
});

const licenseSchema = z.union([
  z.object({ releaseId: id, trackId: id.optional(), tier, licenseeName: text(150), projectName: text(160), intendedUse: text(500), acceptedTermsVersion: terms }).strict(),
  z.object({ trackId: id, tier, licensee: text(150), project: text(160), termsVersion: terms }).strict()
    .transform(input => ({ releaseId: undefined, trackId: input.trackId, tier: input.tier, licenseeName: input.licensee, projectName: input.project,
      intendedUse: termsByTier[input.tier], acceptedTermsVersion: input.termsVersion })),
]);

syncRouter.post(['/sync/licenses', '/licenses'], ...member, mutation('sync_purchase', licenseSchema, async (tx, key, buyerId, input) => {
  const { tier, licenseeName, projectName, intendedUse } = input;
  const albumTrack = !input.releaseId ? await tx.track.findUnique({ where: { id: input.trackId } }) : null;
  const release = await offering(tx, input.releaseId ?? albumTrack?.releaseId ?? input.trackId!, buyerId);
  const track = release.tracks.find(row => row.id === input.trackId);
  if (!release.syncEnabled || !release.syncTiers.includes(tier) || (release.tracks.length > 0 && !track) ||
    (input.releaseId && input.trackId && !track)) throw new AppError('Sync unavailable', 422, 'INELIGIBLE_RELEASE');
  const priceCents = SYNC_PRICES[tier];
  const gross = micros(priceCents);
  const artistMicros = gross * 8n / 10n;
  const platformMicros = gross - artistMicros;
  const transaction = await post(tx, buyerId, 'sync_purchase', key, [
    { kind: 'spending', ownerId: buyerId, amount: -gross }, ...royalties(artistMicros, release.splits), { kind: 'platform', amount: platformMicros },
  ], { releaseId: release.id, trackId: track?.id, splits: release.splits, rightsVersion: release.rightsVersion });
  const issuedAt = transaction.createdAt;
  const licenseCode = `MM-SYNC-${issuedAt.slice(0, 10).replaceAll('-', '')}-${randomBytes(10).toString('hex')}`;
  const fields = { creatorId: release.creatorId, tier, licenseeName, projectName, intendedUse, termsVersion: TERMS_VERSION,
    rightsVersion: release.rightsVersion, priceCents, licenseCode, issuedAt };
  const receiptPayload = { ...fields, title: track?.title ?? release.title, notice: 'DEMO - NO LICENSE GRANTED', environment,
    currency: 'usd', artistMicros: String(artistMicros), platformMicros: String(platformMicros), grant: termsByTier[tier], transactionId: transaction.id };
  const license = await tx.microSyncLicense.create({ data: { ...fields, releaseId: release.id, trackId: track?.id, buyerId, artistMicros, platformMicros,
    rightsAttestedAt: release.rightsAttestedAt, walletTransactionId: transaction.id, receiptPayload, receiptHash: receiptHash(receiptPayload) }, select: summary });
  return { transactionId: transaction.id, body: { license: withPath(license), transaction, wallet: await wallet(tx, buyerId) } };
}));

syncRouter.get(['/sync/licenses', '/licenses'], ...member, async (req, res) => {
  const query = z.object(paging).strict().parse(req.query);
  const rows = await (await getPrisma()).microSyncLicense.findMany({ ...pageQuery(query), where: { buyerId: actor(req) }, select: summary });
  res.json(page(rows.map(withPath), query.limit));
});

syncRouter.get(['/sync/licenses/:id', '/licenses/:id', '/sync/licenses/:id/receipt.pdf', '/licenses/:id/receipt.pdf'], ...member, async (req, res) => {
  const license = await (await getPrisma()).microSyncLicense.findFirst({ where: { id: id.parse(req.params.id), buyerId: actor(req) },
    select: { ...summary, receiptPayload: true, receiptHash: true } });
  if (!license) throw new NotFoundError();
  const { receiptPayload, receiptHash: digest, ...info } = license;
  if (req.path.endsWith('/receipt.pdf')) res.attachment(`${license.licenseCode}.pdf`).send(renderReceipt(receiptPayload, digest));
  else res.json({ license: withPath(info), receipt: receiptPayload });
});

import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { micros } from '../../lib/money.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, requireCollector, creator, https, id, member, page, pageQuery, paging, rateLimit, slug, text, verified } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';
import { command, environment, fund, post, royalties, sandboxOnly, serializable, wallet } from '../../services/ledger.js';
import { attest, offering, rightsSchema } from '../../services/rights.js';
import { createWalletCheckout } from '../../services/stripe.js';
import { SONG_PRICE_CENTS } from '@mintmusic/shared';
import { mutation } from './mutation.js';
import { TransactionKind } from '@prisma/client';

export const walletRouter = Router();
walletRouter.get('/wallet', ...member, async (req, res) => {
  res.json(await wallet(await getPrisma(), actor(req)));
});

walletRouter.get('/wallet/transactions', ...member, async (req, res) => {
  const query = z.object({ ...paging, kind: z.nativeEnum(TransactionKind).optional() }).strict().parse(req.query);
  const own = { account: { ownerId: actor(req), kind: { not: 'supporter_escrow' as const } } };
  const rows = await (await getPrisma()).walletTransaction.findMany({ ...pageQuery(query), where: {
    environment, kind: query.kind, entries: { some: own },
  }, include: { entries: { where: own } } });
  res.json(page(rows.map(row => ({ id: row.id, kind: row.kind, environment, grossMicros: String(row.grossMicros),
    deltaMicros: String(row.entries.reduce((sum, entry) => sum + entry.amountMicros, 0n)), createdAt: row.createdAt })), query.limit));
});

walletRouter.post('/wallet/top-ups', ...member, async (req, res) => {
  const input = z.object({ amountCents: z.union([z.literal(500), z.literal(1000)]) }).strict().parse(req.body);
  const userId = actor(req);
  const result = await command(userId, 'top_up', req.get('Idempotency-Key'), input, async (tx, key) => {
    await rateLimit(tx, req, 'top_up');
    if (!env.ALPHA_SANDBOX_MODE) {
      if (!env.ALPHA_LIVE_PAYMENTS_ENABLED || !env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) throw new AppError('Payments unavailable', 503, 'PAYMENTS_UNAVAILABLE');
      const funding = await tx.walletFunding.create({ data: { userId, amountCents: input.amountCents } });
      return { status: 202, body: { fundingId: funding.id } };
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const amounts = await tx.walletTransaction.aggregate({ where: { environment, actorId: userId, kind: 'top_up', createdAt: { gte: today } }, _sum: { grossMicros: true } });
    if ((amounts._sum.grossMicros ?? 0n) + micros(input.amountCents) > micros(env.ALPHA_FUNDING_DAILY_LIMIT_CENTS)) throw new AppError('Daily funding limit', 429, 'RATE_LIMITED');
    return fund(tx, userId, key, micros(input.amountCents));
  });
  if (result.status === 202) {
    const { fundingId } = z.object({ fundingId: id }).parse(result.body);
    res.status(202).json(await createWalletCheckout(fundingId, userId));
  } else res.status(result.status).json(result.body);
});

walletRouter.get('/drops', ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, creatorId: id.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).release.findMany({ ...pageQuery(query), where: {
    creatorId: query.creatorId, offerType: 'micro_drop', published: true, creator: { creatorStatus: 'approved', verifications: { some: { status: 'approved' } } },
  }, select: { id: true, creatorId: true, title: true, coverUrl: true, priceCents: true } });
  res.json(page(rows, query.limit));
});

walletRouter.post('/drops', ...creator, async (req, res) => {
  sandboxOnly();
  const { rights, ...input } = z.object({ title: text(160), description: text(2000).optional(), coverUrl: https.optional(),
    genreTags: z.array(slug).max(10).optional(), mediaAssetId: id, rights: rightsSchema }).strict().parse(req.body);
  const creatorId = actor(req);
  const release = await serializable(async tx => {
    await verified(tx, creatorId);
    const media = await tx.mediaAsset.findFirst({ where: { id: input.mediaAssetId, creatorId, privateProof: false, processingStatus: 'ready',
      releases: { none: {} }, tracks: { none: {} } } });
    if (!media) throw new NotFoundError('Unused ready asset required');
    const drop = await tx.release.create({ data: { ...input, type: 'single', creatorId, offerType: 'micro_drop', priceCents: 25, published: true, publishedAt: new Date() } });
    await attest(tx, creatorId, drop.id, rights);
    return tx.release.findUniqueOrThrow({ where: { id: drop.id } });
  });
  res.status(201).json({ release });
});

const songOrder = z.object({ trackId: id.optional() }).strict();
walletRouter.post(['/drops/:id/purchase', '/drops/:id/buy'], ...member, requireCollector, mutation('drop_purchase', songOrder, async (tx, key, collectorId, { trackId }, releaseId) => {
  const release = await offering(tx, releaseId, collectorId, 'song');
  if (release.priceCents !== SONG_PRICE_CENTS) throw new NotFoundError('This release is not available for $0.25.');
  if (trackId ? !release.tracks.some(track => track.id === trackId) : release.tracks.length) {
    throw new AppError('Select a song from this release.', 400, 'INVALID_TRACK');
  }
  const recording = await tx.mediaAsset.findFirst({ where: {
    creatorId: release.creatorId, processingStatus: 'ready', privateProof: false,
    ...(trackId ? { tracks: { some: { id: trackId, releaseId } } } : { id: release.mediaAssetId ?? '' }),
  }, select: { id: true } });
  if (!recording) throw new NotFoundError('Recording unavailable');
  const songKey = trackId ?? '';
  if (await tx.purchase.findFirst({ where: { collectorId, releaseId, songKey: { in: ['', songKey] } } }) ||
      (trackId && await tx.songGift.findFirst({ where: { releaseId, trackId, claimedById: collectorId } }))) {
    throw new AppError('Already purchased', 409, 'ALREADY_OWNED');
  }
  const transaction = await post(tx, collectorId, 'drop_purchase', key, [
    { kind: 'spending', ownerId: collectorId, amount: -250000n }, ...royalties(212500n, release.splits), { kind: 'platform', amount: 37500n },
  ], { releaseId, trackId, splits: release.splits, rightsVersion: release.rightsVersion });
  const purchase = await tx.purchase.create({ data: { collectorId, releaseId, songKey, walletTransactionId: transaction.id, amountCents: SONG_PRICE_CENTS } });
  return { transactionId: transaction.id, body: { purchase, transaction, wallet: await wallet(tx, collectorId) } };
}));

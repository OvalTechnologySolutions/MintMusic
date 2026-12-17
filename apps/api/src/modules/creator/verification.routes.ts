import { Router } from 'express';
import { z } from 'zod';
import { TERMS_VERSION } from '@mintmusic/shared';
import { actor, creator, https, id, page, pageQuery, paging, reviewer, slug, text } from '../../middleware/alpha.js';
import { AppError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { isStorageConfigured } from '../../config/env.js';
import { presignRead } from '../../lib/storage/s3.js';
import { serializable } from '../../services/ledger.js';

export const verificationRouter = Router();
const summary = { id: true, status: true, reviewedAt: true, reviewReason: true, createdAt: true } as const;
verificationRouter.put('/creator/profile', ...creator, async (req, res) => {
  const input = z.object({ displayName: text(100), bio: text(4000).optional(), city: text(100).optional(),
    countryCode: z.string().regex(/^[A-Z]{2}$/).optional(), sceneSlug: slug.optional(), genreTags: z.array(slug).max(10).optional() }).strict().parse(req.body);
  const userId = actor(req);
  const db = await getPrisma();
  if (input.sceneSlug && !await db.scene.findUnique({ where: { slug: input.sceneSlug } })) throw new NotFoundError('Unknown scene');
  const profile = await db.creatorProfile.upsert({ where: { userId }, create: { userId, ...input }, update: input });
  res.json({ profile });
});
verificationRouter.get('/verification/me', ...creator, async (req, res) => {
  const verification = await (await getPrisma()).humanVerification.findFirst({ where: { creatorId: actor(req) }, orderBy: { createdAt: 'desc' }, select: summary });
  res.json({ verification });
});
verificationRouter.post('/verification', ...creator, async (req, res) => {
  const body = z.object({ proofAssetId: id.optional(), proofProfileUrl: https.optional(), attested: z.literal(true), attestationVersion: z.literal(TERMS_VERSION) })
    .strict().refine(input => !!input.proofAssetId || !!input.proofProfileUrl).parse(req.body);
  const creatorId = actor(req);
  const verification = await serializable(async tx => {
    if (body.proofAssetId) {
      const asset = await tx.mediaAsset.updateMany({ where: { id: body.proofAssetId, creatorId, processingStatus: 'ready', releases: { none: {} }, tracks: { none: {} } }, data: { privateProof: true } });
      if (!asset.count) throw new NotFoundError('Private proof unavailable');
    }
    return tx.humanVerification.create({ data: { creatorId, proofAssetId: body.proofAssetId, proofProfileUrl: body.proofProfileUrl,
      attestationVersion: body.attestationVersion, attestedAt: new Date(), autoCheckStatus: 'unavailable' }, select: summary });
  });
  res.status(201).json({ verification });
});
verificationRouter.get('/admin/verifications', ...reviewer, async (req, res) => {
  const query = z.object({ ...paging, status: z.enum(['pending', 'approved', 'rejected', 'revoked']).optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).humanVerification.findMany({ ...pageQuery(query), where: { status: query.status }, select: {
    ...summary, creatorId: true, proofProfileUrl: true, autoCheckStatus: true, proofAsset: { select: { storageKey: true } },
  } });
  const result = page(rows, query.limit);
  const items = await Promise.all(result.items.map(async ({ proofAsset, ...row }) => ({ ...row,
    proofUrl: proofAsset && isStorageConfigured() ? await presignRead(proofAsset.storageKey, 120) : undefined })));
  res.json({ ...result, items });
});
verificationRouter.patch('/admin/verifications/:id', ...reviewer, async (req, res) => {
  const { decision, reason } = z.object({ decision: z.enum(['approved','rejected','revoked']), reason: text(1000).optional() })
    .strict().refine(input => input.decision === 'approved' || input.reason).parse(req.body);
  const reviewerId = actor(req);
  const verification = await serializable(async tx => {
    const where = { id: id.parse(req.params.id) };
    const row = await tx.humanVerification.findUnique({ where });
    if (!row) throw new NotFoundError();
    if (row.creatorId === reviewerId) throw new ForbiddenError('Self-review prohibited');
    if (row.status !== (decision === 'revoked' ? 'approved' : 'pending')) throw new AppError('Invalid review transition', 409, 'INVALID_STATE');
    return tx.humanVerification.update({ where, data: { status: decision, reviewReason: reason, reviewerId, reviewedAt: new Date() }, select: summary });
  });
  res.json({ verification });
});

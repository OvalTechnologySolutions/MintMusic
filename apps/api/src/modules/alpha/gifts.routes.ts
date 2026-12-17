import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { createPlaybackToken } from '../../lib/playback-token.js';
import { demoUrl } from '../../lib/storage/demo.js';
import { presignRead } from '../../lib/storage/s3.js';
import { actor, creator, id, rateLimit, user } from '../../middleware/alpha.js';
import { hash, sandboxOnly, serializable, type Tx } from '../../services/ledger.js';

export const giftsRouter = Router();
const body = z.object({ code: z.string().trim().toUpperCase().regex(/^GIFT-[A-F0-9]{24}$/) }).strict();

async function recording(db: Tx, releaseId: string, trackId: string | null, creatorId?: string) {
  const release = await db.release.findFirst({
    where: { id: releaseId, creatorId, published: true, rightsAttestedAt: { not: null }, creator: { creatorStatus: 'approved' } },
    include: { mediaAsset: true, _count: { select: { tracks: true } }, tracks: { where: { id: trackId ?? '', removedAt: null }, include: { mediaAsset: true } },
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } } },
  });
  const song = trackId ? release?.tracks[0] : release;
  const asset = song?.mediaAsset;
  if (!release || (!trackId && release._count.tracks > 0) || !song || !asset || asset.creatorId !== release.creatorId || asset.privateProof ||
      asset.processingStatus !== 'ready' || !asset.mimeType.startsWith('audio/') || asset.drmStatus !== 'none') {
    throw new NotFoundError('This recording is unavailable.');
  }
  return { release, song, asset };
}

giftsRouter.post('/gifts', ...creator, async (req, res) => {
  sandboxOnly();
  const { releaseId, trackId = null } = z.object({ releaseId: id, trackId: id.optional() }).strict().parse(req.body);
  const db = await getPrisma();
  await rateLimit(db, req, 'issue-gift', 30);
  await recording(db, releaseId, trackId, actor(req));
  const code = 'GIFT-' + randomBytes(12).toString('hex').toUpperCase();
  const expiresAt = new Date(Date.now() + 30 * 86400000);
  await db.songGift.create({ data: { releaseId, trackId, codeHash: hash(code), expiresAt } });
  res.status(201).json({ code, expiresAt });
});

giftsRouter.post('/gifts/preview', async (req, res) => {
  sandboxOnly();
  const { code } = body.parse(req.body);
  const db = await getPrisma();
  await rateLimit(db, req, 'gift-preview', 120);
  const gift = await db.songGift.findFirst({ where: { codeHash: hash(code), expiresAt: { gt: new Date() }, claimedById: null } });
  if (!gift) throw new NotFoundError('This gift has already been claimed or has expired.');
  const { release, song, asset } = await recording(db, gift.releaseId, gift.trackId);
  const streamUrl = asset.isDemo
    ? demoUrl(asset.id, 'full', createPlaybackToken('gift', release.id, gift.id, { mediaAssetId: asset.id, kind: 'full' }).token)
    : await presignRead(asset.streamKey ?? asset.storageKey, 900);
  res.set('Cache-Control', 'private, no-store').json({ title: song.title, releaseId: release.id,
    artist: release.creator.creatorProfile?.displayName ?? release.creator.name, coverUrl: release.coverUrl, streamUrl });
});

giftsRouter.post('/gifts/claim', ...user, async (req, res) => {
  sandboxOnly();
  const { code } = body.parse(req.body);
  const userId = actor(req);
  await rateLimit(await getPrisma(), req, 'gift-claim', 30);
  const result = await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const gift = await tx.songGift.findUnique({ where: { codeHash: hash(code) } });
    if (!gift || (gift.claimedById ? gift.claimedById !== userId : gift.expiresAt <= new Date())) {
      throw new NotFoundError('This gift has already been claimed or has expired.');
    }
    const { releaseId, trackId } = gift;
    const { release, song } = await recording(tx, releaseId, trackId);
    if (release.creatorId === userId) throw new ForbiddenError('Share this gift with another listener.');
    if (!gift.claimedById) {
      const owned = await tx.purchase.findFirst({ where: { collectorId: userId, releaseId, songKey: { in: ['', trackId ?? ''] } } });
      if (owned || (trackId && await tx.songGift.findFirst({ where: { trackId, claimedById: userId } }))) {
        throw new ConflictError('Already in your collection. The gift can still be shared.');
      }
      const claimed = await tx.songGift.updateMany({ where: { id: gift.id, claimedById: null, expiresAt: { gt: new Date() } },
        data: { claimedById: userId, claimedAt: new Date() } });
      if (!claimed.count) throw new ConflictError('This gift has already been claimed.');
      if (!trackId) await tx.purchase.create({ data: { collectorId: userId, releaseId, amountCents: 0, gifted: true } });
    }
    return { title: song.title, releaseId, trackId };
  });
  res.json(result);
});

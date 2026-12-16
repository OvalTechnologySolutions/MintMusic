import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../../lib/prisma.js';
import { asyncHandler, ensureDatabase } from '../../middleware/async-handler.js';
import type { AuthedRequest } from '../../middleware/internal-auth.js';
import { requireInternalUser } from '../../middleware/internal-auth.js';
import { requireAlphaIfSandbox } from '../../middleware/alpha.js';
import { startPlayback, recordPlay } from './playback.routes.js';
import { routeParam } from '../../lib/route-param.js';
import { NotFoundError } from '../../lib/errors.js';

export const collectionRouter = Router();

collectionRouter.use(requireInternalUser, ensureDatabase, requireAlphaIfSandbox);

/** GET /v1/collection — owned digital assets */
collectionRouter.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const db = await getPrisma();
    const purchases = await db.purchase.findMany({
      where: { collectorId: req.userId! },
      orderBy: { purchasedAt: 'desc' },
      include: {
        release: {
          include: {
            creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
            tracks: { orderBy: { trackNumber: 'asc' } },
          },
        },
      },
    });

    res.json({
      items: purchases.map((p) => ({
        releaseId: p.releaseId,
        title: p.release.title,
        type: p.release.type,
        coverUrl: p.release.coverUrl,
        videoUrl: p.release.videoUrl, youtubeUrl: p.release.youtubeUrl, spotifyUrl: p.release.spotifyUrl,
        soundcloudUrl: p.release.soundcloudUrl, appleMusicUrl: p.release.appleMusicUrl,
        priceCents: p.release.priceCents,
        creatorName: p.release.creator.creatorProfile?.displayName ?? p.release.creator.name,
        purchasedAt: p.purchasedAt.toISOString(),
        tracks:
          p.release.tracks.length > 0
            ? p.release.tracks.map((t) => ({
                id: t.id,
                title: t.title,
                trackNumber: t.trackNumber,
              }))
            : undefined,
      })),
    });
  })
);

const availableHook = {
  published: true,
  creator: { creatorStatus: 'approved' },
  OR: [
    { mediaAsset: { hookStatus: 'ready', privateProof: false } },
    { hookTrack: { mediaAsset: { hookStatus: 'ready', privateProof: false } } },
  ],
} satisfies Prisma.ReleaseWhereInput;

collectionRouter.get('/hooks', async (req: AuthedRequest, res) => {
  const db = await getPrisma();
  const saved = await db.savedHook.findMany({
    where: { userId: req.userId!, release: availableHook },
    orderBy: { savedAt: 'desc' },
    include: { release: { include: {
      hookTrack: { select: { title: true } },
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
    } } },
  });
  res.json({ items: saved.map(({ release, savedAt }) => ({
    releaseId: release.id, trackId: release.hookTrackId, type: 'hook',
    title: release.hookTrack?.title ?? release.title, coverUrl: release.coverUrl,
    videoUrl: release.videoUrl, youtubeUrl: release.youtubeUrl, spotifyUrl: release.spotifyUrl,
    soundcloudUrl: release.soundcloudUrl, appleMusicUrl: release.appleMusicUrl,
    creatorName: release.creator.creatorProfile?.displayName ?? release.creator.name,
    priceCents: release.priceCents, savedAt,
  })) });
});

collectionRouter.put('/hooks/:id', async (req: AuthedRequest, res) => {
  const db = await getPrisma();
  const releaseId = routeParam(req.params.id);
  const userId = req.userId!;
  const release = await db.release.findFirst({ where: { id: releaseId, ...availableHook }, select: { id: true } });
  if (!release) throw new NotFoundError('Hook unavailable');
  await db.savedHook.upsert({
    where: { userId_releaseId: { userId, releaseId } }, update: {}, create: { userId, releaseId },
  });
  res.json({ saved: true });
});

collectionRouter.delete('/hooks/:id', async (req: AuthedRequest, res) => {
  const db = await getPrisma();
  await db.savedHook.deleteMany({ where: { userId: req.userId!, releaseId: routeParam(req.params.id) } });
  res.json({ saved: false });
});

collectionRouter.post('/playback-token', startPlayback);
collectionRouter.post('/plays', recordPlay);

/** GET /v1/collection/check/:releaseId */
collectionRouter.get(
  '/check/:releaseId',
  asyncHandler(async (req: AuthedRequest, res) => {
    const db = await getPrisma();
    const releaseId = routeParam(req.params.releaseId);
    const purchase = await db.purchase.findUnique({
      where: {
        collectorId_releaseId: {
          collectorId: req.userId!,
          releaseId,
        },
      },
    });
    res.json({ owned: Boolean(purchase) });
  })
);

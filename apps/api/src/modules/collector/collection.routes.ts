import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { demoWav, localAudioDirectory } from '../../lib/storage/demo.js';
import { storageClient } from '../../lib/storage/s3.js';
import { sandboxOnly, serializable } from '../../services/ledger.js';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../../lib/prisma.js';
import { asyncHandler, ensureDatabase } from '../../middleware/async-handler.js';
import type { AuthedRequest } from '../../middleware/internal-auth.js';
import { requireInternalUser } from '../../middleware/internal-auth.js';
import { actor, id, member, requireAlphaIfSandbox, requireCollector } from '../../middleware/alpha.js';
import { startPlayback, recordPlay } from './playback.routes.js';
import { routeParam } from '../../lib/route-param.js';
import { NotFoundError } from '../../lib/errors.js';

export const collectionRouter = Router();

collectionRouter.use(requireInternalUser, ensureDatabase, requireAlphaIfSandbox, requireCollector);

// A free claim never enters the wallet checkout path, even if the price changes.
collectionRouter.put('/:id/free', ...member, async (req, res) => {
  z.object({}).strict().parse(req.body);
  const releaseId = id.parse(req.params.id);
  const collectorId = actor(req);
  await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM releases WHERE id = ${releaseId} FOR UPDATE`;
    const release = await tx.release.findFirst({ where: {
      id: releaseId, published: true, priceCents: 0, offerType: 'standard', rightsAttestedAt: { not: null },
      creator: { creatorStatus: 'approved' },
    }, select: { id: true } });
    if (!release) throw new NotFoundError('Free release unavailable');
    await tx.purchase.upsert({ where: { collectorId_releaseId: { collectorId, releaseId } },
      create: { collectorId, releaseId, amountCents: 0 }, update: {} });
  });
  res.json({ releaseId, owned: true });
});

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

    const gifts = await db.songGift.findMany({
      where: { claimedById: req.userId!, trackId: { not: null }, release: { purchases: { none: { collectorId: req.userId! } } } },
      include: { track: true, release: { include: { creator: { include: { creatorProfile: true } } } } },
    });
    const singles = gifts.map(({ release, track, claimedAt }) => ({
      releaseId: release.id, trackId: track!.id, type: 'single', title: track!.title, coverUrl: release.coverUrl,
      creatorName: release.creator.creatorProfile?.displayName ?? release.creator.name,
      priceCents: 0, purchasedAt: claimedAt!, gifted: true,
    }));
    res.json({
      items: [...singles, ...purchases.map((p) => ({
        releaseId: p.releaseId,
        title: p.release.title,
        type: p.release.type,
        coverUrl: p.release.coverUrl,
        videoUrl: p.release.videoUrl, youtubeUrl: p.release.youtubeUrl, spotifyUrl: p.release.spotifyUrl,
        soundcloudUrl: p.release.soundcloudUrl, appleMusicUrl: p.release.appleMusicUrl,
        priceCents: p.release.priceCents,
        creatorName: p.release.creator.creatorProfile?.displayName ?? p.release.creator.name,
        gifted: p.gifted, purchasedAt: p.purchasedAt,
        tracks:
          p.release.tracks.length > 0
            ? p.release.tracks.map((t) => ({
                id: t.id,
                title: t.title,
                trackNumber: t.trackNumber,
              }))
            : undefined,
      }))].sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime()),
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

// Use one row per listening session, not one per progress report.
collectionRouter.get('/history', ...member, async (req, res) => {
  const db = await getPrisma();
  const userId = actor(req);
  const sessions = await db.playbackSession.findMany({
    where: { userId, lastReportedMs: { gt: 0 } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30,
    select: { id: true, createdAt: true, releaseId: true, trackId: true, kind: true },
  });
  const releases = await db.release.findMany({
    where: { id: { in: sessions.map(row => row.releaseId) },
      OR: [{ published: true, creator: { creatorStatus: 'approved' } }, { purchases: { some: { collectorId: userId } } }] },
    select: { id: true, title: true, coverUrl: true, priceCents: true, published: true, hookTrackId: true,
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
      tracks: { select: { id: true, title: true } } },
  });
  const catalog = new Map(releases.map(row => [row.id, row]));
  const items = sessions.flatMap(session => {
    const release = catalog.get(session.releaseId);
    if (!release || (session.kind === 'hook' && (!release.published || session.trackId !== release.hookTrackId))) return [];
    const track = release.tracks.find(row => row.id === session.trackId);
    if (session.trackId && !track) return [];
    return [{ ...session, title: track?.title ?? release.title, coverUrl: release.coverUrl, priceCents: release.priceCents,
      artist: release.creator.creatorProfile?.displayName ?? release.creator.name }];
  });
  res.json({ items });
});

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
  const release = await db.release.findFirst({ where: { id: releaseId, ...availableHook }, select: { id: true, hookTrackId: true } });
  if (!release) throw new NotFoundError('Hook unavailable');
  await db.savedHook.upsert({
    where: { userId_releaseId: { userId, releaseId } }, update: {}, create: { userId, releaseId, trackId: release.hookTrackId },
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

collectionRouter.get('/:id/download', async (req: AuthedRequest, res) => {
  const { trackId } = z.object({ trackId: z.string().min(1).max(128).optional() }).strict().parse(req.query);
  const db = await getPrisma();
  const releaseId = routeParam(req.params.id);
  const release = await db.release.findFirst({
    where: { id: releaseId, OR: [{ purchases: { some: { collectorId: req.userId! } } },
      ...(trackId ? [{ gifts: { some: { claimedById: req.userId!, trackId } } }] : [])] },
    select: { creatorId: true, title: true, mediaAsset: true,
      tracks: { where: { id: trackId }, select: { title: true, mediaAsset: true }, take: 1 } },
  });
  if (!release) throw new NotFoundError('Purchase required');
  const song = trackId ? release.tracks[0] : release;
  const asset = song?.mediaAsset;
  if (!asset || asset.privateProof || asset.creatorId !== release.creatorId || asset.processingStatus !== 'ready' ||
      asset.drmStatus !== 'none' || !asset.mimeType.startsWith('audio/')) throw new NotFoundError('Recording unavailable');
  const title = song.title.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 120);
  res.set('Cache-Control', 'private, no-store');
  res.once('finish', () => {
    if (res.statusCode === 200) {
      void db.songDownload.create({ data: { releaseId, trackId } }).catch(() => console.warn('Download count unavailable'));
    }
  });
  if (asset.isDemo) {
    sandboxOnly();
    if (/^local-audio\/[a-f0-9-]+\/full\.mp3$/.test(asset.storageKey)) {
      res.attachment(title + '.mp3').sendFile(asset.storageKey.slice('local-audio/'.length), { root: localAudioDirectory });
      return;
    }
    if (!asset.storageKey.startsWith('demo/') || !asset.durationMs || asset.durationMs > 120000) throw new NotFoundError();
    res.attachment(title + '.wav').send(demoWav(asset.id, 0, asset.durationMs));
    return;
  }
  const { GetObjectCommand } = await import('@aws-sdk/client-s3');
  const file = await (await storageClient()).send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }));
  if (!file.Body) throw new NotFoundError();
  res.attachment(title + '.' + asset.format).type(asset.mimeType);
  await pipeline(file.Body as NodeJS.ReadableStream, res);
});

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

// Rank distinct recordings before limiting so repeated sessions cannot crowd out other songs.
collectionRouter.get('/history', ...member, async (req, res) => {
  const db = await getPrisma();
  const userId = actor(req);
  const sessions = await db.$queryRaw<{ id: string; releaseId: string; trackId: string | null; createdAt: Date; kind: 'full' }[]>`
    SELECT id, release_id AS "releaseId", track_id AS "trackId", created_at AS "createdAt", kind
    FROM (SELECT DISTINCT ON (media_asset_id) * FROM playback_sessions
          WHERE user_id = ${userId} AND kind = 'full' AND last_reported_ms > 0 AND media_asset_id IS NOT NULL
          ORDER BY media_asset_id, created_at DESC, id DESC) recent
    ORDER BY created_at DESC, id DESC LIMIT 30`;
  const releases = await db.release.findMany({
    where: { id: { in: sessions.map(row => row.releaseId) },
      OR: [{ published: true, creator: { creatorStatus: 'approved' } }, { purchases: { some: { collectorId: userId } } }] },
    select: { id: true, title: true, coverUrl: true, priceCents: true, creatorId: true,
      purchases: { where: { collectorId: userId }, select: { id: true } },
      gifts: { where: { claimedById: userId }, select: { trackId: true } },
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
      tracks: { select: { id: true, title: true } } },
  });
  const catalog = new Map(releases.map(row => [row.id, row]));
  const items = sessions.flatMap(session => {
    const release = catalog.get(session.releaseId);
    if (!release) return [];
    const track = release.tracks.find(row => row.id === session.trackId);
    if (session.trackId && !track) return [];
    // A previously public play may predate the collection requirement.
    const full = release.creatorId === userId || release.purchases.length || release.gifts.some(gift => gift.trackId === session.trackId);
    return [{ ...session, kind: full ? 'full' : 'preview', title: track?.title ?? release.title, coverUrl: release.coverUrl, priceCents: release.priceCents,
      artist: release.creator.creatorProfile?.displayName ?? release.creator.name }];
  });
  res.json({ items });
});

const playableSong = { processingStatus: 'ready', privateProof: false, durationMs: { gt: 0 } } satisfies Prisma.MediaAssetWhereInput;
const visibleSong = { published: true, rightsAttestedAt: { not: null }, creator: { creatorStatus: 'approved' } } satisfies Prisma.ReleaseWhereInput;

collectionRouter.get('/likes', async (req, res) => {
  const saved = await (await getPrisma()).likedSong.findMany({
    where: { userId: actor(req), release: visibleSong, OR: [
      { trackId: null, release: { mediaAsset: playableSong } }, { track: { mediaAsset: playableSong } },
    ] },
    orderBy: { savedAt: 'desc' },
    include: { track: { select: { title: true } }, release: { include: {
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
    } } },
  });
  res.json({ items: saved.map(({ release, track, trackId, savedAt }) => ({
    releaseId: release.id, trackId, type: 'preview', title: track?.title ?? release.title, coverUrl: release.coverUrl,
    videoUrl: release.videoUrl, youtubeUrl: release.youtubeUrl, spotifyUrl: release.spotifyUrl,
    soundcloudUrl: release.soundcloudUrl, appleMusicUrl: release.appleMusicUrl,
    creatorName: release.creator.creatorProfile?.displayName ?? release.creator.name,
    priceCents: release.priceCents, savedAt,
  })) });
});

collectionRouter.put('/likes/:id', async (req, res) => {
  const db = await getPrisma();
  const releaseId = id.parse(req.params.id);
  const trackId = id.optional().parse(req.query.trackId);
  const release = await db.release.findFirst({ where: { id: releaseId, ...visibleSong,
    ...(trackId ? { tracks: { some: { id: trackId, mediaAsset: playableSong } } } : { mediaAsset: playableSong }) },
    select: { id: true } });
  if (!release) throw new NotFoundError('Song unavailable');
  const key = { userId: actor(req), releaseId, songKey: trackId ?? '' };
  await db.likedSong.upsert({ where: { userId_releaseId_songKey: key }, update: {}, create: { ...key, trackId } });
  res.json({ saved: true });
});

collectionRouter.delete('/likes/:id', async (req, res) => {
  await (await getPrisma()).likedSong.deleteMany({ where: { userId: actor(req), releaseId: id.parse(req.params.id),
    songKey: id.optional().parse(req.query.trackId) ?? '' } });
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

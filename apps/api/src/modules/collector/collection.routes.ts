import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { demoWav, localAudioDirectory } from '../../lib/storage/demo.js';
import { storageClient } from '../../lib/storage/s3.js';
import { returnSong } from '../../services/song-return.js';
import { command, sandboxOnly } from '../../services/ledger.js';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { ownsSong, songAccess } from '../../services/ownership.js';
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

const item = z.object({ kind: z.enum(['purchase','gift','like','edition']), itemId: id,
  trackId: id.optional(), hidden: z.boolean() }).strict();
collectionRouter.put('/item', async (req, res) => {
  const { kind, itemId, trackId, hidden } = item.parse(req.body);
  const userId = actor(req);
  const db = await getPrisma();
  const data = { hidden };
  const result = kind === 'purchase' ? await db.purchase.updateMany({ where: { id: itemId, collectorId: userId }, data }) :
    kind === 'gift' ? await db.songGift.updateMany({ where: { id: itemId, claimedById: userId }, data }) :
    kind === 'like' ? await db.likedSong.updateMany({ where: { userId, releaseId: itemId, songKey: trackId ?? '' }, data }) :
    await db.collectorEdition.updateMany({ where: { id: itemId, ownerId: userId }, data });
  if (!result.count) throw new NotFoundError();
  res.json({ hidden });
});

collectionRouter.delete('/item', async (req, res) => {
  sandboxOnly();
  const input = z.object({ kind: z.enum(['gift','purchase']), itemId: id, expectedCents: z.number().int().nonnegative() }).strict().parse(req.body);
  const userId = actor(req);
  const result = await command(userId, 'return_song', req.get('Idempotency-Key'), input, async (tx, key) => {
    if (input.kind === 'purchase') return returnSong(tx, userId, input.itemId, input.expectedCents, key);
    if (input.expectedCents !== 0) throw new NotFoundError();
    const removed = await tx.songGift.deleteMany({ where: { id: input.itemId, claimedById: userId, trackId: { not: null } } });
    if (!removed.count) throw new NotFoundError();
    return { body: { refundedCents: 0 } };
  });
  res.status(result.status).json(result.body);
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
      where: { claimedById: req.userId!, trackId: { not: null }, release: { purchases: { none: { collectorId: req.userId!, songKey: '' } } } },
      include: { track: true, release: { include: { creator: { include: { creatorProfile: true } } } } },
    });
    const singles = gifts.map(({ id, hidden, release, track, claimedAt }) => ({
      giftId: id, hidden, amountCents: 0,
      releaseId: release.id, trackId: track!.id, type: 'single', title: track!.title, coverUrl: release.coverUrl,
      creatorName: release.creator.creatorProfile?.displayName ?? release.creator.name,
      priceCents: release.priceCents, purchasedAt: claimedAt!, gifted: true,
    }));
    const tracks = [];
    for (const p of purchases) {
      if (!p.songKey) continue;
      const track = p.release.tracks.find(t => t.id === p.songKey);
      if (track) tracks.push({
        purchaseId: p.id, hidden: p.hidden, amountCents: p.amountCents,
        releaseId: p.releaseId, trackId: track.id, type: 'single', title: track.title, coverUrl: p.release.coverUrl,
        creatorName: p.release.creator.creatorProfile?.displayName ?? p.release.creator.name,
        priceCents: p.release.priceCents, purchasedAt: p.purchasedAt, gifted: p.gifted,
      });
    }
    res.json({
      items: [...singles, ...tracks, ...purchases.filter(p => !p.songKey).map((p) => ({
        purchaseId: p.id, hidden: p.hidden, amountCents: p.amountCents,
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
  // The same audio can appear both as a single and on an album. Keep each
  // played version of the latest 30 recordings so we can prefer an owned one.
  const sessions = await db.$queryRaw<{
    id: string; recordingId: string; releaseId: string; trackId: string | null; createdAt: Date;
  }[]>`
    WITH versions AS (
      SELECT DISTINCT ON (media_asset_id, release_id, track_id)
        id, media_asset_id, release_id, track_id, created_at
      FROM playback_sessions
      WHERE user_id = ${userId} AND last_reported_ms > 0 AND media_asset_id IS NOT NULL
      ORDER BY media_asset_id, release_id, track_id, created_at DESC, id DESC
    ), recent AS (
      SELECT media_asset_id, MAX(created_at) AS last_play FROM versions
      GROUP BY media_asset_id ORDER BY last_play DESC, media_asset_id LIMIT 30
    )
    SELECT id, media_asset_id AS "recordingId", release_id AS "releaseId", track_id AS "trackId", last_play AS "createdAt"
    FROM recent JOIN versions USING (media_asset_id)
    ORDER BY last_play DESC, media_asset_id, created_at DESC, id DESC`;
  const releases = await db.release.findMany({
    where: { id: { in: sessions.map(row => row.releaseId) },
      OR: [{ published: true, creator: { creatorStatus: 'approved' } }, { purchases: { some: { collectorId: userId } } }, { gifts: { some: { claimedById: userId } } }] },
    select: { id: true, title: true, coverUrl: true, priceCents: true, creatorId: true, published: true, rightsAttestedAt: true,
      ...songAccess(userId),
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
      tracks: { select: { id: true, title: true, removedAt: true } } },
  });
  const catalog = new Map(releases.map(row => [row.id, row]));
  const items = sessions.flatMap(session => {
    const release = catalog.get(session.releaseId);
    if (!release) return [];
    const track = release.tracks.find(row => row.id === session.trackId);
    if (session.trackId && !track) return [];
    // Replay rights follow current ownership, even if the latest listen was a preview.
    const full = release.creatorId === userId || ownsSong(release, session.trackId);
    if (!full && (!release.published || !release.rightsAttestedAt || track?.removedAt)) return [];
    return [{ ...session, kind: full ? 'full' : 'preview', title: track?.title ?? release.title, coverUrl: release.coverUrl, priceCents: release.priceCents,
      artist: release.creator.creatorProfile?.displayName ?? release.creator.name }];
  });
  const recordings = new Map<string, typeof items[number]>();
  for (const item of items) {
    const existing = recordings.get(item.recordingId);
    if (!existing || (existing.kind === 'preview' && item.kind === 'full')) recordings.set(item.recordingId, item);
  }
  res.json({ items: [...recordings.values()] });
});

const playableSong = { processingStatus: 'ready', privateProof: false, durationMs: { gt: 0 } } satisfies Prisma.MediaAssetWhereInput;
const visibleSong = { published: true, rightsAttestedAt: { not: null }, creator: { creatorStatus: 'approved' } } satisfies Prisma.ReleaseWhereInput;

collectionRouter.get('/likes', async (req, res) => {
  const saved = await (await getPrisma()).likedSong.findMany({
    where: { userId: actor(req), release: visibleSong, OR: [
      { trackId: null, release: { mediaAsset: playableSong } }, { track: { removedAt: null, mediaAsset: playableSong } },
    ] },
    orderBy: { savedAt: 'desc' },
    include: { track: { select: { title: true } }, release: { include: {
      ...songAccess(actor(req)),
      creator: { select: { name: true, creatorProfile: { select: { displayName: true } } } },
    } } },
  });
  res.json({ items: saved.map(({ release, track, trackId, savedAt, hidden }) => ({
    hidden,
    releaseId: release.id, trackId, type: ownsSong(release, trackId) ? 'single' : 'preview', title: track?.title ?? release.title, coverUrl: release.coverUrl,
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
    ...(trackId ? { tracks: { some: { id: trackId, removedAt: null, mediaAsset: playableSong } } } : { mediaAsset: playableSong }) },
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
    const trackId = id.optional().parse(req.query.trackId);
    const release = await db.release.findUnique({ where: { id: releaseId }, select: songAccess(req.userId!) });
    res.json({ owned: !!release && ownsSong(release, trackId) });
  })
);

collectionRouter.get('/:id/download', async (req: AuthedRequest, res) => {
  const { trackId } = z.object({ trackId: z.string().min(1).max(128).optional() }).strict().parse(req.query);
  const db = await getPrisma();
  const releaseId = routeParam(req.params.id);
  const release = await db.release.findFirst({
    where: { id: releaseId, OR: [{ purchases: { some: { collectorId: req.userId!, songKey: { in: ['', trackId ?? ''] } } } },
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

import { Router } from 'express';
import { z } from 'zod';
import type { HookItem } from '@mintmusic/shared';
import type { Prisma } from '@prisma/client';
import { env, isStorageConfigured } from '../../config/env.js';
import { NotFoundError } from '../../lib/errors.js';
import { createPlaybackToken, newSessionId } from '../../lib/playback-token.js';
import { getPrisma } from '../../lib/prisma.js';
import { demoUrl } from '../../lib/storage/demo.js';
import { presignRead } from '../../lib/storage/s3.js';
import { actor, id, member, page, pageQuery, paging, slug, text } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';

export const hooksRouter = Router();
const bpm = z.coerce.number().int().min(30).max(300).optional();
hooksRouter.get('/hooks', ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, sceneSlug: slug.optional(), city: text(100).optional(), genre: slug.optional(), mood: slug.optional(),
    minBpm: bpm, maxBpm: bpm, freshnessTier: z.enum(['new_release','rising','established']).optional(), featured: z.enum(['true','false']).optional(),
  }).strict().refine(input => (input.minBpm ?? 30) <= (input.maxBpm ?? 300)).parse(req.query);
  const db = await getPrisma();
  const playable: Prisma.MediaAssetWhereInput = { processingStatus: 'ready', hookStatus: 'ready', hookStorageKey: { not: null }, privateProof: false,
    OR: [...(env.ALPHA_SANDBOX_MODE ? [{ isDemo: true }] : []), ...(isStorageConfigured() ? [{ isDemo: false }] : [])] };
  const userId = req.get('X-Internal-Secret') === env.INTERNAL_API_SECRET ? req.get('X-User-Id') : undefined;
  const rows = await db.release.findMany({ ...pageQuery(query), orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], where: {
    published: true, sceneSlug: query.sceneSlug, freshnessTier: query.freshnessTier,
    OR: [{ mediaAsset: playable }, { hookTrack: { mediaAsset: playable } }],
    ...(query.genre ? { genreTags: { has: query.genre } } : {}), ...(query.mood ? { moodTags: { has: query.mood } } : {}),
    ...(query.minBpm || query.maxBpm ? { tempoBpm: { gte: query.minBpm, lte: query.maxBpm } } : {}),
    creator: { creatorStatus: 'approved', ...(query.featured === 'true' ? { verifications: { some: { status: 'approved' } } } : {}) },
    ...(query.city ? { scene: { city: { equals: query.city, mode: 'insensitive' } } } : {}),
  }, include: { mediaAsset: true, hookTrack: { include: { mediaAsset: true } }, scene: true,
    tracks: { orderBy: { trackNumber: 'asc' }, select: { id: true, title: true, trackNumber: true } },
    purchases: { where: { collectorId: userId || '' }, select: { id: true } },
    creator: { select: { name: true, creatorProfile: true, verifications: { where: { status: 'approved' }, select: { id: true } } } } } });
  const result = page(rows, query.limit);
  const items = await Promise.all(result.items.map(async (row): Promise<HookItem> => {
    const asset = row.hookTrack?.mediaAsset ?? row.mediaAsset!;
    const ttl = Math.min(env.PLAYBACK_TOKEN_TTL_SECONDS, 900);
    const hookUrl = asset.isDemo ? demoUrl(asset.id, 'hook', createPlaybackToken('public', row.id, newSessionId(), { kind: 'hook', mediaAssetId: asset.id }).token)
      : await presignRead(asset.hookStorageKey!, ttl);
    return { releaseId: row.id, priceCents: row.priceCents, trackId: row.hookTrackId, title: row.hookTrack?.title ?? row.title, creatorId: row.creatorId,
      ...(row.type === 'album' || row.type === 'ep' ? { releaseType: row.type, releaseTitle: row.title, tracks: row.tracks } : {}),
      artist: row.creator.creatorProfile?.displayName ?? row.creator.name, verified: !!row.creator.verifications.length,
      coverUrl: row.coverUrl, sceneSlug: row.sceneSlug, city: row.scene?.city ?? row.creator.creatorProfile?.city ?? null,
      videoUrl: row.videoUrl, youtubeUrl: row.youtubeUrl, spotifyUrl: row.spotifyUrl,
      soundcloudUrl: row.soundcloudUrl, appleMusicUrl: row.appleMusicUrl,
      genre: row.genreTags, bpm: row.tempoBpm, mood: row.moodTags, freshness: row.freshnessTier, hookUrl,
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), durationMs: 15000,
      fullAccess: row.streamPolicy === 'public_full' ? 'public' : row.purchases.length ? 'owned' : 'locked' };
  }));
  res.json({ ...result, items });
});
hooksRouter.get('/scenes', ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, countryCode: z.string().regex(/^[A-Z]{2}$/).optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).scene.findMany({ ...pageQuery(query), where: { countryCode: query.countryCode } });
  res.json(page(rows, query.limit));
});
hooksRouter.get('/scenes/:slug', ensureDatabase, async (req, res) => {
  const db = await getPrisma();
  const scene = await db.scene.findUnique({ where: { slug: slug.parse(req.params.slug) } });
  if (!scene) throw new NotFoundError();
  const { days } = z.object({ days: z.enum(['7', '30']).default('7') }).strict().parse(req.query);
  const since = new Date(Date.now() - Number(days) * 86400000);
  const topReleases = await db.$queryRaw<{ id: string; title: string; creatorId: string; artist: string; listens: number }[]>`
    SELECT release.id, release.title, release.creator_id AS "creatorId", coalesce(profile.display_name, artist.name) AS artist,
      count(DISTINCT play.session_id)::integer AS listens
    FROM releases release JOIN users artist ON artist.id = release.creator_id LEFT JOIN creator_profiles profile ON profile.user_id = artist.id
    LEFT JOIN play_events play ON play.release_id = release.id AND play.kind = 'full' AND play.created_at >= ${since} AND play.listened_ms > 0
      AND play.exclusion_reason IS NULL AND NOT play.synthetic
    WHERE release.published AND release.scene_slug = ${scene.slug} AND artist.creator_status = 'approved'
    GROUP BY release.id, profile.display_name, artist.name ORDER BY listens DESC, release.published_at DESC, release.id DESC LIMIT 20`;
  const artists = new Map<string, { id: string; name: string; listens: number }>();
  for (const row of topReleases) artists.set(row.creatorId, { id: row.creatorId, name: row.artist, listens: (artists.get(row.creatorId)?.listens ?? 0) + row.listens });
  res.json({ scene, topReleases, topCreators: [...artists.values()].sort((left, right) => right.listens - left.listens) });
});
hooksRouter.route('/scenes/:slug/membership').all(...member).post(async (req, res) => {
  const db = await getPrisma();
  const data = { userId: actor(req), sceneSlug: slug.parse(req.params.slug) };
  if (!await db.scene.findUnique({ where: { slug: data.sceneSlug } })) throw new NotFoundError();
  await db.sceneMembership.upsert({ where: { userId_sceneSlug: data }, create: data, update: {} });
  res.json({ joined: true });
}).delete(async (req, res) => {
  await (await getPrisma()).sceneMembership.deleteMany({ where: { userId: actor(req), sceneSlug: slug.parse(req.params.slug) } });
  res.json({ joined: false });
});

// Search metadata only. Playback sessions still enforce access and issue fresh URLs.
hooksRouter.get('/discover', ...member, async (req, res) => {
  const query = z.object({ ...paging, artistId: id.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).release.findMany({
    ...pageQuery(query),
    where: { published: true, ...(query.artistId ? { creatorId: query.artistId, showOnPage: true } : {}), creator: { creatorStatus: 'approved' } },
    select: {
      id: true, creatorId: true, title: true, genreTags: true, priceCents: true, coverUrl: true, streamPolicy: true, rightsAttestedAt: true,
      scene: { select: { city: true, countryCode: true, genre: true } },
      creator: { select: { name: true, creatorProfile: { select: { displayName: true, city: true, countryCode: true, genreTags: true } } } },
      purchases: { where: { collectorId: actor(req) }, select: { id: true } },
      mediaAsset: { select: { hookStatus: true } }, hookTrackId: true,
      tracks: { orderBy: { trackNumber: 'asc' }, select: { id: true, title: true, mediaAsset: { select: { hookStatus: true } } } },
    },
  });
  const result = page(rows, query.limit);
  res.json({ ...result, items: result.items.map(row => {
    const profile = row.creator.creatorProfile;
    const full = !!row.purchases.length || (row.streamPolicy === 'public_full' && !!row.rightsAttestedAt);
    const tracks = row.tracks.length ? row.tracks : [{ id: null, title: row.title, mediaAsset: row.mediaAsset }];
    return {
      creatorId: row.creatorId, releaseId: row.id, title: row.title, priceCents: row.priceCents, artist: profile?.displayName ?? row.creator.name, coverUrl: row.coverUrl,
      city: row.scene?.city ?? profile?.city, country: row.scene?.countryCode ?? profile?.countryCode,
      genres: row.genreTags.length ? row.genreTags : row.scene ? [row.scene.genre] : profile?.genreTags ?? [],
      tracks: tracks.map(track => ({ trackId: track.id, title: track.title,
        kind: full ? 'full' : track.id === row.hookTrackId && track.mediaAsset?.hookStatus === 'ready' ? 'hook' : null })),
    };
  }) });
});

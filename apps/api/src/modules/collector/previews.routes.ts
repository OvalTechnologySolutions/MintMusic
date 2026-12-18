import { Router } from 'express';
import { z } from 'zod';
import { PREVIEW_MS, type PreviewItem } from '@mintmusic/shared';
import type { Prisma } from '@prisma/client';
import { env, isStorageConfigured } from '../../config/env.js';
import { NotFoundError } from '../../lib/errors.js';
import { servePreview } from '../../lib/storage/preview.js';
import { ownsSong, songAccess } from '../../services/ownership.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, id, member, page, pageQuery, paging, slug, text } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';

export const previewsRouter = Router();
previewsRouter.get('/previews/:id/audio', ensureDatabase, servePreview);
const bpm = z.coerce.number().int().min(30).max(300).optional();
previewsRouter.get('/previews', ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, sceneSlug: slug.optional(), city: text(100).optional(), genre: text(80).optional(), mood: slug.optional(),
    minBpm: bpm, maxBpm: bpm, freshnessTier: z.enum(['new_release','rising','established']).optional(), featured: z.enum(['true','false']).optional(),
  }).strict().refine(input => (input.minBpm ?? 30) <= (input.maxBpm ?? 300)).parse(req.query);
  const db = await getPrisma();
  const playable: Prisma.MediaAssetWhereInput = { processingStatus: 'ready', durationMs: { gt: 0 }, privateProof: false,
    OR: [...(env.ALPHA_SANDBOX_MODE ? [{ isDemo: true }] : []), ...(isStorageConfigured() ? [{ isDemo: false }] : [])] };
  const metadata = {
    ...(query.genre ? { genreTags: { has: query.genre } } : {}),
    ...(query.city ? { city: { equals: query.city, mode: 'insensitive' as const } } : {}),
  };
  const userId = req.get('X-Internal-Secret') === env.INTERNAL_API_SECRET ? req.get('X-User-Id') : undefined;
  const rows = await db.release.findMany({ ...pageQuery(query), orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], where: {
    published: true, rightsAttestedAt: { not: null }, sceneSlug: query.sceneSlug, freshnessTier: query.freshnessTier,
    OR: [{ mediaAsset: playable, ...metadata }, { tracks: { some: { removedAt: null, mediaAsset: playable, ...metadata } } }],
    ...(query.mood ? { moodTags: { has: query.mood } } : {}),
    ...(query.minBpm || query.maxBpm ? { tempoBpm: { gte: query.minBpm, lte: query.maxBpm } } : {}),
    creator: { creatorStatus: 'approved', ...(query.featured === 'true' ? { verifications: { some: { status: 'approved' } } } : {}) },
  }, include: { mediaAsset: { select: { id: true, durationMs: true } },
    tracks: { where: { removedAt: null, mediaAsset: playable }, orderBy: { trackNumber: 'asc' }, select: { id: true, title: true, trackNumber: true, city: true, genreTags: true, mediaAsset: { select: { id: true, durationMs: true } } } },
    ...songAccess(userId || ''),
    creator: { select: { name: true, creatorProfile: true, verifications: { where: { status: 'approved' }, select: { id: true } } } } } });
  const result = page(rows, query.limit);
  const items = result.items.flatMap((row): PreviewItem[] => {
    const tracks = row.tracks.map(({ id, title, trackNumber }) => ({ id, title, trackNumber }));
    const songs = row.tracks.length ? [...row.tracks].sort((a, b) => Number(b.id === row.featuredTrackId) - Number(a.id === row.featuredTrackId))
      : [{ id: null, title: row.title, city: row.city, genreTags: row.genreTags, mediaAsset: row.mediaAsset }];
    return songs.filter(song => (!query.genre || song.genreTags.includes(query.genre)) &&
      (!query.city || song.city?.toLowerCase() === query.city.toLowerCase())).map(song => ({ recordingId: song.mediaAsset?.id, releaseId: row.id, priceCents: row.priceCents, trackId: song.id, title: song.title, creatorId: row.creatorId,
      ...(row.type === 'album' || row.type === 'ep' ? { releaseType: row.type, releaseTitle: row.title, tracks } : {}),
      artist: row.creator.creatorProfile?.displayName ?? row.creator.name, verified: !!row.creator.verifications.length, syncEnabled: row.syncEnabled,
      coverUrl: row.coverUrl, city: song.city,
      videoUrl: row.videoUrl, youtubeUrl: row.youtubeUrl, spotifyUrl: row.spotifyUrl,
      soundcloudUrl: row.soundcloudUrl, appleMusicUrl: row.appleMusicUrl,
      genre: song.genreTags, bpm: row.tempoBpm, mood: row.moodTags, freshness: row.freshnessTier,
      durationMs: Math.min(PREVIEW_MS, song.mediaAsset?.durationMs ?? 0), fullAccess: ownsSong(row, song.id) ? 'owned' : 'locked',
    }));
  });
  res.json({ ...result, items });
});
previewsRouter.get('/scenes', ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, countryCode: z.string().regex(/^[A-Z]{2}$/).optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).scene.findMany({ ...pageQuery(query), where: { countryCode: query.countryCode } });
  res.json(page(rows, query.limit));
});
previewsRouter.get('/scenes/:slug', ensureDatabase, async (req, res) => {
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
previewsRouter.route('/scenes/:slug/membership').all(...member).post(async (req, res) => {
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
previewsRouter.get('/discover', ...member, async (req, res) => {
  const query = z.object({ ...paging, artistId: id.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).release.findMany({
    ...pageQuery(query),
    where: { published: true, ...(query.artistId ? { creatorId: query.artistId, showOnPage: true } : {}), creator: { creatorStatus: 'approved' } },
    select: {
      id: true, creatorId: true, title: true, genreTags: true, priceCents: true, coverUrl: true, rightsAttestedAt: true,
      city: true,
      creator: { select: { name: true, creatorProfile: { select: { displayName: true, city: true, countryCode: true, genreTags: true } } } },
      ...songAccess(actor(req)),
      mediaAsset: { select: { processingStatus: true, privateProof: true } },
      tracks: { where: { removedAt: null }, orderBy: { trackNumber: 'asc' }, select: { id: true, title: true, city: true, genreTags: true, mediaAsset: { select: { processingStatus: true, privateProof: true } } } },
    },
  });
  const result = page(rows, query.limit);
  res.json({ ...result, items: result.items.map(row => {
    const profile = row.creator.creatorProfile;
    const tracks = row.tracks.length ? row.tracks : [{ id: null, title: row.title, city: row.city, genreTags: row.genreTags, mediaAsset: row.mediaAsset }];
    return {
      creatorId: row.creatorId, releaseId: row.id, title: row.title, priceCents: row.priceCents, artist: profile?.displayName ?? row.creator.name, coverUrl: row.coverUrl,
      city: row.city ?? profile?.city, country: profile?.countryCode,
      genres: row.genreTags.length ? row.genreTags : profile?.genreTags ?? [],
      tracks: tracks.map(track => ({ trackId: track.id, title: track.title, city: track.city, genres: track.genreTags,
        kind: ownsSong(row, track.id) ? 'full' : row.rightsAttestedAt && track.mediaAsset?.processingStatus === 'ready' && !track.mediaAsset.privateProof ? 'preview' : null })),
    };
  }) });
});

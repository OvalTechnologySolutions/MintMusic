import { serializable } from '../../services/ledger.js';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getPrisma } from '../../lib/prisma.js';
import { NotFoundError } from '../../lib/errors.js';
import { actor, creator, https, id, member, page, pageQuery, paging, text } from '../../middleware/alpha.js';

export const artistPageRouter = Router();
const physical = { type: 'announcement', body: { startsWith: 'Physical drop · ' }, mediaUrl: { startsWith: 'https://' } } as const;
const merchFields = { id: true, body: true, mediaUrl: true } as const;
const identity = { id: true, name: true, creatorProfile: { select: { displayName: true, city: true } } } as const;
const recording = { select: { id: true, durationMs: true, previewStartMs: true } } as const;

artistPageRouter.get('/artist-pages', ...member, async (req, res) => {
  const query = z.object(paging).strict().parse(req.query);
  const visible = { published: true, showOnPage: true };
  const rows = await (await getPrisma()).user.findMany({
    ...pageQuery(query), where: { creatorStatus: 'approved', OR: [{ releases: { some: visible } }, { artistPage: { isNot: null } },
      { posts: { some: { ...physical, showOnPage: true } } }] },
    select: { ...identity, artistPage: { select: { photo: true } }, _count: { select: { releases: { where: visible } } } },
  });
  const result = page(rows, query.limit);
  res.json({ ...result, items: result.items.map(row => ({
    id: row.id, name: row.creatorProfile?.displayName ?? row.name, photo: row.artistPage?.photo ?? null, count: row._count.releases,
  })) });
});

artistPageRouter.get('/artist-pages/:id', ...member, async (req, res) => {
  const row = await (await getPrisma()).user.findFirst({
    where: { id: id.parse(req.params.id), creatorStatus: 'approved' },
    select: { ...identity, followers: { where: { collectorId: actor(req) }, select: { id: true } }, artistPage: { select: { photo: true, bio: true, links: true } },
      posts: { where: { ...physical, showOnPage: true }, orderBy: { publishedAt: 'desc' }, select: merchFields } },
  });
  if (!row) throw new NotFoundError();
  res.json({ following: !!row.followers.length, canFollow: actor(req) !== row.id, id: row.id, name: row.creatorProfile?.displayName ?? row.name, city: row.creatorProfile?.city,
    bio: '', photo: null, links: [], ...row.artistPage, posts: row.posts });
});

artistPageRouter.get('/artist-page', ...creator, async (req, res) => {
  const creatorId = actor(req);
  const db = await getPrisma();
  const releases = await db.release.findMany({ where: { creatorId, published: true }, orderBy: { publishedAt: 'desc' },
    select: { id: true, title: true, city: true, genreTags: true, showOnPage: true, featuredTrackId: true, mediaAsset: recording,
      tracks: { where: { removedAt: null }, orderBy: { trackNumber: 'asc' }, select: { id: true, title: true, city: true, genreTags: true, mediaAsset: recording } } } });
  const posts = await db.post.findMany({ where: { creatorId, ...physical }, orderBy: { publishedAt: 'desc' },
    select: { ...merchFields, showOnPage: true } });
  // These suggestions are private until the artist saves the public page.
  const [defaults, page] = await Promise.all([
    db.listenerProfile.findUnique({ where: { userId: creatorId }, select: { bio: true, photo: true, links: true } }),
    db.artistPage.findUnique({ where: { creatorId }, select: { creatorId: true } }),
  ]);
  res.json({ releases, posts, defaults, hasPublicProfile: !!page });
});

artistPageRouter.put('/artist-page', ...creator, async (req, res) => {
  const { name, ...data } = z.object({
    name: text(80), bio: z.string().trim().max(1000), links: z.array(https).max(10),
    photo: z.string().max(350000).refine(value => (actor(req).startsWith('artist-') && value === '/artists/' + actor(req).slice(7) + '.svg') || /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value)).nullable(),
  }).strict().parse(req.body);
  const creatorId = actor(req);
  const db = await getPrisma();
  await db.$transaction([
    db.creatorProfile.upsert({ where: { userId: creatorId }, create: { userId: creatorId, displayName: name }, update: { displayName: name } }),
    db.artistPage.upsert({ where: { creatorId }, create: { creatorId, ...data }, update: data }),
  ]);
  res.json({ saved: true });
});

artistPageRouter.patch('/artist-page', ...creator, async (req, res) => {
  const input = z.union([
    z.object({ releaseId: id, trackId: id }).strict(),
    z.object({ releaseId: id, showOnPage: z.boolean() }).strict(),
    z.object({ postId: id, showOnPage: z.boolean() }).strict(),
  ]).parse(req.body);
  const creatorId = actor(req);
  const db = await getPrisma();
  const result = 'postId' in input
    ? await db.post.updateMany({ where: { creatorId, id: input.postId, ...physical }, data: { showOnPage: input.showOnPage } })
    : await db.release.updateMany({ where: { creatorId, id: input.releaseId, published: true,
      ...('trackId' in input ? { tracks: { some: { id: input.trackId, removedAt: null, mediaAsset: {
        creatorId, privateProof: false, processingStatus: 'ready',
      } } } } : {}) }, data: 'trackId' in input ? { featuredTrackId: input.trackId } : { showOnPage: input.showOnPage } });
  if (!result.count) throw new NotFoundError();
  res.json({ saved: true });
});

artistPageRouter.get('/artist-page/songs', ...creator, async (req, res) => {
  const db = await getPrisma();
  const [followerCount, releases] = await Promise.all([
    db.follow.count({ where: { creatorId: actor(req) } }),
    db.release.findMany({
      where: { creatorId: actor(req), published: true }, orderBy: { publishedAt: 'desc' },
      select: { id: true, title: true, mediaAssetId: true, purchases: { select: { collectorId: true, songKey: true } }, _count: { select: { likedSongs: true, purchases: true, downloads: true } },
        tracks: { where: { removedAt: null }, orderBy: { trackNumber: 'asc' }, select: { id: true, title: true,
          gifts: { where: { claimedById: { not: null } }, select: { claimedById: true } }, _count: { select: { saves: true, downloads: true } } } } },
    }),
  ]);
  res.json({ followerCount, songs: releases.flatMap(row => row.tracks.length ? row.tracks.map(track => ({
    id: track.id, title: track.title, release: row.title, saves: track._count.saves,
    collects: new Set([...row.purchases.filter(p => !p.songKey || p.songKey === track.id).map(p => p.collectorId), ...track.gifts.map(g => g.claimedById)]).size, downloads: track._count.downloads,
  })) : row.mediaAssetId ? [{ id: row.id, title: row.title, release: '', saves: row._count.likedSongs,
    collects: row._count.purchases, downloads: row._count.downloads }] : []) });
});

const songId = { releaseId: id, trackId: id.optional() };
const editSong = z.object({ ...songId, title: text(160), city: text(100), genre: text(80) }).strict();
const removeSong = z.object({ ...songId, confirmation: z.literal('delete song') }).strict();

artistPageRouter.route('/artist-page/song').all(...creator).patch(updateSong).delete(updateSong);

async function updateSong(req: Request, res: Response) {
  const input = req.method === 'DELETE' ? removeSong.parse(req.body) : editSong.parse(req.body);
  const { releaseId, trackId } = input;
  const creatorId = actor(req);
  await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM releases WHERE id = ${releaseId} FOR UPDATE`;
    const release = await tx.release.findFirst({ where: { id: releaseId, creatorId, published: true },
      include: { tracks: { where: { removedAt: null }, orderBy: { trackNumber: 'asc' }, select: { id: true } } } });
    if (!release || (trackId ? !release.tracks.some(t => t.id === trackId) : !release.mediaAssetId || release.tracks.length)) {
      throw new NotFoundError('Song unavailable');
    }
    if ('title' in input) {
      const data = { title: input.title, city: input.city, genreTags: [input.genre] };
      if (trackId) await tx.track.update({ where: { id: trackId }, data });
      else await tx.release.update({ where: { id: releaseId }, data: { ...data, sceneSlug: null } });
      return;
    }
    // Withdraw from distribution without destroying past buyers' licenses or accounting.
    const removedAt = new Date();
    if (trackId) await tx.track.update({ where: { id: trackId }, data: { removedAt } });
    const remaining = release.tracks.find(t => t.id !== trackId);
    if (!remaining || release.featuredTrackId === trackId) {
      await tx.release.update({ where: { id: releaseId }, data: remaining ? { featuredTrackId: remaining.id } :
        { published: false, showOnPage: false, featuredTrackId: null, removedAt } });
    }
    await tx.likedSong.deleteMany({ where: { releaseId, trackId: trackId ?? null } });
    await tx.songGift.deleteMany({ where: { releaseId, trackId: trackId ?? null, claimedById: null } });
  });
  res.json({ saved: true });
}

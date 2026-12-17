import { Router } from 'express';
import { previewUrl } from '../../lib/storage/preview.js';
import { createPlaybackToken, newSessionId } from '../../lib/playback-token.js';
import { uploadLocalAudio } from './local-audio.js';
import { PREVIEW_MS, SONG_PRICE_CENTS, validMediaLink, type ProviderKey } from '@mintmusic/shared';
import type {
  UploadIntentResponse,
} from '@mintmusic/shared';
import { getPrisma } from '../../lib/prisma.js';
import {
  createPresignedUpload,
  mimeToFormat,
} from '../../lib/storage/s3.js';
import { z } from 'zod';
import { env, isStorageConfigured } from '../../config/env.js';
import { enqueueJob } from '../../workers/queue.js';
import { actor, https, id, requireAlphaIfSandbox, slug, text, verified } from '../../middleware/alpha.js';
import { attest, rightsSchema, standardAlphaSong } from '../../services/rights.js';
import { serializable, sandboxOnly } from '../../services/ledger.js';
import { asyncHandler, ensureDatabase } from '../../middleware/async-handler.js';
import type { AuthedRequest } from '../../middleware/internal-auth.js';
import { requireInternalUser } from '../../middleware/internal-auth.js';
import { requireApprovedCreator } from '../../middleware/require-creator.js';
import { AppError, NotFoundError, ServiceUnavailableError } from '../../lib/errors.js';
import { routeParam } from '../../lib/route-param.js';

export const mediaRouter = Router();

mediaRouter.use(requireInternalUser, ensureDatabase, requireAlphaIfSandbox, requireApprovedCreator);
mediaRouter.put('/local-audio', uploadLocalAudio);

/** POST /v1/media/upload-intent — presigned URL for mp3/wav/mp4 */
mediaRouter.post(
  '/upload-intent',
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = z.object({ filename: text(255), mimeType: z.enum(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'video/mp4', 'audio/mp4']),
      byteSize: z.number().int().positive().max(env.MEDIA_MAX_BYTES) }).strict().parse(req.body);
    const format = mimeToFormat(body.mimeType);
    if (!format) {
      res.status(400).json({ error: 'Unsupported format. Use mp3, wav, or mp4.' });
      return;
    }

    const presigned = await createPresignedUpload(
      req.userId!,
      body.filename,
      body.mimeType,
      body.byteSize
    );

    const db = await getPrisma();
    const asset = await db.mediaAsset.create({
      data: {
        creatorId: req.userId!,
        filename: body.filename,
        mimeType: body.mimeType,
        format,
        byteSize: BigInt(body.byteSize),
        storageKey: presigned.storageKey,
        processingStatus: 'pending',
      },
    });

    const response: UploadIntentResponse = {
      mediaAssetId: asset.id,
      uploadUrl: presigned.uploadUrl,
      storageKey: presigned.storageKey,
      expiresInSeconds: presigned.expiresInSeconds,
    };
    res.status(201).json(response);
  })
);

/** POST /v1/media/:id/complete — mark upload done, queue transcode */
mediaRouter.post(
  '/:id/complete',
  asyncHandler(async (req: AuthedRequest, res) => {
    const db = await getPrisma();
    const assetId = routeParam(req.params.id);
    const asset = await db.mediaAsset.findFirst({
      where: { id: assetId, creatorId: req.userId! },
    });
    if (!asset) throw new NotFoundError('Media asset not found');

    if (!env.REDIS_URL || !isStorageConfigured() || asset.isDemo) throw new ServiceUnavailableError('Upload processing unavailable');
    if (asset.processingStatus === 'failed') await db.mediaAsset.update({ where: { id: assetId }, data: { processingStatus: 'pending' } });
    if (asset.processingStatus === 'pending' || asset.processingStatus === 'failed') {
      await enqueueJob('transcode', { mediaAssetId: assetId });
      res.status(202).json({ mediaAssetId: assetId, status: 'pending' });
    } else res.json({ mediaAssetId: assetId, status: asset.processingStatus });
  })
);

mediaRouter.get('/:id/status', async (req, res) => {
  const media = await (await getPrisma()).mediaAsset.findFirst({ where: { id: id.parse(req.params.id), creatorId: actor(req) },
    select: { processingStatus: true, previewStartMs: true, durationMs: true } });
  if (!media) throw new NotFoundError();
  res.json(media);
});

mediaRouter.get('/:id/preview', async (req, res) => {
  const asset = await (await getPrisma()).mediaAsset.findFirst({
    where: { id: id.parse(req.params.id), creatorId: actor(req), processingStatus: 'ready', privateProof: false },
    select: { id: true },
  });
  if (!asset) throw new NotFoundError();
  const { token } = createPlaybackToken(actor(req), 'artist-preview', newSessionId(), { kind: 'preview', mediaAssetId: asset.id });
  res.set('Cache-Control', 'private, no-store').json({ url: previewUrl(asset.id, token) });
});

mediaRouter.put('/:id/preview', async (req, res) => {
  const { startMs } = z.object({ startMs: z.number().int().nonnegative() }).strict().parse(req.body);
  const db = await getPrisma();
  const asset = await db.mediaAsset.findFirst({ where: { id: id.parse(req.params.id), creatorId: actor(req), privateProof: false, processingStatus: 'ready' } });
  if (!asset) throw new NotFoundError();
  if (!asset.durationMs || startMs + PREVIEW_MS > asset.durationMs) {
    throw new AppError('Choose a start with 20 seconds remaining.', 400, 'INVALID_PREVIEW_RANGE');
  }
  await db.mediaAsset.update({ where: { id: asset.id }, data: { previewStartMs: startMs } });
  res.json({ startMs, durationMs: PREVIEW_MS });
});

export const catalogRouter = Router();
const providerLink = (key: ProviderKey) => z.string().trim().refine(value => validMediaLink(key, value)).optional();
catalogRouter.use(requireInternalUser, ensureDatabase, requireAlphaIfSandbox, requireApprovedCreator);
const discovery = {
  city: text(100).optional(),
  tempoBpm: z.number().int().min(30).max(300).optional(), moodTags: z.array(slug).max(15).optional(),
  streamPolicy: z.enum(['owned','public_full','preview_only']).optional(), sceneSlug: slug.optional(),
};
catalogRouter.post('/releases', async (req, res) => {
  const { tracks, featuredTrackNumber, ...body } = z.object({ ...discovery, title: text(160), description: text(4000).optional(), genreTags: z.array(text(80)).max(20).optional(),
    type: z.enum(['single','ep','album','music_video','visualizer']), coverUrl: https.optional(), currency: z.literal('usd').optional(),
    featuredTrackNumber: z.number().int().positive().optional(),
    youtubeUrl: providerLink('youtubeUrl'), spotifyUrl: providerLink('spotifyUrl'),
    soundcloudUrl: providerLink('soundcloudUrl'), appleMusicUrl: providerLink('appleMusicUrl'),
    offerType: z.enum(['standard','micro_drop']).default('standard'), priceCents: z.number().int().min(0).max(1000000), mediaAssetId: id.optional(),
    tracks: z.array(z.object({ title: text(160), mediaAssetId: id, trackNumber: z.number().int().positive(), durationMs: z.number().int().positive().optional() }).strict()).min(1).max(100).optional(),
  }).strict().parse(req.body);
  const creatorId = actor(req);
  const multi = body.type === 'album' || body.type === 'ep';
  if ((multi || body.type === 'single') && body.offerType === 'standard') body.priceCents = SONG_PRICE_CENTS;
  if (multi ? !tracks || body.mediaAssetId : !body.mediaAssetId || tracks || featuredTrackNumber) {
    throw new AppError('Invalid track selection', 400, 'VALIDATION_ERROR');
  }
  if (tracks) {
    tracks.sort((first, second) => first.trackNumber - second.trackNumber);
    if (tracks.some((track, index) => track.trackNumber !== index + 1) ||
        new Set(tracks.map(track => track.mediaAssetId)).size !== tracks.length ||
        (featuredTrackNumber && featuredTrackNumber > tracks.length)) {
      throw new AppError('Use distinct recordings and consecutive track numbers starting at 1.', 400, 'VALIDATION_ERROR');
    }
  }
  if (body.offerType === 'micro_drop') {
    sandboxOnly();
    if (body.priceCents !== 25 || body.streamPolicy && body.streamPolicy !== 'owned' || tracks) throw new AppError('Invalid drop', 400, 'VALIDATION_ERROR');
  }
  const release = await serializable(async tx => {
    const ids = tracks?.map(track => track.mediaAssetId) ?? [body.mediaAssetId!];
    const assets = await tx.mediaAsset.findMany({ where: { id: { in: ids }, creatorId, privateProof: false, processingStatus: 'ready',
      releases: { none: body.offerType === 'micro_drop' ? {} : { offerType: 'micro_drop' } }, ...(body.offerType === 'micro_drop' ? { tracks: { none: {} } } : {}) } });
    if (assets.length !== ids.length) throw new AppError('Unavailable media asset', 400, 'VALIDATION_ERROR');
    if (body.sceneSlug && !await tx.scene.findUnique({ where: { slug: body.sceneSlug } })) throw new NotFoundError('Scene not found');
    const created = await tx.release.create({
      data: { ...body, creatorId, tracks: tracks ? { create: tracks.map(track => ({
        ...track, city: body.city, genreTags: body.genreTags, durationMs: assets.find(asset => asset.id === track.mediaAssetId)?.durationMs,
      })) } : undefined },
      include: { tracks: { orderBy: { trackNumber: 'asc' } } },
    });
    if (!featuredTrackNumber) return created;
    const featuredTrackId = created.tracks[featuredTrackNumber - 1].id;
    await tx.release.update({ where: { id: created.id }, data: { featuredTrackId } });
    return { ...created, featuredTrackId };
  });
  res.status(201).json({ release });
});
catalogRouter.put('/releases/:id/rights', async (req, res) => {
  const input = rightsSchema.parse(req.body);
  res.json(await serializable(tx => attest(tx, actor(req), id.parse(req.params.id), input)));
});
catalogRouter.patch('/releases/:id/discovery', async (req, res) => {
  const input = z.object({ ...discovery, featuredTrackId: id.optional(), syncEnabled: z.boolean().optional(), syncTiers: z.array(z.enum(['creator','commercial'])).max(2).optional() }).strict().parse(req.body);
  const db = await getPrisma();
  const release = await db.release.findFirst({ where: { id: id.parse(req.params.id), creatorId: actor(req) }, include: { tracks: true } });
  if (!release) throw new NotFoundError();
  if (input.featuredTrackId && !release.tracks.some(track => !track.removedAt && track.id === input.featuredTrackId)) throw new NotFoundError('Unknown track');
  if (input.sceneSlug && !await db.scene.findUnique({ where: { slug: input.sceneSlug } })) throw new NotFoundError('Unknown scene');
  if (input.streamPolicy === 'public_full' && !release.rightsAttestedAt) throw new AppError('Attestation required', 403, 'RIGHTS_REQUIRED');
  if (release.offerType === 'micro_drop' && input.streamPolicy && input.streamPolicy !== 'owned') throw new AppError('Paid media', 403, 'FORBIDDEN');
  if (input.syncEnabled ?? release.syncEnabled) {
    await verified(db, actor(req));
    if (!release.rightsAttestedAt || !(input.syncTiers ?? release.syncTiers).length) throw new AppError('Attestation and tiers required', 403, 'RIGHTS_REQUIRED');
  }
  res.json({ release: await db.release.update({ where: { id: release.id }, data: input }) });
});
catalogRouter.patch('/releases/:id/publish', async (req, res) => {
  const db = await getPrisma();
  const release = await db.release.findFirst({ where: { id: id.parse(req.params.id), creatorId: actor(req), removedAt: null } });
  if (!release) throw new NotFoundError();
  if (!release.rightsAttestedAt) throw new AppError('Attestation required', 403, 'RIGHTS_REQUIRED');
  if ((release.priceCents > 0 && !standardAlphaSong(release)) || release.syncEnabled) await verified(db, actor(req));
  await db.release.updateMany({ where: { id: release.id, published: false }, data: { published: true, publishedAt: new Date() } });
  res.json({ published: true });
});

/** GET /v1/catalog/releases/mine */
catalogRouter.get(
  '/releases/mine',
  asyncHandler(async (req: AuthedRequest, res) => {
    const db = await getPrisma();
    const releases = await db.release.findMany({
      where: { creatorId: req.userId!, removedAt: null },
      orderBy: { createdAt: 'desc' },
      include: { tracks: { where: { removedAt: null }, include: { mediaAsset: { select: { id: true, processingStatus: true, drmStatus: true, previewStartMs: true } } } } },
    });
    res.json({ releases });
  })
);

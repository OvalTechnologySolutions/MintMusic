import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { PREVIEW_MS, type PlaybackTokenResponse } from '@mintmusic/shared';
import { env, isDrmConfigured } from '../../config/env.js';
import { buildDrmPlaybackUrls } from '../../lib/drm/playback.js';
import { AppError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { createPlaybackToken, hashToken, newSessionId } from '../../lib/playback-token.js';
import { ownsSong, songAccess } from '../../services/ownership.js';
import { getPrisma } from '../../lib/prisma.js';
import { previewUrl } from '../../lib/storage/preview.js';
import { demoUrl } from '../../lib/storage/demo.js';
import { presignRead } from '../../lib/storage/s3.js';
import { actor, id, member, slug, text } from '../../middleware/alpha.js';
import { hash, serializable } from '../../services/ledger.js';

export const playbackRouter = Router();
const invalid = () => new AppError('Invalid playback session', 422, 'INVALID_PLAYBACK_SESSION');
const request = z.object({ releaseId: id, trackId: id.nullish(), kind: z.enum(['preview', 'full']).default('full'),
  deviceHint: text(120).optional(), parentPreviewSessionId: id.optional(), drmSystem: z.enum(['widevine','fairplay']).optional() }).strict();

export const startPlayback: RequestHandler = async (req, res) => {
  const input = request.parse(req.body);
  const userId = actor(req);
  const db = await getPrisma();
  const { releaseId, kind } = input;
  const release = await db.release.findUnique({ where: { id: releaseId }, include: {
    ...songAccess(userId), mediaAsset: true, tracks: { include: { mediaAsset: true } },
  } });
  if (env.ALPHA_SANDBOX_MODE && env.ALPHA_INVITE_REQUIRED && !res.locals.alphaAccess?.collector &&
      !(res.locals.alphaAccess?.artist && release?.creatorId === userId)) {
    throw new ForbiddenError('Mint Collector or Mint Creator required.');
  }
  const owned = release && ownsSong(release, input.trackId);
  if (!release || (!release.published && !owned)) throw new NotFoundError();
  if (kind === 'full' && !owned && release.creatorId !== userId) throw new ForbiddenError('Purchase required');
  const trackId = input.trackId ?? (kind === 'preview' ? release.featuredTrackId ?? undefined : undefined);
  if (kind === 'preview' && (!release.published || !release.rightsAttestedAt)) throw new NotFoundError();
  const asset = trackId ? release.tracks.find(track => track.id === trackId && (!track.removedAt || (kind === 'full' && owned)))?.mediaAsset : release.mediaAsset;
  if (!asset || asset.privateProof || asset.processingStatus !== 'ready' || asset.creatorId !== release.creatorId) throw new NotFoundError('Media unavailable');
  if (kind === 'preview' && !asset.durationMs) throw new NotFoundError('Preview unavailable');
  const sessionId = newSessionId();
  const drmSystem = input.drmSystem ?? 'widevine';
  const { token, expiresAt } = createPlaybackToken(userId, releaseId, sessionId, { trackId, kind, mediaAssetId: asset.id, drmSystem });
  const response: PlaybackTokenResponse = { sessionId, recordingId: asset.id, previewStartMs: asset.previewStartMs, streamUrl: '', expiresAt: expiresAt.toISOString(), mimeType: asset.mimeType };
  if (kind === 'preview') {
    response.streamUrl = previewUrl(asset.id, token);
    response.mimeType = 'audio/wav';
  } else if (asset.isDemo) {
    response.streamUrl = demoUrl(asset.id, kind, token);
  } else if (isDrmConfigured() && env.DRM_PROVIDER !== 'mock' && asset.drmStatus === 'ready' && env.S3_PUBLIC_URL) {
    const drm = buildDrmPlaybackUrls(asset, asset.id, token, drmSystem);
    response.streamUrl = drm.manifestUrl;
    response.mimeType = drm.mimeType;
    response.drm = { system: drmSystem, manifestUrl: drm.manifestUrl, contentId: drm.contentId, licenseUrl: drm.licenseUrl, fairplayCertificateUrl: drm.fairplayCertificateUrl };
  } else if (env.NODE_ENV !== 'production' || release.streamPolicy === 'public_full' || (env.ALPHA_SANDBOX_MODE && owned)) {
    response.streamUrl = await presignRead(asset.streamKey ?? asset.storageKey, env.PLAYBACK_TOKEN_TTL_SECONDS);
  } else throw new AppError('Protected playback unavailable', 503, 'PLAYBACK_UNAVAILABLE');
  await serializable(async tx => {
    // Serialize starts without blocking the user foreign-key check from a
    // final progress event that already holds the previous session lock.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
    const now = new Date();
    if (input.parentPreviewSessionId) {
      const parent = await tx.playbackSession.findFirst({ where: { id: input.parentPreviewSessionId, userId, kind: 'preview', releaseId, trackId: trackId ?? null, expiresAt: { gt: now } } });
      if (kind !== 'full' || !parent) throw invalid();
    }
    if (kind === 'full') await tx.playbackSession.updateMany({ where: { userId, kind, closedAt: null }, data: { closedAt: now } });
    await tx.playbackSession.create({ data: { id: sessionId, userId, releaseId, trackId, mediaAssetId: asset.id, kind, drmSystem, tokenHash: hashToken(token), expiresAt,
      durationMs: kind === 'preview' ? Math.min(PREVIEW_MS, asset.durationMs!) : asset.durationMs, parentPreviewSessionId: input.parentPreviewSessionId, deviceHash: input.deviceHint ? hash(input.deviceHint) : undefined } });
  });
  res.json(response);
};
playbackRouter.post('/playback/sessions', ...member, startPlayback);

const milliseconds = z.number().int().min(0).max(86400000);
const source = z.enum(['collection','discovery','radio','feed']);
const common = { source, releaseId: id, deviceType: text(50).optional(), city: text(100).optional(), countryCode: z.string().regex(/^[A-Z]{2}$/).optional(), sceneSlug: slug.optional() };
const legacy = z.object({ ...common, listenedMs: milliseconds }).strict();
const progress = z.object({ ...common, source: source.default('discovery'), releaseId: id.optional(), sessionId: id, eventId: z.string().uuid(),
  kind: z.enum(['preview','full']).optional(), eventType: z.enum(['start','progress','complete','expand','skip']).default('progress'),
  cumulativeMs: milliseconds.optional(), listenedMs: milliseconds.optional() }).strict().refine(body => (body.cumulativeMs === undefined) !== (body.listenedMs === undefined));

export const recordPlay: RequestHandler = async (req, res) => {
  const userId = actor(req);
  if (!req.body?.sessionId) {
    const input = legacy.parse(req.body);
    const db = await getPrisma();
    if (!await db.release.findFirst({ where: { id: input.releaseId, published: true } })) throw new NotFoundError();
    await db.playEvent.create({ data: { ...input, userId, exclusionReason: 'legacy' } });
    res.status(201).json({ recorded: true, acceptedMs: 0, payoutEligible: false });
    return;
  }
  const input = progress.parse(req.body);
  const { sessionId, eventId, eventType, city, countryCode, sceneSlug, deviceType } = input;
  const outcome = await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM playback_sessions WHERE id = ${sessionId} AND user_id = ${userId} FOR UPDATE`;
    const session = await tx.playbackSession.findFirst({ where: { id: sessionId, userId } });
    if (!session || (input.releaseId && input.releaseId !== session.releaseId) || (input.kind && input.kind !== session.kind)) throw invalid();
    const prior = await tx.playEvent.findUnique({ where: { userId_eventId: { userId, eventId } } });
    if (prior) {
      if (prior.sessionId !== sessionId) throw invalid();
      return { recorded: false, acceptedMs: 0, payoutEligible: false };
    }
    const now = new Date();
    if (now >= session.expiresAt) throw invalid();
    const requested = input.cumulativeMs ?? input.listenedMs!;
    // A rapid skip can close the session before its first progress request arrives.
    // Keep this one late start in history without reopening playback or paying for it.
    if (session.closedAt && (eventType !== 'start' || session.kind !== 'full' || session.lastReportedMs > 0 ||
      requested === 0 || now.getTime() - session.closedAt.getTime() > 15000)) throw invalid();
    const elapsed = (session.closedAt ?? now).getTime() - (session.lastReportedAt ?? session.createdAt).getTime();
    const acceptedMs = Math.max(0, Math.min(requested - session.lastReportedMs, elapsed, (session.durationMs ?? 0) - session.lastReportedMs));
    const release = await tx.release.findUniqueOrThrow({ where: { id: session.releaseId }, include: {
      creator: { select: { creatorStatus: true, verifications: { where: { status: 'approved' }, select: { id: true } } } },
      splits: { select: { beneficiaryId: true } },
    } });
    let exclusionReason: string | null = null;
    if (session.closedAt) exclusionReason = 'late_start';
    else if (session.kind !== 'full') exclusionReason = 'preview';
    else if (!acceptedMs) exclusionReason = 'no_progress';
    else if (release.creatorId === userId || release.splits.some(split => split.beneficiaryId === userId)) exclusionReason = 'self';
    else if (!release.rightsAttestedAt || release.creator.creatorStatus !== 'approved' || !release.creator.verifications.length) exclusionReason = 'unverified';
    else {
      const day = new Date(now);
      day.setUTCHours(0, 0, 0, 0);
      const sessions = await tx.playEvent.groupBy({ by: ['sessionId'], where: { userId, releaseId: session.releaseId, eligibleMs: { gt: 0 },
        session: { trackId: session.trackId }, createdAt: { gte: day } } });
      if (sessions.length >= 20 && !sessions.some(row => row.sessionId === sessionId)) exclusionReason = 'velocity';
    }
    const base = { userId, sessionId, kind: session.kind, releaseId: session.releaseId, eventType, source: input.source, city, countryCode, sceneSlug, deviceType, exclusionReason };
    const start = new Date(now.getTime() - acceptedMs);
    const boundary = acceptedMs && !exclusionReason ? await tx.monthlyPayoutPool.findFirst({ where: {
      subscription: { userId }, periodEnd: { gt: start, lte: now },
    }, select: { periodEnd: true } }) : null;
    const before = boundary ? boundary.periodEnd.getTime() - start.getTime() : 0;
    if (boundary) await tx.playEvent.create({ data: { ...base, eventId: `${eventId}:prior`, listenedMs: before, eligibleMs: before, createdAt: new Date(boundary.periodEnd.getTime() - 1) } });
    await tx.playEvent.create({ data: { ...base, eventId, listenedMs: acceptedMs - before, eligibleMs: exclusionReason ? 0 : acceptedMs - before, createdAt: now } });
    const lastReportedMs = session.lastReportedMs + acceptedMs;
    await tx.playbackSession.update({ where: { id: sessionId }, data: { lastReportedMs, lastReportedAt: now,
      closedAt: session.closedAt ?? (['complete','skip'].includes(eventType) || lastReportedMs === session.durationMs ? now : undefined) } });
    return { recorded: true, acceptedMs, payoutEligible: !exclusionReason };
  });
  res.status(outcome.recorded ? 201 : 200).json(outcome);
};

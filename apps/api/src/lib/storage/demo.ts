import { Router, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ForbiddenError, NotFoundError } from '../errors.js';
import { getPrisma } from '../prisma.js';
import { hashToken, verifyPlaybackToken } from '../playback-token.js';
import { ensureDatabase } from '../../middleware/async-handler.js';
import { hash, sandboxOnly } from '../../services/ledger.js';

export function demoUrl(assetId: string, kind: string, token: string) {
  sandboxOnly();
  return new URL(`/v1/demo/media/${encodeURIComponent(assetId)}/${kind}?token=${token}`, env.PUBLIC_API_URL).toString();
}

export function wavBuffer(rate: number, channels: number, durationMs: number) {
  const bytes = durationMs * (rate / 1000) * channels * 2;
  const audio = Buffer.alloc(44 + bytes);
  audio.write('RIFF');
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(channels, 22);
  audio.writeUInt32LE(rate, 24);
  audio.writeUInt32LE(rate * channels * 2, 28);
  audio.writeUInt16LE(channels * 2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(bytes, 40);
  return audio;
}

export function demoWav(assetId: string, offsetMs: number, durationMs: number) {
  const rate = 16000;
  const samples = durationMs * 16;
  const audio = wavBuffer(rate, 1, durationMs);
  const root = 130 + parseInt(hash(assetId).slice(0, 2), 16) / 2;
  const notes = [1, 1.25, 1.5, 2, 1.875, 1.5, 1.25, 1.125];
  for (let index = 0; index < samples; index++) {
    const time = (index + offsetMs * 16) / rate;
    const beat = time * 2.5;
    const phase = 2 * Math.PI * time * root;
    const envelope = Math.sin(Math.PI * (beat % 1));
    audio.writeInt16LE(envelope * (6000 * Math.sin(phase * notes[Math.floor(beat) % notes.length]) + 2000 * Math.sin(phase / 2)), 44 + 2 * index);
  }
  return audio;
}

export const demoRouter = Router();
export const localAudioDirectory = fileURLToPath(new URL('../../../data/local-audio/', import.meta.url));
demoRouter.get('/demo/media/:id/:kind', ensureDatabase, async (req, res) => {
  sandboxOnly();
  const token = z.string().max(4096).parse(req.query.token);
  const claims = verifyPlaybackToken(token);
  if (!claims || claims.mediaAssetId !== req.params.id || claims.kind !== req.params.kind) throw new ForbiddenError();
  const db = await getPrisma();
  const asset = await db.mediaAsset.findFirst({ where: { id: req.params.id, isDemo: true, privateProof: false, processingStatus: 'ready' } });
  if (!asset?.durationMs) throw new NotFoundError();
  if (claims.kind !== 'full') throw new ForbiddenError();
  if (claims.sub === 'gift') {
    if (!await db.songGift.findFirst({ where: { id: claims.sessionId, releaseId: claims.releaseId,
      release: { published: true }, claimedById: null, expiresAt: { gt: new Date() } } })) throw new ForbiddenError();
  } else if (!await db.playbackSession.findFirst({ where: { id: claims.sessionId, userId: claims.sub, mediaAssetId: asset.id,
    tokenHash: hashToken(token), kind: 'full', expiresAt: { gt: new Date() }, ...(env.ALPHA_INVITE_REQUIRED ? { user: { invite: { revokedAt: null, expiresAt: { gt: new Date() } } } } : {}) } })) throw new ForbiddenError();
  if (asset.storageKey.startsWith('local-audio/')) {
    const key = asset.storageKey;
    if (!key || !/^local-audio\/[a-f0-9-]+\/full\.mp3$/.test(key)) throw new NotFoundError();
    res.set('Cache-Control', 'private, no-store').type('audio/mpeg').sendFile(key.slice('local-audio/'.length), { root: localAudioDirectory });
    return;
  }
  if (asset.durationMs > 120000) throw new NotFoundError();
  sendWav(req, res, demoWav(asset.id, 0, asset.durationMs));
});

export function sendWav(req: Request, res: Response, audio: Buffer) {
  const length = audio.length;
  let start = 0;
  let end = length - 1;
  res.set({ 'Accept-Ranges': 'bytes', 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' });
  if (req.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range) {
      start = range[1] ? Number(range[1]) : Math.max(0, length - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    }
    if (!range || start > end) {
      res.status(416).set('Content-Range', `bytes */${length}`).end();
      return;
    }
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${length}`);
  }
  res.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') res.end();
  else res.end(audio.subarray(start, end + 1));
}

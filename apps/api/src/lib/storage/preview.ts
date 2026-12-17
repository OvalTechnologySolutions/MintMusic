import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { RequestHandler } from 'express';
import { PREVIEW_MS } from '@mintmusic/shared';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ForbiddenError, NotFoundError, ServiceUnavailableError } from '../errors.js';
import { verifyPlaybackToken } from '../playback-token.js';
import { getPrisma } from '../prisma.js';
import { sandboxOnly } from '../../services/ledger.js';
import { demoWav, localAudioDirectory, sendWav, wavBuffer } from './demo.js';
import { presignRead } from './s3.js';

export function previewUrl(assetId: string, token: string) {
  return new URL(`/v1/previews/${encodeURIComponent(assetId)}/audio?token=${token}`, env.PUBLIC_API_URL).toString();
}

const run = promisify(execFile);
let decoding = 0;

// Decode only the selected interval. The signed master URL never leaves the API.
// PCM gives the browser exact boundaries and a seekable range without encoder padding.
export async function readWindow(source: string, startMs: number, lengthMs: number, local: boolean) {
  if (decoding >= 4) throw new ServiceUnavailableError('Preview busy. Try again.');
  decoding++;
  try {
    const { stdout } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', local ? 'file' : 'https,tls,tcp',
      '-format_whitelist', 'mp3,wav,mov', '-ss', String(startMs / 1000), '-i', source, '-t', String(lengthMs / 1000),
      '-map', '0:a:0', '-ar', '48000', '-ac', '2', '-f', 's16le', 'pipe:1'],
    { encoding: 'buffer', timeout: 30000, maxBuffer: 4_000_000 });
    if (!stdout.length) throw new Error();
    const audio = wavBuffer(48000, 2, lengthMs);
    stdout.copy(audio, 44);
    return audio;
  } catch {
    throw new ServiceUnavailableError('Preview unavailable.');
  } finally {
    decoding--;
  }
}

export const servePreview: RequestHandler = async (req, res) => {
  const claims = verifyPlaybackToken(z.string().max(4096).parse(req.query.token));
  if (!claims || claims.kind !== 'preview' || claims.mediaAssetId !== req.params.id) throw new ForbiddenError();
  const asset = await (await getPrisma()).mediaAsset.findFirst({
    where: { id: claims.mediaAssetId, privateProof: false, processingStatus: 'ready' },
  });
  if (!asset?.durationMs) throw new NotFoundError();
  const length = Math.min(PREVIEW_MS, asset.durationMs);
  const start = asset.previewStartMs;
  if (asset.isDemo) {
    sandboxOnly();
    if (asset.storageKey.startsWith('demo/')) return sendWav(req, res, demoWav(asset.id, start, length));
    const key = /^local-audio\/([a-f0-9-]+)\/full\.mp3$/.exec(asset.storageKey)?.[1];
    if (!key || env.NODE_ENV === 'production') throw new NotFoundError();
    return sendWav(req, res, await readWindow(join(localAudioDirectory, key, 'full.mp3'), start, length, true));
  }
  const source = await presignRead(asset.storageKey, 60);
  sendWav(req, res, await readWindow(source, start, length, false));
};

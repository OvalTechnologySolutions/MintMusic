import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { getPrisma } from '../lib/prisma.js';
import { localAudioDirectory } from '../lib/storage/demo.js';
import { storageClient } from '../lib/storage/s3.js';
import { sandboxOnly } from '../services/ledger.js';

const run = promisify(execFile);
async function duration(path: string) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', path], { timeout: 30000 });
  const info = JSON.parse(stdout);
  const durationMs = Math.round(Number(info.format?.duration) * 1000);
  if (info.streams?.[0]?.codec_type !== 'audio' || !Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 86400000) throw new Error('Invalid audio');
  return durationMs;
}

export async function processMedia({ mediaAssetId, hookRevision }: { mediaAssetId: string; hookRevision?: number }) {
  const db = await getPrisma();
  const hook = hookRevision !== undefined;
  const where = { id: mediaAssetId, hookRevision };
  const claim = await db.mediaAsset.updateMany({ where: { ...where, ...(hook ? { hookStatus: 'pending', privateProof: false } : { processingStatus: 'pending' }) },
    data: hook ? { hookStatus: 'processing' } : { processingStatus: 'processing' } });
  if (!claim.count) return;
  const directory = await mkdtemp(join(tmpdir(), 'mintmusic-'));
  try {
    const asset = await db.mediaAsset.findFirst({ where });
    if (!asset) return;
    if (asset.isDemo) {
      sandboxOnly();
      if (!hook || !asset.durationMs) throw new Error('Invalid fixture');
      let hookStorageKey = `demo/${asset.id}/${hookRevision}.wav`;
      if (asset.storageKey.startsWith('local-audio/')) {
        const key = /^local-audio\/([a-f0-9-]+)\/full\.mp3$/.exec(asset.storageKey)?.[1];
        if (!key || asset.hookStartMs === null || env.NODE_ENV === 'production') throw new Error('Invalid recording');
        const file = `hook-${hookRevision}.mp3`;
        const folder = join(localAudioDirectory, key);
        await run('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3',
          '-i', join(folder, 'full.mp3'), '-ss', String(asset.hookStartMs / 1000), '-t', '15', '-map', '0:a:0',
          '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '192k', join(folder, file)], { timeout: 90000 });
        hookStorageKey = `local-audio/${key}/${file}`;
      }
      await db.mediaAsset.updateMany({ where, data: { hookStatus: 'ready', hookStorageKey } });
      return;
    }
    const client = await storageClient();
    const file = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }));
    if (!file.Body || file.ContentLength !== Number(asset.byteSize) || file.ContentType !== asset.mimeType) throw new Error('Upload mismatch');
    const path = join(directory, 'source');
    await pipeline(file.Body as NodeJS.ReadableStream, createWriteStream(path));
    const durationMs = await duration(path);
    if (!hook) {
      const storageKey = `masters/${asset.creatorId}/${asset.id}.${asset.format}`;
      await client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey, ContentType: asset.mimeType, ContentLength: file.ContentLength, Body: createReadStream(path) }));
      const saved = await db.mediaAsset.updateMany({ where, data: { storageKey, durationMs, processingStatus: 'ready' } });
      if (saved.count && asset.storageKey.startsWith('uploads/')) {
        await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }))
          .catch(() => console.warn('Temporary upload cleanup failed', asset.id));
      }
      return;
    }
    if (asset.hookStartMs === null || asset.hookStartMs + 15000 > durationMs) throw new Error('Bad hook offsets');
    const output = join(directory, 'hook.m4a');
    await run('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov', '-ss', String(asset.hookStartMs / 1000), '-i', path, '-t', '15', '-vn', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output], { timeout: 90000 });
    if (Math.abs(await duration(output) - 15000) > 50) throw new Error('Invalid segment duration');
    const hookStorageKey = `hooks/${asset.id}/${hookRevision}.m4a`;
    await client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: hookStorageKey, ContentType: 'audio/mp4', Body: await readFile(output) }));
    await db.mediaAsset.updateMany({ where, data: { hookStorageKey, hookStatus: 'ready' } });
  } catch (error) {
    await db.mediaAsset.updateMany({ where, data: hook ? { hookStatus: 'failed', hookError: 'Extraction failed' } : { processingStatus: 'failed' } });
    throw error;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

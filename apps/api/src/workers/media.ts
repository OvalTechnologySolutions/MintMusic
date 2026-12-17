import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { getPrisma } from '../lib/prisma.js';
import { storageClient } from '../lib/storage/s3.js';

const run = promisify(execFile);
async function duration(path: string) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,mov', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', path], { timeout: 30000 });
  const info = JSON.parse(stdout);
  const durationMs = Math.round(Number(info.format?.duration) * 1000);
  if (info.streams?.[0]?.codec_type !== 'audio' || !Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 86400000) throw new Error('Invalid audio');
  return durationMs;
}

export async function processMedia({ mediaAssetId }: { mediaAssetId: string }) {
  const db = await getPrisma();
  const where = { id: mediaAssetId, isDemo: false };
  const claim = await db.mediaAsset.updateMany({ where: { ...where, processingStatus: 'pending' },
    data: { processingStatus: 'processing' } });
  if (!claim.count) return;
  const directory = await mkdtemp(join(tmpdir(), 'mintmusic-'));
  try {
    const asset = await db.mediaAsset.findFirst({ where });
    if (!asset) return;
    const client = await storageClient();
    const file = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }));
    if (!file.Body || file.ContentLength !== Number(asset.byteSize) || file.ContentType !== asset.mimeType) throw new Error('Upload mismatch');
    const path = join(directory, 'source');
    await pipeline(file.Body as NodeJS.ReadableStream, createWriteStream(path));
    const durationMs = await duration(path);
    const storageKey = `masters/${asset.creatorId}/${asset.id}.${asset.format}`;
    await client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey, ContentType: asset.mimeType,
      ContentLength: file.ContentLength, Body: createReadStream(path) }));
    const saved = await db.mediaAsset.updateMany({ where, data: { storageKey, durationMs, processingStatus: 'ready' } });
    if (saved.count && asset.storageKey.startsWith('uploads/')) {
      await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }))
        .catch(() => console.warn('Temporary upload cleanup failed', asset.id));
    }
  } catch (error) {
    await db.mediaAsset.updateMany({ where, data: { processingStatus: 'failed' } });
    throw error;
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { localAudioLimit } from '@mintmusic/shared';
import { env } from '../../config/env.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { localAudioDirectory } from '../../lib/storage/demo.js';
import { actor } from '../../middleware/alpha.js';
import { sandboxOnly } from '../../services/ledger.js';

const run = promisify(execFile);

export const uploadLocalAudio: RequestHandler = async (req, res) => {
  sandboxOnly();
  if (env.NODE_ENV === 'production') throw new NotFoundError();
  const { startMs } = z.object({ startMs: z.coerce.number().int().nonnegative().optional() }).strict().parse(req.query);
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size < 1 || size > Math.min(localAudioLimit, env.MEDIA_MAX_BYTES)) {
    throw new AppError('Audio file exceeds the upload limit.', 413);
  }
  if (!req.is(['audio/mpeg', 'audio/wav'])) throw new AppError('Choose MP3 or WAV audio.', 415);
  const key = randomUUID();
  const directory = join(localAudioDirectory, key);
  await mkdir(directory, { recursive: true });
  const source = join(directory, 'source');
  const full = join(directory, 'full.mp3');
  try {
    await pipeline(req, createWriteStream(source));
    const options = { timeout: 120000 };
    const input = ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav'];
    let durationMs: number;
    try {
      const { stdout } = await run('ffprobe', [...input, '-show_entries', 'format=duration', '-of', 'json', source], options);
      durationMs = Math.round(Number(JSON.parse(stdout).format.duration) * 1000);
      if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > 86400000) throw new AppError('Invalid recording duration.', 422);
      if (startMs !== undefined && startMs + 15000 > durationMs) throw new AppError('Choose a hook with at least 15 seconds remaining.', 422);
      const output = ['-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '192k'];
      const args = ['-nostdin', ...input, '-i', source, ...output, full];
      if (startMs !== undefined) args.push(...output, '-ss', String(startMs / 1000), '-t', '15', join(directory, 'hook.mp3'));
      await run('ffmpeg', args, options);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Could not process this MP3 or WAV file.', 422);
    }
    await rm(source);
    const { id } = await (await getPrisma()).mediaAsset.create({ data: {
      creatorId: actor(req), filename: key + '.mp3', mimeType: 'audio/mpeg', format: 'mp3',
      byteSize: BigInt((await stat(full)).size), durationMs, isDemo: true, processingStatus: 'ready',
      storageKey: 'local-audio/' + key + '/full.mp3',
      ...(startMs === undefined ? {} : { hookStartMs: startMs, hookEndMs: startMs + 15000,
        hookStatus: 'ready', hookStorageKey: 'local-audio/' + key + '/hook.mp3', hookRevision: 1 }),
    }, select: { id: true } });
    res.status(201).json({ mediaAssetId: id });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
};

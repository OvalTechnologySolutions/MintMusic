import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { uploadLimits } from '@mintmusic/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { env, isStorageConfigured } from '../../config/env.js';
import { AppError, ConflictError, NotFoundError, ServiceUnavailableError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { presignRead, signUpload, storageClient } from '../../lib/storage/s3.js';
import { actor, creator, id } from '../../middleware/alpha.js';

const run = promisify(execFile);
const directory = fileURLToPath(new URL('../../../data/release-media/', import.meta.url));
const kindSchema = z.enum(['cover', 'video']);
const fields = { cover: 'coverUrl', video: 'videoUrl' } as const;
const formats = { cover: 'image/jpeg', video: 'video/mp4' };
export const releaseMediaRouter = Router();

async function prepareFile(kind: keyof typeof fields, file: string) {
  try {
    if (kind === 'cover') {
      const output = file + '.jpg';
      await run('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file',
        '-format_whitelist', 'jpeg_pipe,png_pipe,webp_pipe', '-max_pixels', '40000000', '-i', file,
        '-frames:v', '1', '-vf', 'scale=1600:1600:force_original_aspect_ratio=decrease',
        '-map_metadata', '-1', '-q:v', '2', output], { timeout: 30000 });
      return output;
    }
    const { stdout } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
      '-format_whitelist', 'mov', '-select_streams', 'V:0', '-show_entries',
      'stream=codec_type:format=duration:format_tags=major_brand', '-of', 'json', file], { timeout: 30000 });
    const info = JSON.parse(stdout);
    if (info.streams?.[0]?.codec_type !== 'video' || !(Number(info.format?.duration) > 0) ||
        !/^(iso|mp4|avc|M4V|dash)/i.test(info.format?.tags?.major_brand ?? '')) throw new Error('Invalid MP4');
    return file;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ServiceUnavailableError('Media processing unavailable');
    throw new AppError(kind === 'cover' ? 'Choose a valid JPEG, PNG or WebP image.' : 'Choose an MP4 with a video track.', 422);
  }
}

const attachment = '/catalog/releases/:id/assets/:kind';
const stagingKey = (creatorId: string, releaseId: string, kind: string, uploadId: string) =>
  ['attachment-staging', creatorId, releaseId, kind, uploadId].join('/');
function validateUpload(kind: keyof typeof fields, size: number, mime: string) {
  if (!Number.isSafeInteger(size) || size < 1 || size > uploadLimits[kind]) throw new AppError('Invalid upload size', 413);
  if (!(kind === 'cover' ? ['image/jpeg', 'image/png', 'image/webp'].includes(mime) : mime === 'video/mp4')) {
    throw new AppError('Unsupported file type', 415);
  }
}

// Large attachments go straight to private storage, never through a serverless request body.
releaseMediaRouter.post(attachment + '/intent', ...creator, async (req, res) => {
  const kind = kindSchema.parse(req.params.kind);
  const { byteSize, mimeType } = z.object({ byteSize: z.number(), mimeType: z.string() }).strict().parse(req.body);
  validateUpload(kind, byteSize, mimeType);
  const releaseId = id.parse(req.params.id);
  const db = await getPrisma();
  const where = { id: releaseId, creatorId: actor(req), published: false, [fields[kind]]: null };
  if (!await db.release.findFirst({ where, select: { id: true } })) throw new NotFoundError('Available draft required');
  const uploadId = randomUUID();
  const { uploadUrl } = await signUpload(stagingKey(actor(req), releaseId, kind, uploadId), mimeType, byteSize);
  res.set('Cache-Control', 'no-store').json({ uploadId, uploadUrl });
});

const saveAttachment: RequestHandler = async (req, res) => {
  const kind = kindSchema.parse(req.params.kind);
  const staged = req.method === 'POST'
    ? z.object({ uploadId: z.string().uuid() }).strict().parse(req.body) : null;
  if (!staged) validateUpload(kind, Number(req.headers['content-length']), req.headers['content-type']?.split(';')[0] ?? '');
  const db = await getPrisma();
  const where = { id: id.parse(req.params.id), creatorId: actor(req), published: false, [fields[kind]]: null };
  if (!await db.release.findFirst({ where, select: { id: true } })) throw new NotFoundError('Available draft required');
  const local = env.ALPHA_SANDBOX_MODE && !isStorageConfigured();
  const storage = local ? null : await storageClient();
  const temp = await mkdtemp(join(tmpdir(), 'mint-release-'));
  try {
    const input = join(temp, 'upload');
    if (staged) {
      if (!storage) throw new ServiceUnavailableError('Storage unavailable');
      const source = { Bucket: env.S3_BUCKET, Key: stagingKey(where.creatorId, where.id, kind, staged.uploadId) };
      const upload = await storage.send(new GetObjectCommand(source));
      if (!upload.Body) throw new NotFoundError('Upload unavailable');
      const stream = upload.Body as import('node:stream').Readable;
      try {
        validateUpload(kind, Number(upload.ContentLength), upload.ContentType ?? '');
        await pipeline(stream, createWriteStream(input));
      } finally {
        stream.destroy();
        await storage.send(new DeleteObjectCommand(source));
      }
    } else {
      await pipeline(req, createWriteStream(input));
    }
    const file = await prepareFile(kind, input);
    const key = randomUUID();
    const url = '/api/release-media/' + kind + '/' + key;
    const object = { Bucket: env.S3_BUCKET, Key: 'release-media/' + key };
    if (storage) {
      await storage.send(new PutObjectCommand({ ...object, ContentType: formats[kind],
        ContentLength: (await stat(file)).size, Body: createReadStream(file) }));
    } else {
      await mkdir(directory, { recursive: true });
      await copyFile(file, join(directory, key));
    }
    const result = await db.release.updateMany({ where, data: { [fields[kind]]: url } });
    if (!result.count) {
      if (storage) await storage.send(new DeleteObjectCommand(object));
      else await rm(join(directory, key), { force: true });
      throw new ConflictError('Release changed during upload');
    }
    res.json({ url });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
};
releaseMediaRouter.put(attachment, ...creator, saveAttachment);
releaseMediaRouter.post(attachment + '/complete', ...creator, saveAttachment);

releaseMediaRouter.get('/release-media/:kind/:key', async (req, res) => {
  const kind = kindSchema.parse(req.params.kind);
  const key = z.string().uuid().parse(req.params.key);
  const url = '/api/release-media/' + kind + '/' + key;
  const release = await (await getPrisma()).release.findFirst({
    where: { published: true, [fields[kind]]: url }, select: { id: true },
  });
  if (!release) throw new NotFoundError();
  if (isStorageConfigured()) {
    res.redirect(await presignRead('release-media/' + key, 900));
    return;
  }
  if (!env.ALPHA_SANDBOX_MODE) throw new ServiceUnavailableError('Storage unavailable');
  res.type(formats[kind]).sendFile(key, { root: directory });
});

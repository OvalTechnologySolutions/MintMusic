/**
 * Background worker process — run: npm run worker -w @mintmusic/api
 *
 * Handles DRM packaging (Widevine + FairPlay), taste sync, and radio rotation.
 */
import 'dotenv/config';
import { env } from '../config/env.js';
import { assertLedgerMode, disconnectPrisma, getPrisma } from '../lib/prisma.js';
import { processMedia } from './media.js';
import { processDuePeriods } from '../services/supporter.js';

async function processDrmPackage(data: {
  mediaAssetId: string;
  jobId: string;
}) {
  const db = await getPrisma();
  await db.$transaction([
    db.drmPackagingJob.update({ where: { id: data.jobId }, data: { status: 'failed', errorMessage: 'No packaging provider integrated' } }),
    db.mediaAsset.updateMany({ where: { id: data.mediaAssetId, drmStatus: 'queued' }, data: { drmStatus: 'failed' } }),
  ]);
}

async function processTasteSync(data: { userId: string }) {
  const db = await getPrisma();
  const connections = await db.tasteConnection.findMany({
    where: { userId: data.userId },
  });
  console.info(
    `[taste-sync] TODO: sync ${connections.length} platforms for ${data.userId}`
  );
}

async function main() {
  if (!env.REDIS_URL) {
    console.error('REDIS_URL is required for the worker process');
    process.exit(1);
  }
  if (!env.DATABASE_URL) {
    console.error('DATABASE_URL is required for the worker process');
    process.exit(1);
  }

  await assertLedgerMode();
  const bullmq = await import('bullmq');
  if (env.ALPHA_SANDBOX_MODE) {
    await processDuePeriods(await getPrisma());
    const queue = new bullmq.Queue('mintmusic', { connection: { url: env.REDIS_URL } });
    await queue.add('supporter-settle', {}, { jobId: 'supporter-periods', repeat: { every: 60000 }, removeOnComplete: 10 });
    await queue.close();
  }
  const worker = new bullmq.Worker(
    'mintmusic',
    async (job) => {
      switch (job.name) {
        case 'drm-package':
          await processDrmPackage(job.data as { mediaAssetId: string; jobId: string });
          break;
        case 'taste-sync':
          await processTasteSync(job.data as { userId: string });
          break;
        case 'radio-rotate':
          console.info('[radio-rotate] TODO: advance regional rotations');
          break;
        case 'supporter-renew':
        case 'supporter-settle':
          await processDuePeriods(await getPrisma());
          break;
        case 'hook-extract':
        case 'transcode':
          await processMedia(job.data);
          break;
        default:
          console.warn(`Unknown job: ${job.name}`);
      }
    },
    { connection: { url: env.REDIS_URL } }
  );

  worker.on('failed', (job, err) => {
    console.error(`Job ${job?.name} failed:`, err);
  });

  console.info('MintMusic worker listening on queue "mintmusic"');
}

main().catch(async (err) => {
  console.error(err);
  await disconnectPrisma();
  process.exit(1);
});

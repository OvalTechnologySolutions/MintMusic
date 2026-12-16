/**
 * BullMQ queue helpers — no-op when REDIS_URL is unset.
 */
import { env } from '../config/env.js';

export type JobName =
  | 'drm-package'
  | 'taste-sync'
  | 'radio-rotate'
  | 'hook-extract'
  | 'supporter-settle'
  | 'supporter-renew'
  | 'transcode';

export async function enqueueJob(
  name: JobName,
  data: Record<string, unknown>,
  jobId?: string
): Promise<void> {
  if (!env.REDIS_URL) {
    console.info(`[worker] skipped ${name} (REDIS_URL not set)`, data);
    return;
  }

  // Dynamic import keeps API bootable without Redis in dev
  const { Queue } = await import('bullmq');
  const queue = new Queue('mintmusic', { connection: { url: env.REDIS_URL } });
  try {
    await queue.add(name, data, { jobId, removeOnComplete: 100, removeOnFail: 50 });
  } finally {
    await queue.close();
  }
}

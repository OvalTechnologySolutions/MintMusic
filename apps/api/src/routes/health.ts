import { Router } from 'express';
import type { ApiCapabilitiesResponse, HealthResponse } from '@mintmusic/shared';
import { config } from '../config/index.js';
import { isDatabaseConfigured, isDrmConfigured, isPlaybackConfigured, isStorageConfigured, isTasteEncryptionConfigured } from '../config/env.js';
import { assertLedgerMode, getPrisma, pingDatabase } from '../lib/prisma.js';
import { env, isStripeConfigured } from '../config/env.js';
import { environment } from '../services/ledger.js';

export const healthRouter = Router();

healthRouter.get('/health', async (_req, res) => {
  const dbOk = isDatabaseConfigured() ? await pingDatabase() : false;
  const body: HealthResponse & {
    checks: Record<string, boolean>;
  } = {
    status: dbOk || !isDatabaseConfigured() ? 'ok' : 'degraded',
    version: config.apiVersion,
    service: 'mintmusic-api',
    checks: {
      database: dbOk,
      storage: isStorageConfigured(),
      playback: isPlaybackConfigured(),
      drm: isDrmConfigured(),
      tasteEncryption: isTasteEncryptionConfigured(),
    },
  };
  res.json(body);
});

healthRouter.get('/ready', async (_req, res) => {
  try {
    await assertLedgerMode();
    const db = await getPrisma();
    const [result] = await db.$queryRaw<{ ready: boolean }[]>`SELECT EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgname='check_journal' AND tgrelid='wallet_transactions'::regclass AND tgenabled='O'
    ) AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE environment::text <> ${environment}) AS ready`;
    if (result.ready) { res.json({ ready: true }); return; }
  } catch {}
  res.status(503).json({ ready: false });
});

healthRouter.get('/capabilities', (_req, res) => {
  const base = isDatabaseConfigured() ? 'beta' : 'planned';
  const simulated = env.ALPHA_SANDBOX_MODE ? base : 'planned';
  const body: ApiCapabilitiesResponse = {
    version: config.apiVersion,
    features: {
      alpha: base, verification: base, epk: base, scenes: base, previews: isStorageConfigured() ? base : simulated,
      sync: simulated, drops: simulated, market: simulated, supporter: simulated, wallet: simulated,
      releases: isDatabaseConfigured() ? 'beta' : 'planned',
      music_moments: 'planned',
      brand_marketplace: 'planned',
      analytics: isDatabaseConfigured() ? 'beta' : 'planned',
    },
    mode: environment,
    providers: { database: isDatabaseConfigured(), storage: isStorageConfigured(), stripe: isStripeConfigured(), redis: !!env.REDIS_URL },
  };
  res.json(body);
});

import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Always load apps/api/.env regardless of npm workspace cwd */
const apiRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
loadDotenv({ path: resolve(apiRoot, '.env'), override: false });

/** Map Neon Object Storage env vars (AWS_*) to the app's S3_* names. */
function neonStorageAliases(): Record<string, string | undefined> {
  return {
    S3_BUCKET: process.env.S3_BUCKET ?? 'uploads',
    S3_REGION: process.env.S3_REGION ?? process.env.AWS_REGION,
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? process.env.AWS_ENDPOINT_URL_S3,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? process.env.AWS_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY:
      process.env.S3_SECRET_ACCESS_KEY ?? process.env.AWS_SECRET_ACCESS_KEY,
  };
}

/** Treat blank .env values as unset (Zod optional() alone still rejects ""). */
function optionalString(minLength?: number) {
  return z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    return val;
  }, minLength ? z.string().min(minLength).optional() : z.string().optional());
}

const flag = z.enum(['true', 'false']).transform(value => value === 'true');
const envSchema = z.object({
  ALPHA_SANDBOX_MODE: flag.default('false'),
  ALPHA_INVITE_REQUIRED: flag.default('true'),
  ALPHA_REVIEWER_USER_IDS: z.string().default('').transform(value => value.split(',').map(id => id.trim()).filter(Boolean)),
  ALPHA_LIVE_PAYMENTS_ENABLED: flag.default('false'),
  ALPHA_FUNDING_DAILY_LIMIT_CENTS: z.coerce.number().int().min(500).max(100000).default(25000),
  ALPHA_SANDBOX_DATABASE: optionalString(),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  API_VERSION: z.string().default('0.2.0'),
  INTERNAL_API_SECRET: z.string().min(8).default('dev-internal-secret'),
  WEB_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: optionalString(),
  REDIS_URL: optionalString(),
  STRIPE_SECRET_KEY: optionalString(),
  STRIPE_WEBHOOK_SECRET: optionalString(),
  STRIPE_CONNECT_RETURN_PATH: z.string().default('/settings?tab=payments'),
  S3_BUCKET: optionalString(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: optionalString(),
  S3_ACCESS_KEY_ID: optionalString(),
  S3_SECRET_ACCESS_KEY: optionalString(),
  S3_PUBLIC_URL: optionalString(),
  PLAYBACK_JWT_SECRET: optionalString(32),
  PLAYBACK_TOKEN_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(900),
  MEDIA_MAX_BYTES: z.coerce.number().default(524_288_000), // 500MB
  TASTE_TOKEN_ENCRYPTION_KEY: optionalString(32),
  SPOTIFY_CLIENT_ID: optionalString(),
  SPOTIFY_CLIENT_SECRET: optionalString(),
  APPLE_MUSIC_TEAM_ID: optionalString(),
  SOUNDCLOUD_CLIENT_ID: optionalString(),
  TIKTOK_CLIENT_KEY: optionalString(),
  TIKTOK_CLIENT_SECRET: optionalString(),
  DRM_PROVIDER: z
    .enum(['aws_mediaconvert', 'ezdrm', 'axinom', 'pallycon', 'mock'])
    .default('mock'),
  DRM_LICENSE_SERVER_URL: optionalString(),
  DRM_WIDEVINE_LA_URL: optionalString(),
  DRM_FAIRPLAY_LA_URL: optionalString(),
  DRM_FAIRPLAY_CERTIFICATE_URL: optionalString(),
  DRM_CONTENT_ID_PREFIX: z.string().default('mintmusic'),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  const parsed = envSchema.safeParse({ ...process.env, ...neonStorageAliases() });
  if (!parsed.success) {
    console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
    throw new Error('Invalid environment configuration');
  }
  const data = parsed.data;
  if (data.NODE_ENV === 'production' && ['dev-internal-secret', 'change-me-min-8-chars'].includes(data.INTERNAL_API_SECRET)) {
    throw new Error('Configure INTERNAL_API_SECRET for production');
  }
  if (data.ALPHA_SANDBOX_MODE) {
    if (data.ALPHA_LIVE_PAYMENTS_ENABLED || data.STRIPE_SECRET_KEY?.includes('_live_') || process.env.NEON_BRANCH === 'production') {
      throw new Error('Sandbox cannot target live services');
    }
    if (data.DATABASE_URL) {
      const database = new URL(data.DATABASE_URL);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname);
      const name = database.pathname.slice(1);
      if (!name || (data.ALPHA_SANDBOX_DATABASE ? name !== data.ALPHA_SANDBOX_DATABASE :
        !local || !/(?:^|_)(?:alpha|test|sandbox)(?:_|$)/.test(name)) || /prod(uction)?/i.test(name)) {
        throw new Error('Configure a dedicated ALPHA_SANDBOX_DATABASE');
      }
    }
    if (data.NODE_ENV === 'production' && (!data.ALPHA_SANDBOX_DATABASE || !data.PLAYBACK_JWT_SECRET || !data.ALPHA_INVITE_REQUIRED)) {
      throw new Error('Hosted sandbox requires isolation, signed playback and invites');
    }
  }
  return data;
}

export const env = loadEnv();

export function isDatabaseConfigured(): boolean {
  return Boolean(env.DATABASE_URL);
}

export function isStorageConfigured(): boolean {
  return Boolean(
    env.S3_BUCKET &&
      env.S3_ACCESS_KEY_ID &&
      env.S3_SECRET_ACCESS_KEY
  );
}

export function isPlaybackConfigured(): boolean {
  return Boolean(env.PLAYBACK_JWT_SECRET && isStorageConfigured());
}

export function isStripeConfigured(): boolean {
  return !env.ALPHA_SANDBOX_MODE && Boolean(env.STRIPE_SECRET_KEY);
}

export function isDrmConfigured(): boolean {
  return Boolean(
    env.DRM_LICENSE_SERVER_URL ||
      (env.DRM_WIDEVINE_LA_URL && env.DRM_FAIRPLAY_LA_URL)
  );
}

export function isTasteEncryptionConfigured(): boolean {
  return Boolean(
    env.TASTE_TOKEN_ENCRYPTION_KEY &&
      env.TASTE_TOKEN_ENCRYPTION_KEY.length >= 32
  );
}

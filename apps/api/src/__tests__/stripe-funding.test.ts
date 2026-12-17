import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import Stripe from 'stripe';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';

const database = process.env.DATABASE_URL;
const schema = `test_funding_${randomUUID().replaceAll('-', '')}`;
const cwd = fileURLToPath(new URL('../..', import.meta.url));
const secret = randomUUID();
const webhookSecret = randomUUID();
const stripe = new Stripe('sk_test_fixture');
let db: PrismaClient;
let app: Express;
let disconnect: () => Promise<void>;
const prisma = (...args: string[]) => execFileSync(process.execPath, ['../../node_modules/prisma/build/index.js', ...args], { cwd });

describe.runIf(Boolean(database))('upgrade and funding isolation', () => {
  beforeAll(async () => {
    const target = new URL(database!);
    if (!/(?:^|[_/])(?:test|sandbox|alpha)(?:_|$)/.test(target.pathname) || /prod/i.test(target.pathname)) throw new Error('Disposable test DB required');
    target.searchParams.set('schema', schema);
    for (const [name, value] of Object.entries({ DATABASE_URL: target.toString(), DATABASE_URL_UNPOOLED: target.toString(), ALPHA_SANDBOX_MODE: 'false',
      ALPHA_INVITE_REQUIRED: 'false', ALPHA_LIVE_PAYMENTS_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: webhookSecret,
      INTERNAL_API_SECRET: secret, ALPHA_REVIEWER_USER_IDS: '' })) vi.stubEnv(name, value);
    db = new PrismaClient({ datasourceUrl: target.toString() });
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    prisma('db', 'execute', '--schema', 'prisma/schema.prisma', '--file', 'prisma/migrations/00000000000000_baseline/migration.sql');
    await db.user.create({ select: { id: true }, data: { id: 'legacy', email: 'legacy@example.invalid', name: 'Legacy', role: 'creator', creatorStatus: 'approved', provider: 'fixture', providerAccountId: 'legacy' } });
    await db.$executeRaw`INSERT INTO releases(id,creator_id,type,title,price_cents,published,updated_at) VALUES ('old','legacy','single','Legacy song',999,true,now())`;
    await db.$executeRaw`INSERT INTO purchases(id,collector_id,release_id,amount_cents) VALUES ('purchase','legacy','old',999)`;
    prisma('migrate', 'resolve', '--applied', '00000000000000_baseline');
    prisma('migrate', 'deploy');
    app = (await import('../app.js')).createApp();
    disconnect = (await import('../lib/prisma.js')).disconnectPrisma;
  }, 60000);
  afterAll(async () => {
    await disconnect?.();
    if (db) {
      await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });
  it('keeps old purchases and drafts without manufacturing rights or money', async () => {
    const release = await db.release.findUniqueOrThrow({ where: { id: 'old' }, include: { purchases: true } });
    expect(release.priceCents).toBe(25);
    expect(release.purchases[0]).toMatchObject({ amountCents: 999, songKey: '' });
    expect(release.rightsAttestedAt).toBeNull();
    expect(release.purchases[0].walletTransactionId).toBeNull();
    expect(await db.dynamicEpk.count({ where: { creatorId: 'legacy', published: false } })).toBe(1);
    expect(await db.walletTransaction.count()).toBe(0);
    await request(app).get('/v1/demo/media/old/full').expect(403);
    await request(app).post('/v1/drops/old/buy').set({ 'X-Internal-Secret': secret, 'X-User-Id': 'legacy', 'Idempotency-Key': randomUUID() }).send({}).expect(403);
  });
  it('validates the raw webhook, checks mode and amount, and credits the payment only once', async () => {
    const row = await db.walletFunding.create({ data: { userId: 'legacy', amountCents: 500, checkoutId: 'cs_test_demo' } });
    function webhook(overrides: object = {}, signingKey: string = webhookSecret, eventId = 'evt_demo') {
      const payload = JSON.stringify({ type: 'checkout.session.completed', id: eventId, livemode: false, data: { object: {
        id: row.checkoutId, livemode: false, metadata: { type: 'wallet_funding', fundingId: row.id }, payment_intent: 'pi_demo',
        mode: 'payment', payment_status: 'paid', currency: 'usd', amount_total: 500, ...overrides,
      } } });
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: signingKey });
      return request(app).post('/v1/stripe/webhook').set('Content-Type', 'application/json').set('stripe-signature', signature).send(payload);
    }
    await webhook({}, 'invalid').expect(400);
    await webhook({ livemode: true }).expect(400);
    await webhook({ currency: 'eur' }).expect(400);
    await webhook({ amount_total: 1000 }).expect(400);
    await webhook({ payment_status: 'unpaid' }).expect(200);
    expect(await db.walletTransaction.count()).toBe(0);
    await webhook().expect(200);
    await webhook().expect(200);
    await webhook({}, webhookSecret, 'evt_duplicate').expect(200);
    expect(await db.walletTransaction.count()).toBe(1);
    expect((await db.walletAccount.findFirstOrThrow({ where: { ownerId: 'legacy' } })).balanceMicros).toBe(5000000n);
    await expect(db.walletAccount.create({ data: { accountKey: 'fake', kind: 'platform', environment: 'sandbox' } })).rejects.toThrow();
  });
});

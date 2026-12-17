import type { MonthlyPayoutPool } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { AppError, NotFoundError } from '../lib/errors.js';
import { allocate } from '../lib/money.js';
import { post, royalties, sandboxOnly, serializable, wallet, type Posting, type Tx } from './ledger.js';

export function nextAnniversary(start: Date, day: number) {
  const end = new Date(start);
  end.setUTCMonth(start.getUTCMonth() + 2, 0);
  end.setUTCDate(Math.min(day, end.getUTCDate()));
  return end;
}

export async function subscribe(tx: Tx, key: string, userId: string, renewal = false) {
  sandboxOnly();
  await tx.$queryRaw`SELECT id FROM supporter_subscriptions WHERE user_id = ${userId} FOR UPDATE`;
  const old = await tx.supporterSubscription.findUnique({ where: { userId } });
  if (old?.status === 'active') {
    if (!renewal || old.periodEnd > new Date()) throw new AppError('Subscription already active', 409, 'INVALID_STATE');
    if (old.cancelAtPeriodEnd || BigInt((await wallet(tx, userId)).spendingMicros) < 5990000n) {
      const status = old.cancelAtPeriodEnd ? 'cancelled' : 'past_due';
      await tx.supporterSubscription.update({ where: { userId }, data: { status } });
      return { body: { status } };
    }
  } else if (renewal) throw new AppError('Inactive subscription', 409, 'INVALID_STATE');
  const periodStart = renewal && old ? old.periodEnd : new Date();
  const anniversaryDay = renewal && old ? old.anniversaryDay : periodStart.getUTCDate();
  const periodEnd = nextAnniversary(periodStart, anniversaryDay);
  const data = { periodStart, periodEnd, anniversaryDay, status: 'active' as const, cancelAtPeriodEnd: false, cancelledAt: null };
  const subscription = await tx.supporterSubscription.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  const grossMicros = 5990000n;
  const poolMicros = grossMicros * 7n / 10n;
  const platformMicros = grossMicros - poolMicros;
  const transaction = await post(tx, userId, 'subscription_charge', key, [
    { kind: 'spending', ownerId: userId, amount: -grossMicros }, { kind: 'supporter_escrow', ownerId: userId, amount: poolMicros },
    { kind: 'platform', amount: platformMicros },
  ], { subscriptionId: subscription.id, periodStart, periodEnd });
  const pool = await tx.monthlyPayoutPool.create({ data: { subscriptionId: subscription.id, periodStart, periodEnd,
    grossMicros, netMicros: grossMicros, poolMicros, platformMicros, chargeTransactionId: transaction.id } });
  return { transactionId: transaction.id, body: { subscription, pool, transaction, wallet: await wallet(tx, userId) } };
}

export async function poolShares(tx: Tx, userId: string, pool: MonthlyPayoutPool) {
  const rows = await tx.playEvent.groupBy({ by: ['releaseId'], where: {
    userId, synthetic: false, kind: 'full', eligibleMs: { gt: 0 }, sessionId: { not: null },
    createdAt: { gte: pool.periodStart, lt: pool.periodEnd },
    release: { creatorId: { not: userId }, rightsAttestedAt: { not: null }, splits: { some: {}, none: { beneficiaryId: userId } },
      creator: { creatorStatus: 'approved', verifications: { some: { status: 'approved' } } } },
  }, _sum: { eligibleMs: true } });
  const weights = rows.map(row => ({ id: row.releaseId, weight: BigInt(row._sum.eligibleMs ?? 0) }));
  if (!weights.length) return [];
  const amounts = allocate(pool.poolMicros, weights);
  return amounts.map(part => ({ releaseId: part.id, amountMicros: part.amount, eligibleMs: weights.find(row => row.id === part.id)!.weight }));
}

export async function settle(tx: Tx, poolId: string) {
  sandboxOnly();
  await tx.$queryRaw`SELECT id FROM monthly_payout_pools WHERE id = ${poolId} FOR UPDATE`;
  const pool = await tx.monthlyPayoutPool.findUnique({ where: { id: poolId }, include: { subscription: true } });
  if (!pool) throw new NotFoundError();
  if (pool.periodEnd > new Date()) throw new AppError('Period still open', 409, 'INVALID_STATE');
  if (pool.settlementTransactionId) return { status: 200, transactionId: pool.settlementTransactionId,
    body: { pool, allocations: await tx.payoutAllocation.findMany({ where: { poolId } }) } };
  const userId = pool.subscription.userId;
  const shares = await poolShares(tx, userId, pool);
  const credits: Posting[] = [];
  const allocations = [];
  const splits = await tx.releaseSplit.findMany({ where: { releaseId: { in: shares.map(share => share.releaseId) } } });
  for (const share of shares) {
    const beneficiaries = royalties(share.amountMicros, splits.filter(split => split.releaseId === share.releaseId));
    for (const line of beneficiaries) {
      credits.push(line);
      allocations.push({ poolId, releaseId: share.releaseId, beneficiaryId: line.ownerId!, eligibleMs: share.eligibleMs, amountMicros: line.amount });
    }
  }
  if (!shares.length) credits.push({ ownerId: userId, kind: 'spending', amount: pool.poolMicros });
  const transaction = await post(tx, userId, shares.length ? 'pool_distribution' : 'pool_refund', `settle:${pool.id}`, [
    { ownerId: userId, kind: 'supporter_escrow', amount: -pool.poolMicros }, ...credits,
  ], { poolId, shares, splits });
  if (allocations.length) await tx.payoutAllocation.createMany({ data: allocations });
  const settled = await tx.monthlyPayoutPool.update({ where: { id: poolId }, data: {
    settlementTransactionId: transaction.id, settledAt: new Date(), status: shares.length ? 'settled' : 'refunded',
    eligibleMs: shares.reduce((sum, row) => sum + row.eligibleMs, 0n),
  } });
  return { status: 200, transactionId: transaction.id, body: { pool: settled, allocations } };
}

export async function processDuePeriods(db: Tx) {
  sandboxOnly();
  await db.alphaFeedback.updateMany({ where: { diagnostics: { not: Prisma.DbNull }, createdAt: { lt: new Date(Date.now() - 30 * 86400000) } }, data: { diagnostics: Prisma.DbNull } });
  await db.alphaRateLimit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const due = { lte: new Date() };
  const pools = await db.monthlyPayoutPool.findMany({ where: { status: 'open', periodEnd: due }, select: { id: true } });
  for (const pool of pools) await serializable(tx => settle(tx, pool.id));
  const subs = await db.supporterSubscription.findMany({ where: { status: 'active', periodEnd: due } });
  for (const sub of subs) await serializable(async tx => {
    const current = await tx.supporterSubscription.findFirst({ where: { id: sub.id, periodEnd: sub.periodEnd, status: 'active' } });
    if (current) await subscribe(tx, `renew:${sub.id}:${sub.periodEnd.toISOString()}`, sub.userId, true);
  });
}

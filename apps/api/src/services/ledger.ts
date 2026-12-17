import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Prisma, type AccountKind, type TransactionKind } from '@prisma/client';
import type { WalletDto, WalletTransactionDto } from '@mintmusic/shared';
import { env } from '../config/env.js';
import { getPrisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { allocate } from '../lib/money.js';

export type Tx = Prisma.TransactionClient;
export const environment = env.ALPHA_SANDBOX_MODE ? 'sandbox' : 'live';
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const json = (value: unknown): Prisma.InputJsonObject => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item));

export function sandboxOnly() {
  if (!env.ALPHA_SANDBOX_MODE) throw new AppError('Alpha commerce is not enabled', 403, 'SANDBOX_DISABLED');
}

export async function serializable<Result>(execute: (tx: Tx) => Promise<Result>) {
  const db = await getPrisma();
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(execute, { isolationLevel: 'Serializable', maxWait: 10000, timeout: 15000 });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
        !(error.code === 'P2034' || (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code))))) throw error;
      if (attempt >= 3) throw new AppError('Retry transaction', 503, 'TRANSACTION_RETRY_EXHAUSTED');
      await delay(10 * (2 ** attempt) + Math.random() * 20);
    }
  }
}

export interface CommandResult { body: object; status?: number; transactionId?: string }
export async function command(actor: string, operation: string, key: string | undefined, input: unknown,
  execute: (tx: Tx, businessKey: string) => Promise<CommandResult>) {
  if (!key || !/^[!-~]{16,128}$/.test(key)) throw new AppError('Idempotency-Key required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  const scope = { actorScope: `${environment}:${actor}`, operation, key };
  const requestHash = hash(JSON.stringify(input));
  const businessKey = hash(JSON.stringify(scope));
  const where = { actorScope_operation_key: scope };
  function replay(record: { requestHash: string; responseStatus: number; responseBody: Prisma.JsonValue }) {
    if (record.requestHash !== requestHash) throw new AppError('Key reused with different parameters', 409, 'IDEMPOTENCY_CONFLICT');
    return { status: record.responseStatus, body: record.responseBody };
  }
  try {
    return await serializable(async tx => {
      const previous = await tx.idempotencyKey.findUnique({ where });
      if (previous) return replay(previous);
      const claim = await tx.idempotencyKey.create({ data: { ...scope, requestHash, responseStatus: 0, responseBody: {} } });
      const result = await execute(tx, businessKey);
      const responseStatus = result.status ?? 201;
      const responseBody = json(result.body);
      await tx.idempotencyKey.update({ where: { id: claim.id }, data: { responseBody, responseStatus, transactionId: result.transactionId } });
      return { status: responseStatus, body: responseBody };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const committed = await (await getPrisma()).idempotencyKey.findUnique({ where });
      if (committed) return replay(committed);
    }
    throw error;
  }
}

export interface Posting { kind: AccountKind; ownerId?: string; amount: bigint }
export type Split = { beneficiaryId: string; shareBps: number };
export function royalties(total: bigint, splits: Split[]): Posting[] {
  if (splits.reduce((sum, split) => sum + split.shareBps, 0) !== 10000) throw new AppError('Invalid splits', 400, 'INVALID_SPLITS');
  return allocate(total, splits.map(split => ({ id: split.beneficiaryId, weight: BigInt(split.shareBps) })))
    .map(part => ({ kind: 'earnings', ownerId: part.id, amount: part.amount }));
}

export async function wallet(tx: Tx, ownerId: string): Promise<WalletDto> {
  const balances = await tx.walletAccount.findMany({ where: { ownerId, environment } });
  const sum = (...kinds: AccountKind[]) => balances.reduce((value, row) => value + (kinds.includes(row.kind) ? row.balanceMicros : 0n), 0n).toString();
  return { currency: 'usd', environment, spendingMicros: sum('spending'), earningsMicros: sum('earnings', 'seller') };
}

export async function post(tx: Tx, actorId: string, kind: TransactionKind, businessKey: string,
  lines: Posting[], metadata: object = {}, externalRef?: string, reversalOfId?: string): Promise<WalletTransactionDto> {
  const merged = new Map<string, Posting>();
  for (const line of lines) {
    const key = `${environment}:usd:${line.kind}:${line.ownerId ?? 'system'}`;
    merged.set(key, { ...line, amount: (merged.get(key)?.amount ?? 0n) + line.amount });
  }
  const keys = [...merged.keys()].filter(key => merged.get(key)!.amount !== 0n).sort();
  if (keys.length < 2 || keys.reduce((sum, key) => sum + merged.get(key)!.amount, 0n) !== 0n) throw new Error('Unbalanced posting');
  await tx.walletAccount.createMany({ data: keys.map(accountKey => {
    const line = merged.get(accountKey)!;
    return { id: randomUUID(), accountKey, ownerId: line.ownerId, kind: line.kind, environment };
  }), skipDuplicates: true });
  const locked = await tx.$queryRaw<{ id: string; account_key: string; balance_micros: bigint }[]>`
    SELECT id,account_key,balance_micros FROM wallet_accounts
    WHERE account_key IN (${Prisma.join(keys)}) AND environment::text = ${environment} ORDER BY id FOR UPDATE`;
  if (locked.length !== keys.length) throw new Error('Incomplete account lock');
  let grossMicros = 0n;
  let delta = 0n;
  const entries = locked.map(account => {
    const line = merged.get(account.account_key)!;
    if (line.kind !== 'funding_clearing' && account.balance_micros + line.amount < 0n) {
      throw new AppError('Insufficient funds', 402, 'INSUFFICIENT_FUNDS');
    }
    if (line.amount > 0n) grossMicros += line.amount;
    if (line.ownerId === actorId && line.kind !== 'supporter_escrow') delta += line.amount;
    return { accountId: account.id, amountMicros: line.amount };
  });
  const journal = await tx.walletTransaction.create({ data: {
    actorId, kind, environment, businessKey, grossMicros, externalRef, reversalOfId, metadata: json(metadata), entries: { createMany: { data: entries } },
  } });
  return { id: journal.id, kind, environment, grossMicros: String(grossMicros), deltaMicros: String(delta), createdAt: journal.createdAt.toISOString() };
}

export async function fund(tx: Tx, actor: string, key: string, amount: bigint, externalRef?: string) {
  const transaction = await post(tx, actor, 'top_up', key, [
    { kind: 'funding_clearing', amount: -amount }, { ownerId: actor, kind: 'spending', amount },
  ], {}, externalRef);
  return { transactionId: transaction.id, body: { transaction, wallet: await wallet(tx, actor) } };
}

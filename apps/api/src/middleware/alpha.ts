import { type RequestHandler, type Request } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { getPrisma } from '../lib/prisma.js';
import { alphaAccess } from '../services/alpha-access.js';
import { hash, type Tx } from '../services/ledger.js';
import { ensureDatabase } from './async-handler.js';
import { type AuthedRequest, requireInternalUser } from './internal-auth.js';
import { requireApprovedCreator } from './require-creator.js';

export const actor = (req: Request) => (req as AuthedRequest).userId!;
export const id = z.string().trim().min(1).max(128);
export const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80);
export const https = z.string().url().max(2048).startsWith('https://');
export const text = (max: number) => z.string().trim().min(1).max(max);
export const paging = { limit: z.coerce.number().int().min(1).max(50).default(20), cursor: id.optional() };
export function pageQuery({ limit, cursor }: { limit: number; cursor?: string }) {
  return { take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }] };
}
export function page<Item extends { id: string }>(rows: Item[], limit: number) {
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : undefined };
}
export async function verified(tx: Tx, creatorId: string) {
  const match = await tx.humanVerification.findFirst({ where: { creatorId, status: 'approved', creator: { creatorStatus: 'approved' } }, select: { id: true } });
  if (!match) throw new AppError('Human verification required', 403, 'VERIFICATION_REQUIRED');
}
export const existing: RequestHandler = async (req, _res, next) => {
  const user = await (await getPrisma()).user.findUnique({ where: { id: actor(req) }, select: { id: true } });
  if (!user) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');
  next();
};
export const requireMember: RequestHandler = async (req, res, next) => {
  if (env.ALPHA_INVITE_REQUIRED) {
    const access = await alphaAccess(await getPrisma(), actor(req));
    res.locals.alphaAccess = access;
    if (!access.invite) throw new AppError('Alpha invitation required', 403, 'ALPHA_ACCESS_REQUIRED');
  }
  next();
};
export const requireCollector: RequestHandler = async (req, res, next) => {
  if (env.ALPHA_SANDBOX_MODE && env.ALPHA_INVITE_REQUIRED) {
    const access = res.locals.alphaAccess ?? await alphaAccess(await getPrisma(), actor(req));
    if (!access.collector) throw new AppError('Mint Collector or Mint Creators required.', 403, 'COLLECTOR_REQUIRED');
  }
  next();
};
export const requireAlphaIfSandbox: RequestHandler = (req, res, next) => env.ALPHA_SANDBOX_MODE ? requireMember(req, res, next) : next();
export const user = [requireInternalUser, ensureDatabase, existing];
export const member = [...user, requireMember];
export const creator = [...member, requireApprovedCreator];
export const reviewer = [...user, ((req, _res, next) => {
  if (!env.ALPHA_REVIEWER_USER_IDS.includes(actor(req))) throw new AppError('Reviewer access required', 403, 'FORBIDDEN');
  next();
}) satisfies RequestHandler];

export async function rateLimit(tx: Tx, req: Request, operation: string, max = 5, seconds = 60) {
  const window = Math.floor(Date.now() / (seconds * 1000));
  const expiresAt = new Date((window + 1) * seconds * 1000);
  for (const source of [actor(req), req.ip].filter(Boolean)) {
    const bucket = hash(`${operation}:${source}:${window}`);
    const row = await tx.alphaRateLimit.upsert({ where: { bucket }, create: { bucket, expiresAt }, update: { count: { increment: 1 } } });
    if (row.count > max) {
      req.res?.setHeader('Retry-After', String(Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000))));
      throw new AppError('Too many requests', 429, 'RATE_LIMITED');
    }
  }
}

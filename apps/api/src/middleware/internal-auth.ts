import type { Request, Response, NextFunction } from 'express';
import { env, isDatabaseConfigured } from '../config/env.js';
import { getPrisma } from '../lib/prisma.js';
import { config } from '../config.js';

export interface AuthedRequest extends Request {
  userId?: string;
}

function hasValidInternalSecret(req: Request): boolean {
  const secret = req.headers['x-internal-secret'];
  return typeof secret === 'string' && secret === config.internalApiSecret;
}

/** Server-to-server calls that are not yet tied to a MintMusic user (OAuth sync). */
export function requireInternalSecret(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!hasValidInternalSecret(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

export async function requireInternalUser(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const userId = req.headers['x-user-id'];

  if (!hasValidInternalSecret(req) || typeof userId !== 'string' || !userId.trim() || userId.length > 128) {
    res.status(401).json({ error: 'Unauthorized', message: 'Unauthorized', code: 'UNAUTHORIZED', requestId: res.getHeader('X-Request-Id') });
    return;
  }

  // A retained ledger identity must not be usable through an older sign-in.
  if (env.ALPHA_SANDBOX_MODE && isDatabaseConfigured()) {
    const db = await getPrisma();
    const disabled = await db.user.findFirst({ where: { id: userId, provider: 'deleted' }, select: { id: true } });
    if (disabled) {
      res.status(401).json({ error: 'Account deleted', code: 'UNAUTHORIZED' });
      return;
    }
  }
  req.userId = userId;
  next();
}

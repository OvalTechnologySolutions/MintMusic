import { alphaAccess } from '../services/alpha-access.js';
import { env } from '../config/env.js';
import type { Response, NextFunction } from 'express';
import { getPrisma } from '../lib/prisma.js';
import type { AuthedRequest } from './internal-auth.js';
import { ForbiddenError } from '../lib/errors.js';

export async function requireApprovedCreator(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const db = await getPrisma();
    const user = res.locals.alphaAccess ?? await alphaAccess(db, req.userId!);
    if (user.creatorStatus !== 'approved' || (env.ALPHA_SANDBOX_MODE && env.ALPHA_INVITE_REQUIRED && !user.artist)) {
      next(new ForbiddenError('Approved creator account required'));
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

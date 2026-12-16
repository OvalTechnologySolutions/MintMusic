import type { RequestHandler } from 'express';
import { isDatabaseConfigured } from '../config/env.js';
import { AppError } from '../lib/errors.js';

export const ensureDatabase: RequestHandler = (_req, _res, next) => {
  if (!isDatabaseConfigured()) {
    next(
      new AppError(
        'Database not configured. Set DATABASE_URL and run prisma migrate.', 503, 'DATABASE_UNAVAILABLE'
      )
    );
    return;
  }
  next();
};

export function asyncHandler(
  fn: (req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1], next: Parameters<RequestHandler>[2]) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

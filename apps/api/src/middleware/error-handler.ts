import type { NextFunction, Response } from 'express';
import { AppError } from '../lib/errors.js';
import { ZodError } from 'zod';

export function errorHandler(
  err: unknown,
  _req: unknown,
  res: Response,
  _next: NextFunction
): void {
  const requestId = res.getHeader('X-Request-Id');
  if (err instanceof ZodError || (err instanceof SyntaxError && 'body' in err)) {
    res.status(400).json({ error: 'Invalid request', message: 'Invalid request', code: 'VALIDATION_ERROR', requestId,
      details: err instanceof ZodError ? err.issues.map(issue => issue.path.join('.')) : [] });
    return;
  }
  if (err instanceof AppError) {
    if (err.statusCode === 429 && !res.hasHeader('Retry-After')) res.setHeader('Retry-After', '60');
    res.status(err.statusCode).json({
      error: err.message,
      message: err.message,
      requestId,
      code: err.code,
    });
    return;
  }
  const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined;
  const unavailable = ['P1001','P1002','P1017','P2024'].includes(String(code)) || err instanceof Error && err.name === 'PrismaClientInitializationError';
  const conflict = code === 'P2002';
  const message = unavailable ? 'Database unavailable' : conflict ? 'Already exists' : 'Internal server error';
  console.error({ requestId, code, name: err instanceof Error ? err.name : 'Unknown' });
  res.status(unavailable ? 503 : conflict ? 409 : 500).json({ error: message, message, requestId,
    code: unavailable ? 'DATABASE_UNAVAILABLE' : conflict ? 'CONFLICT' : 'INTERNAL_ERROR' });
}

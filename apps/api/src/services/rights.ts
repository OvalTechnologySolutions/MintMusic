import { z } from 'zod';
import { env } from '../config/env.js';
import { TERMS_VERSION } from '@mintmusic/shared';
import { AppError, NotFoundError } from '../lib/errors.js';
import { id, verified } from '../middleware/alpha.js';
import type { Tx } from './ledger.js';

export const rightsSchema = z.object({
  attested: z.literal(true), termsVersion: z.literal(TERMS_VERSION),
  splits: z.array(z.object({ beneficiaryId: id, shareBps: z.number().int().min(1).max(10000) }).strict()).min(1).max(25),
}).strict();

export async function attest(tx: Tx, creatorId: string, releaseId: string, input: z.infer<typeof rightsSchema>) {
  const release = await tx.release.findFirst({ where: { id: releaseId, creatorId } });
  if (!release) throw new NotFoundError();
  if (release.rightsAttestedAt) throw new AppError('Rights already frozen', 409, 'INVALID_STATE');
  const ids = input.splits.map(split => split.beneficiaryId);
  if (input.splits.reduce((sum, split) => sum + split.shareBps, 0) !== 10000 ||
      await tx.user.count({ where: { id: { in: ids }, creatorStatus: 'approved' } }) !== ids.length) {
    throw new AppError('Expected distinct approved beneficiaries totaling 10000 basis points', 400, 'INVALID_SPLITS');
  }
  return tx.release.update({ where: { id: releaseId }, data: {
    rightsAttestedAt: new Date(), rightsVersion: input.termsVersion, splits: { createMany: { data: input.splits } },
  }, select: { rightsAttestedAt: true, splits: { select: { beneficiaryId: true, shareBps: true } } } });
}

export function standardAlphaSong(release: { type: string; offerType: string }) {
  return env.ALPHA_SANDBOX_MODE && release.offerType === 'standard' && ['single', 'ep', 'album'].includes(release.type);
}

export async function offering(tx: Tx, releaseId: string, buyerId?: string, purpose: 'song' | 'other' = 'other') {
  await tx.$queryRaw`SELECT id FROM releases WHERE id = ${releaseId} FOR UPDATE`;
  const release = await tx.release.findFirst({ where: { id: releaseId, published: true, currency: 'usd' }, include: {
    splits: { select: { beneficiaryId: true, shareBps: true } }, tracks: { where: { removedAt: null }, select: { id: true, title: true } },
  } });
  if (!release) throw new NotFoundError();
  if (release.creatorId === buyerId || release.splits.some(split => split.beneficiaryId === buyerId)) throw new AppError('Cannot buy your own offering', 403, 'FORBIDDEN');
  if (!release.rightsAttestedAt || !release.rightsVersion || !release.splits.length) throw new AppError('Attestation required', 403, 'RIGHTS_REQUIRED');
  if (purpose === 'song' && standardAlphaSong(release)) {
    if (!await tx.user.findFirst({ where: { id: release.creatorId, creatorStatus: 'approved' }, select: { id: true } })) throw new NotFoundError();
  } else await verified(tx, release.creatorId);
  return { ...release, rightsAttestedAt: release.rightsAttestedAt, rightsVersion: release.rightsVersion };
}

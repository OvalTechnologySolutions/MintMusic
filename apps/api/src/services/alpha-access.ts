import { mintAccess } from '@mintmusic/shared';
import type { Tx } from './ledger.js';

export const sponsoredCohorts = ['alpha-artist', 'alpha-listener', 'alpha-creators'];

export async function alphaAccess(db: Tx, userId: string) {
  const account = await db.user.findUniqueOrThrow({ where: { id: userId }, select: {
    creatorStatus: true, walkthroughCompletedAt: true,
    invite: { select: { cohort: true, activeRole: true, allowedRoles: true, expiresAt: true, revokedAt: true, artistProUntil: true } },
    subscription: { select: { status: true, periodEnd: true } },
  } });
  const now = new Date();
  const invite = account.invite && !account.invite.revokedAt && account.invite.expiresAt > now ? account.invite : null;
  const supporter = account.subscription?.status === 'active' && account.subscription.periodEnd > now;
  const artistProUntil = invite?.artistProUntil && invite.artistProUntil > now ? invite.artistProUntil : null;
  // Sponsored passes expire independently. Explicit reviewer grants and seeded fixtures use their invitation lifetime.
  const sponsored = invite && sponsoredCohorts.includes(invite.cohort);
  const allowedRoles = (invite?.allowedRoles ?? []).filter(role => !sponsored || (role === 'artist' ? !!artistProUntil : supporter));
  const activeRole = invite?.activeRole && allowedRoles.includes(invite.activeRole) ? invite.activeRole : allowedRoles[0] ?? null;
  return { invite, allowedRoles, activeRole, supporter, artistProUntil, creatorStatus: account.creatorStatus,
    walkthroughComplete: !!account.walkthroughCompletedAt, ...mintAccess(allowedRoles) };
}

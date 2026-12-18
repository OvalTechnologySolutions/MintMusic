import { alphaAccess, sponsoredCohorts } from '../../services/alpha-access.js';
import { mintAccess, type AlphaRole } from '@mintmusic/shared';
import { randomBytes, createHmac } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, id, member, page, pageQuery, paging, rateLimit, reviewer, slug, text, user } from '../../middleware/alpha.js';
import { environment, fund, hash, sandboxOnly, serializable, type Tx } from '../../services/ledger.js';

import { nextAnniversary, subscribe } from '../../services/supporter.js';

export const alphaRouter = Router();
const role = z.enum(['listener', 'buyer', 'artist']);
const status = z.enum(['new', 'triaged', 'resolved']);
const fingerprint = (value: string) => createHmac('sha256', env.INTERNAL_API_SECRET).update(value).digest('hex');

async function context(db: Tx, userId: string) {
  const { invite, allowedRoles, activeRole, supporter, artistProUntil, walkthroughComplete } = await alphaAccess(db, userId);
  return { walkthroughComplete, artistProUntil, supporter, mode: environment, sandbox: env.ALPHA_SANDBOX_MODE,
    member: !!invite || !env.ALPHA_INVITE_REQUIRED, cohort: invite?.cohort ?? null, allowedRoles, activeRole };
}
alphaRouter.get('/alpha/me', ...user, async (req, res) => {
  res.json(await context(await getPrisma(), actor(req)));
});
alphaRouter.put('/alpha/walkthrough', ...member, async (req, res) => {
  z.object({}).strict().parse(req.body);
  await (await getPrisma()).user.updateMany({
    where: { id: actor(req), walkthroughCompletedAt: null },
    data: { walkthroughCompletedAt: new Date() },
  });
  res.json({ walkthroughComplete: true });
});
alphaRouter.post('/admin/alpha/invites', ...reviewer, async (req, res) => {
  const body = z.object({ email: z.string().email().optional(), cohort: slug,
    expiresAt: z.string().datetime().refine(value => Date.parse(value) > Date.now()),
    allowedRoles: z.array(role).min(1).max(3).default(['listener', 'buyer']) }).strict().parse(req.body);
  const token = randomBytes(32).toString('base64url');
  const row = await (await getPrisma()).alphaCohortInvite.create({ data: {
    issuedById: actor(req), tokenHash: hash(token), cohort: body.cohort, expiresAt: body.expiresAt,
    emailHash: body.email ? fingerprint(body.email.toLowerCase()) : null, allowedRoles: [...new Set(body.allowedRoles)],
  } });
  res.status(201).json({ inviteId: row.id, token, expiresAt: row.expiresAt });
});
alphaRouter.delete('/admin/alpha/invites/:id', ...reviewer, async (req, res) => {
  const result = await (await getPrisma()).alphaCohortInvite.updateMany({ where: { id: id.parse(req.params.id) }, data: { revokedAt: new Date() } });
  if (!result.count) throw new NotFoundError();
  res.json({ revoked: true });
});
const plan = z.enum(['free', 'supporter', 'artist_pro', 'creators']).default('free');

async function activate(tx: Tx, userId: string, selected: z.output<typeof plan>) {
  if (selected === 'free') return;
  sandboxOnly();
  const invite = await tx.alphaCohortInvite.findFirst({ where: { redeemedById: userId, revokedAt: null, expiresAt: { gt: new Date() } } });
  if (!invite) throw new ForbiddenError('An active alpha invitation is required.');
  const access = mintAccess(invite.allowedRoles);
  if (selected === 'creators') {
    const account = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (account.creatorStatus === 'rejected') throw new ForbiddenError('Artist access requires review.');
    if (account.creatorStatus !== 'approved') {
      await tx.user.update({ where: { id: userId }, data: { creatorStatus: 'approved', role: 'creator' } });
    }
    await tx.alphaCohortInvite.update({ where: { id: invite.id }, data: {
      allowedRoles: ['listener', 'buyer', 'artist'], cohort: 'alpha-creators',
    } });
    // Each component is sponsored at most once. No live payment or verification is implied.
    await activate(tx, userId, 'artist_pro');
    await activate(tx, userId, 'supporter');
    return;
  }
  if (selected === 'supporter' && !access.collector) throw new ForbiddenError('Join Mint Creator to add collector access.');
  if (selected === 'artist_pro') {
    if (!access.artist) throw new ForbiddenError('An artist pass is required.');
    const artist = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (artist.creatorStatus !== 'approved') throw new ForbiddenError('Mint Artist requires an artist code.');
    if (invite.artistProUntil) {
      if (invite.artistProUntil <= new Date()) throw new ForbiddenError('Your Mint Artist trial has ended.');
      return;
    }
    const now = new Date();
    const until = nextAnniversary(now, now.getUTCDate());
    await tx.alphaCohortInvite.update({ where: { id: invite.id },
      data: { artistProUntil: until < invite.expiresAt ? until : invite.expiresAt } });
    return;
  }
  // A single sponsored sandbox period. Never debit a real payment method or renew the trial.
  const prior = await tx.supporterSubscription.findUnique({ where: { userId } });
  if (prior?.status === 'active' && prior.periodEnd > new Date()) return;
  if (prior) throw new ForbiddenError('Your trial has ended. Manage your pass in Account.');
  await fund(tx, userId, hash('alpha-credit:' + userId), 5990000n);
  await subscribe(tx, hash('alpha-pass:' + userId), userId);
  await tx.supporterSubscription.update({ where: { userId }, data: { cancelAtPeriodEnd: true } });
}

alphaRouter.post('/alpha/plan', ...member, async (req, res) => {
  const input = z.object({ plan, expectedCents: z.number().int().nonnegative().optional() }).strict().parse(req.body);
  const userId = actor(req);
  await serializable(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (input.plan === 'creators') {
      const current = await context(tx, userId);
      const access = mintAccess(current.allowedRoles);
      if (!access.current || access.both || input.expectedCents !== access.upgradeCents) throw new ForbiddenError('Your pass changed. Refresh and check the upgrade price.');
    }
    await activate(tx, userId, input.plan);
  });
  res.json(await context(await getPrisma(), userId));
});

alphaRouter.post('/alpha/redeem', ...user, async (req, res) => {
  const db = await getPrisma();
  await rateLimit(db, req, 'redeem');
  const input = z.union([z.object({ code: text(128), plan }).strict(), z.object({ token: text(128), plan }).strict()]).parse(req.body);
  const token = 'token' in input ? input.token : input.code;
  const userId = actor(req);
  const demo = env.NODE_ENV === 'development' && env.ALPHA_SANDBOX_MODE && userId === 'alpha-buyer' && req.get('X-Mint-Demo-Login') === 'true';
  const result = await serializable(async tx => {
    const account = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const where = { redeemedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, OR: [{ emailHash: null }, { emailHash: fingerprint(account.email.toLowerCase()) }] };
    const invite = await tx.alphaCohortInvite.findFirst({ where: { ...where, tokenHash: hash(token) } }) ??
      await tx.alphaCohortInvite.findFirst({ where: { ...where, reusable: true, tokenHash: hash(token.toUpperCase()) } });
    if (!invite || (demo && !invite.reusable)) throw new ForbiddenError('Invalid or expired invitation');
    const redeemedAt = new Date();
    const roles: AlphaRole[] = invite.cohort === 'alpha-artist' ? ['artist'] : invite.allowedRoles;
    const { artist, both } = mintAccess(roles);
    const tier = both ? 'creators' : artist ? 'artist_pro' : 'supporter';
    const selected = sponsoredCohorts.includes(invite.cohort) ? tier : input.plan;
    if (input.plan !== 'free' && input.plan !== tier) throw new ForbiddenError('Choose the plan matching your access code.');
    if (selected === 'creators' && !both) throw new ForbiddenError('Use a Mint Creator code.');
    if (invite.reusable) {
      sandboxOnly();

      if (demo) {
        const target = artist ? 'artist-lagos-alte' : 'alpha-buyer';
        if (!(await context(tx, target)).member) throw new ForbiddenError('Demo access expired.');
        const demoRoles: AlphaRole[] = artist ? roles : ['listener','buyer'];
        await tx.alphaCohortInvite.update({ where: { redeemedById: target }, data: { allowedRoles: demoRoles } });
        await activate(tx, target, selected);
        return { demoAccount: artist ? 'artist' : 'collector', ...await context(tx, target) };
      }
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const existing = await tx.alphaCohortInvite.findUnique({ where: { redeemedById: userId } });
      if (existing) {
        if (invite.cohort !== 'alpha-creators' || !both || existing.revokedAt) throw new ForbiddenError('This account already has an invitation.');
        if (existing.expiresAt < invite.expiresAt) {
          await tx.alphaCohortInvite.update({ where: { id: existing.id }, data: { expiresAt: invite.expiresAt } });
        }
        await activate(tx, userId, 'creators');
        return context(tx, userId);
      }
      await tx.alphaCohortInvite.create({ data: {
        tokenHash: hash(randomBytes(32).toString('hex')), issuedById: invite.issuedById, cohort: invite.cohort,
        redeemedAt, redeemedById: userId, expiresAt: invite.expiresAt, allowedRoles: roles, activeRole: roles[0],
      } });
      // Creator access is limited to this isolated sandbox. Human verification stays separate.
      if (artist) {
        if (account.creatorStatus === 'rejected') throw new ForbiddenError('Artist access requires review.');
        await tx.user.update({ where: { id: userId }, data: { creatorStatus: 'approved', role: 'creator' } });
      }
    } else {
      const updated = await tx.alphaCohortInvite.updateMany({ where: { ...where, id: invite.id },
        data: { redeemedAt, redeemedById: userId, activeRole: invite.allowedRoles[0] } });
      if (!updated.count) throw new ForbiddenError('Invalid or expired invitation');
    }
    await activate(tx, userId, selected);
    return { ...await context(tx, userId), redeemedAt };
  });
  res.json(result);
});
alphaRouter.post('/alpha/role', ...member, async (req, res) => {
  sandboxOnly();
  const input = z.object({ role }).strict().parse(req.body);
  const db = await getPrisma();
  if (!(await alphaAccess(db, actor(req))).allowedRoles.includes(input.role)) throw new ForbiddenError();
  const changed = await db.alphaCohortInvite.updateMany({ where: { redeemedById: actor(req), revokedAt: null, expiresAt: { gt: new Date() },
    allowedRoles: { has: input.role } }, data: { activeRole: input.role } });
  if (!changed.count) throw new ForbiddenError();
  res.json(await context(db, actor(req)));
});

alphaRouter.post('/alpha/feedback', ...member, async (req, res) => {
  const db = await getPrisma();
  await rateLimit(db, req, 'feedback');
  const { codes, ...body } = z.object({ category: z.enum(['bug', 'feature', 'usability', 'other']), message: text(2000),
    rating: z.number().int().min(1).max(5).optional(), screen: z.string().regex(/^[/a-zA-Z0-9_:-]{1,100}$/).optional(),
    clientVersion: z.string().regex(/^[\w.-]{1,40}$/).optional(), codes: z.array(z.string().regex(/^[A-Z_]{2,50}$/)).max(5).default([]),
  }).strict().parse(req.body);
  const { activeRole, cohort } = await context(db, actor(req));
  const message = body.message.replace(/https?:\/\/\S+|\S+@\S+|(?:bearer|token|secret)[:= ]+\S+/gi, '[redacted]');
  const feedback = await db.alphaFeedback.create({ data: { ...body, userId: actor(req), message, diagnostics: { codes, activeRole, cohort } }, select: { id: true, status: true } });
  res.status(201).json(feedback);
});
alphaRouter.post('/alpha/events', ...member, async (req, res) => {
  const body = z.object({ events: z.array(z.object({ eventId: z.string().uuid(), name: z.enum(['preview_ready', 'preview_error', 'drop_view', 'scene_join']),
    releaseId: id.optional(), elapsedMs: z.number().int().min(0).max(60000).optional() }).strict()).min(1).max(25) }).strict().parse(req.body);
  const result = await (await getPrisma()).alphaEvent.createMany({ data: body.events.map(event => ({ ...event, userId: actor(req) })), skipDuplicates: true });
  res.status(201).json({ accepted: result.count });
});
alphaRouter.get('/admin/alpha/feedback', ...reviewer, async (req, res) => {
  const query = z.object({ ...paging, status: status.optional() }).strict().parse(req.query);
  res.json(page(await (await getPrisma()).alphaFeedback.findMany({ ...pageQuery(query), where: { status: query.status } }), query.limit));
});
alphaRouter.patch('/admin/alpha/feedback/:id', ...reviewer, async (req, res) => {
  const data = z.object({ status }).strict().parse(req.body);
  const db = await getPrisma();
  const where = { id: id.parse(req.params.id) };
  if (!(await db.alphaFeedback.updateMany({ where, data })).count) throw new NotFoundError();
  res.json({ feedback: await db.alphaFeedback.findUnique({ where }) });
});

const listenerProfile = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/).nullable().optional(),
  city: z.string().trim().max(100).optional(),
  favoriteSongs: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,128}:[a-zA-Z0-9_-]{0,128}$/))
    .max(5).refine(values => new Set(values).size === values.length).optional(),
  bio: z.string().trim().max(500),
  photo: z.string().max(350000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/).nullable(),
  genres: z.array(text(80)).max(50),
  links: z.array(z.string().url().startsWith('https://').max(512)).max(5),
  // Older alpha clients may still submit this field.
  artists: z.array(text(100)).max(5).optional(),
}).strict();

// Match the collection's release:track keys. An album grants every track, while
// a single-track purchase or gift only grants that recording.
async function visibleFavorites(db: Tx, userId: string, keys: string[]) {
  if (!keys.length) return [];
  const releaseId = { in: keys.map(key => key.split(':')[0]) };
  const [purchases, gifts] = await Promise.all([
    db.purchase.findMany({ where: { collectorId: userId, releaseId, hidden: false },
      select: { releaseId: true, songKey: true, release: { select: { tracks: { select: { id: true } } } } } }),
    db.songGift.findMany({ where: { claimedById: userId, releaseId, hidden: false, trackId: { not: null },
      release: { purchases: { none: { collectorId: userId, songKey: '' } } } },
      select: { releaseId: true, trackId: true } }),
  ]);
  const owned = new Set(gifts.map(gift => gift.releaseId + ':' + gift.trackId));
  for (const purchase of purchases) {
    const tracks = purchase.release.tracks;
    if (!tracks.length && !purchase.songKey) owned.add(purchase.releaseId + ':');
    for (const track of tracks) {
      if (!purchase.songKey || purchase.songKey === track.id) owned.add(purchase.releaseId + ':' + track.id);
    }
  }
  return keys.filter(key => owned.has(key));
}

alphaRouter.get('/alpha/profile', ...member, async (req, res) => {
  const db = await getPrisma();
  const profile = await db.listenerProfile.findUnique({ where: { userId: actor(req) } });
  if (profile) profile.favoriteSongs = res.locals.alphaAccess?.collector === false ? [] :
    await visibleFavorites(db, profile.userId, profile.favoriteSongs);
  res.json({ profile });
});
alphaRouter.put('/alpha/profile', ...member, async (req, res) => {
  const data = listenerProfile.parse(req.body);
  const userId = actor(req);
  const db = await getPrisma();
  if (data.favoriteSongs?.length) {
    if (res.locals.alphaAccess?.collector === false) throw new ForbiddenError('Collector access required.');
    const valid = await visibleFavorites(db, userId, data.favoriteSongs);
    if (valid.length !== data.favoriteSongs.length) throw new AppError('Choose visible songs from your collection.');
  }
  try {
    const profile = await db.listenerProfile.upsert({ where: { userId }, create: { userId, artists: [], ...data }, update: data });
    res.json({ profile });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      throw new ConflictError('That username is taken. Try another one.');
    }
    throw error;
  }
});

alphaRouter.post('/alpha/demo-register', ...member, async (req, res) => {
  sandboxOnly();
  if (env.NODE_ENV !== 'development' || actor(req) !== 'alpha-buyer') throw new ForbiddenError();
  const db = await getPrisma();
  await rateLimit(db, req, 'demo-register');
  const { name } = z.object({ name: text(60) }).strict().parse(req.body);
  const userId = 'demo-' + randomBytes(24).toString('hex');
  await db.user.create({ data: {
    id: userId, name, email: userId + '@example.invalid', provider: 'fixture', providerAccountId: userId,
  } });
  res.status(201).json({ userId });
});

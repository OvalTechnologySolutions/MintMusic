import { randomBytes, createHmac } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, id, member, page, pageQuery, paging, rateLimit, reviewer, slug, text, user } from '../../middleware/alpha.js';
import { environment, hash, sandboxOnly, type Tx } from '../../services/ledger.js';

export const alphaRouter = Router();
const role = z.enum(['listener', 'buyer', 'artist']);
const status = z.enum(['new', 'triaged', 'resolved']);
const fingerprint = (value: string) => createHmac('sha256', env.INTERNAL_API_SECRET).update(value).digest('hex');

async function context(db: Tx, userId: string) {
  const invite = await db.alphaCohortInvite.findFirst({ where: { redeemedById: userId, revokedAt: null, expiresAt: { gt: new Date() } } });
  return { mode: environment, sandbox: env.ALPHA_SANDBOX_MODE, member: !!invite || !env.ALPHA_INVITE_REQUIRED,
    cohort: invite?.cohort ?? null, allowedRoles: invite?.allowedRoles ?? [], activeRole: invite?.activeRole ?? null };
}
alphaRouter.get('/alpha/me', ...user, async (req, res) => {
  res.json(await context(await getPrisma(), actor(req)));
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
alphaRouter.post('/alpha/redeem', ...user, async (req, res) => {
  const db = await getPrisma();
  await rateLimit(db, req, 'redeem');
  const input = z.union([z.object({ code: text(128) }).strict(), z.object({ token: text(128) }).strict()]).parse(req.body);
  const tokenHash = hash('token' in input ? input.token : input.code);
  const userId = actor(req);
  const result = await db.$transaction(async tx => {
    const account = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const where = { tokenHash, redeemedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, OR: [{ emailHash: null }, { emailHash: fingerprint(account.email.toLowerCase()) }] };
    const invite = await tx.alphaCohortInvite.findFirst({ where });
    if (!invite) throw new ForbiddenError('Invalid or expired invitation');
    const redeemedAt = new Date();
    const updated = await tx.alphaCohortInvite.updateMany({ where, data: { redeemedAt, redeemedById: userId, activeRole: invite.allowedRoles[0] } });
    if (!updated.count) throw new ForbiddenError('Invalid or expired invitation');
    return { ...await context(tx, userId), redeemedAt };
  });
  res.json(result);
});
alphaRouter.post('/alpha/role', ...member, async (req, res) => {
  sandboxOnly();
  const input = z.object({ role }).strict().parse(req.body);
  const db = await getPrisma();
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
  const body = z.object({ events: z.array(z.object({ eventId: z.string().uuid(), name: z.enum(['hook_ready', 'hook_error', 'drop_view', 'scene_join']),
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
  bio: z.string().trim().max(500),
  photo: z.string().max(350000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/).nullable(),
  genres: z.array(text(80)).max(50),
  links: z.array(z.string().url().startsWith('https://').max(512)).max(5),
  artists: z.array(text(100)).max(5),
}).strict();

alphaRouter.get('/alpha/profile', ...member, async (req, res) => {
  const profile = await (await getPrisma()).listenerProfile.findUnique({ where: { userId: actor(req) } });
  res.json({ profile });
});
alphaRouter.put('/alpha/profile', ...member, async (req, res) => {
  const data = listenerProfile.parse(req.body);
  const userId = actor(req);
  const profile = await (await getPrisma()).listenerProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  res.json({ profile });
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
    invite: { create: { issuedBy: { connect: { id: 'alpha-reviewer' } }, cohort: 'fixtures',
      tokenHash: hash(randomBytes(32).toString('hex')), redeemedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86400000),
      allowedRoles: ['listener','buyer'], activeRole: 'listener' } },
  } });
  res.status(201).json({ userId });
});

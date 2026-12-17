import { Router } from 'express';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, id, member, page, pageQuery, paging, reviewer } from '../../middleware/alpha.js';
import { json } from '../../services/ledger.js';
import { poolShares, settle, subscribe } from '../../services/supporter.js';
import { empty, mutation } from './mutation.js';

export const supporterRouter = Router();
supporterRouter.get(['/supporter/me', '/supporter-pass'], ...member, async (req, res) => {
  const db = await getPrisma();
  const userId = actor(req);
  const subscription = await db.supporterSubscription.findUnique({ where: { userId } });
  const pool = subscription && await db.monthlyPayoutPool.findFirst({ where: { subscriptionId: subscription.id, status: 'open' }, orderBy: { periodStart: 'desc' } });
  res.json(json({ subscription, pool, allocationPreview: pool ? await poolShares(db, userId, pool) : [] }));
});
supporterRouter.get('/supporter/history', ...member, async (req, res) => {
  const query = z.object(paging).strict().parse(req.query);
  const rows = await (await getPrisma()).monthlyPayoutPool.findMany({ ...pageQuery(query), where: { subscription: { userId: actor(req) } }, include: { allocations: true } });
  res.json(json(page(rows, query.limit)));
});
supporterRouter.post(['/supporter/subscribe', '/supporter-pass'], ...member, mutation('subscribe', empty, (tx, key, userId) => subscribe(tx, key, userId)));
const cancel = mutation('cancel', empty, async (tx, _key, userId) => {
  const sub = await tx.supporterSubscription.findFirst({ where: { userId, status: 'active' } });
  if (!sub) throw new NotFoundError();
  const subscription = await tx.supporterSubscription.update({ where: { userId }, data: { cancelAtPeriodEnd: true, cancelledAt: sub.cancelledAt ?? new Date() } });
  return { status: 200, body: { subscription } };
});
supporterRouter.post('/supporter/cancel', ...member, cancel);
supporterRouter.delete('/supporter-pass', ...member, cancel);
supporterRouter.post('/admin/supporter/settle', ...reviewer, mutation('settle', z.object({ poolId: id }).strict(), (tx, _key, _userId, input) => settle(tx, input.poolId)));

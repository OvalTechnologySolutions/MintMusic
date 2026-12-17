import { Router } from 'express';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { getPrisma } from '../../lib/prisma.js';
import { actor, creator, https, id, page, pageQuery, paging, rateLimit, slug, text } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';
import { environment, hash, type Tx } from '../../services/ledger.js';

export const epkRouter = Router();
const epkSlug = slug.refine(value => value !== 'me');
const inquiryStatus = z.enum(['new', 'contacted', 'accepted', 'declined', 'archived']);
const period = z.object({ days: z.coerce.number().refine(value => [7, 30, 90].includes(value)).default(30) }).strict();
const since = (days: number) => new Date(Date.now() - days * 86400000);

async function demand(db: Tx, creatorId: string, days: number) {
  const start = since(days);
  const rows = await db.$queryRaw<{ city: string | null; countryCode: string; listeners: number }[]>`
    SELECT play.city, play.country_code AS "countryCode", count(DISTINCT play.user_id)::integer AS listeners
    FROM play_events play JOIN releases release ON release.id = play.release_id
    WHERE release.creator_id = ${creatorId} AND play.created_at >= ${start} AND play.kind = 'full'
      AND play.listened_ms > 0 AND play.session_id IS NOT NULL AND play.country_code IS NOT NULL
      AND play.exclusion_reason IS NULL AND play.user_id <> ${creatorId}
    GROUP BY GROUPING SETS ((play.country_code,play.city), (play.country_code))
    HAVING count(DISTINCT play.user_id) >= 5 AND (grouping(play.city) = 1 OR play.city IS NOT NULL)
    ORDER BY listeners DESC, play.country_code, play.city`;
  const [previews] = await db.$queryRaw<{ previewStarts: number; conversions: number }[]>`
    SELECT count(DISTINCT preview.id)::integer AS "previewStarts", count(DISTINCT expanded.id)::integer AS conversions
    FROM playback_sessions preview JOIN releases release ON release.id = preview.release_id
    JOIN play_events started ON started.session_id = preview.id AND started.listened_ms > 0 AND NOT started.synthetic
    LEFT JOIN playback_sessions expanded ON expanded.parent_hook_session_id = preview.id
      AND expanded.created_at < preview.created_at + interval '60 seconds'
      AND EXISTS (SELECT 1 FROM play_events event WHERE event.session_id = expanded.id AND event.listened_ms > 0 AND NOT event.synthetic)
    WHERE preview.kind = 'hook' AND preview.created_at >= ${start} AND release.creator_id = ${creatorId}`;
  return { periodDays: days, cities: rows.filter(row => row.city), countries: rows.filter(row => !row.city).map(({ countryCode, listeners }) => ({ countryCode, listeners })), ...previews };
}

epkRouter.get('/analytics/heatmap', ...creator, async (req, res) => {
  const db = await getPrisma();
  if (environment === 'sandbox' && !await db.alphaCohortInvite.findFirst({
    where: { redeemedById: actor(req), revokedAt: null, expiresAt: { gt: new Date() }, artistProUntil: { gt: new Date() } },
  })) throw new AppError('Mint Artist is required for listener demand.', 403, 'PRO_REQUIRED');
  res.json(await demand(db, actor(req), period.parse(req.query).days));
});
epkRouter.get('/analytics/earnings', ...creator, async (req, res) => {
  const { days } = period.parse(req.query);
  const rows = await (await getPrisma()).$queryRaw<{ kind: string; net: string; gross: string }[]>`
    SELECT journal.kind, sum(lines.net)::text AS net, sum(journal.gross_micros)::text AS gross FROM wallet_transactions journal
    JOIN (SELECT entry.transaction_id, sum(entry.amount_micros) AS net FROM ledger_entries entry
      JOIN wallet_accounts account ON account.id = entry.account_id
      WHERE account.owner_id = ${actor(req)} AND account.kind IN ('earnings','seller') GROUP BY entry.transaction_id) lines
      ON lines.transaction_id = journal.id WHERE journal.created_at >= ${since(days)} AND journal.environment::text = ${environment}
    GROUP BY journal.kind`;
  res.json({ grossMicros: String(rows.reduce((total, row) => total + BigInt(row.gross), 0n)),
    netMicros: String(rows.reduce((total, row) => total + BigInt(row.net), 0n)), byChannel: Object.fromEntries(rows.map(row => [row.kind, row.net])) });
});

epkRouter.get('/epks/me', ...creator, async (req, res) => {
  const creatorId = actor(req);
  const epk = await (await getPrisma()).dynamicEpk.upsert({ where: { creatorId }, create: { creatorId, slug: `artist-${hash(creatorId).slice(0, 12)}` }, update: {} });
  res.json({ epk });
});
epkRouter.put('/epks/me', ...creator, async (req, res) => {
  const input = z.object({ slug: epkSlug, headline: text(200).nullish(), bio: text(5000).nullish(), techRider: text(5000).nullish(), techRiderUrl: https.nullish(),
    pressLinks: z.array(z.object({ label: text(100), url: https }).strict()).max(20).optional(), pressPhotos: z.array(https).max(20).optional(),
    highlights: z.array(text(300)).max(20).optional(), published: z.boolean(), bookingEnabled: z.boolean() }).strict().parse(req.body);
  const creatorId = actor(req);
  const db = await getPrisma();
  if (await db.dynamicEpk.findFirst({ where: { slug: input.slug, creatorId: { not: creatorId } } })) throw new AppError('Slug unavailable', 409, 'SLUG_TAKEN');
  const epk = await db.dynamicEpk.upsert({ where: { creatorId }, create: { creatorId, ...input }, update: input });
  res.json({ epk });
});
epkRouter.get('/epks/:slug', ensureDatabase, async (req, res) => {
  const db = await getPrisma();
  const row = await db.dynamicEpk.findFirst({ where: { slug: epkSlug.parse(req.params.slug), published: true, creator: { creatorStatus: 'approved' } },
    include: { creator: { select: { name: true, creatorProfile: true, verifications: { where: { status: 'approved' }, select: { id: true } },
      releases: { where: { published: true }, orderBy: { publishedAt: 'desc' }, take: 50,
        select: { id: true, title: true, coverUrl: true, priceCents: true, syncEnabled: true, syncTiers: true, offerType: true } } } } } });
  if (!row) throw new NotFoundError();
  const { creator: profile, ...epk } = row;
  const metrics = await demand(db, epk.creatorId, 30);
  const verified = !!profile.verifications.length;
  res.json({ epk, artist: { displayName: profile.name, ...profile.creatorProfile, verified },
    releases: profile.releases.map(release => ({ ...release, syncEnabled: verified && release.syncEnabled })), metrics: { ...metrics, cities: metrics.cities.slice(0, 5) } });
});
epkRouter.post('/epks/:slug/inquiries', ensureDatabase, async (req, res) => {
  const db = await getPrisma();
  const input = z.object({ contactName: text(120), email: z.string().email().max(254), organization: text(160).nullish(), city: text(100).nullish(),
    eventDate: z.string().datetime().nullish(), budgetCents: z.number().int().min(0).max(100000000).nullish(), message: text(3000) }).strict().parse(req.body);
  const epk = await db.dynamicEpk.findFirst({ where: { slug: epkSlug.parse(req.params.slug), published: true, bookingEnabled: true, creator: { creatorStatus: 'approved' } } });
  if (!epk) throw new NotFoundError();
  await rateLimit(db, req, `inquiry:${epk.id}`, 5, 3600);
  const inquiry = await db.bookingInquiry.create({ data: { epkId: epk.id, ...input }, select: { id: true, status: true } });
  res.status(201).json(inquiry);
});
epkRouter.get('/bookings', ...creator, async (req, res) => {
  const query = z.object({ ...paging, status: inquiryStatus.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).bookingInquiry.findMany({ ...pageQuery(query), where: { epk: { creatorId: actor(req) }, status: query.status } });
  res.json(page(rows, query.limit));
});
epkRouter.patch('/bookings/:id', ...creator, async (req, res) => {
  const data = z.object({ status: inquiryStatus }).strict().parse(req.body);
  const db = await getPrisma();
  const where = { id: id.parse(req.params.id), epk: { creatorId: actor(req) } };
  if (!(await db.bookingInquiry.updateMany({ where, data })).count) throw new NotFoundError();
  res.json({ inquiry: await db.bookingInquiry.findFirst({ where }) });
});

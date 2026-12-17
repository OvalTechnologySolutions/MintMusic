import { Router } from 'express';
import { z } from 'zod';
import { EDITION_LIMITS } from '@mintmusic/shared';
import type { CollectorEdition } from '@prisma/client';
import { actor, requireCollector, creator, id, member, page, pageQuery, paging, text } from '../../middleware/alpha.js';
import { ensureDatabase } from '../../middleware/async-handler.js';
import { AppError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { micros } from '../../lib/money.js';
import { getPrisma } from '../../lib/prisma.js';
import { hash, post, royalties, sandboxOnly, serializable, wallet, type Tx } from '../../services/ledger.js';
import { offering } from '../../services/rights.js';
import { empty, mutation } from './mutation.js';

export const marketRouter = Router();
const tier = z.enum(['discovery', 'core']);
const price = z.number().int().min(300).max(2500);
const confirmation = z.object({ expectedPriceCents: z.number().int().positive() }).strict();
const day = 86400000;
const publicListing = { id: true, editionId: true, priceCents: true, status: true, createdAt: true } as const;
// Issued series are immutable. Display the current layout benefit for the two Dawn series only.
function badgeDetails(series: { id: string; title: string; perks: string[] }) {
  if (series.id === 'alpha-discovery') return {
    title: 'Mint Discovery Badge', perks: ['Numbered Dawn badge', 'Unlocks the limited-edition Chrome Mint layout'],
  };
  if (series.id === 'alpha-core') return {
    title: 'Mint Core Badge', perks: ['Numbered Dawn badge', 'Unlocks the limited-edition Gold Mint layout'],
  };
  return { title: series.title, perks: series.perks };
}

function editionDto(row: CollectorEdition, supply: number) {
  return { id: row.id, seriesId: row.seriesId, serialNumber: row.serialNumber, acquiredAt: row.acquiredAt, transferCount: row.transferCount, supply };
}
function checkPrice(actual: number, expected: number) {
  if (actual !== expected) throw new AppError('Offer changed', 409, 'PRICE_CHANGED');
}
async function velocity(tx: Tx, userId: string) {
  const count = await tx.collectorTransfer.count({ where: { fromUserId: { not: null }, createdAt: { gt: new Date(Date.now() - day) },
    OR: [{ fromUserId: userId }, { toUserId: userId }] } });
  if (count >= 5) throw new AppError('Daily resale limit', 429, 'TRADE_VELOCITY_EXCEEDED');
}

marketRouter.get(['/market/series', '/series'], ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, releaseId: id.optional(), tier: tier.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).collectorSeries.findMany({ ...pageQuery(query), where: { published: true, releaseId: query.releaseId,
    tier: query.tier, release: { published: true, creator: { verifications: { some: { status: 'approved' } } } } },
    include: { _count: { select: { editions: { where: { ownerId: null } } } } } });
  res.json(page(rows.map(({ _count, ...row }) => ({ ...row, ...badgeDetails(row), available: _count.editions })), query.limit));
});

marketRouter.post(['/market/series', '/series'], ...creator, async (req, res) => {
  sandboxOnly();
  const body = z.object({ releaseId: id, title: text(160), tier, supply: z.number().int(), primaryPriceCents: z.number().int(), perks: z.array(text(250)).max(20) }).strict().parse(req.body);
  const limits = EDITION_LIMITS[body.tier];
  if (body.supply < limits.minSupply || body.supply > limits.maxSupply || body.primaryPriceCents < limits.minPrice || body.primaryPriceCents > limits.maxPrice) {
    throw new AppError('Price or supply outside tier', 400, 'VALIDATION_ERROR');
  }
  const series = await serializable(async tx => {
    const release = await offering(tx, body.releaseId);
    if (release.creatorId !== actor(req)) throw new ForbiddenError();
    return tx.collectorSeries.create({ data: { ...body, published: true, editions: {
      createMany: { data: Array.from({ length: body.supply }, (_, index) => ({ serialNumber: index + 1 })) },
    } } });
  });
  res.status(201).json({ series: { ...series, available: series.supply } });
});

marketRouter.post(['/market/series/:id/purchase', '/series/:id/buy'], ...member, requireCollector, mutation('edition_primary', confirmation, async (tx, key, buyer, body, seriesId) => {
  await tx.$queryRaw`SELECT id FROM collector_series WHERE id = ${seriesId} FOR UPDATE`;
  const series = await tx.collectorSeries.findFirst({ where: { id: seriesId, published: true } });
  if (!series) throw new NotFoundError();
  const release = await offering(tx, series.releaseId, buyer);
  checkPrice(series.primaryPriceCents, body.expectedPriceCents);
  if (await tx.collectorEdition.findFirst({ where: { seriesId, primaryBuyerId: buyer } })) throw new AppError('Primary limit reached', 409, 'ALREADY_OWNED');
  const next = await tx.collectorEdition.findFirst({ where: { seriesId, ownerId: null }, orderBy: { serialNumber: 'asc' } });
  if (!next) throw new AppError('Sold out', 409, 'SOLD_OUT');
  const gross = micros(series.primaryPriceCents);
  const artistMicros = gross * 80n / 100n;
  const platformMicros = gross - artistMicros;
  const transaction = await post(tx, buyer, 'edition_primary', key, [
    { kind: 'spending', ownerId: buyer, amount: -gross }, ...royalties(artistMicros, release.splits), { kind: 'platform', amount: platformMicros },
  ], { editionId: next.id, releaseId: release.id, splits: release.splits, rightsVersion: release.rightsVersion });
  const edition = await tx.collectorEdition.update({ where: { id: next.id }, data: { ownerId: buyer, primaryBuyerId: buyer, acquiredAt: new Date(), transferCount: 1 } });
  await tx.collectorTransfer.create({ data: { editionId: next.id, toUserId: buyer, walletTransactionId: transaction.id, priceCents: series.primaryPriceCents, artistMicros, platformMicros, sellerMicros: 0n } });
  return { transactionId: transaction.id, body: { transaction, edition: editionDto(edition, series.supply), wallet: await wallet(tx, buyer) } };
}));

marketRouter.get('/market/editions/mine', ...member, async (req, res) => {
  const query = z.object(paging).strict().parse(req.query);
  const rows = await (await getPrisma()).collectorEdition.findMany({
    ...pageQuery(query), where: { ownerId: actor(req) },
    include: { series: true, listings: { where: { status: 'active' }, select: { priceCents: true } } },
  });
  res.json(page(rows.map(row => ({ ...editionDto(row, row.series.supply), ...badgeDetails(row.series),
    tier: row.series.tier, priceCents: row.listings[0]?.priceCents ?? row.series.primaryPriceCents,
    hidden: row.hidden, first100: row.primaryBuyerId === actor(req) && row.serialNumber <= 100 })), query.limit));
});

marketRouter.get(['/market/editions/:id', '/editions/:id'], ensureDatabase, async (req, res) => {
  const row = await (await getPrisma()).collectorEdition.findFirst({ where: { id: id.parse(req.params.id), series: { published: true } }, include: {
    series: true, transfers: { orderBy: { createdAt: 'asc' } }, listings: { where: { status: 'active' }, select: publicListing },
  } });
  if (!row) throw new NotFoundError();
  res.json({ edition: editionDto(row, row.series.supply), activeListing: row.listings[0], provenance: row.transfers.map(transfer => ({
    collector: hash(`${row.id}:${transfer.toUserId}`).slice(0, 12), priceCents: transfer.priceCents, createdAt: transfer.createdAt,
  })) });
});

marketRouter.get(['/market/listings', '/listings'], ensureDatabase, async (req, res) => {
  const query = z.object({ ...paging, seriesId: id.optional() }).strict().parse(req.query);
  const rows = await (await getPrisma()).collectorListing.findMany({ ...pageQuery(query), where: { status: 'active', edition: { seriesId: query.seriesId } }, select: publicListing });
  res.json(page(rows, query.limit));
});

marketRouter.post(['/market/listings', '/editions/:id/listings'], ...member, requireCollector, mutation('listing', z.object({ editionId: id.optional(), priceCents: price }).strict(), async (tx, _key, sellerId, body, resource, req) => {
  const editionId = id.parse(resource || body.editionId);
  if (resource && body.editionId && resource !== body.editionId) throw new AppError('Edition mismatch', 400, 'VALIDATION_ERROR');
  await tx.$queryRaw`SELECT id FROM collector_editions WHERE id = ${editionId} FOR UPDATE`;
  const edition = await tx.collectorEdition.findFirst({ where: { id: editionId, ownerId: sellerId } });
  if (!edition?.acquiredAt) throw new ForbiddenError();
  const wait = edition.acquiredAt.getTime() + day - Date.now();
  if (wait > 0) {
    req.res?.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
    throw new AppError('Wait 24 hours before listing', 429, 'TRADE_COOLDOWN');
  }
  await velocity(tx, sellerId);
  const listing = await tx.collectorListing.create({ data: { sellerId, editionId, priceCents: body.priceCents }, select: publicListing });
  return { body: { listing } };
}));

marketRouter.delete(['/market/listings/:id', '/listings/:id'], ...member, requireCollector, mutation('listing_cancel', empty, async (tx, _key, sellerId, _body, listingId) => {
  const cancelled = await tx.collectorListing.updateMany({ where: { id: listingId, sellerId, status: 'active' }, data: { status: 'cancelled', cancelledAt: new Date() } });
  if (!cancelled.count) throw new AppError('Listing unavailable', 409, 'LISTING_UNAVAILABLE');
  return { status: 200, body: { listing: await tx.collectorListing.findUnique({ where: { id: listingId }, select: publicListing }) } };
}));

marketRouter.post(['/market/listings/:id/purchase', '/listings/:id/buy'], ...member, requireCollector, mutation('edition_resale', confirmation, async (tx, key, buyerId, body, listingId) => {
  await tx.$queryRaw`SELECT id FROM collector_listings WHERE id = ${listingId} FOR UPDATE`;
  const listing = await tx.collectorListing.findFirst({ where: { id: listingId, status: 'active' }, include: { edition: { include: { series: true } } } });
  if (!listing || listing.edition.ownerId !== listing.sellerId) throw new AppError('Listing unavailable', 409, 'LISTING_UNAVAILABLE');
  const { sellerId, editionId, priceCents } = listing;
  if (sellerId === buyerId) throw new ForbiddenError();
  checkPrice(priceCents, body.expectedPriceCents);
  const release = await offering(tx, listing.edition.series.releaseId, buyerId);
  await velocity(tx, buyerId);
  await velocity(tx, sellerId);
  if (await tx.collectorTransfer.findFirst({ where: { editionId, fromUserId: buyerId, createdAt: { gt: new Date(Date.now() - 30 * day) } } })) {
    throw new AppError('Reacquisition cooldown', 429, 'TRADE_COOLDOWN');
  }
  const gross = micros(priceCents);
  const artistMicros = gross / 10n;
  const platformMicros = gross / 20n;
  const sellerMicros = gross - artistMicros - platformMicros;
  const transaction = await post(tx, buyerId, 'edition_resale', key, [
    { kind: 'spending', ownerId: buyerId, amount: -gross }, { kind: 'seller', ownerId: sellerId, amount: sellerMicros },
    ...royalties(artistMicros, release.splits), { kind: 'platform', amount: platformMicros },
  ], { editionId, listingId, releaseId: release.id, splits: release.splits, rightsVersion: release.rightsVersion });
  const now = new Date();
  await tx.collectorListing.update({ where: { id: listingId }, data: { status: 'sold', buyerId, soldAt: now } });
  const edition = await tx.collectorEdition.update({ where: { id: editionId }, data: { ownerId: buyerId, hidden: false, acquiredAt: now, transferCount: { increment: 1 } } });
  await tx.collectorTransfer.create({ data: { listingId, editionId, fromUserId: sellerId, toUserId: buyerId, priceCents, artistMicros, platformMicros, sellerMicros, walletTransactionId: transaction.id } });
  return { transactionId: transaction.id, body: { transaction, edition: editionDto(edition, listing.edition.series.supply), wallet: await wallet(tx, buyerId) } };
}));

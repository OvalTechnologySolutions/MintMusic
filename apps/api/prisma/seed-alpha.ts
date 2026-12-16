import { randomBytes } from 'node:crypto';
import { TERMS_VERSION } from '@mintmusic/shared';
import { env } from '../src/config/env.js';
import { assertLedgerMode, disconnectPrisma, getPrisma } from '../src/lib/prisma.js';
import { command, fund, hash, post, sandboxOnly } from '../src/services/ledger.js';

const scenes = [
  ['lagos-alte', 'Lagos Alté', 'Lagos', 'NG', 'alte', 'Indigo Garden'],
  ['mexico-city-indie', 'Mexico City Indie', 'Mexico City', 'MX', 'indie', 'Casa Violeta'],
  ['austin-indie', 'Austin Indie', 'Austin', 'US', 'indie', 'River Echo'],
  ['london-garage', 'London Garage', 'London', 'GB', 'garage', 'Copper Rail'],
  ['atlanta-hip-hop', 'Atlanta Hip-Hop', 'Atlanta', 'US', 'hip-hop', 'Peachtree Echo'],
  ['new-york-hip-hop', 'New York Hip-Hop', 'New York', 'US', 'hip-hop', 'Borough Lines'],
  ['detroit-techno', 'Detroit Techno', 'Detroit', 'US', 'techno', 'Relay Pattern'],
  ['berlin-techno', 'Berlin Techno', 'Berlin', 'DE', 'techno', 'Transit Signal'],
  ['chicago-house', 'Chicago House', 'Chicago', 'US', 'house', 'Lake Street Club'],
  ['johannesburg-house', 'Johannesburg House', 'Johannesburg', 'ZA', 'house', 'Velvet Circuit'],
  ['kingston-reggae', 'Kingston Reggae', 'Kingston', 'JM', 'reggae', 'Harbour Sun'],
  ['san-juan-reggaeton', 'San Juan Reggaetón', 'San Juan', 'PR', 'reggaeton', 'Isla Noche'],
  ['medellin-reggaeton', 'Medellín Reggaetón', 'Medellín', 'CO', 'reggaeton', 'Luz del Valle'],
  ['nashville-country', 'Nashville Country', 'Nashville', 'US', 'country', 'Hollow Creek'],
  ['new-orleans-jazz', 'New Orleans Jazz', 'New Orleans', 'US', 'jazz', 'Canal Trio'],
  ['tokyo-jazz', 'Tokyo Jazz', 'Tokyo', 'JP', 'jazz', 'Night Lanterns'],
  ['seoul-k-pop', 'Seoul K-Pop', 'Seoul', 'KR', 'k-pop', 'Prism Arcade'],
  ['lagos-afrobeats', 'Lagos Afrobeats', 'Lagos', 'NG', 'afrobeats', 'Palm Avenue'],
  ['accra-afrobeats', 'Accra Afrobeats', 'Accra', 'GH', 'afrobeats', 'Gold Coast Echo'],
  ['philadelphia-rnb', 'Philadelphia R&B', 'Philadelphia', 'US', 'rnb', 'Satin Hours'],
  ['toronto-rnb', 'Toronto R&B', 'Toronto', 'CA', 'rnb', 'North Window'],
  ['manchester-rock', 'Manchester Rock', 'Manchester', 'GB', 'rock', 'The Overpasses'],
  ['seattle-rock', 'Seattle Rock', 'Seattle', 'US', 'rock', 'Rain Atlas'],
  ['memphis-blues', 'Memphis Blues', 'Memphis', 'US', 'blues', 'Delta Line'],
  ['pretoria-amapiano', 'Pretoria Amapiano', 'Pretoria', 'ZA', 'amapiano', 'After Rain'],
  ['london-grime', 'London Grime', 'London', 'GB', 'grime', 'Eastbound Static'],
];

async function seed() {
  sandboxOnly();
  if (env.NODE_ENV === 'production') throw new Error('Do not seed production');
  await assertLedgerMode();
  const db = await getPrisma();
  if (await db.walletAccount.count({ where: { environment: 'live' } })) throw new Error('Live ledger detected');
  const expiresAt = new Date(Date.now() + 90 * 86400000);
  const reviewer = 'alpha-reviewer';
  const users = [reviewer, 'alpha-buyer', 'alpha-seller', 'alpha-pending', ...scenes.map(([slug]) => `artist-${slug}`),
    ...Array.from({ length: 7 }, (_, index) => `demo-fan-${index}`)];
  for (const userId of users) {
    const artist = userId.startsWith('artist-') || userId === 'alpha-pending';
    const account = await db.user.upsert({ where: { id: userId }, update: {}, create: {
      id: userId, name: userId, email: `${userId}@example.invalid`, provider: 'fixture', providerAccountId: userId,
      creatorStatus: artist ? 'approved' : 'none', role: artist ? 'creator' : 'collector',
    } });
    if (account.provider !== 'fixture') throw new Error('Fixture identity conflict');
    await db.alphaCohortInvite.upsert({ where: { id: `invite-${userId}` }, update: {}, create: {
      id: `invite-${userId}`, issuedById: reviewer, tokenHash: hash(randomBytes(32).toString('hex')), redeemedById: userId,
      redeemedAt: new Date(), cohort: 'fixtures', expiresAt, allowedRoles: artist ? ['artist','listener'] : ['listener','buyer'], activeRole: artist ? 'artist' : 'listener',
    } });
  }
  await db.humanVerification.upsert({ where: { id: 'demo-pending' }, update: {}, create: { id: 'demo-pending', creatorId: 'alpha-pending',
    attestedAt: new Date(), attestationVersion: TERMS_VERSION, proofProfileUrl: 'https://example.invalid/demo-pending' } });
  for (const [slug, name, city, countryCode, genre, displayName] of scenes) {
    const creatorId = `artist-${slug}`;
    await db.scene.upsert({ where: { slug }, update: {}, create: { slug, name, city, countryCode, genre } });
    await db.creatorProfile.upsert({ where: { userId: creatorId }, update: {}, create: { userId: creatorId, city, countryCode, displayName, sceneSlug: slug, genreTags: [genre] } });
    await db.humanVerification.upsert({ where: { id: `verified-${slug}` }, update: {}, create: { id: `verified-${slug}`, creatorId,
      attestationVersion: TERMS_VERSION, attestedAt: new Date(), status: 'approved', reviewerId: reviewer, reviewedAt: new Date() } });
    await db.dynamicEpk.upsert({ where: { creatorId }, update: {}, create: { creatorId, slug, published: true, bio: `${displayName} • ${name} sandbox artist` } });
    for (let index = 0; index < 4; index++) {
      const drop = index === 3;
      const releaseId = `${slug}-${drop ? 'drop' : index}`;
      const mediaAssetId = `audio-${releaseId}`;
      const durationMs = drop ? 30000 : 60000;
      await db.mediaAsset.upsert({ where: { id: mediaAssetId }, update: {}, create: {
        id: mediaAssetId, creatorId, filename: `${mediaAssetId}.wav`, mimeType: 'audio/wav', format: 'wav', processingStatus: 'ready',
        isDemo: true, byteSize: BigInt(44 + durationMs * 32), durationMs, storageKey: `demo/${mediaAssetId}.wav`,
        ...(!drop ? { hookStartMs: 5000, hookEndMs: 20000, hookStatus: 'ready', hookRevision: 1, hookStorageKey: `demo/${mediaAssetId}/1.wav` } : {}),
      } });
      await db.release.upsert({ where: { id: releaseId }, update: {}, create: {
        id: releaseId, creatorId, mediaAssetId, title: `${displayName} — ${['Dawn','After Hours','Low Tide','Studio cut'][index]}`,
        sceneSlug: slug, type: 'single', published: true, publishedAt: new Date(), offerType: drop ? 'micro_drop' : 'standard',
        priceCents: drop ? 25 : 0, streamPolicy: drop ? 'owned' : 'public_full', genreTags: [genre], tempoBpm: 90 + index * 15,
        freshnessTier: index === 1 ? 'rising' : 'new_release', moodTags: [index % 2 ? 'energetic' : 'chill'], syncEnabled: !drop,
        syncTiers: drop ? [] : ['creator','commercial'], rightsAttestedAt: new Date(), rightsVersion: TERMS_VERSION,
        splits: { create: { beneficiaryId: creatorId, shareBps: 10000 } },
      } });
      if (index === 0) {
        for (let fan = 0; fan < 7; fan++) {
          const userId = `demo-fan-${fan}`;
          const sessionId = `demo-${releaseId}-${fan}`;
          await db.playbackSession.upsert({ where: { id: sessionId }, update: {}, create: {
            id: sessionId, userId, releaseId, mediaAssetId, tokenHash: hash(sessionId), expiresAt: new Date(), closedAt: new Date(),
            events: { create: { userId, releaseId, synthetic: true, city: fan < 5 ? city : 'Other', countryCode, sceneSlug: slug, listenedMs: 30000, source: 'discovery' } },
          } });
        }
      }
    }
  }
  const album = await db.release.upsert({
    where: { id: 'lagos-alte-album' }, update: {},
    create: {
      id: 'lagos-alte-album', creatorId: 'artist-lagos-alte', title: 'Coastal Hours', type: 'album',
      priceCents: 0, published: true, publishedAt: new Date(), rightsAttestedAt: new Date(), rightsVersion: TERMS_VERSION,
      splits: { create: { beneficiaryId: 'artist-lagos-alte', shareBps: 10000 } },
      tracks: { create: ['Dawn', 'After Hours', 'Low Tide'].map((title, index) => ({
        title, trackNumber: index + 1, mediaAssetId: 'audio-lagos-alte-' + index, durationMs: 60000,
      })) },
    },
  });
  await db.purchase.upsert({
    where: { collectorId_releaseId: { collectorId: 'alpha-buyer', releaseId: album.id } },
    update: {}, create: { collectorId: 'alpha-buyer', releaseId: album.id, amountCents: 0 },
  });
  for (const userId of ['alpha-buyer', 'alpha-seller']) {
    await command(userId, 'seed', 'alpha-seed-balance-v1', {}, (tx, key) => fund(tx, userId, key, 150000000n));
  }
  for (const tier of ['discovery','core'] as const) {
    const supply = tier === 'discovery' ? 250 : 50;
    const seriesId = `alpha-${tier}`;
    await db.collectorSeries.upsert({ where: { id: seriesId }, update: {}, create: {
      id: seriesId, releaseId: 'lagos-alte-0', tier, title: `Dawn ${tier}`, published: true, supply, primaryPriceCents: tier === 'discovery' ? 300 : 999,
      perks: ['Numbered discoverer badge'], editions: { createMany: { data: Array.from({ length: supply }, (_, index) => ({ serialNumber: index + 1 })) } },
    } });
  }
  await command('alpha-seller', 'seed', 'alpha-seed-listing-v1', {}, async (tx, key) => {
    const acquiredAt = new Date(Date.now() - 48 * 3600000);
    const transaction = await post(tx, 'alpha-seller', 'edition_primary', key, [
      { kind: 'spending', ownerId: 'alpha-seller', amount: -3000000n }, { kind: 'earnings', ownerId: 'artist-lagos-alte', amount: 2400000n },
      { kind: 'platform', amount: 600000n },
    ], { fixture: true });
    const edition = await tx.collectorEdition.update({ where: { seriesId_serialNumber: { seriesId: 'alpha-discovery', serialNumber: 1 } },
      data: { ownerId: 'alpha-seller', primaryBuyerId: 'alpha-seller', acquiredAt, transferCount: 1 } });
    await tx.collectorTransfer.create({ data: { editionId: edition.id, toUserId: 'alpha-seller', priceCents: 300, walletTransactionId: transaction.id,
      createdAt: acquiredAt, artistMicros: 2400000n, platformMicros: 600000n, sellerMicros: 0n } });
    await tx.collectorListing.create({ data: { id: 'alpha-listing', editionId: edition.id, sellerId: 'alpha-seller', priceCents: 500 } });
    return { transactionId: transaction.id, body: { editionId: edition.id } };
  });
  if (process.env.ALPHA_SEED_INVITE_CODE) {
    if (process.env.ALPHA_SEED_INVITE_CODE.length < 24) throw new Error('Provide an invite code of at least 24 characters');
    const tokenHash = hash(process.env.ALPHA_SEED_INVITE_CODE);
    await db.alphaCohortInvite.upsert({ where: { tokenHash }, update: {}, create: { tokenHash, issuedById: reviewer, expiresAt, cohort: 'alpha', allowedRoles: ['listener','buyer'] } });
  }
  console.info(`Alpha fixtures ready with ${scenes.length} scenes.`);
}

try {
  await seed();
} finally {
  await disconnectPrisma();
}

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import type { Express } from 'express';

const database = process.env.DATABASE_URL;
const schema = `test_alpha_${randomUUID().replaceAll('-', '')}`;
const api = fileURLToPath(new URL('../..', import.meta.url));
const secret = randomUUID();
const reviewer = 'alpha-reviewer';
const artist = 'artist-lagos-alte';
const buyer = 'alpha-buyer';
const seller = 'alpha-seller';
const headers = (userId = buyer) => ({ 'X-Internal-Secret': secret, 'X-User-Id': userId });
let app: Express;
let db: PrismaClient;
let disconnect: () => Promise<void>;
const purchase = (path: string, body: object = {}, userId = buyer, key: string = randomUUID()) =>
  request(app).post(`/v1/${path}`).set(headers(userId)).set('Idempotency-Key', key).send(body);
const get = (path: string, userId = buyer) => request(app).get(`/v1/${path}`).set(headers(userId));
const saveProfile = (userId: string, fields: object) => request(app).put('/v1/alpha/profile').set(headers(userId))
  .send({ bio: '', genres: [], links: [], photo: null, ...fields });
const seed = () => execFileSync(process.execPath, ['../../node_modules/tsx/dist/cli.mjs', 'prisma/seed-alpha.ts'], { cwd: api });

describe.runIf(Boolean(database))('isolated alpha database', () => {
  it('requires explicit account deletion confirmation and isolates pending requests', async () => {
    const path = 'users/me/deletion-request';
    const body = { understood: true, confirmation: 'delete account' };
    await request(app).post('/v1/' + path).send(body).expect(401);
    await purchase(path, body).expect(403);
    await purchase(path, { ...body, understood: false }, seller).expect(400);
    await purchase(path, { ...body, confirmation: 'Delete account' }, seller).expect(400);
    await purchase(path, { ...body, userId: buyer }, seller).expect(400);
    expect((await get(path, seller)).body.request).toBeNull();
    await purchase(path, body, seller).expect(202);
    expect((await get(path, seller)).body.request.status).toBe('pending');
    expect((await get(path, buyer)).body.request).toBeNull();
    await request(app).delete('/v1/' + path).set(headers(seller)).expect(200);
    expect((await get(path, seller)).body.request).toBeNull();
  });

  it('remembers walkthrough dismissal only for the signed-in account', async () => {
    const finish = () => request(app).put('/v1/alpha/walkthrough').set(headers());
    expect((await get('alpha/me')).body.walkthroughComplete).toBe(false);
    await finish().send({ userId: seller }).expect(400);
    await finish().send({}).expect(200);
    await finish().send({}).expect(200);
    expect((await get('alpha/me')).body.walkthroughComplete).toBe(true);
    expect((await get('alpha/me', seller)).body.walkthroughComplete).toBe(false);
  });

  it('keeps listener profiles private and limits links and favorites', async () => {
    const data = { bio: 'New listener', artists: ['Indigo Garden'], genres: ['alte'], links: ['https://example.org/me'], photo: null };
    const save = (body: object) => request(app).put('/v1/alpha/profile').set(headers()).send(body);
    await save(data).expect(200);
    expect((await get('alpha/profile')).body.profile).toMatchObject(data);
    expect((await get('alpha/profile', artist)).body.profile).toBeNull();
    await save({ ...data, artists: Array(6).fill('artist') }).expect(400);
    await save({ ...data, links: ['javascript:invalid'] }).expect(400);
  });

  it('allows username and city edits without changing public artist names', async () => {
    const profile = { username: 'Sound_Fan', city: '  São Paulo  ' };
    await saveProfile(buyer, profile).expect(200);
    expect((await get('alpha/profile')).body.profile).toMatchObject({ username: 'sound_fan', city: 'São Paulo' });
    await saveProfile(artist, { username: 'SOUND_FAN' }).expect(409);
    await saveProfile(buyer, { username: 'x!' }).expect(400);
    await saveProfile(buyer, { city: 'a'.repeat(101) }).expect(400);
    await saveProfile(buyer, { username: 'renamed', city: '' }).expect(200);
    const original = (await get('artist-pages/' + artist)).body.name;
    await saveProfile(artist, profile).expect(200);
    expect((await get('artist-pages/' + artist)).body.name).toBe(original);
    await saveProfile(artist, { username: null }).expect(200);
    expect((await get('alpha/profile', artist)).body.profile.username).toBeNull();
    expect((await get('alpha/profile')).body.profile).toMatchObject({ username: 'renamed', city: '' });
  });

  it('keeps an ordered favorite five limited to unique songs in the signed-in collection', async () => {
    const releaseId = 'lagos-alte-album';
    const tracks = await db.track.findMany({ where: { releaseId }, orderBy: { trackNumber: 'desc' } });
    const favoriteSongs = tracks.map(track => releaseId + ':' + track.id);
    await saveProfile(buyer, { favoriteSongs }).expect(200);
    await saveProfile(buyer, { city: 'Lagos' }).expect(200);
    expect((await get('alpha/profile')).body.profile.favoriteSongs).toEqual(favoriteSongs);
    await saveProfile(seller, { favoriteSongs }).expect(400);
    await saveProfile(buyer, { favoriteSongs: [favoriteSongs[0], favoriteSongs[0]] }).expect(400);
    await saveProfile(buyer, { favoriteSongs: [releaseId + ':'] }).expect(400);
    await saveProfile(buyer, { favoriteSongs: [releaseId + ':wrong'] }).expect(400);
    await saveProfile(buyer, { favoriteSongs: Array.from({ length: 6 }, (_, i) => 'song-' + i + ':') }).expect(400);
    await saveProfile(buyer, { favoriteSongs: [] }).expect(200);
    expect((await get('alpha/profile')).body.profile.favoriteSongs).toEqual([]);
  });

  it('lists album tracks with account-specific access', async () => {
    for (const user of [buyer, seller]) {
      const catalog = (await get('discover?limit=50', user)).body.items;
      const album = catalog.find((row: { releaseId: string }) => row.releaseId === 'lagos-alte-album');
      expect(album.tracks[2]).toMatchObject({ title: 'Low Tide', kind: user === buyer ? 'full' : 'preview' });
    }
  });

  it.each(['album', 'ep'])('publishes an ordered %s with a selected Discover preview', async type => {
    const tracks = [2, 1].map(trackNumber => ({
      trackNumber, title: 'Song ' + trackNumber, mediaAssetId: 'audio-lagos-alte-' + trackNumber,
    }));
    const data = { title: 'First pressing', type, tracks, featuredTrackNumber: 2, priceCents: 0,
      streamPolicy: 'public_full', coverUrl: 'https://example.org/cover.jpg' };
    await purchase('catalog/releases', { ...data, featuredTrackNumber: 3 }, artist).expect(400);
    await purchase('catalog/releases', { ...data, tracks: [tracks[0], tracks[0]] }, artist).expect(400);
    const { body: { release } } = await purchase('catalog/releases', data, artist).expect(201);
    expect(release.tracks.map((track: { title: string }) => track.title)).toEqual(['Song 1', 'Song 2']);
    expect(release.featuredTrackId).toBe(release.tracks[1].id);
    const path = '/v1/catalog/releases/' + release.id;
    await request(app).put(path + '/rights').set(headers(artist)).send({
      attested: true, termsVersion: 'alpha-1', splits: [{ beneficiaryId: artist, shareBps: 10000 }],
    }).expect(200);
    await request(app).patch(path + '/publish').set(headers(artist)).send({}).expect(200);
    const previews = (await get('previews')).body.items;
    const preview = previews.find((item: { releaseId: string }) => item.releaseId === release.id);
    expect(preview).toMatchObject({ releaseType: type, releaseTitle: data.title, title: 'Song 2', coverUrl: data.coverUrl });
    expect(preview.tracks).toHaveLength(2);
    await purchase('playback/sessions', { releaseId: release.id, trackId: preview.tracks[0].id, kind: 'full' }).expect(403);
    expect(preview.priceCents).toBe(25);
    await request(app).put('/v1/collection/' + release.id + '/free').set(headers()).send({}).expect(404);
    await purchase('drops/' + release.id + '/purchase').expect(400);
  });

  it('downloads only purchased recordings and reports explicit gifts', async () => {
    const album = (await get('collection')).body.items.find((item: { releaseId: string }) => item.releaseId === 'lagos-alte-album');
    expect(album.gifted).toBe(false);
    const url = 'collection/' + album.releaseId + '/download?trackId=';
    const file = await get(url + album.tracks[1].id).expect(200);
    expect(file.headers['content-disposition']).toContain('After Hours.wav');
    expect(file.body.slice(0, 4).toString()).toBe('RIFF');
    await get(url + album.tracks[1].id, seller).expect(404);
    await get(url + 'unrelated').expect(404);
    await get('collection/lagos-alte-1/download').expect(404);
    await db.purchase.updateMany({ where: { collectorId: buyer, releaseId: album.releaseId }, data: { gifted: true } });
    expect((await get('collection')).body.items.find((row: { releaseId: string }) => row.releaseId === album.releaseId).gifted).toBe(true);
  });

  it('plays each owned album track in order and rejects unrelated track IDs', async () => {
    const album = (await get('collection')).body.items.find((item: { releaseId: string }) => item.releaseId === 'lagos-alte-album');
    expect(album.tracks.map((track: { trackNumber: number }) => track.trackNumber)).toEqual([1, 2, 3]);
    for (const track of album.tracks) {
      const result = await purchase('playback/sessions', { releaseId: album.releaseId, trackId: track.id }).expect(200);
      const url = new URL(result.body.streamUrl);
      await request(app).get(url.pathname + url.search).set('Range', 'bytes=0-43').expect(206);
    }
    await purchase('playback/sessions', { releaseId: album.releaseId, trackId: 'wrong' }).expect(404);
    await purchase('playback/sessions', { releaseId: album.releaseId, trackId: album.tracks[0].id }, seller).expect(403);
  });

  it('restricts release media to its creator and validates provider URLs', async () => {
    const song = { title: 'Test single', type: 'single', priceCents: 0, mediaAssetId: 'audio-lagos-alte-1',
      youtubeUrl: 'https://youtu.be/12345678901', spotifyUrl: 'https://open.spotify.com/track/123',
      appleMusicUrl: 'https://music.apple.com/us/album/123', soundcloudUrl: 'https://soundcloud.com/artist/song' };
    await purchase('catalog/releases', { ...song, spotifyUrl: 'https://open.spotify.com.invalid/track' }, artist).expect(400);
    const { body } = await purchase('catalog/releases', song, artist).expect(201);
    expect(body.release).toMatchObject({ ...song, priceCents: 25 });
    const path = '/v1/catalog/releases/' + body.release.id + '/assets/cover';
    const intent = { byteSize: 5000000, mimeType: 'image/png' };
    await request(app).post(path + '/intent').set(headers(buyer)).send(intent).expect(403);
    await request(app).post(path + '/intent').set(headers('artist-london-grime')).send(intent).expect(404);
    await request(app).post(path + '/intent').set(headers(artist)).send({ ...intent, byteSize: 11000000 }).expect(413);
    await request(app).post(path + '/intent').set(headers(artist)).send({ ...intent, mimeType: 'video/mp4' }).expect(415);
    await request(app).post(path + '/complete').set(headers(artist)).send({ uploadId: 'invalid' }).expect(400);
    await request(app).put(path).set(headers(buyer)).type('image/png').send(Buffer.from('bad')).expect(403);
    await request(app).put(path).set(headers('artist-london-grime')).type('image/png').send(Buffer.from('bad')).expect(404);
    await request(app).put(path).set(headers(artist)).type('text/plain').send('bad').expect(415);
  });

  it('shows layout benefits for issued Dawn badges without rewriting the original series', async () => {
    const series = (await get('market/series')).body.items;
    expect(series).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Mint Discovery Badge', perks: expect.arrayContaining([expect.stringContaining('Chrome Mint')]) }),
      expect.objectContaining({ title: 'Mint Core Badge', perks: expect.arrayContaining([expect.stringContaining('Gold Mint')]) }),
    ]));
    expect((await get('market/editions/mine', seller)).body.items[0].title).toBe('Mint Discovery Badge');
    expect((await db.collectorSeries.findUniqueOrThrow({ where: { id: 'alpha-discovery' } })).title).toBe('Dawn discovery');
  });

  it('keeps song likes private, repeatable and separate from purchases', async () => {
    const path = '/v1/collection/likes/lagos-alte-1';
    await request(app).put(path).set(headers()).expect(200);
    await request(app).put(path).set(headers()).expect(200);
    expect((await get('collection/likes')).body.items).toEqual([
      expect.objectContaining({ releaseId: 'lagos-alte-1', type: 'preview', priceCents: 25 }),
    ]);
    expect((await get('collection/likes', seller)).body.items).toEqual([]);
    expect((await get('collection/check/lagos-alte-1')).body.owned).toBe(false);
    await request(app).delete(path).set(headers()).expect(200);
    expect((await get('collection/likes')).body.items).toEqual([]);
    await request(app).put('/v1/collection/likes/lagos-alte-drop').set(headers()).expect(200);
    const album = 'lagos-alte-album';
    const tracks = await db.track.findMany({ where: { releaseId: album }, take: 2 });
    const like = '/v1/collection/likes/' + album + '?trackId=';
    await request(app).put(like + 'invalid').set(headers()).expect(404);
    for (const track of tracks) await request(app).put(like + track.id).set(headers()).expect(200);
    expect((await get('collection/likes')).body.items).toHaveLength(3);
    await request(app).delete(like + tracks[0].id).set(headers()).expect(200);
    expect((await get('collection/likes')).body.items[0]).toMatchObject({ trackId: tracks[1].id, type: 'single' });
  });
  it('publishes physical announcements only for an approved artist’s own release', async () => {
    const post = { type: 'announcement', body: 'Physical drop · Dawn · Vinyl · $25.00',
      mediaUrl: 'https://shop.example.com/dawn', releaseId: 'lagos-alte-0' };
    await purchase('posts', post, buyer).expect(403);
    await purchase('posts', { ...post, releaseId: 'missing' }, artist).expect(404);
    await purchase('feed/follow/' + artist, {}, buyer).expect(201);
    await purchase('posts', post, artist).expect(201);
    expect((await get('feed')).body.items[0]).toMatchObject(post);
  });
  beforeAll(async () => {
    const target = new URL(database!);
    if (!/(?:^|[_/])(?:test|sandbox|alpha)(?:_|$)/.test(target.pathname) || /prod/i.test(target.pathname)) throw new Error('Use a disposable test database');
    target.searchParams.set('schema', schema);
    for (const [name, value] of Object.entries({ DATABASE_URL: target.toString(), DATABASE_URL_UNPOOLED: target.toString(), ALPHA_SANDBOX_MODE: 'true',
      ALPHA_SANDBOX_DATABASE: target.pathname.slice(1), NEON_BRANCH: 'test', ALPHA_INVITE_REQUIRED: 'true', ALPHA_REVIEWER_USER_IDS: reviewer,
      ALPHA_LIVE_PAYMENTS_ENABLED: 'false', INTERNAL_API_SECRET: secret, STRIPE_SECRET_KEY: '', REDIS_URL: '', S3_ACCESS_KEY_ID: '', ALPHA_SEED_INVITE_CODE: '' })) vi.stubEnv(name, value);
    execFileSync(process.execPath, ['../../node_modules/prisma/build/index.js','migrate','deploy'], { cwd: api });
    db = new PrismaClient({ datasourceUrl: target.toString() });
    seed();
    seed();
    app = (await import('../app.js')).createApp();
    disconnect = (await import('../lib/prisma.js')).disconnectPrisma;
  }, 60000);
  afterAll(async () => {
    await disconnect?.();
    if (db) {
      await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });

  it('deploys SQL constraints, seeds once and enforces authentication', async () => {
    await request(app).get('/v1/ready').expect(200);
    await request(app).get('/v1/wallet').expect(401);
    expect((await get('wallet')).body.spendingMicros).toBe('150000000');
    expect(await db.walletTransaction.count()).toBe(3);
    await expect(db.walletTransaction.create({ data: { businessKey: 'empty', environment: 'sandbox', metadata: {}, grossMicros: 1n, kind: 'top_up' } })).rejects.toThrow();
    await expect(db.walletAccount.updateMany({ data: { balanceMicros: 100000n } })).rejects.toThrow();
    await expect(db.ledgerEntry.deleteMany()).rejects.toThrow();
  });
  it('redeems a code once and enforces revocation, grants and sanitized feedback', async () => {
    const userId = 'newcomer';
    await db.user.create({ data: { id: userId, name: 'New', email: 'new@example.invalid', provider: 'fixture', providerAccountId: userId } });
    await get('wallet', userId).expect(403);
    const invite = await purchase('admin/alpha/invites', { cohort: 'demo', expiresAt: new Date(Date.now() + 60000).toISOString() }, reviewer).expect(201);
    const redeem = () => purchase('alpha/redeem', { code: invite.body.token }, userId);
    expect((await Promise.all([redeem(), redeem()])).map(result => result.status).sort()).toEqual([200, 403]);
    await purchase('alpha/role', { role: 'artist' }, userId).expect(403);
    await purchase('alpha/role', { role: 'buyer' }, userId).expect(200);
    const report = await purchase('alpha/feedback', { category: 'bug', message: 'See https://secret.invalid/?token=private and me@example.org' }, userId).expect(201);
    expect((await db.alphaFeedback.findUniqueOrThrow({ where: { id: report.body.id } })).message).toBe('See [redacted] and [redacted]');
    await request(app).delete(`/v1/admin/alpha/invites/${invite.body.inviteId}`).set(headers(reviewer)).expect(200);
    await get('wallet', userId).expect(403);
  });
  it('enrolls separate alpha accounts and enforces plan access without real payments', async () => {
    const expiry = new Date(Date.now() + 86400000);
    const template = async (artist: boolean) => {
      const code = randomUUID().toUpperCase();
      await db.alphaCohortInvite.create({ data: { issuedById: reviewer, expiresAt: expiry, cohort: 'testing', reusable: true,
        tokenHash: createHash('sha256').update(code).digest('hex'), allowedRoles: artist ? ['artist','listener'] : ['listener'] } });
      return code;
    };
    const listener = await template(false);
    const artistCode = await template(true);
    for (const id of ['listener1','listener2','newArtist']) {
      await db.user.create({ data: { id, providerAccountId: id, provider: 'fixture', email: id + '@example.invalid', name: id } });
    }
    await purchase('alpha/redeem', { code: listener, plan: 'free' }, 'listener1').expect(200);
    await purchase('alpha/plan', { plan: 'artist_pro' }, 'listener1').expect(403);
    await get('catalog/releases', 'listener1').expect(403);
    await purchase('alpha/redeem', { code: listener.toLowerCase(), plan: 'supporter' }, 'listener2').expect(200);
    await purchase('alpha/plan', { plan: 'supporter' }, 'listener2').expect(200);
    expect((await get('supporter/me', 'listener2')).body.subscription).toMatchObject({ status: 'active', cancelAtPeriodEnd: true });
    expect((await get('wallet', 'listener2')).body.spendingMicros).toBe('0');
    await purchase('alpha/redeem', { code: artistCode, plan: 'free' }, 'newArtist').expect(200);
    await get('epks/me', 'newArtist').expect(200);
    await get('analytics/heatmap', 'newArtist').expect(403);
    await purchase('alpha/plan', { plan: 'artist_pro' }, 'newArtist').expect(200);
    await get('analytics/heatmap', 'newArtist').expect(200);
    expect((await get('alpha/me', 'newArtist')).body.artistProUntil).toBe(expiry.toISOString());
    expect(await db.humanVerification.count({ where: { creatorId: 'newArtist' } })).toBe(0);
  });
  it('replays twenty simultaneous requests once and rejects key substitution', async () => {
    const key = randomUUID();
    const calls = await Promise.all(Array.from({ length: 20 }, () => purchase('wallet/top-ups', { amountCents: 500 }, buyer, key)));
    expect(calls.map(result => result.status)).toEqual(Array(20).fill(201));
    expect(new Set(calls.map(result => result.body.transaction.id)).size).toBe(1);
    await purchase('wallet/top-ups', { amountCents: 1000 }, buyer, key).expect(409);
    expect((await get('wallet')).body.spendingMicros).toBe('155000000');
    await request(app).post('/v1/wallet/top-ups').set(headers()).send({ amountCents: 500 }).expect(400);
    await purchase('wallet/top-ups', { amountCents: 501 }).expect(400);
  }, 20000);
  it('filters previews, range-streams the exact segment, and rejects a substituted master', async () => {
    const { body } = await request(app).get('/v1/previews?city=Lagos&mood=chill&limit=1').expect(200);
    expect(body.items).toHaveLength(1);
    expect(body.nextCursor).toBeTruthy();
    expect(body.items[0].durationMs).toBe(20000);
    const { demoWav } = await import('../lib/storage/demo.js');
    const master = demoWav('audio-lagos-alte-0', 0, 60000);
    const { body: session } = await purchase('playback/sessions', { releaseId: 'lagos-alte-0', kind: 'preview' }).expect(200);
    const url = new URL(session.streamUrl);
    const path = url.pathname + url.search;
    await request(app).get(path).set('Range', 'bytes=0-43').expect(206).expect('Content-Range', 'bytes 0-43/640044');
    const samples = async () => (await request(app).get(path).set('Range', 'bytes=44-1067').buffer(true).expect(206)).body;
    expect(await samples()).toEqual(master.subarray(44, 1068));
    await request(app).get('/v1/demo/media/audio-lagos-alte-0/full' + url.search).expect(403);
    await request(app).get(path).set('Range', 'bytes=640044-').expect(416);
    await request(app).put('/v1/media/audio-lagos-alte-0/preview').set(headers(artist)).send({ startMs: 40001 }).expect(400);
    await request(app).put('/v1/media/audio-lagos-alte-0/preview').set(headers(artist)).send({ startMs: 40000 }).expect(200);
    expect((await get('media/audio-lagos-alte-0/status', artist)).body.previewStartMs).toBe(40000);
    expect(await samples()).toEqual(master.subarray(44 + 40000 * 32, 1068 + 40000 * 32));
  });
  it('records real progress once and only on an owned session', async () => {
    const releaseId = 'lagos-alte-0';
    const preview = await purchase('playback/sessions', { releaseId, kind: 'preview' }).expect(200);
    await purchase('playback/sessions', { releaseId, kind: 'full' }).expect(403);
    await request(app).put('/v1/collection/' + releaseId + '/free').set(headers()).send({}).expect(404);
    await purchase('drops/' + releaseId + '/buy').expect(201);
    expect(preview.body.previewStartMs).toBe(40000);
    const full = await purchase('playback/sessions', { releaseId, kind: 'full', parentPreviewSessionId: preview.body.sessionId }).expect(200);
    const sessionId = full.body.sessionId;
    const payload = { sessionId, eventId: randomUUID(), cumulativeMs: 60000 };
    await purchase('collection/plays', payload, seller).expect(422);
    const progress = await purchase('collection/plays', payload).expect(201);
    expect(progress.body.acceptedMs).toBeLessThan(60000);
    expect((await purchase('collection/plays', payload).expect(200)).body.acceptedMs).toBe(0);
    expect((await db.playbackSession.findUniqueOrThrow({ where: { id: sessionId } })).parentPreviewSessionId).toBe(preview.body.sessionId);
  });
  it('atomically unlocks one drop and credits precise royalties', async () => {
    const releaseId = 'lagos-alte-drop';
    await purchase('playback/sessions', { releaseId, kind: 'full' }).expect(403);
    const results = await Promise.all([purchase(`drops/${releaseId}/buy`), purchase(`drops/${releaseId}/purchase`)]);
    expect(results.map(result => result.status).sort()).toEqual([201,409]);
    const tx = results.find(result => result.status === 201)!.body.transaction;
    const entries = await db.ledgerEntry.findMany({ where: { transactionId: tx.id }, orderBy: { amountMicros: 'asc' } });
    expect(entries.map(entry => entry.amountMicros)).toEqual([-250000n,37500n,212500n]);
    await purchase('collection/playback-token', { releaseId }).expect(200);
    await purchase('collection/playback-token', { releaseId }, seller).expect(403);
    expect((await get('analytics/earnings', artist)).body.netMicros).toBe('2825000');
  });
  it('freezes the license and restricts receipt access', async () => {
    const { body } = await purchase('sync/licenses', { releaseId: 'lagos-alte-0', tier: 'creator', licenseeName: 'Alpha', projectName: 'Test',
      intendedUse: 'Podcast', acceptedTermsVersion: 'alpha-1' }).expect(201);
    expect(body.transaction.grossMicros).toBe('35000000');
    await db.release.update({ where: { id: 'lagos-alte-0' }, data: { title: 'Changed title' } });
    const receipt = await request(app).get(body.license.receiptPath).set(headers()).expect(200).expect('Content-Type', /pdf/);
    expect(receipt.body.toString()).toContain('DEMO - NO LICENSE GRANTED');
    expect(receipt.body.toString()).not.toContain('Changed title');
    await request(app).get(body.license.receiptPath).set(headers(seller)).expect(404);
  });
  it('serializes competing secondary purchases and enforces cooldown', async () => {
    const rival = 'demo-fan-0';
    await purchase('wallet/top-ups', { amountCents: 500 }, rival).expect(201);
    const buy = (userId: string) => purchase('listings/alpha-listing/buy', { expectedPriceCents: 500 }, userId);
    await buy(seller).expect(403);
    const results = await Promise.all([buy(buyer), buy(rival)]);
    expect(results.map(result => result.status).sort()).toEqual([201,409]);
    const transfer = await db.collectorTransfer.findUniqueOrThrow({ where: { listingId: 'alpha-listing' } });
    expect([transfer.sellerMicros, transfer.artistMicros, transfer.platformMicros]).toEqual([4250000n,500000n,250000n]);
    await purchase(`editions/${transfer.editionId}/listings`, { priceCents: 550 }, transfer.toUserId).expect(429);
    await purchase('series/alpha-discovery/buy', { expectedPriceCents: 301 }).expect(409);
    const primary = await purchase('series/alpha-discovery/buy', { expectedPriceCents: 300 }).expect(201);
    expect(primary.body.edition.serialNumber).toBe(2);
    expect(primary.body.edition.supply).toBe(250);
    await purchase('series/alpha-discovery/buy', { expectedPriceCents: 300 }).expect(409);
  });
  it('prevents overdraft when concurrent purchases exhaust a single balance', async () => {
    const userId = 'demo-fan-1';
    await purchase('wallet/top-ups', { amountCents: 1000 }, userId).expect(201);
    const results = await Promise.all([purchase('series/alpha-core/buy', { expectedPriceCents: 999 }, userId), purchase('supporter/subscribe', {}, userId)]);
    expect(results.map(result => result.status).sort()).toEqual([201,402]);
    expect(['10000','4010000']).toContain((await get('wallet', userId)).body.spendingMicros);
  });
  it('lets approved artists sell standard alpha songs while verification is pending', async () => {
    const creatorId = 'alpha-pending';
    const asset = await db.mediaAsset.create({ data: {
      creatorId, filename: 'single.wav', mimeType: 'audio/wav', format: 'wav', processingStatus: 'ready',
      isDemo: true, byteSize: 640044n, durationMs: 20000, storageKey: 'demo/single.wav',
    } });
    const { body: { release } } = await purchase('catalog/releases', {
      title: 'Single', type: 'single', mediaAssetId: asset.id, priceCents: 500,
    }, creatorId).expect(201);
    expect(release.priceCents).toBe(25);
    const path = '/v1/catalog/releases/' + release.id;
    await request(app).patch(path + '/publish').set(headers(creatorId)).send({}).expect(403);
    await request(app).put(path + '/rights').set(headers(creatorId)).send({
      attested: true, termsVersion: 'alpha-1', splits: [{ beneficiaryId: creatorId, shareBps: 10000 }],
    }).expect(200);
    await request(app).patch(path + '/publish').set(headers(creatorId)).send({}).expect(200);
    await request(app).patch(path + '/discovery').set(headers(creatorId)).send({ syncEnabled: true, syncTiers: ['creator'] }).expect(403);
    await purchase('drops/' + release.id + '/purchase', { priceCents: 0 }).expect(400);
    await purchase('drops/' + release.id + '/purchase').expect(201);
  });
  it('delivers anonymized city metrics, private booking leads and reviewer-only verification', async () => {
    const epk = await request(app).get('/v1/epks/lagos-alte').expect(200);
    expect(epk.body.metrics.cities).toEqual([{ city: 'Lagos', countryCode: 'NG', listeners: 5 }]);
    const inquiry = await request(app).post('/v1/epks/lagos-alte/inquiries').send({ email: 'booking@example.org', contactName: 'Venue', message: 'Book show' }).expect(201);
    expect(inquiry.body.email).toBeUndefined();
    expect((await get('bookings', artist)).body.items[0].id).toBe(inquiry.body.id);
    await get('bookings', buyer).expect(403);
    const review = (userId: string, decision: string) => request(app).patch('/v1/admin/verifications/demo-pending').set(headers(userId)).send({ decision, reason: 'Test' });
    await review('alpha-pending', 'approved').expect(403);
    await review(reviewer, 'approved').expect(200);
    await review(reviewer, 'revoked').expect(200);
  });
  it('settles only each subscriber’s plays, refunds empty pools and never distributes twice', async () => {
    for (const [index, userId] of [buyer, seller, 'demo-fan-2'].entries()) {
      if (index === 2) await purchase('wallet/top-ups', { amountCents: 1000 }, userId).expect(201);
      const { body } = await purchase('supporter/subscribe', {}, userId).expect(201);
      expect(body.pool.poolMicros).toBe('4193000');
      const plays = index === 0 ? ['lagos-alte-1', 'austin-indie-0'] : index === 1 ? ['london-grime-1'] : [];
      for (const [position, releaseId] of plays.entries()) {
        await purchase('drops/' + releaseId + '/buy', {}, userId).expect(201);
        const session = await purchase('playback/sessions', { releaseId, kind: 'full' }, userId).expect(200);
        await db.playEvent.create({ data: { userId, releaseId, sessionId: session.body.sessionId, source: 'discovery', eligibleMs: position === 0 ? 3000 : 1000, listenedMs: position === 0 ? 3000 : 1000 } });
      }
      const poolId = body.pool.id;
      const settle = () => purchase('admin/supporter/settle', { poolId }, reviewer);
      await settle().expect(409);
      await db.monthlyPayoutPool.update({ where: { id: poolId }, data: { periodEnd: new Date() } });
      const result = await settle().expect(200);
      expect(result.body.pool.status).toBe(plays.length ? 'settled' : 'refunded');
      expect(result.body.allocations.map((row: { releaseId: string }) => row.releaseId).sort()).toEqual([...plays].sort());
      if (!index) expect(Object.fromEntries(result.body.allocations.map((row: { releaseId: string; amountMicros: string }) => [row.releaseId, row.amountMicros])))
        .toEqual({ 'lagos-alte-1': '3144750', 'austin-indie-0': '1048250' });
      expect((await settle().expect(200)).body.pool.settlementTransactionId).toBe(result.body.pool.settlementTransactionId);
    }
  });
  it('reconciles every balance and journal', async () => {
    const clearing = await db.walletAccount.findFirstOrThrow({ where: { kind: 'funding_clearing' } });
    const spending = await db.walletAccount.findFirstOrThrow({ where: { kind: 'spending', ownerId: buyer } });
    await expect(db.walletTransaction.create({ data: { kind: 'top_up', environment: 'sandbox', businessKey: 'unbalanced', metadata: {}, grossMicros: 500n,
      entries: { create: [{ accountId: clearing.id, amountMicros: -499n }, { accountId: spending.id, amountMicros: 500n }] } } })).rejects.toThrow();
    expect((await db.walletAccount.findUniqueOrThrow({ where: { id: spending.id } })).balanceMicros).toBe(spending.balanceMicros);
    const { command, fund } = await import('../services/ledger.js');
    const key = randomUUID();
    await expect(command(buyer, 'fault', key, {}, async (tx, businessKey) => {
      await fund(tx, buyer, businessKey, 5000000n);
      throw new Error('injected failure');
    })).rejects.toThrow('injected failure');
    expect(await db.idempotencyKey.count({ where: { key } })).toBe(0);
    expect((await db.walletAccount.findUniqueOrThrow({ where: { id: spending.id } })).balanceMicros).toBe(spending.balanceMicros);
    const bad = await db.$queryRaw`SELECT account.id FROM wallet_accounts account LEFT JOIN ledger_entries entry ON entry.account_id = account.id
      GROUP BY account.id HAVING account.balance_micros <> coalesce(sum(entry.amount_micros), 0)`;
    expect(bad).toEqual([]);
    expect(await db.$queryRaw`SELECT transaction_id FROM ledger_entries GROUP BY transaction_id HAVING count(*) < 2 OR sum(amount_micros) <> 0`).toEqual([]);
  });
  it('has a single winner when two collectors request the last serial', async () => {
    const series = await db.collectorSeries.create({ data: { releaseId: 'lagos-alte-1', tier: 'core', title: 'Last serial', published: true, supply: 25,
      primaryPriceCents: 799, editions: { createMany: { data: Array.from({ length: 25 }, (_, index) => ({ serialNumber: index + 1, ownerId: index < 24 ? artist : null })) } } } });
    const race = await Promise.all([buyer, seller].map(userId => purchase(`series/${series.id}/buy`, { expectedPriceCents: 799 }, userId)));
    expect(race.map(result => result.status).sort()).toEqual([201,409]);
    expect(race.find(result => result.status === 201)!.body.edition.serialNumber).toBe(25);
    expect(race.find(result => result.status === 409)!.body.code).toBe('SOLD_OUT');
    expect(await db.collectorTransfer.count({ where: { edition: { seriesId: series.id } } })).toBe(1);
  });
  it('honors cancellation and does not open an unfunded renewal pool', async () => {
    const { processDuePeriods } = await import('../services/supporter.js');
    await purchase('supporter/cancel', {}, seller).expect(200);
    const userId = 'demo-fan-2';
    await purchase('series/alpha-discovery/buy', { expectedPriceCents: 300 }, userId).expect(201);
    await db.supporterSubscription.updateMany({ where: { userId: { in: [seller, userId] } }, data: { periodEnd: new Date() } });
    await processDuePeriods(db);
    expect((await db.supporterSubscription.findUniqueOrThrow({ where: { userId: seller } })).status).toBe('cancelled');
    expect((await db.supporterSubscription.findUniqueOrThrow({ where: { userId } })).status).toBe('past_due');
    expect(await db.monthlyPayoutPool.count({ where: { subscription: { userId } } })).toBe(1);
  });
  it('curates an artist page without changing purchased access or exposing private profile data', async () => {
    const other = 'artist-austin-indie';
    // Simulate a new artist without a published page after checking the demo directory.
    const demo = (await get('artist-pages?limit=50')).body.items.filter((a: { id: string }) => a.id.startsWith('artist-'));
    expect(demo).toHaveLength(5);
    expect(demo.every((a: { photo: string }) => a.photo?.startsWith('/artists/'))).toBe(true);
    await db.artistPage.delete({ where: { creatorId: artist } });
    const profile = { name: 'Indigo Garden', photo: null, bio: 'New music', links: ['https://open.spotify.com/artist/test'] };
    const edit = (as: string) => request(app).put('/v1/artist-page').set(headers(as));
    const change = (body: object, as = artist) => request(app).patch('/v1/artist-page').set(headers(as)).send(body);
    await get('artist-page', buyer).expect(403);
    await edit(buyer).send(profile).expect(403);
    await edit(artist).send({ ...profile, links: ['javascript:invalid'] }).expect(400);
    const defaults = { bio: 'My personal bio', links: ['https://example.org/private'], photo: null };
    await request(app).put('/v1/alpha/profile').set(headers(artist)).send({ ...defaults, genres: [], artists: [] }).expect(200);
    expect((await get('artist-page', artist)).body).toMatchObject({ defaults, hasPublicProfile: false });
    expect((await get('artist-pages/' + artist)).body).toMatchObject({ bio: '', links: [] });
    await edit(artist).send(profile).expect(200);
    expect((await get('artist-page', artist)).body).toMatchObject({ defaults, hasPublicProfile: true });
    expect((await get('alpha/profile', artist)).body.profile).toMatchObject(defaults);
    const releaseId = 'lagos-alte-album';
    const post = await db.post.create({ data: { creatorId: artist, releaseId, body: 'Physical drop · Vinyl', mediaUrl: 'https://example.org/shop' } });
    const view = () => get('artist-pages/' + artist);
    expect((await view()).body).toMatchObject(profile);
    expect((await view()).body.posts).toContainEqual(expect.objectContaining({ id: post.id }));
    const album = (await get('artist-page', artist)).body.releases.find((row: { id: string }) => row.id === releaseId);
    const trackId = album.tracks[1].id;
    await change({ releaseId, trackId: 'unknown' }).expect(404);
    await change({ releaseId, trackId }, other).expect(404);
    await change({ releaseId, trackId }).expect(200);
    await get('media/audio-lagos-alte-1/preview', other).expect(404);
    const clip = new URL((await get('media/audio-lagos-alte-1/preview', artist).expect(200)).body.url);
    await request(app).get(clip.pathname + clip.search).expect(200);
    const songs = async () => (await get('discover?artistId=' + artist, seller)).body.items;
    expect((await songs()).find((row: { releaseId: string }) => row.releaseId === releaseId).tracks[1].kind).toBe('preview');
    await change({ postId: post.id, showOnPage: false }, other).expect(404);
    await change({ postId: post.id, showOnPage: false }).expect(200);
    expect((await view()).body.posts).not.toContainEqual(expect.objectContaining({ id: post.id }));
    await change({ releaseId, showOnPage: false }).expect(200);
    expect(await songs()).not.toContainEqual(expect.objectContaining({ releaseId }));
    expect((await get('collection')).body.items).toContainEqual(expect.objectContaining({ releaseId }));
    const directory = (await get('artist-pages?limit=50')).body.items;
    expect(directory).toContainEqual({ id: artist, name: profile.name, photo: null, count: (await songs()).length });
    await change({ releaseId, showOnPage: true }).expect(200);
    expect(await songs()).toContainEqual(expect.objectContaining({ releaseId }));
  });
  it('starts the next owned song while the last progress event is in flight', async () => {
    const releaseId = 'lagos-alte-album';
    const [first, second] = await db.track.findMany({ where: { releaseId } });
    const start = (trackId: string) => purchase('playback/sessions', { releaseId, trackId, kind: 'full' }).expect(200);
    const { body: { sessionId } } = await start(first.id);
    const [progress] = await Promise.all([
      purchase('collection/plays', { sessionId, eventId: randomUUID(), cumulativeMs: 100 }),
      start(second.id),
    ]);
    // A report arriving after the next session closes the first is stale.
    expect([201, 422]).toContain(progress.status);
    expect(await db.playbackSession.count({ where: { userId: buyer, kind: 'full', closedAt: null } })).toBe(1);
  });
  it('keeps a delayed first listen after a fast skip without reopening the session or crediting payouts', async () => {
    const releaseId = 'lagos-alte-album';
    const [first, second] = await db.track.findMany({ where: { releaseId } });
    const start = async (trackId: string) => (await purchase('playback/sessions', { releaseId, trackId }).expect(200)).body.sessionId;
    const sessionId = await start(first.id);
    const nextId = await start(second.id);
    const history = async () => (await get('collection/history').expect(200)).body.items;
    expect(await history()).not.toContainEqual(expect.objectContaining({ id: sessionId }));
    const payload = { sessionId, eventId: randomUUID(), eventType: 'start', cumulativeMs: 500 };
    await purchase('collection/plays', payload, seller).expect(422);
    await purchase('collection/plays', { ...payload, cumulativeMs: 0 }).expect(422);
    const { body } = await purchase('collection/plays', payload).expect(201);
    expect(body.acceptedMs).toBeGreaterThan(0);
    expect(body.payoutEligible).toBe(false);
    expect((await history())[0]).toMatchObject({ id: sessionId, trackId: first.id });
    expect(await history()).not.toContainEqual(expect.objectContaining({ id: nextId }));
    expect(await db.playEvent.findFirst({ where: { sessionId } })).toMatchObject({ eligibleMs: 0, exclusionReason: 'late_start' });
    expect(await db.playbackSession.findFirst({ where: { userId: buyer, kind: 'full', closedAt: null } })).toMatchObject({ id: nextId });
    await purchase('collection/plays', payload).expect(200);
    await purchase('collection/plays', { ...payload, eventId: randomUUID() }).expect(422);
    await db.playbackSession.update({ where: { id: nextId }, data: { closedAt: new Date(Date.now() - 16000) } });
    await purchase('collection/plays', { ...payload, sessionId: nextId, eventId: randomUUID() }).expect(422);
  });
  it('charges once per song and keeps other album tracks locked', async () => {
    const releaseId = 'lagos-alte-album';
    const path = 'drops/' + releaseId + '/purchase';
    const [track, other] = await db.track.findMany({ where: { releaseId } });
    const balance = async () => BigInt((await get('wallet', seller)).body.spendingMicros);
    const before = await balance();
    const key = randomUUID();
    await purchase(path, {}, seller).expect(400);
    await purchase(path, { trackId: 'wrong' }, seller).expect(400);
    await purchase(path, { trackId: track.id }, buyer).expect(409); // prior whole album
    await purchase(path, { trackId: track.id }, seller, key).expect(201);
    await purchase(path, { trackId: track.id }, seller, key).expect(201);
    await purchase(path, { trackId: other.id }, seller, key).expect(409);
    await purchase(path, { trackId: track.id }, seller).expect(409);
    expect(await balance()).toBe(before - 250000n);
    await purchase('playback/sessions', { releaseId, trackId: track.id }, seller).expect(200);
    await purchase('playback/sessions', { releaseId, trackId: other.id }, seller).expect(403);
    await saveProfile(seller, { favoriteSongs: [releaseId + ':' + track.id] }).expect(200);
    await saveProfile(seller, { favoriteSongs: [releaseId + ':' + other.id] }).expect(400);
    await get('collection/' + releaseId + '/download?trackId=' + other.id, seller).expect(404);
    await get('collection/' + releaseId + '/download?trackId=' + track.id, seller).expect(200);
    expect((await get('collection/check/' + releaseId + '?trackId=' + track.id, seller)).body.owned).toBe(true);
    expect((await get('collection/check/' + releaseId + '?trackId=' + other.id, seller)).body.owned).toBe(false);
    expect((await get('collection/check/' + releaseId, seller)).body.owned).toBe(false);
    const items = (await get('collection', seller)).body.items;
    expect(items).toContainEqual(expect.objectContaining({ releaseId, trackId: track.id, priceCents: 25 }));
    expect(items).not.toContainEqual(expect.objectContaining({ releaseId, trackId: other.id }));
    const songs = (await get('previews?limit=50', seller)).body.items;
    expect(songs).toContainEqual(expect.objectContaining({ trackId: track.id, fullAccess: 'owned' }));
    expect(songs).toContainEqual(expect.objectContaining({ trackId: other.id, fullAccess: 'locked' }));
    await purchase(path, { trackId: other.id }, seller).expect(201);
    expect(await balance()).toBe(before - 500000n);
  });
  it('shows played previews and full tracks once per recording, newest listen first', async () => {
    const history = async (user = buyer) => (await get('collection/history', user).expect(200)).body.items;
    const start = async (body: object) => (await purchase('playback/sessions', body).expect(200)).body;
    const report = (sessionId: string, cumulativeMs = 100) =>
      purchase('collection/plays', { sessionId, eventId: randomUUID(), cumulativeMs }).expect(201);
    const locked = { releaseId: 'tokyo-jazz-2', kind: 'preview' };
    const preview = await start(locked);
    expect(await history()).not.toContainEqual(expect.objectContaining({ id: preview.sessionId }));
    await report(preview.sessionId);
    await report(preview.sessionId, 200);
    expect((await history())[0]).toMatchObject({ id: preview.sessionId, ...locked });
    const releaseId = 'lagos-alte-album';
    const track = await db.track.findFirstOrThrow({ where: { releaseId, trackNumber: 3 } });
    const full = await start({ releaseId, trackId: track.id });
    await report(full.sessionId);
    const replay = await start({ releaseId, trackId: track.id });
    await report(replay.sessionId);
    const repeat = await start(locked);
    await report(repeat.sessionId);
    const rows = await history();
    expect(rows[0]).toMatchObject({ id: repeat.sessionId, ...locked });
    expect(rows[1]).toMatchObject({ id: replay.sessionId, trackId: track.id, title: track.title, kind: 'full' });
    expect(rows).not.toContainEqual(expect.objectContaining({ id: full.sessionId }));
    expect(rows).not.toContainEqual(expect.objectContaining({ id: preview.sessionId }));
    expect(await history(seller)).not.toContainEqual(expect.objectContaining({ id: repeat.sessionId }));

    // A later preview of the same master on another release must not replace full access.
    const alias = await start({ releaseId: 'lagos-alte-2', kind: 'preview' });
    expect(alias.recordingId).toBe(replay.recordingId);
    await report(alias.sessionId);
    const merged = await history();
    expect(merged[0]).toMatchObject({ releaseId, trackId: track.id, kind: 'full' });
    expect(merged.filter((row: { recordingId: string }) => row.recordingId === alias.recordingId)).toHaveLength(1);
  });
  it('separates sponsored passes, checks upgrade prices and gives the combined code both views', async () => {
    await db.alphaRateLimit.deleteMany();
    const enroll = async (name: string, allowedRoles: ('artist' | 'listener' | 'buyer')[], plan: string) => {
      const code = randomUUID().toUpperCase();
      await db.user.create({ data: { id: name, name, provider: 'fixture', providerAccountId: name, email: name + '@example.invalid' } });
      await db.alphaCohortInvite.create({ data: { issuedById: reviewer, reusable: true, cohort: 'alpha-' + name,
        tokenHash: createHash('sha256').update(code).digest('hex'), expiresAt: new Date(Date.now() + 86400000), allowedRoles } });
      return (await purchase('alpha/redeem', { code, plan }, name).expect(200)).body;
    };
    const artistOnly = await enroll('artist', ['artist','listener','buyer'], 'artist_pro');
    expect(artistOnly.allowedRoles).toEqual(['artist']);
    await get('collection', 'artist').expect(403);
    await purchase('playback/sessions', { releaseId: 'lagos-alte-1', kind: 'preview' }, 'artist').expect(403);
    await purchase('alpha/role', { role: 'listener' }, 'artist').expect(403);
    const gift = await purchase('gifts', { releaseId: 'lagos-alte-1' }, artist).expect(201);
    await purchase('gifts/claim', { code: gift.body.code }, 'artist').expect(200);
    await get('collection', 'artist').expect(403);
    await get('artist-page/songs', 'artist').expect(200);
    const listener = await enroll('listener', ['listener','buyer'], 'supporter');
    expect(listener.supporter).toBe(true);
    await get('artist-page/songs', 'listener').expect(403);
    await purchase('alpha/plan', { plan: 'creators', expectedCents: 599 }, 'listener').expect(403);
    await purchase('alpha/plan', { plan: 'creators', expectedCents: 1200 }, 'listener').expect(200);
    await purchase('alpha/plan', { plan: 'creators', expectedCents: 600 }, 'artist').expect(200);
    const both = await enroll('creators', ['listener','buyer','artist'], 'creators');
    expect(both.supporter).toBe(true);
    expect(both.artistProUntil).toBeTruthy();
    for (const name of ['artist','listener','creators']) {
      await get('collection', name).expect(200);
      await get('artist-page/songs', name).expect(200);
      expect(await db.monthlyPayoutPool.count({ where: { subscription: { userId: name } } })).toBe(1);
    }
  });

  it('removes only the expired component of a combined membership', async () => {
    await db.supporterSubscription.update({ where: { userId: 'artist' }, data: { periodEnd: new Date() } });
    expect((await get('alpha/me', 'artist')).body.allowedRoles).toEqual(['artist']);
    await get('collection', 'artist').expect(403);
    await get('artist-page/songs', 'artist').expect(200);
    await db.alphaCohortInvite.update({ where: { redeemedById: 'listener' }, data: { artistProUntil: new Date() } });
    expect((await get('alpha/me', 'listener')).body.allowedRoles).toEqual(['listener','buyer']);
    await get('collection', 'listener').expect(200);
    await get('artist-page/songs', 'listener').expect(403);
  });

  it('previews without claiming, saves to a new account before plan selection and prevents reuse', async () => {
    const releaseId = 'lagos-alte-1';
    await purchase('gifts', { releaseId }, 'artist-london-grime').expect(404);
    const { code } = (await purchase('gifts', { releaseId }, artist).expect(201)).body;
    const preview = await request(app).post('/v1/gifts/preview').send({ code }).expect(200);
    const stream = new URL(preview.body.streamUrl);
    await request(app).get(stream.pathname + stream.search).expect(200);
    const name = 'gift-guest';
    await db.user.create({ data: { id: name, name, email: name + '@example.invalid', provider: 'fixture', providerAccountId: name } });
    await purchase('gifts/claim', { code }, name).expect(200);
    await purchase('gifts/claim', { code }, name).expect(200);
    await purchase('gifts/claim', { code }, seller).expect(404);
    await request(app).post('/v1/gifts/preview').send({ code }).expect(404);
    expect(await db.purchase.count({ where: { collectorId: name, releaseId, gifted: true } })).toBe(1);
    await get('collection', name).expect(403);
  });

  it('gifts only the specified album track and counts a successful download', async () => {
    const releaseId = 'lagos-alte-album';
    const [track, other] = await db.track.findMany({ where: { releaseId }, orderBy: { trackNumber: 'asc' } });
    const { code } = (await purchase('gifts', { releaseId, trackId: track.id }, artist).expect(201)).body;
    await purchase('gifts/claim', { code }, 'creators').expect(200);
    expect((await get('collection','creators')).body.items[0]).toMatchObject({ trackId: track.id, gifted: true });
    await purchase('drops/' + releaseId + '/purchase', { trackId: track.id }, 'creators').expect(409);
    await purchase('playback/sessions', { releaseId, trackId: track.id }, 'creators').expect(200);
    await purchase('playback/sessions', { releaseId, trackId: other.id }, 'creators').expect(403);
    await saveProfile('creators', { favoriteSongs: [releaseId + ':' + track.id] }).expect(200);
    await saveProfile('creators', { favoriteSongs: [releaseId + ':' + other.id] }).expect(400);
    await get('collection/' + releaseId + '/download?trackId=' + other.id, 'creators').expect(404);
    await get('collection/' + releaseId + '/download?trackId=' + track.id, 'creators').expect(200);
    const songs = (await get('artist-page/songs', artist)).body.songs;
    expect(songs.find((s: {id: string}) => s.id === track.id).downloads).toBeGreaterThan(0);
    await get('artist-page/songs', buyer).expect(403);
  });
  it('hides and restores purchases and badges without changing their owner, then refunds exactly once', async () => {
    const releaseId = 'tokyo-jazz-1';
    const balance = async () => (await get('wallet')).body.spendingMicros;
    const before = await balance();
    const preview = (await purchase('playback/sessions', { releaseId, kind: 'preview' }).expect(200)).body;
    await purchase('collection/plays', { sessionId: preview.sessionId, eventId: randomUUID(), cumulativeMs: 100 }).expect(201);
    const historyItem = async () => (await get('collection/history')).body.items.find((row: { releaseId: string }) => row.releaseId === releaseId);
    expect(await historyItem()).toMatchObject({ kind: 'preview' });
    const { body } = await purchase('drops/' + releaseId + '/purchase').expect(201);
    expect(await historyItem()).toMatchObject({ kind: 'full' });
    const itemId = body.purchase.id;
    const visibility = (kind: string, itemId: string, hidden: boolean, user = buyer) =>
      request(app).put('/v1/collection/item').set(headers(user)).send({ kind, itemId, hidden });
    await visibility('purchase', itemId, true, seller).expect(404);
    const favoriteSongs = [releaseId + ':'];
    await saveProfile(buyer, { favoriteSongs }).expect(200);
    await visibility('purchase', itemId, true).expect(200);
    expect((await get('alpha/profile')).body.profile.favoriteSongs).toEqual([]);
    await saveProfile(buyer, { favoriteSongs }).expect(400);
    expect((await get('collection')).body.items).toContainEqual(expect.objectContaining({ purchaseId: itemId, hidden: true, amountCents: 25 }));
    await purchase('playback/sessions', { releaseId }).expect(200);
    await visibility('purchase', itemId, false).expect(200);
    expect((await get('alpha/profile')).body.profile.favoriteSongs).toEqual(favoriteSongs);
    const badge = (await get('market/editions/mine')).body.items[0];
    await visibility('edition', badge.id, true).expect(200);
    expect((await get('market/editions/mine')).body.items[0].hidden).toBe(true);
    await visibility('edition', badge.id, false).expect(200);
    const refund = (expectedCents: number, key = randomUUID(), user = buyer) => request(app).delete('/v1/collection/item')
      .set(headers(user)).set('Idempotency-Key', key).send({ kind: 'purchase', itemId, expectedCents });
    await refund(900).expect(409);
    await refund(25, randomUUID(), seller).expect(404);
    const key = randomUUID();
    await refund(25, key).expect(201);
    await refund(25, key).expect(201);
    await refund(25).expect(404);
    expect(await historyItem()).toMatchObject({ kind: 'preview' });
    expect((await get('alpha/profile')).body.profile.favoriteSongs).toEqual([]);
    await saveProfile(buyer, { favoriteSongs }).expect(400);
    expect(await balance()).toBe(before);
    await purchase('playback/sessions', { releaseId }).expect(403);
  });
  it('edits one song, requires exact withdrawal confirmation and preserves prior buyers', async () => {
    const releaseId = 'lagos-alte-album';
    const track = await db.track.findFirstOrThrow({ where: { releaseId }, orderBy: { trackNumber: 'asc' } });
    const song = { releaseId, trackId: track.id };
    const edit = (user: string) => request(app).patch('/v1/artist-page/song').set(headers(user))
      .send({ ...song, title: 'Sunup', city: 'Ibadan', genre: 'indie soul' });
    await edit('artist-austin-indie').expect(404);
    await edit(artist).expect(200);
    const matches = () => get('previews?city=ibadan&genre=indie%20soul');
    expect((await matches()).body.items).toMatchObject([{ title: 'Sunup', ...song }]);
    const remove = (confirmation: string) => request(app).delete('/v1/artist-page/song').set(headers(artist)).send({ ...song, confirmation });
    await remove('Delete song').expect(400);
    await remove('delete song').expect(200);
    expect((await matches()).body.items).toEqual([]);
    await purchase('playback/sessions', { ...song, kind: 'preview' }).expect(404);
    await purchase('playback/sessions', song).expect(200);
    await purchase('drops/' + releaseId + '/buy', { trackId: track.id }, seller).expect(400);
    expect(await db.track.count({ where: { releaseId, removedAt: null } })).toBe(2);
  });
  it('follows and unfollows from the public artist page', async () => {
    const target = 'artist-tokyo-jazz';
    const followers = async () => (await get('artist-page/songs', target).expect(200)).body.followerCount;
    expect(await followers()).toBe(0);
    await purchase('feed/follow/' + target).expect(201);
    expect(await followers()).toBe(1);
    expect((await get('artist-pages/' + target)).body.following).toBe(true);
    await request(app).delete('/v1/feed/follow/' + target).set(headers()).expect(200);
    expect((await get('artist-pages/' + target)).body.following).toBe(false);
    expect(await followers()).toBe(0);
  });
});

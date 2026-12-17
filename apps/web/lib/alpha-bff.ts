import 'server-only';
import { createHmac } from 'node:crypto';
import { localAudioLimit, uploadLimits } from '@mintmusic/shared';
import { auth } from '../auth';
import { webConfig } from './config';

const base = webConfig.apiUrl.replace(/\/$/, '');

function failure(status: number, code: string, message: string) {
  return Response.json({ error: message, message, code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function alphaRoute(path: string, access: 'member' | 'public' | 'artist' = 'member') {
  return async (request: Request, context: { params: Promise<Record<string, string>> }) => {
    const url = new URL(request.url);
    const mutation = request.method !== 'GET';
    const origin = new URL(webConfig.appUrl).origin;
    if (mutation && request.headers.get('origin') !== origin) return failure(403, 'FORBIDDEN', 'Invalid origin');
    const params: Record<string, string> = (await context.params) ?? {};
    if (Object.values(params).some(value => !/^[a-zA-Z0-9_-]{1,128}$/.test(value))) return failure(400, 'VALIDATION_ERROR', 'Invalid ID');
    const target = path.replace(/:([a-zA-Z]+)/g, (_, key) => params[key]);
    const headers = new Headers();
    const localAudio = path === 'media/local-audio';
    const upload = localAudio || path === 'catalog/releases/:id/assets/:kind';
    const media = path === 'release-media/:kind/:key';
    if (upload) {
      const size = Number(request.headers.get('content-length'));
      const kind = params.kind;
      if (!localAudio && kind !== 'cover' && kind !== 'video') return failure(400, 'INVALID_MEDIA', 'Unknown file type');
      const limit = localAudio ? localAudioLimit : kind === 'cover' ? uploadLimits.cover : uploadLimits.video;
      if (!Number.isSafeInteger(size) || size < 1 || size > limit) return failure(413, 'INVALID_SIZE', 'Invalid file size');
      headers.set('Content-Length', String(size));
      headers.set('Content-Type', request.headers.get('content-type') ?? '');
    } else if (mutation) headers.set('Content-Type', 'application/json');
    if (media && request.headers.has('range')) headers.set('Range', request.headers.get('range')!);
    const key = request.headers.get('idempotency-key');
    if (key) headers.set('Idempotency-Key', key);
    try {
      let fixture = false;
      const cookies = request.headers.get('cookie')?.split(/;\s*/) ?? [];
      const cookie = cookies.find(value => value.startsWith('mint-demo='))?.slice(10);
      const secret = process.env.INTERNAL_API_SECRET;
      const attributes = '; HttpOnly; SameSite=Strict; Path=/api';
      const signed = (account: string) => account + '.' + createHmac('sha256', secret!).update('demo:' + account).digest('base64url');
      const demo = secret && cookie === signed('artist') ? 'artist' : secret && cookie === signed('collector') ? 'collector' :
        cookie === 'pending' || cookie === 'personal' ? cookie : 'out';
      const saved = cookies.find(value => /^mint-collector=demo-[a-f0-9]{48}$/.test(value))?.slice(15);
      if (access !== 'public') {
        const local = process.env.NODE_ENV === 'development' && process.env.MINT_ALPHA_UI === 'true' && process.env.MINT_LOCAL_FIXTURES === 'true'
          && origin === 'http://127.0.0.1:3000' && request.headers.get('host') === '127.0.0.1:3000'
          && base === 'http://127.0.0.1:4001';
        let userId: string | undefined;
        if (local) {
          const capabilities = await fetch(base + '/v1/capabilities', { cache: 'no-store' });
          if (!capabilities.ok || (await capabilities.json()).mode !== 'sandbox') return failure(403, 'FORBIDDEN', 'Sandbox required');
          fixture = true;
          if (path === 'alpha/me' && (demo === 'out' || demo === 'pending')) {
            return Response.json({ member: false, sandbox: true, mode: 'sandbox', allowedRoles: [], activeRole: null, cohort: null },
              { headers: { 'Cache-Control': 'no-store', 'X-Mint-Fixture': 'true', 'X-Mint-Entered': String(demo === 'pending'),
                'X-Mint-Returning': String(!!saved) } });
          }
          if (path !== 'alpha/demo-account' && (demo === 'out' || (demo === 'personal' && !saved) || (demo === 'pending' && path !== 'alpha/redeem'))) {
            return failure(403, 'ALPHA_ACCESS_REQUIRED', 'Enter your alpha code to continue.');
          }
          if (demo === 'pending') headers.set('X-Mint-Demo-Login', 'true');
          const artist = demo === 'artist';
          userId = artist ? 'artist-lagos-alte' : demo === 'personal' && saved ? saved : 'alpha-buyer';
          // The API checks the current grant, including upgrades made after demo sign-in.
        } else userId = (await auth())?.user?.id;
        if (!userId) return failure(401, 'UNAUTHORIZED', 'Sign in to continue');
        if (!secret) return failure(503, 'NOT_CONFIGURED', 'API authentication unavailable');
        headers.set('X-Internal-Secret', secret);
        headers.set('X-User-Id', userId);
      }
      // Each tester gets their own tour even when sharing a seeded demo account.
      const tourCookie = fixture && (demo === 'collector' || demo === 'artist') ? 'mint-tour-' + demo + '=done' : null;
      if (tourCookie && path === 'alpha/walkthrough' && request.method === 'PUT') {
        return Response.json({ walkthroughComplete: true }, { headers: {
          'Cache-Control': 'no-store', 'Set-Cookie': tourCookie + attributes + '; Max-Age=31536000',
        } });
      }
      if (path === 'alpha/demo-account') {
        if (!fixture || !mutation) return failure(404, 'NOT_FOUND', 'Demo unavailable');
        const { account, name } = await request.json();
        if (!['collector', 'create', 'personal', 'logout'].includes(account)) return failure(400, 'INVALID_ACCOUNT', 'Invalid demo account');
        const response = new Headers({ 'Cache-Control': 'no-store' });
        if (account === 'create') {
          headers.set('X-User-Id', 'alpha-buyer');
          const created = await fetch(base + '/v1/alpha/demo-register', {
            method: 'POST', headers, body: JSON.stringify({ name }), cache: 'no-store',
          });
          if (!created.ok) return failure(created.status, 'REGISTRATION_FAILED', 'Could not create a demo account. Try again later.');
          const { userId } = await created.json();
          response.append('Set-Cookie', 'mint-collector=' + userId + attributes + '; Max-Age=2592000');
        }
        const next = account === 'create' || (account === 'personal' && saved) ? 'personal' :
          account === 'logout' ? 'out' : 'pending';
        response.append('Set-Cookie', 'mint-demo=' + next + attributes);
        return Response.json({ account }, { headers: response });
      }
      const options: RequestInit & { duplex?: 'half' } = {
        method: request.method, headers, cache: 'no-store', redirect: media ? 'manual' : 'error',
        signal: AbortSignal.timeout(upload || media || path === 'catalog/releases/:id/assets/:kind/complete' || path === 'collection/:id/download' ? 300000 : 15000),
      };
      if (upload) {
        options.body = request.body;
        options.duplex = 'half';
      } else if (mutation) options.body = await request.text();
      const upstream = await fetch(base + '/v1/' + target + url.search, options);
      const responseHeaders = new Headers({ 'Cache-Control': 'private, no-store' });
      if (path === 'gifts' && upstream.ok) {
        const gift = await upstream.json();
        const link = new URL(process.env.MINT_ALPHA_GIFT_BASE_URL || origin);
        if (link.origin !== origin) return failure(503, 'INVALID_ORIGIN', 'Gift links unavailable');
        link.searchParams.set('gift', gift.code);
        return Response.json({ ...gift, link: link.toString() }, { status: 201, headers: responseHeaders });
      }
      if (fixture && demo === 'pending' && path === 'alpha/redeem' && upstream.ok) {
        const { demoAccount } = await upstream.clone().json();
        if (demoAccount !== 'artist' && demoAccount !== 'collector') return failure(403, 'INVALID_ACCOUNT', 'Invalid demo account');
        responseHeaders.set('Set-Cookie', 'mint-demo=' + signed(demoAccount) + attributes);
      }
      if (media) {
        responseHeaders.set('X-Content-Type-Options', 'nosniff');
        for (const name of ['location', 'accept-ranges', 'content-range', 'content-length']) {
          const value = upstream.headers.get(name);
          if (value) responseHeaders.set(name, value);
        }
      }
      for (const name of ['content-type', 'content-disposition', 'retry-after', 'x-request-id']) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      if (fixture && path === 'alpha/me') {
        if (tourCookie) responseHeaders.set('X-Mint-Tour-Complete', String(cookies.includes(tourCookie)));
        responseHeaders.set('X-Mint-Fixture', 'true');
        responseHeaders.set('X-Mint-Entered', String(['artist','collector','personal'].includes(demo ?? '')));
        responseHeaders.set('X-Mint-Returning', String(!!saved));
      }
      return new Response(upstream.body, { headers: responseHeaders, status: upstream.status });
    } catch {
      return failure(503, 'API_UNAVAILABLE', 'Cannot reach MintMusic. Try again.');
    }
  };
}

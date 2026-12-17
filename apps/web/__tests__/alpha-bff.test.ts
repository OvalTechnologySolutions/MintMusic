import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('../auth', () => ({ auth: session }));
vi.mock('../lib/config', () => ({ webConfig: { appUrl: 'http://127.0.0.1:3000', apiUrl: 'http://127.0.0.1:4001' } }));
import { alphaRoute } from '../lib/alpha-bff';

const origin = 'http://127.0.0.1:3000';
const context = { params: Promise.resolve({}) };
function command(from = origin) {
  return new Request(origin + '/api/drops/demo/purchase', { method: 'POST', headers: {
    origin: from, host: '127.0.0.1:3000', 'X-User-Id': 'spoofed', 'X-Internal-Secret': 'spoofed',
    'Idempotency-Key': '1234567890123456',
  }, body: '{}' });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  session.mockReset();
});

describe('alpha web routes', () => {
  it('keeps demo requests on one account and denies collector dashboard access', async () => {
    vi.stubEnv('MINT_ALPHA_UI', 'true');
    vi.stubEnv('MINT_LOCAL_FIXTURES', 'true');
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('INTERNAL_API_SECRET', 'test-only');
    const upstream = vi.fn(async () => Response.json({ mode: 'sandbox', demoAccount: 'artist' }));
    vi.stubGlobal('fetch', upstream);
    const dashboard = alphaRoute('posts', 'artist');
    expect((await dashboard(command(), context)).status).toBe(403);
    expect(upstream).toHaveBeenCalledTimes(1);
    const login = new Request(origin + '/api/alpha/demo-account', {
      method: 'POST', headers: { origin, host: '127.0.0.1:3000' }, body: JSON.stringify({ account: 'artist' }),
    });
    expect((await alphaRoute('alpha/demo-account')(login, context)).status).toBe(400);
    const pending = command();
    pending.headers.set('cookie', 'mint-demo=pending');
    expect((await alphaRoute('wallet')(pending, context)).status).toBe(403);
    const response = await alphaRoute('alpha/redeem')(pending, context);
    const cookie = response.headers.get('set-cookie')!.split(';')[0];
    expect(cookie).toMatch(/^mint-demo=artist[.]/);
    const tourRequest = (cookies: string, method = 'GET') => new Request(origin + '/api/alpha/me', {
      method, headers: { origin, host: '127.0.0.1:3000', cookie: cookies },
    });
    const finish = await alphaRoute('alpha/walkthrough')(tourRequest(cookie, 'PUT'), context);
    const dismissed = finish.headers.get('set-cookie')!.split(';')[0];
    const me = alphaRoute('alpha/me');
    expect((await me(tourRequest(cookie), context)).headers.get('X-Mint-Tour-Complete')).toBe('false');
    expect((await me(tourRequest(cookie + '; ' + dismissed), context)).headers.get('X-Mint-Tour-Complete')).toBe('true');
    for (const handler of [dashboard, alphaRoute('wallet/top-ups')]) {
      const request = command();
      request.headers.set('cookie', cookie);
      expect((await handler(request, context)).status).toBe(200);
      expect(upstream).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({
        headers: expect.objectContaining({ get: expect.any(Function) }),
      }));
      const options = vi.mocked(fetch).mock.calls.at(-1)![1]!;
      expect(new Headers(options.headers).get('X-User-Id')).toBe('artist-lagos-alte');
    }
  });
  it('ignores demo cookies for signed-in production users', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('INTERNAL_API_SECRET', 'test-only');
    session.mockResolvedValue({ user: { id: 'real-collector' } });
    const upstream = vi.fn().mockResolvedValue(Response.json({ error: 'Forbidden' }, { status: 403 }));
    vi.stubGlobal('fetch', upstream);
    const request = command();
    request.headers.set('cookie', 'mint-demo=artist');
    expect((await alphaRoute('posts', 'artist')(request, context)).status).toBe(403);
    expect(upstream.mock.calls[0][1].headers.get('X-User-Id')).toBe('real-collector');
  });
  it('requires a valid session and rejects requests from a different origin', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const handler = alphaRoute('wallet/top-ups');
    expect((await handler(command('https://outside.invalid'), context)).status).toBe(403);
    expect((await handler(command(), context)).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('uses session identity, forwards idempotency and preserves upstream errors', async () => {
    vi.stubEnv('INTERNAL_API_SECRET', 'internal-only');
    session.mockResolvedValue({ user: { id: 'buyer' } });
    const upstream = vi.fn().mockResolvedValue(Response.json({ code: 'TRADE_COOLDOWN' }, { status: 429, headers: { 'Retry-After': '22' } }));
    vi.stubGlobal('fetch', upstream);
    const response = await alphaRoute('drops/:id/purchase')(command(), { params: Promise.resolve({ id: 'demo' }) });
    const [url, options] = upstream.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:4001/v1/drops/demo/purchase');
    expect(options.headers.get('X-User-Id')).toBe('buyer');
    expect(options.headers.get('X-Internal-Secret')).toBe('internal-only');
    expect(options.headers.get('Idempotency-Key')).toBe('1234567890123456');
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('22');
    expect(await response.json()).toEqual({ code: 'TRADE_COOLDOWN' });
  });
  it('does not impersonate a fixture on production builds', async () => {
    vi.stubEnv('MINT_ALPHA_UI', 'true');
    vi.stubEnv('MINT_LOCAL_FIXTURES', 'true');
    vi.stubEnv('NODE_ENV', 'production');
    expect((await alphaRoute('bookings', 'artist')(command(), context)).status).toBe(401);
  });
  it('rejects fixture access to a live API', async () => {
    vi.stubEnv('MINT_ALPHA_UI', 'true');
    vi.stubEnv('MINT_LOCAL_FIXTURES', 'true');
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ mode: 'live' })));
    expect((await alphaRoute('wallet')(command(), context)).status).toBe(403);
  });
  it('streams receipt bytes and does not accept path traversal', async () => {
    session.mockResolvedValue({ user: { id: 'buyer' } });
    vi.stubEnv('INTERNAL_API_SECRET', 'server-only');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('%PDF-1.4', { headers: { 'Content-Type': 'application/pdf' } })));
    const handler = alphaRoute('sync/licenses/:id/receipt.pdf');
    const req = new Request(origin);
    expect((await handler(req, { params: Promise.resolve({ id: '..' }) })).status).toBe(400);
    const result = await handler(req, { params: Promise.resolve({ id: 'license' }) });
    expect(result.headers.get('content-type')).toBe('application/pdf');
    expect(await result.text()).toBe('%PDF-1.4');
  });
});

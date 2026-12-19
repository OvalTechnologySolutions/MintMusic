import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiFailure } from '../components/mint/alpha/client';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['alpha/me', 401, ''],
  ['alpha/redeem', 429, '<html>Too many requests</html>'],
  ['previews', 502, 'null'],
] as const)('preserves the HTTP status for %s without a JSON error object', async (path, status, body) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
  const request = api(path);
  await expect(request).rejects.toBeInstanceOf(ApiFailure);
  await expect(request).rejects.toMatchObject({ status, message: 'Request failed', code: 'REQUEST_FAILED' });
});

it('keeps the API message and code for structured errors', async () => {
  const error = { message: 'Sign in to continue', code: 'UNAUTHORIZED' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(error, { status: 401 })));
  await expect(api('alpha/me')).rejects.toMatchObject({ ...error, status: 401 });
});

it('propagates cancellation while reading an error response', async () => {
  const abort = new DOMException('Cancelled', 'AbortError');
  const response = new Response(null, { status: 503 });
  vi.spyOn(response, 'json').mockRejectedValue(abort);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  await expect(api('previews')).rejects.toBe(abort);
});

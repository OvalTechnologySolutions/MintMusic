import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { Landing } from '../components/mint/alpha/Landing';

const configure = vi.hoisted(() => vi.fn(({ providers }: { providers: { id: string }[] }) => ({ providers })));
vi.mock('next-auth', () => ({ default: configure }));
vi.mock('next-auth/react', () => ({ signIn: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  configure.mockClear();
});

it.each([
  { alpha: 'true', expected: ['google'] },
  { alpha: 'false', expected: ['apple', 'github', 'google'] },
])('registers the correct sign-in providers with MINT_ALPHA_UI=$alpha', async ({ alpha, expected }) => {
  vi.stubEnv('MINT_ALPHA_UI', alpha);
  await import('../auth');
  const [{ providers }] = configure.mock.calls[0];
  expect(providers.map(provider => provider.id).sort()).toEqual(expected);
});

it('shows the alpha warnings before Google sign-in without requiring consent', () => {
  const html = renderToStaticMarkup(createElement(Landing, { demo: false, refresh: vi.fn() }));
  expect(html).toContain('Sign in with Google');
  expect(html).not.toMatch(/Apple|GitHub/);
  expect(html).toContain('No real charges');
  expect(html).toContain('Test data may reset');
  expect(html).toContain('<summary>Alpha disclaimer</summary>');
  expect(html).toContain('download full songs');
});

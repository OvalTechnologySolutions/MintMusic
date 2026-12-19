import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { HomeScreenPrompt } from '../app/components/HomeScreenPrompt';
import { InstallSteps } from '../app/components/InstallSteps';
import { devicePlatform } from '../app/components/useWebInstall';

it.each([
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', 5, 'ios'],
  ['Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 5, 'ios'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 5, 'ios'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 0, 'desktop'],
  ['Mozilla/5.0 (Linux; Android 15; Pixel 9)', 5, 'android'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, 'desktop'],
] as const)('recognizes %s with %i touch points as %s', (ua, touches, expected) => {
  expect(devicePlatform(ua, touches)).toBe(expected);
});

it.each([
  [undefined, false], ['desktop', false], ['ios', true], ['android', true],
] as const)('hides the guide and Account button for platform %s, installed %s', (platform, installed) => {
  expect(renderToStaticMarkup(createElement(HomeScreenPrompt, {
    account: true, install: { platform, installed, install: null },
  }))).toBe('');
});

it('explains the Safari Share sheet, optional web app toggle and final confirmation in order', () => {
  const html = renderToStaticMarkup(createElement(InstallSteps, { ios: true, className: '' }));
  expect(html).toMatch(/Safari.*Share.*<svg.*Add to Home Screen.*Open as Web App.*if shown.*Edit the name.*>Add</);
  expect(html).not.toContain('Chrome');
});

it('gives Android users the manual Chrome menu path when the installer is unavailable', () => {
  const html = renderToStaticMarkup(createElement(InstallSteps, { ios: false, className: '' }));
  expect(html).toMatch(/Chrome.*⋮.*Add to Home screen.*Install app.*confirm/);
  expect(html).not.toContain('Safari');
});

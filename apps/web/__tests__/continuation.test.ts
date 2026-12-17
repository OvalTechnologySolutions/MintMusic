import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listenedMs, prepareContinuation } from '../components/mint/alpha/continuation';

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('HTMLMediaElement', { HAVE_FUTURE_DATA: 3 });
});
afterEach(() => vi.unstubAllGlobals());

function setup(startMs = 0, elapsed = 5, duration = 120) {
  const preview = { currentTime: elapsed } as HTMLAudioElement;
  const full = Object.assign(new EventTarget(), { readyState: 3, duration, currentTime: 0 });
  const controller = new AbortController();
  const ready = prepareContinuation(preview, full as HTMLAudioElement, 'authorized', startMs, controller.signal);
  return { preview, full, ready, controller };
}

it('tracks the moving preview during a slow seek into the authorized recording', async () => {
  const { preview, full, ready } = setup(12500);
  full.dispatchEvent(new Event('loadedmetadata'));
  expect(full.currentTime).toBe(17.5);
  preview.currentTime += 1.25;
  full.dispatchEvent(new Event('seeked'));
  expect(full.currentTime).toBe(18.75);
  full.dispatchEvent(new Event('canplay'));
  await ready;
  preview.currentTime += 1;
  full.dispatchEvent(new Event('canplay'));
  expect(full.currentTime).toBe(18.75);
});

it.each([[0, 120, 20], [30000, 120, 50], [100000, 120, 0]])(
  'resumes after checkout at the preview boundary with offset %i', async (start, duration, expected) => {
    const { full, ready } = setup(start, 20, duration);
    full.dispatchEvent(new Event('loadedmetadata'));
    full.dispatchEvent(new Event('canplay'));
    await ready;
    expect(full.currentTime).toBe(expected);
  });

it('discards a pending handoff when another song is selected', async () => {
  const { full, ready, controller } = setup();
  controller.abort();
  full.dispatchEvent(new Event('loadedmetadata'));
  await expect(ready).rejects.toThrow();
  expect(full.currentTime).toBe(0);
});

it('reports only audio played after the handoff, excluding the offset and later seeks', () => {
  const played = { length: 2, start: (i: number) => [37, 70][i], end: (i: number) => [40, 71.5][i] };
  expect(listenedMs({ played } as HTMLAudioElement)).toBe(4500);
});

import { useEffect, useState } from 'react';
import type { Page } from '@mintmusic/shared';

export class ApiFailure extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

export async function api<Result>(path: string, body?: object, options: RequestInit = {}): Promise<Result> {
  const response = await fetch('/api/' + path, {
    cache: 'no-store', method: body ? 'POST' : 'GET', ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    // A proxy can return an empty or HTML error page. Callers still need the HTTP status.
    const failure = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    const message = failure?.message ?? failure?.error;
    throw new ApiFailure(typeof message === 'string' ? message : 'Request failed', response.status,
      typeof failure?.code === 'string' ? failure.code : 'REQUEST_FAILED');
  }
  const data = await response.json();
  if (path === 'alpha/me') {
    const demoTour = response.headers.get('X-Mint-Tour-Complete');
    if (demoTour !== null) data.walkthroughComplete = demoTour === 'true';
    data.fixture = response.headers.get('X-Mint-Fixture') === 'true';
    data.entered = response.headers.get('X-Mint-Entered') === 'true';
    data.returning = response.headers.get('X-Mint-Returning') === 'true';
  }
  return data;
}

async function allPages<Item>(path: string, signal: AbortSignal) {
  const items: Item[] = [];
  let cursor: string | undefined;
  do {
    const [route, query] = path.split('?');
    const params = new URLSearchParams(query);
    params.set('limit', '50');
    if (cursor) params.set('cursor', cursor);
    const page: Page<Item> = await api(route + '?' + params, undefined, { signal });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return { items };
}

export function usePages<Item>(path: string | null, revision: number) {
  return useData<Page<Item>>(path, revision, allPages<Item>);
}

export function useData<Result>(path: string | null, revision: string | number = 0,
  load?: (path: string, signal: AbortSignal) => Promise<Result>, keepPrevious = false) {
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([path, revision, retry]);
  const [state, setState] = useState<{ key: string; path: string; data?: Result; error?: Error }>();
  useEffect(() => {
    if (!path) return;
    const cancel = new AbortController();
    const request = load ? load(path, cancel.signal) : api<Result>(path, undefined, { signal: cancel.signal });
    request.then(data => {
      if (!cancel.signal.aborted) setState({ key, path, data });
    }).catch(error => {
      if (!cancel.signal.aborted) setState({ key, path, error });
    });
    return () => cancel.abort();
  }, [path, key, load]);
  const previous: { data?: Result; error?: Error } = keepPrevious && state?.path === path ? { data: state.data } : {};
  return { ...(state?.key === key ? state : previous), retry: () => setRetry(value => value + 1) };
}

export type Song = { releaseId: string; trackId?: string | null; title: string };
export function songKey(song: Pick<Song, 'releaseId' | 'trackId'>) {
  return song.releaseId + ':' + (song.trackId ?? '');
}

export type Order = { song?: Song; title: string; path: string; cents: number; body: object; details: string; method?: 'DELETE' | 'POST' | 'PUT' };
export type Checkout = (order: Order) => void;
export const price = (cents: number) => '$' + (cents / 100).toFixed(2);

export type Collect = (song: Song) => void;

/** Keep explicit page choices in this tab's URL without reloading the audio player. */
export function replacePageOption(key: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  if (url.href !== window.location.href) window.history.replaceState(null, '', url);
}

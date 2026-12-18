'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlaybackTokenResponse, LikedSong, PreviewItem } from '@mintmusic/shared';
import { api, ApiFailure, songKey, useData, usePages, type Song } from './client';
import { listenedMs, prepareContinuation } from './continuation';

export type Selection = Song & { fromCollection?: boolean; priceCents?: number; artist?: string; coverUrl?: string | null };
export type QueueTrack = Selection & { kind: 'preview' | 'full' };
type Session = QueueTrack & PlaybackTokenResponse;
export type Listen = QueueTrack & { id: string; recordingId?: string; createdAt: string };

async function reportProgress(sessionId: string, cumulativeMs: number, first: boolean) {
  const body = { sessionId, eventId: crypto.randomUUID(), cumulativeMs, eventType: first ? 'start' : 'progress' };
  const send = () => api<{ acceptedMs: number; recorded: boolean }>('collection/plays', body, { keepalive: true });
  try { return await send(); }
  catch (error) {
    if (!first || (error instanceof ApiFailure && error.status < 500)) throw error;
    // A lost response may have committed. Reuse the event ID so a retry can't count twice.
    return send();
  }
}

// A master can appear on several releases. Always request the actual owned
// release and track, never use one purchase to authorize another release.
export function playbackAccess(catalog: Pick<PreviewItem, 'releaseId' | 'trackId' | 'recordingId' | 'fullAccess'>[], purchases: Set<string>) {
  const unlocked = new Set(purchases);
  const recordings = new Map<string, Pick<Song, 'releaseId' | 'trackId'>>();
  const alternatives = new Map<string, Pick<Song, 'releaseId' | 'trackId'>>();
  for (const row of catalog) {
    if (row.fullAccess === 'owned') unlocked.add(songKey(row));
    if (row.recordingId && unlocked.has(songKey(row))) {
      recordings.set(row.recordingId, { releaseId: row.releaseId, trackId: row.trackId });
    }
  }
  for (const row of catalog) {
    const owned = row.recordingId && recordings.get(row.recordingId);
    if (!owned || unlocked.has(songKey(row))) continue;
    alternatives.set(songKey(row), owned);
    unlocked.add(songKey(row));
  }
  return { unlocked, alternatives };
}

export function usePlayer(collector = true, revision = 0) {
  const preview = useRef<HTMLAudioElement>(null);
  const full = useRef<HTMLAudioElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const reviewKey = useRef<string | null>(null);
  const expanding = useRef(false);
  const retryFull = useRef<{ song: QueueTrack; prepared?: PlaybackTokenResponse } | null>(null);
  const [needsRetry, setNeedsRetry] = useState(false);
  const [purchased, setPurchased] = useState(new Set<string>());
  const previews = usePages<PreviewItem>(collector ? 'previews' : null, revision);
  const { unlocked, alternatives } = useMemo(() => playbackAccess(previews.data?.items ?? [], purchased), [previews.data, purchased]);
  const active = useRef<Session | null>(null);
  const pending = useRef<AbortController | null>(null);
  const last = useRef(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [recentListen, setRecentListen] = useState<Listen | null>(null);
  const reported = useRef(new WeakSet<Session>());
  const [session, setSession] = useState<Session | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [queue, setQueue] = useState<QueueTrack[]>([]);
  const [position, setPosition] = useState(0);
  const [selection, setSelection] = useState<QueueTrack | null>(null);
  const [radio, setRadio] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const waiting = countdown > 0;
  const [repeat, setRepeat] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const likes = useData<{ items: LikedSong[] }>(collector ? 'collection/likes' : null);
  const [saving, setSaving] = useState(false);
  async function like({ releaseId, trackId }: Selection, liked: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      await api('collection/likes/' + releaseId + (trackId ? '?trackId=' + encodeURIComponent(trackId) : ''), {}, { method: liked ? 'PUT' : 'DELETE' });
      likes.retry();
    } catch (reason) { setError((reason as Error).message); }
    finally { setSaving(false); }
  }
  const cancelAdvance = useCallback(() => {
    window.clearTimeout(timer.current);
    setCountdown(0);
  }, []);
  const report = useCallback(() => {
    const current = active.current;
    const cumulativeMs = audio.current ? listenedMs(audio.current) : 0;
    if (!collector || !current || cumulativeMs <= last.current) return;
    const first = last.current === 0;
    last.current = cumulativeMs;
    if (first) {
      const { sessionId, recordingId, releaseId, trackId, title, artist, coverUrl, priceCents, kind } = current;
      setRecentListen({ id: sessionId, recordingId, releaseId, trackId, title, artist, coverUrl, priceCents, kind, createdAt: new Date().toISOString() });
    }
    void reportProgress(current.sessionId, cumulativeMs, first)
      .then(({ acceptedMs, recorded }) => {
        if ((acceptedMs > 0 || !recorded) && !reported.current.has(current)) {
          reported.current.add(current);
          setHistoryRevision(value => value + 1);
        }
      })
      .catch(() => {
        if (active.current === current && !reported.current.has(current)) setError('Progress could not be recorded.');
      });
  }, [collector]);
  const stop = useCallback(() => {
    cancelAdvance();
    setSelection(null);
    setRadio(false);
    setDuration(0);
    setElapsed(0);
    expanding.current = false;
    retryFull.current = null;
    setNeedsRetry(false);
    reviewKey.current = null;
    pending.current?.abort();
    report();
    active.current = null;
    last.current = 0;
    audio.current = null;
    for (const element of [preview.current, full.current]) {
      if (!element?.hasAttribute('src')) continue;
      element.pause();
      element.removeAttribute('src');
      element.load();
    }
    setPlaying(false);
    setSession(null);
    setQueue([]);
    setError('');
  }, [cancelAdvance, report]);
  useEffect(() => {
    const elements = [preview.current, full.current];
    const interval = setInterval(report, 5000);
    const onVisibilityChange = () => { if (document.hidden) report(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', report);
    return () => {
      pending.current?.abort();
      window.clearTimeout(timer.current);
      elements.forEach(element => element?.pause());
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', report);
    };
  }, [report]);
  const expand = useCallback(async (current: Session, song: QueueTrack, playRequested = false) => {
    const source = preview.current;
    const target = full.current;
    if (!source || !target || expanding.current) return;
    expanding.current = true;
    const retry = retryFull.current;
    retryFull.current = null;
    setNeedsRetry(false);
    cancelAdvance();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    let prepared = retry?.prepared;
    try {
      if (prepared && !target.error && Date.parse(prepared.expiresAt) > Date.now()) {
        // A mobile browser may require a tap. Play the buffered song directly
        // during that gesture, accounting for any further preview playback.
        const position = current.previewStartMs / 1000 + source.currentTime;
        target.currentTime = position >= target.duration ? 0 : position;
      } else {
        prepared = undefined;
        const result = await api<PlaybackTokenResponse>('playback/sessions', {
          releaseId: current.releaseId, trackId: current.trackId, kind: 'full',
          // Each preview can link to only one full session, even if its stream failed.
          parentPreviewSessionId: !retry && Date.parse(current.expiresAt) > Date.now() ? current.sessionId : undefined,
        }, { signal });
        if (signal.aborted) return;
        await prepareContinuation(source, target, result.streamUrl, current.previewStartMs, signal);
        if (signal.aborted) return;
        prepared = result;
      }
      const resume = playRequested || !source.paused || source.ended;
      if (resume) await target.play();
      if (signal.aborted) return;
      report();
      const next: Session = { ...song, ...prepared, kind: 'full' };
      audio.current = target;
      active.current = next;
      last.current = 0;
      source.pause();
      source.removeAttribute('src');
      source.load();
      setSelection({ ...song, kind: 'full' });
      setSession(next);
      setPlaying(!target.paused);
      setDuration(target.duration);
      setElapsed(target.currentTime);
      setError('');
    } catch {
      if (!signal.aborted) {
        target.pause();
        retryFull.current = { song, prepared };
        setNeedsRetry(true);
      }
    } finally {
      if (!signal.aborted) expanding.current = false;
    }
  }, [cancelAdvance, report]);

  const playQueue = useCallback(async (tracks: QueueTrack[], index: number, loop = false) => {
    const position = loop ? wrap(index, tracks.length) : index;
    const requested = tracks[position];
    if (!requested) return;
    // A queue (including Liked) may have been built before checkout.
    const key = songKey(requested);
    const song = { ...requested, ...alternatives.get(key) };
    const kind = unlocked.has(key) ? 'full' : song.kind;
    const previous = active.current;
    const continuing = previous && kind === 'full' && songKey(previous) === songKey(song) && !audio.current?.error &&
      (previous.kind === 'preview' || !audio.current?.ended);
    if (!continuing) stop();
    setRadio(loop);
    setQueue(tracks);
    setPosition(position);
    if (continuing) {
      if (previous.kind === 'preview') return expand(previous, song, true);
      setSelection({ ...song, kind });
      if (audio.current?.paused) await audio.current.play().catch(() => setError('Tap play to resume.'));
      return;
    }
    setSelection({ ...song, kind });
    const controller = new AbortController();
    pending.current = controller;
    const element = kind === 'full' ? full.current : preview.current;
    if (!element) return;
    try {
      const result = await api<PlaybackTokenResponse>('playback/sessions', {
        releaseId: song.releaseId, trackId: song.trackId, kind,
      }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const next = { ...song, ...result, kind };
      audio.current = element;
      active.current = next;
      setSession(next);
      element.src = result.streamUrl;
      await element.play();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof DOMException ? 'Press play in the player to start audio.' : (reason as Error).message);
    }
  }, [expand, unlocked, alternatives, stop]);

  function ended() {
    const current = active.current;
    if (!current) return;
    report();
    setPlaying(false);
    if (current.kind === 'preview') {
      if (retryFull.current || expanding.current || reviewKey.current === songKey(current) || (!radio && !queue[position + 1])) return;
      const deadline = Date.now() + 3000;
      const tick = () => {
        if (active.current !== current) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) { void playQueue(queue, position + 1, radio); return; }
        setCountdown(Math.ceil(remaining / 1000));
        timer.current = window.setTimeout(tick, Math.min(1000, remaining));
      };
      tick();
    } else void playQueue(queue, position + 1, radio);
  }
  function review(song: Song) {
    reviewKey.current = songKey(song);
    if (active.current && songKey(active.current) === reviewKey.current) cancelAdvance();
  }
  function cancelReview() {
    const key = reviewKey.current;
    reviewKey.current = null;
    if (key && active.current && songKey(active.current) === key && audio.current?.ended) ended();
  }
  function collected(song: Song) {
    const key = songKey(song);
    setPurchased(keys => new Set(keys).add(key));
    likes.retry();
    if (reviewKey.current !== key) return;
    reviewKey.current = null;
    const current = active.current;
    if (current?.kind === 'preview' && songKey(current) === key && selection) {
      void expand(current, selection);
    } else if (!current && selection && songKey(selection) === key) {
      // Checkout beat the initial preview session request.
      void playQueue(queue.map(track => songKey(track) === key ? { ...track, kind: 'full' } : track), position, radio);
    }
  }
  useEffect(() => {
    if (!('mediaSession' in navigator) || !session) return;
    const media = navigator.mediaSession;
    const artwork = session.coverUrl ? [{ src: session.coverUrl }] : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
    media.metadata = new MediaMetadata({ title: session.title, artist: session.artist ?? 'mintmusic', artwork });
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => { audio.current?.play().catch(() => setError('Tap play to resume.')); }],
      ['pause', () => { cancelAdvance(); audio.current?.pause(); }],
      ['stop', stop],
    ];
    if (radio || position > 0) actions.push(['previoustrack', () => playQueue(queue, position - 1, radio)]);
    if (radio || queue[position + 1]) actions.push(['nexttrack', () => playQueue(queue, position + 1, radio)]);
    const registered: MediaSessionAction[] = [];
    for (const [action, handler] of actions) {
      try {
        media.setActionHandler(action, handler);
        registered.push(action);
      } catch (reason) {
        if (!(reason instanceof DOMException && reason.name === 'NotSupportedError')) throw reason;
      }
    }
    return () => {
      registered.forEach(action => media.setActionHandler(action, null));
      media.metadata = null;
    };
  }, [session, position, queue, playQueue, stop, radio, cancelAdvance]);
  useEffect(() => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = session ? playing ? 'playing' : 'paused' : 'none';
  }, [playing, session]);
  function retryPlayback() {
    if (session?.kind === 'preview' && retryFull.current) void expand(session, retryFull.current.song, true);
  }
  function toggle() {
    if (waiting) { cancelAdvance(); return; }
    if (!session && selection) { void playQueue(queue, position, radio); return; }
    if (!playing && needsRetry) return retryPlayback();
    if (playing) audio.current?.pause();
    else void audio.current?.play().catch(() => setError('Tap play to resume.'));
  }
  function seek(seconds: number) {
    if (audio.current && duration) {
      cancelAdvance();
      audio.current.currentTime = seconds;
      setElapsed(seconds);
    }
  }
  function toggleRepeat() {
    if (waiting) {
      cancelAdvance();
      void audio.current?.play().catch(() => setError('Tap play to resume.'));
    }
    setRepeat(value => !value);
  }
  function deck(kind: Session['kind']) {
    return <audio ref={kind === 'preview' ? preview : full} loop={repeat} playsInline preload="auto"
      onLoadedMetadata={event => { if (event.currentTarget === audio.current) setDuration(event.currentTarget.duration); }}
      onTimeUpdate={event => {
        if (event.currentTarget !== audio.current) return;
        setElapsed(event.currentTarget.currentTime);
        // A loaded stream or a seek alone has no played range.
        if (last.current === 0) report();
      }}
      onPlaying={event => {
        if (event.currentTarget !== audio.current) return;
        cancelAdvance();
        setPlaying(true);
        setError('');
      }}
      onPause={event => { if (event.currentTarget === audio.current) { setPlaying(false); report(); } }}
      onEnded={event => { if (event.currentTarget === audio.current && event.currentTarget.ended) ended(); }}
      onError={event => { if (event.currentTarget === audio.current) setError('Audio unavailable. Try starting the track again.'); }} />;
  }
  const player = <>{deck('preview')}{deck('full')}</>;
  return { player, historyRevision, recentListen, session, playing, playQueue, stop, queue, position, selection, toggle, seek, radio,
    review, cancelReview, collected, unlocked, alternatives, previews, clearPurchases: () => { stop(); setPurchased(new Set()); likes.retry(); }, needsRetry, retryPlayback,
    elapsed, duration, waiting, countdown, repeat, toggleRepeat, error, likes, like, saving };
}
export function wrap(index: number, length: number) {
  return length ? ((index % length) + length) % length : 0;
}
export type Player = ReturnType<typeof usePlayer>;

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackTokenResponse } from '@mintmusic/shared';
import { api } from './client';

type Selection = { releaseId: string; title: string; trackId?: string | null; artist?: string; coverUrl?: string | null };
export type QueueTrack = Selection & { kind: 'hook' | 'full' };
type Session = Selection & PlaybackTokenResponse & { kind: 'hook' | 'full' };

export function usePlayer() {
  const audio = useRef<HTMLAudioElement>(null);
  const active = useRef<Session | null>(null);
  const sequence = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const last = useRef(0);
  const [session, setSession] = useState<Session | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [queue, setQueue] = useState<QueueTrack[]>([]);
  const [position, setPosition] = useState(0);
  const report = useCallback(() => {
    const current = active.current;
    const cumulativeMs = Math.floor((audio.current?.currentTime ?? 0) * 1000);
    if (!current || cumulativeMs <= last.current) return;
    last.current = cumulativeMs;
    void api('collection/plays', { sessionId: current.sessionId, eventId: crypto.randomUUID(), cumulativeMs }, { keepalive: true })
      .catch(() => { if (active.current === current) setError('Progress could not be recorded.'); });
  }, []);
  const stop = useCallback(() => {
    sequence.current++;
    pending.current?.abort();
    report();
    active.current = null;
    last.current = 0;
    audio.current?.pause();
    audio.current?.removeAttribute('src');
    audio.current?.load();
    setPlaying(false);
    setSession(null);
    setQueue([]);
    setError('');
  }, [report]);
  useEffect(() => {
    const element = audio.current;
    const interval = setInterval(report, 5000);
    window.addEventListener('pagehide', report);
    return () => {
      pending.current?.abort();
      element?.pause();
      clearInterval(interval);
      window.removeEventListener('pagehide', report);
    };
  }, [report]);
  const play = useCallback(async (song: Selection, kind: Session['kind'], tracks: QueueTrack[] = [], index = 0) => {
    const previous = active.current;
    const parentHookSessionId = kind === 'full' && previous?.kind === 'hook' && previous.releaseId === song.releaseId
      && previous.trackId === song.trackId ? previous.sessionId : undefined;
    stop();
    setQueue(tracks);
    setPosition(index);
    const token = sequence.current;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await api<PlaybackTokenResponse>('playback/sessions', {
        releaseId: song.releaseId, trackId: song.trackId, kind, parentHookSessionId,
      }, { signal: controller.signal });
      if (controller.signal.aborted || !audio.current || sequence.current !== token) return;
      const next = { ...song, ...result, kind };
      active.current = next;
      setSession(next);
      audio.current.src = result.streamUrl;
      await audio.current.play();
    } catch (reason) {
      if (!controller.signal.aborted && token === sequence.current) setError(reason instanceof DOMException ? 'Press play in the player to start audio.' : (reason as Error).message);
    }
  }, [stop]);
  const playQueue = useCallback((tracks: QueueTrack[], index: number) => {
    const track = tracks[index];
    if (track) void play(track, track.kind, tracks, index);
  }, [play]);
  useEffect(() => {
    if (!('mediaSession' in navigator) || !session) return;
    const media = navigator.mediaSession;
    const artwork = session.coverUrl ? [{ src: session.coverUrl }] : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
    media.metadata = new MediaMetadata({ title: session.title, artist: session.artist ?? 'mintmusic', artwork });
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => { audio.current?.play().catch(() => setError('Tap play to resume.')); }],
      ['pause', () => audio.current?.pause()],
      ['stop', stop],
    ];
    if (position > 0) actions.push(['previoustrack', () => playQueue(queue, position - 1)]);
    if (queue[position + 1]) actions.push(['nexttrack', () => playQueue(queue, position + 1)]);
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
  }, [session, position, queue, playQueue, stop]);
  useEffect(() => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = session ? playing ? 'playing' : 'paused' : 'none';
  }, [playing, session]);
  const player = <footer className="alpha-player" hidden={!session && !error}>
    <div><small>{session?.kind === 'hook' ? '15-second hook' : 'Now playing'}</small>
      <strong>{session?.title}</strong>{error && <span role="alert">{error}</span>}</div>
    {queue.length > 1 && <button disabled={!position} onClick={() => playQueue(queue, position - 1)} aria-label="Previous track">‹</button>}
    <audio ref={audio} controls playsInline preload="auto" onPlaying={() => { setPlaying(true); setError(''); }}
      onPause={() => { setPlaying(false); report(); }} onEnded={() => {
        report();
        playQueue(queue, position + 1);
      }}
      onError={() => { if (active.current) setError('Audio unavailable. Try starting the track again.'); }} />
    {queue.length > 1 && <button disabled={!queue[position + 1]} onClick={() => playQueue(queue, position + 1)} aria-label="Next track">›</button>}
    <button onClick={stop} aria-label="Close player">×</button>
  </footer>;
  return { player, session, playing, play, playQueue, stop };
}
export type Player = ReturnType<typeof usePlayer>;

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackTokenResponse, LikedSong } from '@mintmusic/shared';
import { api, useData } from './client';

export type Selection = { fromCollection?: boolean; priceCents?: number; releaseId: string; title: string; trackId?: string | null; artist?: string; coverUrl?: string | null };
export type QueueTrack = Selection & { kind: 'preview' | 'full' };
type Session = Selection & PlaybackTokenResponse & { kind: 'preview' | 'full' };

export function usePlayer(collector = true) {
  const audio = useRef<HTMLAudioElement>(null);
  const active = useRef<Session | null>(null);
  const sequence = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const last = useRef(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const reported = useRef<string | null>(null);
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
    const cumulativeMs = Math.floor((audio.current?.currentTime ?? 0) * 1000);
    if (!collector || !current || cumulativeMs <= last.current) return;
    last.current = cumulativeMs;
    void api<{ acceptedMs: number }>('collection/plays', { sessionId: current.sessionId, eventId: crypto.randomUUID(), cumulativeMs }, { keepalive: true })
      .then(({ acceptedMs }) => {
        if (current.kind === 'full' && acceptedMs > 0 && reported.current !== current.sessionId) {
          reported.current = current.sessionId;
          setHistoryRevision(value => value + 1);
        }
      })
      .catch(() => { if (active.current === current) setError('Progress could not be recorded.'); });
  }, [collector]);
  const stop = useCallback(() => {
    cancelAdvance();
    setSelection(null);
    setRadio(false);
    setDuration(0);
    setElapsed(0);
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
  }, [cancelAdvance, report]);
  useEffect(() => {
    const element = audio.current;
    const interval = setInterval(report, 5000);
    window.addEventListener('pagehide', report);
    return () => {
      pending.current?.abort();
      window.clearTimeout(timer.current);
      element?.pause();
      clearInterval(interval);
      window.removeEventListener('pagehide', report);
    };
  }, [report]);
  const play = useCallback(async (song: Selection, kind: Session['kind'], tracks: QueueTrack[] = [], index = 0, loop = false) => {
    const previous = active.current;
    const parentPreviewSessionId = kind === 'full' && previous?.kind === 'preview' && previous.releaseId === song.releaseId
      && previous.trackId === song.trackId ? previous.sessionId : undefined;
    stop();
    setSelection({ ...song, kind });
    setRadio(loop);
    setQueue(tracks);
    setPosition(index);
    const token = sequence.current;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await api<PlaybackTokenResponse>('playback/sessions', {
        releaseId: song.releaseId, trackId: song.trackId, kind, parentPreviewSessionId,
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
  const playQueue = useCallback((tracks: QueueTrack[], index: number, loop = false) => {
    const track = tracks[loop ? wrap(index, tracks.length) : index];
    if (track) void play(track, track.kind, tracks, index, loop);
  }, [play]);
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
  function toggle() {
    if (waiting) { cancelAdvance(); return; }
    if (!session && selection) { void play(selection, selection.kind, queue, position, radio); return; }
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
  const player = <audio loop={repeat} ref={audio} playsInline preload="auto"
    onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
    onTimeUpdate={event => setElapsed(event.currentTarget.currentTime)}
    onPlaying={() => { cancelAdvance(); setPlaying(true); setError(''); }}
    onPause={() => { setPlaying(false); report(); }} onEnded={() => {
      if (!session || active.current !== session) return;
      report();
      setPlaying(false);
      if (session.kind === 'preview' && (radio || queue[position + 1])) {
        const deadline = Date.now() + 3000;
        const tick = () => {
          if (active.current !== session) return;
          const remaining = deadline - Date.now();
          if (remaining <= 0) { playQueue(queue, position + 1, radio); return; }
          setCountdown(Math.ceil(remaining / 1000));
          timer.current = window.setTimeout(tick, Math.min(1000, remaining));
        };
        tick();
      } else if (!radio) playQueue(queue, position + 1);
    }}
    onError={() => { if (active.current) setError('Audio unavailable. Try starting the track again.'); }} />;
  return { player, historyRevision, session, playing, play, playQueue, stop, queue, position, selection, toggle, seek, radio,
    elapsed, duration, waiting, countdown, repeat, toggleRepeat, error, likes, like, saving };
}
export function wrap(index: number, length: number) {
  return length ? ((index % length) + length) % length : 0;
}
export type Player = ReturnType<typeof usePlayer>;

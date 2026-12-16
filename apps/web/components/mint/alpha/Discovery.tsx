'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { DropSummary, HookItem, Page, SceneSummary } from '@mintmusic/shared';
import { Turntable } from '../player/Turntable';
import { SwipeableRecord } from '../discovery/SwipeableRecord';
import { api, type Checkout, useData } from './client';
import type { Player } from './Player';
import { ReleaseExtras } from './ReleaseExtras';

import { genreName } from './catalog';

export function MintPlayer({ player, checkout, owned, revision, license }: {
  license: (releaseId: string) => void; player: Player; checkout: Checkout; owned: Set<string>; revision: number;
}) {
  const [scene, setScene] = useState('');
  const [mood, setMood] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fresh, setFresh] = useState('');
  const [genre, setGenre] = useState('');
  const [cursor, setCursor] = useState('');
  const [index, setIndex] = useState(0);
  const [started, setStarted] = useState(false);
  const [notice, setNotice] = useState('');
  const reducedMotion = useReducedMotion() ?? false;
  const [recordVersion, setRecordVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const resumeAfterPage = useRef(false);
  const play = player.play;
  const scenes = useData<Page<SceneSummary>>('scenes?limit=50');
  const params = new URLSearchParams();
  if (scene) params.set('sceneSlug', scene);
  if (mood) params.set('mood', mood);
  if (genre) params.set('genre', genre);
  if (fresh) params.set('freshnessTier', fresh);
  if (cursor) params.set('cursor', cursor);
  const hooks = useData<Page<HookItem>>('hooks?' + params);
  const items = hooks.data?.items;
  const song = items?.[index];
  const releaseQueue = song?.tracks?.map(track => ({
    releaseId: song.releaseId, trackId: track.id, title: track.title,
    artist: song.artist, coverUrl: song.coverUrl, kind: 'full' as const,
  })) ?? [];
  const offers = useData<{ tiers: unknown[] }>(song ? 'sync/offers/' + song.releaseId : null);
  const drops = useData<Page<DropSummary>>(song ? 'drops?creatorId=' + encodeURIComponent(song.creatorId) : null, revision);
  const currentScene = scenes.data?.items.find(item => item.slug === song?.sceneSlug);
  const active = !!player.session && player.playing;
  const label = player.session ?? song;
  useEffect(() => {
    if (resumeAfterPage.current && song) {
      resumeAfterPage.current = false;
      void play(song, 'hook');
    }
  }, [song, play]);
  useEffect(() => {
    if (!started || !items) return;
    const pending = items.slice(index + 1, index + 3).filter(item => Date.parse(item.expiresAt) > Date.now()).map(item => {
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = item.hookUrl;
      return audio;
    });
    return () => pending.forEach(audio => { audio.removeAttribute('src'); audio.load(); });
  }, [started, items, index]);
  function change(set: (value: string) => void, value: string) {
    resumeAfterPage.current = false;
    player.stop();
    set(value);
    setNotice('');
    setIndex(0);
    setCursor('');
  }
  function move(delta: number) {
    const next = items?.[index + delta];
    if (!next) return;
    setIndex(index + delta);
    setNotice('');
    if (started) void player.play(next, 'hook');
    else player.stop();
  }
  function advance() {
    if (items?.[index + 1]) move(1);
    else if (hooks.data?.nextCursor) {
      resumeAfterPage.current = started;
      player.stop();
      setIndex(0);
      setCursor(hooks.data.nextCursor);
    } else {
      player.stop();
      setIndex(0);
      setCursor('');
      setRecordVersion(previous => previous + 1);
    }
  }
  async function saveHook() {
    if (!song || saving) return;
    setSaving(true);
    try {
      await api('collection/hooks/' + song.releaseId, {}, { method: 'PUT' });
      advance();
      setNotice('Saved ' + song.title + ' to Collection.');
    } catch (reason) {
      setRecordVersion(previous => previous + 1);
      setNotice((reason as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function playHook() {
    if (!song) return;
    setStarted(true);
    void player.play(song, 'hook');
  }
  const filters = [
    ['Genre', genre, setGenre, Array.from(new Set(scenes.data?.items.map(row => row.genre))).sort().map(value =>
      [value, genreName(value)])],
    ['Scene', scene, setScene, scenes.data?.items.filter(row => row.genre === genre).map(row => [row.slug, row.city]) ?? []],
    ['Mood', mood, setMood, [['chill','Chill'],['energetic','Energetic']]],
    ['Freshness', fresh, setFresh, [['new_release','New releases'],['rising','Rising'],['established','Established']]],
  ] as const;
  return <>
    <div className="collection-heading"><h2>Mint Player</h2><button aria-expanded={filtersOpen} aria-controls="discovery-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
      Filters{filters.some(([, value]) => value) && ` (${filters.filter(([, value]) => value).length})`}
    </button></div>
    <div id="discovery-filters" hidden={!filtersOpen}><fieldset className="alpha-filters" disabled={saving}>{filters.map(([name, value, set, options]) =>
      <label key={name}>{name}<select value={value} disabled={name === 'Scene' && !genre} onChange={event => {
        if (name === 'Genre') setScene('');
        change(set, event.target.value);
      }}>
        <option value="">{name === 'Scene' ? 'All scenes' : 'All'}</option>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>)}</fieldset></div>
    {hooks.error ? <button onClick={hooks.retry}>Mint Player unavailable · Retry</button> : !items ? <p>Loading hooks…</p> :
      !song || !label ? <p>No hooks match those filters. Try another scene or mood.</p> :
      <div className="alpha-deck">
        <div className="alpha-disc">
          <Turntable active={active} reducedMotion={reducedMotion}>{size =>
            <SwipeableRecord key={song.releaseId + ':' + recordVersion} size={size} spinning={active} reducedMotion={reducedMotion}
              onSkip={advance} onCollect={saveHook} onTap={playHook}
              song={{ artwork: { from: '#7fc7a5', to: '#285c52', releaseId: label.releaseId, imageUrl: label.coverUrl ?? undefined } }} />}
          </Turntable>
          <small>{label.releaseId === song.releaseId ? '← Skip · Swipe right to save →' : 'Now playing · ' + label.title}</small>
        </div>
        <section aria-live="polite">
          <small>{currentScene?.name ?? song.city} · {index + 1} / {items.length}</small>
          <h1>{song.title.replace(song.artist + ' — ', '')}</h1>
          <h2>{song.artist} {song.verified && <span className="alpha-badge">✓ Human verified</span>}</h2>
          <p>{[...song.genre, ...song.mood, song.bpm && song.bpm + ' BPM'].filter(Boolean).join('  ·  ')}</p>
          <div className="alpha-row">
            <button disabled={!index || saving} onClick={() => move(-1)} aria-label="Previous hook">←</button>
            <button className="primary" onClick={playHook}>▶ Play 15s hook</button>
            <button disabled={saving} aria-label="Next hook" onClick={advance}>→</button>
            <button disabled={saving} onClick={saveHook}>{saving ? 'Saving…' : 'Save hook'}</button>
          </div>
          <div className="alpha-row">
            <button disabled={song.fullAccess === 'locked' && !owned.has(song.releaseId)} onClick={() => void player.play(song, 'full')}>
              {song.fullAccess === 'locked' && !owned.has(song.releaseId) ? 'Purchase required' : 'Play full track'}</button>
            {!!offers.data?.tiers.length && <button onClick={() => { license(song.releaseId); window.scrollTo(0, 0); }}>License track</button>}
            <button onClick={async () => {
              try { await api('alpha/follow/' + song.creatorId, {}); setNotice('Following ' + song.artist + '. Find physical drops in Market.'); }
              catch (error) { setNotice((error as Error).message); }
            }}>Follow artist</button>
          </div>
          {releaseQueue.length > 0 && <details key={'tracks-' + song.releaseId}>
            <summary>{song.releaseType === 'ep' ? 'EP' : 'Album'} · {song.releaseTitle} · {releaseQueue.length} tracks</summary>
            {releaseQueue.map((track, position) => <button key={track.trackId} className="collection-track"
              aria-current={player.session?.trackId === track.trackId ? 'true' : undefined}
              disabled={song.fullAccess === 'locked' && !owned.has(song.releaseId)}
              onClick={() => player.playQueue(releaseQueue, position)}>
              {position + 1}. {track.title}
            </button>)}
          </details>}
          <ReleaseExtras key={song.releaseId} media={song} stop={player.stop} />
          {notice && <p role="status">{notice}</p>}
          {drops.error && <button onClick={drops.retry}>Retry drops</button>}
          {drops.data?.items.map(drop => <div className="alpha-offer" key={drop.id}>
            <div><small>Exclusive drop</small><strong>{drop.title.replace(song.artist + ' — ', '')}</strong></div>
            {owned.has(drop.id) ? <button onClick={() => void player.play({ releaseId: drop.id, title: drop.title, coverUrl: drop.coverUrl, artist: song.artist }, 'full')}>Play owned drop</button> :
              <button onClick={() => checkout({ title: drop.title, path: 'drops/' + drop.id + '/purchase', cents: drop.priceCents, body: {},
                details: 'Unlock this recording in your collection. 85% goes to rights holders.' })}>Collect · $0.25</button>}
          </div>)}
        </section>
      </div>}
  </>;
}

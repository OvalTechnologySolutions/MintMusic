'use client';

import { useRef, useState } from 'react';
import type { DropSummary, HookItem, Page, SceneSummary } from '@mintmusic/shared';
import { api, type Checkout, price, useData, usePages } from './client';
import { wrap, type Player } from './Player';
import { ReleaseExtras } from './ReleaseExtras';
import { RecordCarousel } from './RecordCarousel';
import { Glyph, PlaybackHub } from './PlaybackHub';
import { genreName } from './catalog';

export function MintPlayer({ player, checkout, owned, revision, license, visible }: {
  license: (releaseId: string) => void; player: Player; checkout: Checkout; owned: Set<string>; revision: number; visible: boolean;
}) {
  const [scene, setScene] = useState('');
  const [mood, setMood] = useState('');
  const [fresh, setFresh] = useState('');
  const [genre, setGenre] = useState('');
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);
  const panel = useRef<HTMLDialogElement>(null);
  const scenes = usePages<SceneSummary>('scenes', 0);
  const params = new URLSearchParams();
  if (scene) params.set('sceneSlug', scene);
  if (mood) params.set('mood', mood);
  if (genre) params.set('genre', genre);
  if (fresh) params.set('freshnessTier', fresh);
  const hooks = usePages<HookItem>('hooks?' + params, 0);
  const items = hooks.data?.items ?? [];
  const { selection, radio, position, queue } = player;
  const external = !!selection && !radio;
  const index = external ? items.findIndex(row => row.releaseId === selection.releaseId) : radio ? position : 0;
  const song = items[wrap(index, items.length)];
  const label = selection ?? (visible ? song : undefined);
  const matched = song && song.releaseId === label?.releaseId;
  const fullAllowed = matched && (song.fullAccess !== 'locked' || owned.has(song.releaseId));
  const releaseQueue = song?.tracks?.map(track => ({
    releaseId: song.releaseId, trackId: track.id, title: track.title,
    artist: song.artist, coverUrl: song.coverUrl, kind: 'full' as const,
  })) ?? [];
  const offers = useData<{ tiers: unknown[] }>(visible && matched ? 'sync/offers/' + song.releaseId : null);
  const drops = useData<Page<DropSummary>>(visible && matched ? 'drops?creatorId=' + encodeURIComponent(song.creatorId) : null, revision);
  function showPanel(filters: boolean) {
    setNotice('');
    setSettings(filters);
    panel.current?.showModal();
  }
  function change(set: (value: string) => void, value: string) {
    player.stop();
    set(value);
  }
  function move(delta: number) {
    if (!visible || (external && queue.length > 1)) {
      const target = position + delta;
      if (radio || queue[target]) {
        player.playQueue(queue, target, radio);
        return;
      }
      if (!visible) return;
    }
    if (items.length) player.playQueue(items.map(item => ({ ...item, kind: 'hook' })), index + delta, true);
  }
  function toggle() {
    if (selection) player.toggle();
    else move(0);
  }
  function at(offset: number) {
    if (!offset) return label;
    if (external && queue.length > 1 && queue[position + offset]) return queue[position + offset];
    if (items.length < 2) return;
    return items[wrap(index + offset, items.length)];
  }
  const filters = [
    ['Genre', genre, setGenre, Array.from(new Set(scenes.data?.items.map(row => row.genre))).sort().map(value =>
      [value, genreName(value)])],
    ['Scene', scene, setScene, scenes.data?.items.filter(row => row.genre === genre).map(row => [row.slug, row.city]) ?? []],
    ['Mood', mood, setMood, [['chill','Chill'],['energetic','Energetic']]],
    ['Freshness', fresh, setFresh, [['new_release','New releases'],['rising','Rising'],['established','Established']]],
  ] as const;
  const activeFilters = filters.filter(([, value]) => value).length;
  const metadata = matched ? [song.genre.map(genreName).join(' / '), song.city, ...song.mood].filter(Boolean).join(' · ') : '';
  const isHook = selection?.kind !== 'full';
  const allowSkip = radio || (visible && items.length > 0);
  return <>
    {visible && <>
      {!selection && (hooks.error ? <button onClick={hooks.retry}>Mint Player unavailable · Retry</button> :
        !hooks.data ? <p>Loading hooks…</p> : !song ? <p>No hooks match. Try another genre or scene in Filters.</p> : null)}
      {label && <RecordCarousel at={at} position={external ? position : index} playing={player.playing}
        mode={selection?.kind ?? 'idle'} move={move} toggle={toggle} />}
    </>}
    {(visible || selection || player.error) && <PlaybackHub player={player} item={label} toggle={toggle}
      canLike={!!matched || selection?.kind === 'hook'}
      subtitle={[isHook ? '15s hook' : 'Full track', metadata].filter(Boolean).join(' · ')}
      previous={allowSkip || position > 0 ? () => move(-1) : undefined}
      next={allowSkip || queue[position + 1] ? () => move(1) : undefined}
      actions={<>
        {matched && isHook && <button className="full-action" disabled={!fullAllowed} onClick={() => player.play(song, 'full',
          items.map(item => ({ ...item, kind: 'hook' })), index, true)}>{fullAllowed ? 'Play full track' : 'Purchase required'}</button>}
        {visible ? <>
          <button className="hub-filter" aria-label="Filters" title="Filters" onClick={() => showPanel(true)}>
            <Glyph icon="sliders" /><span>Filters</span>{activeFilters || null}</button>
          {matched && <button aria-label="Song details" title="Song details" onClick={() => showPanel(false)}><Glyph icon="more" /></button>}
        </> : <button aria-label="Close player" onClick={player.stop}><Glyph icon="close" /></button>}
      </>} />}
    <dialog ref={panel} className="hub-panel" aria-label={settings ? 'Filters' : 'Song details'}>
      <div className="collection-heading"><h2>{settings ? 'Filters' : song?.title.replace(song.artist + ' — ', '')}</h2>
        <button aria-label="Close panel" onClick={() => panel.current?.close()}><Glyph icon="close" /></button></div>
      {settings ? <>
        <fieldset id="discovery-filters" className="alpha-filters">
          {filters.map(([name, value, set, options]) => <label key={name}>{name}
            <select aria-label={name} value={value} disabled={name === 'Scene' && !genre} onChange={event => {
              if (name === 'Genre') setScene('');
              change(set, event.target.value);
            }}>
              <option value="">{name === 'Scene' ? 'All scenes' : 'All'}</option>
              {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>)}
        </fieldset>
        <div className="alpha-row"><button onClick={() => {
          change(setGenre, ''); setScene(''); setFresh(''); setMood('');
        }}>Clear filters</button><button className="primary" onClick={() => panel.current?.close()}>Done</button></div>
      </> : song && <>
        <p>{song.artist} {song.verified && <span className="alpha-badge">✓ Human verified</span>}</p>
        <p>{metadata}{song.bpm ? ' · ' + song.bpm + ' BPM' : ''}</p>
        <div className="alpha-row">
            {!!offers.data?.tiers.length && <button onClick={() => { panel.current?.close(); license(song.releaseId); window.scrollTo(0, 0); }}>License track</button>}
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
              onClick={() => { panel.current?.close(); player.playQueue(releaseQueue, position); }}>
              {position + 1}. {track.title}
            </button>)}
          </details>}
          <ReleaseExtras key={song.releaseId} media={song} stop={player.stop} />
          {notice && <p role="status">{notice}</p>}
          {drops.error && <button onClick={drops.retry}>Retry drops</button>}
          {drops.data?.items.map(drop => <div className="alpha-offer" key={drop.id}>
            <div><small>Exclusive drop</small><strong>{drop.title.replace(song.artist + ' — ', '')}</strong></div>
            {owned.has(drop.id) ? <button onClick={() => void player.play({ releaseId: drop.id, title: drop.title, coverUrl: drop.coverUrl, artist: song.artist }, 'full')}>Play owned drop</button> :
              <button onClick={() => { panel.current?.close(); checkout({ title: drop.title, path: 'drops/' + drop.id + '/purchase', cents: drop.priceCents, body: {},
                details: 'Unlock this recording in your collection. 85% goes to rights holders.' }); }}>Collect · {price(drop.priceCents)}</button>}
          </div>)}
      </>}
    </dialog>
  </>;
}

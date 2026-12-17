'use client';

import { useRef, useState } from 'react';
import type { PreviewItem, SceneSummary } from '@mintmusic/shared';
import { api, type Collect, price, useData, usePages } from './client';
import { wrap, type Player, type QueueTrack } from './Player';
import { ReleaseExtras } from './ReleaseExtras';
import { RecordCarousel } from './RecordCarousel';
import { Glyph, PlaybackHub } from './PlaybackHub';
import { genreName } from './catalog';

export function MintPlayer({ player, collect, owned, revision, license, visible, library }: {
  library: QueueTrack[] | null;
  license: (releaseId: string) => void; player: Player; collect: Collect; owned: Set<string>; revision: number; visible: boolean;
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
  const previews = usePages<PreviewItem>('previews?' + params, revision);
  const items = previews.data?.items ?? [];
  const { selection, radio, position, queue } = player;
  const external = !!selection && !radio;
  const useQueue = external && !selection.fromCollection && queue.length > 1;
  const index = external ? items.findIndex(row => row.releaseId === selection.releaseId && row.trackId == selection.trackId) : radio ? position : 0;
  const shelf = visible ? library : null;
  const shelfIndex = selection && shelf ? shelf.findIndex(row => row.releaseId === selection.releaseId &&
    row.trackId == selection.trackId && row.kind === selection.kind) : 0;
  const label = selection ?? (visible ? (shelf ? shelf[0] : items[0]) : undefined);
  const song = shelf ? items.find(row => row.releaseId === label?.releaseId && row.trackId == label.trackId) : items[wrap(index, items.length)];
  const matched = song && song.releaseId === label?.releaseId && song.trackId == label.trackId;
  const fullAllowed = !!label && (owned.has(label.releaseId) || (matched && song.fullAccess === 'owned'));
  const releaseQueue = song?.tracks?.map(track => ({
    releaseId: song.releaseId, trackId: track.id, title: track.title,
    artist: song.artist, coverUrl: song.coverUrl, priceCents: song.priceCents, kind: fullAllowed ? 'full' as const : 'preview' as const,
  })) ?? [];
  const offers = useData<{ tiers: unknown[] }>(visible && matched && song.syncEnabled && song.verified ? 'sync/offers/' + song.releaseId : null);
  const cents = matched ? song.priceCents : label?.priceCents;
  const collected = !!fullAllowed || !!(selection?.kind === 'full' && selection.fromCollection);
  function showPanel(filters: boolean) {
    setNotice('');
    setSettings(filters);
    panel.current?.showModal();
  }
  function change(set: (value: string) => void, value: string) {
    player.stop();
    set(value);
  }
  function shelfPosition(offset: number) {
    return wrap((shelfIndex < 0 && offset < 0 ? 0 : shelfIndex) + offset, shelf?.length ?? 0);
  }
  function move(delta: number) {
    if (shelf) {
      if (shelf.length && (shelf.length > 1 || shelfIndex < 0 || !selection)) player.playQueue(shelf, shelfPosition(delta));
      return;
    }
    if (!visible || useQueue) {
      const target = position + delta;
      if (radio || queue[target]) {
        player.playQueue(queue, target, radio);
        return;
      }
      if (!visible) return;
    }
    if (items.length) player.playQueue(items.map(item => ({ ...item, kind: 'preview' })), index + delta, true);
  }
  function toggle() {
    if (selection) player.toggle();
    else move(0);
  }
  function at(offset: number) {
    if (!offset) return label;
    if (shelf) return shelf.length > 1 || shelfIndex < 0 ? shelf[shelfPosition(offset)] : undefined;
    if (useQueue && queue[position + offset]) return queue[position + offset];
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
  const isPreview = (selection ?? shelf?.[0])?.kind !== 'full';
  const allowSkip = shelf ? shelf.length > 1 || (shelf.length === 1 && shelfIndex < 0) : radio || (visible && items.length > 0);
  return <>
    {visible && <>
      {!selection && !shelf && (previews.error ? <button onClick={previews.retry}>Mint Player unavailable · Retry</button> :
        !previews.data ? <p>Loading previews…</p> : !song ? <p>No previews match. Try another genre or scene in Filters.</p> : null)}
      {label && <RecordCarousel at={at} position={shelf ? shelfIndex : external ? position : index} playing={player.playing}
        mode={selection?.kind ?? 'idle'} move={move} toggle={toggle} />}
    </>}
    {((visible && (!shelf || label)) || selection || player.error) && <PlaybackHub isPreview={isPreview} player={player} item={label} toggle={toggle}
      canLike={!!label}
      subtitle={[isPreview ? '20s preview' : 'Full track', metadata].filter(Boolean).join(' · ')}
      previous={allowSkip || (!shelf && position > 0) ? () => move(-1) : undefined}
      next={allowSkip || (!shelf && queue[position + 1]) ? () => move(1) : undefined}
      actions={<>
        {label && isPreview && fullAllowed && !('fromCollection' in label && label.fromCollection) ? <button className="full-action"
          onClick={() => player.play(label, 'full', queue, position, radio)}>Play full track</button> :
          label && (cents === 0 || cents === 25) && <button className="full-action" disabled={collected}
            onClick={() => collect({ releaseId: label.releaseId, title: matched ? song.releaseTitle ?? song.title : label.title, priceCents: cents })}>
            {collected ? 'Collected' : cents ? 'Collect · ' + price(cents) : 'Collect free'}
          </button>}
        {visible ? <>
          {!shelf && <button className="hub-filter" aria-label="Filters" title="Filters" onClick={() => showPanel(true)}>
            <Glyph icon="sliders" /><span>Filters</span>{activeFilters || null}</button>}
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
              onClick={() => { panel.current?.close(); player.playQueue(releaseQueue, position); }}>
              {position + 1}. {track.title}
            </button>)}
          </details>}
          <ReleaseExtras key={song.releaseId} media={song} stop={player.stop} />
          {notice && <p role="status">{notice}</p>}
      </>}
    </dialog>
  </>;
}

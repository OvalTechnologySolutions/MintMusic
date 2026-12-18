'use client';

import { useSearchParams } from 'next/navigation';
import { api, price, replacePageOption, songKey, type Checkout } from './client';
import { useRef, useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { ReleaseExtras } from './ReleaseExtras';
import type { CollectionItem, EditionDto, EditionTier, LikedSong } from '@mintmusic/shared';
import Image from 'next/image';
import type { Player, QueueTrack } from './Player';

export type OwnedEdition = EditionDto & {
  title: string;
  perks: string[];
  hidden: boolean;
  first100: boolean;
  priceCents: number;
  tier: EditionTier;
};

export function MarketRecord({ tier, responsive = false }: { tier: EditionTier; responsive?: boolean }) {
  return <div className="alpha-vinyl" aria-hidden="true">
    <Image unoptimized src={tier === 'core' ? '/brand/gold-badge.png' : '/brand/chrome-badge.png'}
      alt="" width={94} height={94} style={responsive ? { width: '100%', height: '100%' } : undefined} />
  </div>;
}

type Recording = CollectionItem | LikedSong;
type Collectible = Recording | OwnedEdition;
const layouts = ['Grid', 'Gallery', 'List'] as const;

export function tracksFor(item: Recording): QueueTrack[] {
  const base = { fromCollection: true, priceCents: item.priceCents, releaseId: item.releaseId, artist: item.creatorName, coverUrl: item.coverUrl };
  if (item.tracks?.length) {
    return item.tracks.map(track => ({ ...base, title: track.title, trackId: track.id, kind: 'full' }));
  }
  return [{ ...base, title: item.title, trackId: item.trackId, kind: item.type === 'preview' ? 'preview' : 'full' }];
}

export function Collection({ items: all, player, inspect, remove, liked, setLiked, checkout, refresh }: {
  checkout: Checkout; refresh: () => void;
  liked: boolean; setLiked: (value: boolean) => void;
  items: Collectible[];
  player: Player;
  inspect: (edition: OwnedEdition) => void;
  remove: (preview: LikedSong) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [message, setMessage] = useState('');
  const items = all.filter(item => hidden ? item.hidden : !item.hidden && ('savedAt' in item) === liked);
  const params = useSearchParams();
  const layout = layouts.find(value => value === params.get('layout')) ?? 'Grid';
  const [album, setAlbum] = useState<Recording>();
  const tracklist = useRef<HTMLDialogElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const queue = items.flatMap(item => 'seriesId' in item ? [] : tracksFor(item));
  function scroll(direction: number) {
    const row = shelf.current;
    if (row && row.children.length > 1) {
      const step = row.children[1].getBoundingClientRect().left - row.children[0].getBoundingClientRect().left;
      row.scrollBy({ left: direction * step });
    }
  }
  return <>
    <div className="collection-heading">
      <h2>Collection</h2>
      <div className="collection-layout" role="group" aria-label="Collection view">
        {layouts.map(name => <button key={name} aria-pressed={layout === name} onClick={() => replacePageOption('layout', name)}>{name}</button>)}
      </div>
    </div>
    <div className="collection-tools">
      <div className="collection-layout" role="group" aria-label="Collection section">
        <button aria-pressed={!hidden && !liked} onClick={() => { setHidden(false); setLiked(false); }}>Owned</button>
        <button aria-pressed={!hidden && liked} onClick={() => { setHidden(false); setLiked(true); }}>Liked</button>
        <button aria-pressed={hidden} onClick={() => setHidden(true)}>Hidden</button>
      </div>
      <small>{items.length} {hidden ? 'hidden' : liked ? (items.length === 1 ? 'liked song' : 'liked songs') : (items.length === 1 ? 'collectible' : 'collectibles')}</small>
      {queue.length > 0 && <button onClick={() => player.playQueue(queue, 0)}>▶ Play all</button>}
      {layout === 'Gallery' && items.length > 1 && <>
        <button aria-label="Previous artwork" onClick={() => scroll(-1)}>←</button>
        <button aria-label="Next artwork" onClick={() => scroll(1)}>→</button>
      </>}
    </div>
    {message && <p role="status">{message}</p>}
    {!items.length && <p>{hidden ? 'No hidden items.' : liked ? 'Like a song in Mint Player to find it here.' : 'Your music and limited editions will appear here.'}</p>}
    <div className={'collection-shelf shelf-' + layout} key={layout + liked} ref={shelf}>
      {items.map(item => {
        const edition = 'seriesId' in item;
        const target = edition ? { kind: 'edition', itemId: item.id } : 'savedAt' in item ?
          { kind: 'like', itemId: item.releaseId, trackId: item.trackId ?? undefined } :
          { kind: item.giftId ? 'gift' : 'purchase', itemId: item.giftId ?? item.purchaseId };
        const hasTracks = !edition && !!item.tracks?.length;
        const kind = edition ? 'Item' : 'savedAt' in item ?
          (item.type === 'single' || player.unlocked.has(songKey(item)) ? 'Liked · Full track' : 'Liked · 20s preview') :
          item.type === 'ep' ? 'EP' : hasTracks ? 'Album' : 'Song';
        const added = edition ? item.acquiredAt : 'savedAt' in item ? item.savedAt : item.purchasedAt;
        const title = edition ? item.title : item.title.replace(item.creatorName + ' — ', '');
        const start = edition ? -1 : queue.findIndex(track =>
          track.releaseId === item.releaseId && (!item.trackId || item.trackId === track.trackId) && track.kind === (item.type === 'preview' ? 'preview' : 'full'));
        const current = !edition && item.releaseId === player.session?.releaseId && (!item.trackId || item.trackId === player.session.trackId) && queue[start]?.kind === player.session.kind;
        return <div className="collection-piece" key={edition ? item.id : kind + item.releaseId + (item.trackId ?? '')}>
          <button className="collection-tile" aria-label={(edition ? 'Inspect ' : hasTracks ? 'Open tracklist for ' : 'Play ') + title}
            aria-haspopup={edition || hasTracks ? 'dialog' : undefined}
            onClick={() => {
              if (edition) inspect(item);
              else if (hasTracks) {
                setAlbum(item);
                tracklist.current?.showModal();
              } else player.playQueue(queue, start);
            }}>
            <span className="collection-art">
              {edition ? <MarketRecord tier={item.tier} responsive /> : <CoverArt releaseId={item.releaseId} coverUrl={item.coverUrl} />}
              {edition && <span className="collection-serial">#{item.serialNumber} / {item.supply}</span>}
              {!edition && <span className="collection-play">{current && player.playing ? 'Playing' : hasTracks ? item.tracks!.length + ' tracks' : '▶'}</span>}
            </span>
            <span className="collection-caption">
              <span className="collection-meta"><small>{kind}</small></span>
              <strong>{title}</strong>
              {edition ? layout === 'List' && <span>#{item.serialNumber} / {item.supply}</span> : <span>{item.creatorName}</span>}
            </span>
          </button>
          <details><summary>Details</summary>
            <button onClick={async () => {
              try {
                await api('collection/item', { ...target, hidden: !item.hidden }, { method: 'PUT' });
                setMessage(item.hidden ? 'Restored to collection.' : 'Moved to Hidden.');
                refresh();
              } catch (error) { setMessage((error as Error).message); }
            }}>{item.hidden ? 'Unhide' : 'Hide'}</button>
            {!edition && !('savedAt' in item) && <button className="remove-song" onClick={() => {
              const refund = item.amountCents ?? 0;
              checkout({ path: 'collection/item', method: 'DELETE', cents: -refund, body: { ...target, expectedCents: refund },
                title: 'Remove ' + title + '?', details: 'You will lose full playback and downloads for this ' +
                  (hasTracks ? 'release.' : 'song.') + (refund ? ' Your wallet will be credited the original purchase price.' : ' No payment was made.') });
            }}>Remove{item.amountCents ? ' · Refund ' + price(item.amountCents) : ''}</button>}
            {added && <p>Date added · <time dateTime={added}>{new Date(added).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></p>}
            {edition ? <p>Limited edition #{item.serialNumber} / {item.supply}</p> : <>
              {item.gifted && <p>Gifted to you</p>}
              {'savedAt' in item ? <button disabled={player.saving} onClick={() => remove(item)}>Unlike song</button> :
                hasTracks ? item.tracks!.map(track => <Download key={track.id} id={item.releaseId} track={track} />) :
                <Download id={item.releaseId} track={item.trackId ? { id: item.trackId, title: item.title } : undefined} />}
              <ReleaseExtras media={item} stop={player.stop} />
            </>}
          </details>
        </div>;
      })}
    </div>
    <dialog className="album-tracklist" ref={tracklist} aria-labelledby="album-title" onClose={() => setAlbum(undefined)}>
      <button onClick={() => tracklist.current?.close()}>Close</button>
      {album && <>
        <h2 id="album-title">{album.title}</h2>
        <p>{album.creatorName} · {album.tracks?.length} tracks</p>
        <button className="primary" onClick={() => { player.playQueue(tracksFor(album), 0); tracklist.current?.close(); }}>Play {album.type === 'ep' ? 'EP' : 'album'}</button>
        {album.tracks?.map((track, index) => {
          const current = player.session?.releaseId === album.releaseId && player.session.trackId === track.id;
          return <button key={track.id} className="collection-track" aria-current={current ? 'true' : undefined}
            onClick={() => { player.playQueue(tracksFor(album), index); tracklist.current?.close(); }}>
            {track.trackNumber}. {track.title} {current && player.playing ? ' · Playing' : ''}
          </button>;
        })}
        <ReleaseExtras media={album} stop={player.stop} />
        {player.session?.releaseId === album.releaseId && !player.playing && <p>Close the tracklist to access player controls.</p>}
      </>}
    </dialog>
  </>;
}

function Download({ id, track }: { id: string; track?: { id: string; title: string } }) {
  return <a download className="mint-download" href={'/api/collection/' + encodeURIComponent(id) + '/download' +
    (track ? '?trackId=' + encodeURIComponent(track.id) : '')}>↓ Download {track?.title ?? 'song'}</a>;
}

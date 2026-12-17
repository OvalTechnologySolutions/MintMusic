import { useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { price, usePages } from './client';
import { type CatalogRelease, genreName, searchCatalog } from './catalog';
import type { Player } from './Player';

export function Discover({ player, revision }: { player: Player; revision: number }) {
  const catalog = usePages<CatalogRelease>('discover', revision);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(24);
  const results = searchCatalog(catalog.data?.items ?? [], query);
  const queue = results.flatMap(({ release, track }) => track.kind ? [{
    ...track, kind: track.kind, releaseId: release.releaseId, artist: release.artist, coverUrl: release.coverUrl,
  }] : []);
  return <>
    <h1>Discover</h1>
    <label className="mint-search">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
      </svg>
      <input type="search" aria-label="Search by artist, genre, location or song title" placeholder="Artist, genre, location or song title"
        value={query} onChange={event => { setQuery(event.target.value); setCount(24); }} />
    </label>
    {catalog.error ? <button onClick={catalog.retry}>Retry search</button> : !catalog.data ? <p>Loading music…</p> : <>
      <p role="status">{!results.length ? 'No matches. Try another name, genre or city.' :
        query.trim() ? results.length + (results.length === 1 ? ' song' : ' songs') : 'Browse all songs'}</p>
      <div className="mint-results">{results.slice(0, count).map(({ release, track }) => {
        const { artist, city, genres, releaseId, coverUrl } = release;
        const { title, trackId, kind } = track;
        return <button key={releaseId + ':' + trackId} disabled={!kind}
          aria-current={player.session?.releaseId === releaseId && player.session.trackId == trackId ? 'true' : undefined}
          onClick={() => kind && player.playQueue(queue, queue.findIndex(row => row.releaseId === releaseId && row.trackId === trackId))}>
          <span className="collection-art"><CoverArt {...{ releaseId, coverUrl }} /></span>
          <span><strong>{title.replace(artist + ' — ', '')}</strong>{artist}
            <span>{[trackId && release.title, ...genres.map(genreName), city].filter(Boolean).join(' · ')}</span>
          </span>
          <small>{kind === 'full' ? '▶ Play' : kind === 'hook' ? '▶ 15s' : <span className="price-lock"><svg aria-label="Locked" width="15" height="16" viewBox="0 0 20 22" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="9" width="14" height="11" rx="3"/><path d="M6 9V6a4 4 0 0 1 8 0v3"/></svg>{price(release.priceCents)}</span>}</small>
        </button>;
      })}</div>
      {results.length > count && <button onClick={() => setCount(count + 24)}>Show more songs</button>}
    </>}
  </>;
}

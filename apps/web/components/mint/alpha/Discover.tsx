import { useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { usePages } from './client';
import { type CatalogRelease, genreName, searchCatalog } from './catalog';
import type { Player } from './Player';

export function Discover({ player, revision }: { player: Player; revision: number }) {
  const catalog = usePages<CatalogRelease>('discover', revision);
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(24);
  const results = searchCatalog(catalog.data?.items ?? [], query);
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
          onClick={() => kind && player.play({ releaseId, artist, title, trackId, coverUrl }, kind)}>
          <span className="collection-art"><CoverArt {...{ releaseId, coverUrl }} /></span>
          <span><strong>{title.replace(artist + ' — ', '')}</strong>{artist}
            <span>{[trackId && release.title, ...genres.map(genreName), city].filter(Boolean).join(' · ')}</span>
          </span>
          <small>{kind === 'full' ? '▶ Play' : kind === 'hook' ? '▶ 15s' : 'Locked'}</small>
        </button>;
      })}</div>
      {results.length > count && <button onClick={() => setCount(count + 24)}>Show more songs</button>}
    </>}
  </>;
}

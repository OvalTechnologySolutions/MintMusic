import { MerchIcon } from './Merch';
import Image from 'next/image';
import { useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { api, songKey, usePages, useData } from './client';
import { type CatalogRelease, genreName, searchCatalog } from './catalog';
import type { Player } from './Player';

export function Discover({ player, revision, artistId, back }: { player: Player; revision: number; artistId: string | null; back: () => void }) {
  const catalog = usePages<CatalogRelease>('discover', revision);
  const [query, setQuery] = useState('');
  const artists = usePages<ArtistCard>('artist-pages', revision);
  const [limit, setLimit] = useState(10);
  if (artistId) return <>
    <button onClick={back}>← Discover</button>
    <PublicArtist artistId={artistId} player={player} revision={revision} />
  </>;
  const results = searchCatalog(catalog.data?.items ?? [], query);
  const matching = new Set(results.map(row => row.release.creatorId));
  const featured = (artists.data?.items ?? []).filter(row => !query.trim() || matching.has(row.id) ||
    row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <h1>Discover</h1>
    <label className="mint-search">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
      </svg>
      <input type="search" aria-label="Search by artist, genre, city or song title" placeholder="Artist, genre, city or song title"
        value={query} onChange={event => { setQuery(event.target.value); setLimit(10); }} />
    </label>
    {artists.error && <button onClick={artists.retry}>Retry artists</button>}
    {featured.length > 0 && <section aria-label="Featured artists">
      <div className="artist-grid">{featured.slice(0, limit).map(row =>
        <a key={row.id} href={'?artist=' + encodeURIComponent(row.id)} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          window.history.pushState(null, '', event.currentTarget.href);
          window.scrollTo(0, 0);
        }}>
          <ArtistIcon {...row} /><strong>{row.name}</strong><span>{releaseCount(row.count)}</span>
        </a>)}</div>
      {featured.length > limit && <button onClick={() => setLimit(limit + 10)}>More artists</button>}
    </section>}
    {catalog.error ? <button onClick={catalog.retry}>Retry search</button> : !catalog.data ? <p>Loading music…</p> : <>
      <p role="status">{!results.length ? 'No matches. Try another name, genre or city.' :
        query.trim() ? results.length + (results.length === 1 ? ' song' : ' songs') : 'Browse all songs'}</p>
      <SongRows key={query} results={results} player={player} />
    </>}
  </>;
}

export type ArtistCard = { id: string; name: string; photo: string | null; count: number };
export type Drop = { id: string; body: string; mediaUrl: string };
export type ArtistInfo = Omit<ArtistCard, 'count'> & { following?: boolean; canFollow?: boolean; city?: string; bio: string; links: string[]; posts: Drop[] };
const releaseCount = (n: number) => n + (n === 1 ? ' release' : ' releases');

export function ArtistIcon({ name, photo }: Pick<ArtistCard, 'name' | 'photo'>) {
  const hue = [...name].reduce((h, char) => (h * 31 + char.charCodeAt(0)) % 360, 0);
  return <span className="artist-icon" aria-hidden style={{ background: `linear-gradient(145deg,hsl(${hue} 48% 69%),hsl(${hue + 45} 44% 24%))` }}>
    {photo ? <Image unoptimized src={photo} width={160} height={160} alt="" /> :
      name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}
  </span>;
}

function FollowArtist({ artist }: { artist: ArtistInfo }) {
  const [following, setFollowing] = useState(!!artist.following);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="alpha-row"><button className={following ? '' : 'primary'} disabled={busy} aria-pressed={following}
    onClick={async () => {
      setBusy(true);
      setError('');
      try {
        const result = await api<{ following: boolean }>('alpha/follow/' + encodeURIComponent(artist.id), {},
          { method: following ? 'DELETE' : 'POST' });
        setFollowing(result.following);
      } catch (reason) { setError((reason as Error).message); }
      finally { setBusy(false); }
    }}>{following ? 'Following · Unfollow' : 'Follow artist'}</button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function PublicArtist({ artistId, player, revision }: { artistId: string; player: Player; revision: number }) {
  const info = useData<ArtistInfo>('artist-pages/' + encodeURIComponent(artistId), revision);
  const music = usePages<CatalogRelease>('discover?artistId=' + encodeURIComponent(artistId), revision);
  if (info.error || music.error) return <p role="alert">Artist page unavailable. <button onClick={() => { info.retry(); music.retry(); }}>Retry</button></p>;
  if (!info.data || !music.data) return <p>Loading artist…</p>;
  const artist = info.data;
  return <>
    <div className="artist-hero">
      <ArtistIcon {...artist} />
      <div><h1>{artist.name}</h1><small>{[artist.city, releaseCount(music.data.items.length)].filter(Boolean).join(' · ')}</small>
        {artist.canFollow && <FollowArtist key={artist.id} artist={artist} />}
        {artist.bio && <p>{artist.bio}</p>}
        <div className="artist-links">{artist.links.map((url, i) => <a key={i} href={url} target="_blank" rel="noopener noreferrer">
          {new URL(url).hostname.replace(/^www\./, '')} ↗</a>)}</div>
      </div>
    </div>
    <h2>Music</h2>
    {!music.data.items.length && <p>No releases on this page yet.</p>}
    <SongRows results={searchCatalog(music.data.items, '')} player={player} />
    {!!artist.posts.length && <><h2>Merch & physical</h2>
      {artist.posts.map(post => <a key={post.id} className="artist-shop" href={post.mediaUrl} target="_blank" rel="noopener noreferrer">
        <MerchIcon body={post.body} />{post.body.replace('Physical drop · ', '')} ↗</a>)}</>}
  </>;
}

function SongRows({ results, player }: { results: ReturnType<typeof searchCatalog>; player: Player }) {
  const [count, setCount] = useState(24);
  const queue = results.flatMap(({ release, track }) => track.kind ? [{
    ...track, kind: track.kind, priceCents: release.priceCents, releaseId: release.releaseId, artist: release.artist, coverUrl: release.coverUrl,
  }] : []);
  return <>
      <div className="mint-results">{results.slice(0, count).map(({ release, track }) => {
        const { artist, releaseId, coverUrl } = release;
        const city = track.city ?? release.city;
        const genres = track.genres?.length ? track.genres : release.genres;
        const { title, trackId } = track;
        const kind = player.purchased.has(songKey({ releaseId, trackId })) ? 'full' : track.kind;
        return <button key={releaseId + ':' + trackId} disabled={!kind}
          aria-current={player.session?.releaseId === releaseId && player.session.trackId == trackId ? 'true' : undefined}
          onClick={() => player.playQueue(queue, queue.findIndex(row => row.releaseId === releaseId && row.trackId === trackId))}>
          <span className="collection-art"><CoverArt {...{ releaseId, coverUrl }} /></span>
          <span><strong>{title.replace(artist + ' — ', '')}</strong>{artist}
            <span>{[trackId && release.title, ...genres.map(genreName), city].filter(Boolean).join(' · ')}</span>
          </span>
          <small>{kind === 'full' ? '▶ Play' : kind === 'preview' ? '▶ 20s' : 'Unavailable'}</small>
        </button>;
      })}</div>
      {results.length > count && <button onClick={() => setCount(count + 24)}>Show more songs</button>}
  </>;
}

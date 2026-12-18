import { useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { songKey, useData } from './client';
import type { Listen, Player } from './Player';

export function PlayerSlider({ collection, change }: { collection: boolean; change: (value: boolean) => void }) {
  return <div className="player-slider" data-collection={collection}>
    <span>Fresh Finds</span><span>Collection</span>
    <input type="range" min={0} max={1} step={1} value={Number(collection)}
      aria-label="Mint Player source" aria-valuetext={collection ? 'Collection' : 'Fresh Finds'}
      aria-controls="player-shelf" onChange={event => change(event.currentTarget.valueAsNumber === 1)} />
  </div>;
}

// Keep the current listen visible while the progress POST and history GET are in flight.
export function historyRows(saved: Listen[], recent: Listen | null, owned: ReadonlySet<string>) {
  const rows = new Map<string, Listen>();
  const pending = recent && !saved.some(row => row.id === recent.id);
  for (const row of pending ? [recent, ...saved] : saved) {
    const key = row.recordingId ?? songKey(row);
    const existing = rows.get(key);
    const full = row.kind === 'full' || owned.has(songKey(row));
    if (!existing || (existing.kind === 'preview' && full)) {
      rows.set(key, full ? { ...row, kind: 'full', createdAt: existing?.createdAt ?? row.createdAt } : row);
    }
  }
  return [...rows.values()].slice(0, 30);
}

export function ListeningHistory({ player, owned, revision }: { player: Player; owned: Set<string>; revision: number }) {
  const history = useData<{ items: Listen[] }>('collection/history', revision + ':' + player.historyRevision, undefined, true);
  const [count, setCount] = useState(6);
  const recent = player.recentListen;
  const rows = historyRows(history.data?.items ?? [], recent?.id === player.session?.sessionId ? recent : null, owned);
  return <>
    <h2>Listening history</h2>
    {history.error && <button onClick={history.retry}>Retry listening history</button>}
    {!rows.length && !history.error && <p>{history.data ? 'Play a song or preview to see it here.' : 'Loading history…'}</p>}
    {rows.length > 0 && <div className="mint-results">{rows.slice(0, count).map((row, index) => {
      const current = player.session?.kind === row.kind && songKey(player.session) === songKey(row);
      return <button key={row.recordingId ?? songKey(row)} aria-current={current || undefined}
        onClick={() => current ? player.toggle() : player.playQueue(rows, index)}>
        <span className="collection-art"><CoverArt releaseId={row.releaseId} coverUrl={row.coverUrl} /></span>
        <span><strong>{row.title.replace(row.artist + ' — ', '')}</strong>{row.artist}
          <span>{row.kind === 'full' ? 'Full track' : '20s preview'} · <time dateTime={row.createdAt}>
            {new Date(row.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </time></span>
        </span>
        <small>{current && player.playing ? 'Ⅱ Pause' : '▶ Play'}</small>
      </button>;
    })}</div>}
    {rows.length > count && <button onClick={() => setCount(count + 6)}>Show more history</button>}
  </>;
}

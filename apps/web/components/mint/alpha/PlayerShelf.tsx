import { useState } from 'react';
import { CoverArt } from '../player/CoverArt';
import { useData } from './client';
import type { Player, QueueTrack } from './Player';

export function PlayerSlider({ collection, change }: { collection: boolean; change: (value: boolean) => void }) {
  return <div className="player-slider" data-collection={collection}>
    <span>Fresh Finds</span><span>Collection</span>
    <input type="range" min={0} max={1} step={1} value={Number(collection)}
      aria-label="Mint Player source" aria-valuetext={collection ? 'Collection' : 'Fresh Finds'}
      aria-controls="player-shelf" onChange={event => change(event.currentTarget.valueAsNumber === 1)} />
  </div>;
}

type Listen = QueueTrack & { id: string; createdAt: string };

export function ListeningHistory({ player }: { player: Player }) {
  const history = useData<{ items: Listen[] }>('collection/history', player.historyRevision);
  const [count, setCount] = useState(6);
  const rows = history.data?.items ?? [];
  return <>
    <h2>Listening history</h2>
    {history.error ? <button onClick={history.retry}>Retry listening history</button> :
      !history.data ? <p>Loading history…</p> : !rows.length ? <p>Play a hook or a full track to see it here.</p> :
        <div className="mint-results">{rows.slice(0, count).map((row, index) => {
          const current = player.session?.sessionId === row.id;
          return <button key={row.id} aria-current={current || undefined}
            onClick={() => current ? player.toggle() : player.playQueue(rows, index)}>
            <span className="collection-art"><CoverArt releaseId={row.releaseId} coverUrl={row.coverUrl} /></span>
            <span><strong>{row.title.replace(row.artist + ' — ', '')}</strong>{row.artist}
              <span>{row.kind === 'hook' ? '15s hook' : 'Full track'} · <time dateTime={row.createdAt}>
                {new Date(row.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </time></span>
            </span>
            <small>{current && player.playing ? 'Ⅱ Pause' : '▶ Play'}</small>
          </button>;
        })}</div>}
    {rows.length > count && <button onClick={() => setCount(count + 6)}>Show more history</button>}
  </>;
}

import type { ReactNode } from 'react';
import { CoverArt } from '../player/CoverArt';
import type { Player, Selection } from './Player';

const glyphs = {
  play: 'M6 3v18l15-9Z', pause: 'M5 4h5v16H5zm9 0h5v16h-5z',
  next: 'M4 4v16l12-8Zm13 0h3v16h-3z', back: 'M20 4v16L8 12ZM4 4h3v16H4z',
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3',
  heart: 'M20.8 5.7a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.5a5.5 5.5 0 0 0 0-7.8Z',
  sliders: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 4v6m9 4v6', more: 'M5 12h.3M12 12h.3M19 12h.3',
  close: 'M6 6l12 12M6 18 18 6',
};
export function Glyph({ icon }: { icon: keyof typeof glyphs }) {
  const solid = ['play','pause','next','back'].includes(icon);
  return <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill={solid ? 'currentColor' : 'none'}>
    <path d={glyphs[icon]} stroke={solid ? 'none' : 'currentColor'} strokeWidth={icon === 'more' ? 3.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}
export function PlaybackHub({ player, isPreview, item, subtitle, actions, canLike, previous, next, toggle }: {
  player: Player; isPreview: boolean; item?: Selection; subtitle?: string; actions: ReactNode; canLike: boolean;
  previous?: () => void; next?: () => void; toggle: () => void;
}) {
  const { waiting, playing, elapsed, duration } = player;
  const liked = player.likes.data?.items.some(preview => preview.releaseId === item?.releaseId && preview.trackId == item?.trackId) ?? false;
  const length = Number.isFinite(duration) && duration > 0 ? duration : isPreview ? 20 : 0;
  return <footer className="playback-hub" aria-label="Playback controls">
    {player.needsRetry && <button onClick={player.retryPlayback}>Song collected · Retry full playback</button>}
    {player.error && <span role="alert">{player.error}</span>}
    <div className="hub-line">
      <div className="hub-info" aria-live="polite">
        {item && <span className="collection-art"><CoverArt releaseId={item.releaseId} coverUrl={item.coverUrl} /></span>}
        <div><strong>{item?.title.replace(item.artist + ' — ', '') ?? 'Mint Player'}</strong>
          <span>{item?.artist}</span>
          <small>{waiting ? 'Next song in ' + player.countdown + 's' : subtitle}</small>
        </div>
      </div>
      <div className="hub-transport">
        <button aria-label="Previous track" disabled={!previous} onClick={previous}><Glyph icon="back" /></button>
        <button className="hub-play" disabled={!item} aria-label={waiting ? 'Pause queue' : playing ? 'Pause' : 'Play'} onClick={toggle}>
          <Glyph icon={playing || waiting ? 'pause' : 'play'} /></button>
        <button aria-label="Next track" disabled={!next} onClick={next}><Glyph icon="next" /></button>
      </div>
      <div className="hub-tools">
        {item && <button className="hub-repeat" aria-pressed={player.repeat} aria-label="Loop song" title="Loop song"
          onClick={player.toggleRepeat}><Glyph icon="repeat" /></button>}
        {item && canLike && <button className="hub-like" aria-pressed={liked} aria-label={liked ? 'Unlike song' : 'Like song'}
          title={liked ? 'Unlike song' : 'Like song'} disabled={player.saving || !player.likes.data}
          onClick={() => player.like(item, !liked)}><Glyph icon="heart" /></button>}
        {actions}
      </div>
    </div>
    <div className="hub-time"><span>{clock(elapsed)}</span>
      <input type="range" aria-label="Seek" min="0" max={length} step=".05" value={Math.min(elapsed, length)}
        style={{ backgroundSize: (length ? Math.min(100, elapsed * 100 / length) : 0) + '% 3px, 100% 3px' }}
        disabled={!duration} onChange={event => player.seek(event.target.valueAsNumber)} />
      <span>{length ? clock(length) : '–:––'}</span>
    </div>
  </footer>;
}

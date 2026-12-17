'use client';

import { useRef, type CSSProperties } from 'react';
import { useReducedMotion } from 'motion/react';
import { VinylRecord } from '../player/VinylRecord';
import { CoverArt } from '../player/CoverArt';
import type { Selection } from './Player';

function Pickup({ down }: { down: boolean }) {
  return <svg className="pickup" viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <linearGradient id="arm-metal" x2="1" y2=".18">
        <stop stopColor="#444e50"/><stop offset=".23" stopColor="#f5faf7"/><stop offset=".48" stopColor="#9ba9ac"/>
        <stop offset=".89" stopColor="#4c5657"/><stop offset="1" stopColor="#c4d1cd"/>
      </linearGradient>
      <radialGradient id="arm-base" cx=".35" cy=".24">
        <stop stopColor="#58615f"/><stop offset=".65" stopColor="#202523"/><stop offset="1" stopColor="#090f10"/>
      </radialGradient>
    </defs>
    <circle cx="108" cy="-4" r="7.1" fill="url(#arm-base)" stroke="#8b9794" strokeWidth=".24"/>
    <circle cx="108" cy="-4" r="5.7" fill="none" stroke="#677371" strokeWidth=".26"/>
    <g className={down ? 'needle engaged' : 'needle'}>
      <rect x="105" y="-16" width="6" height="10" rx="1.3" fill="url(#arm-metal)"/>
      <path d="M108 -14v7" stroke="#12191a" strokeWidth="5.8" strokeDasharray=".25 .7"/>
      <path d="M108 -6V39q0 4 -3 7l-4.4 4.4" fill="none" stroke="#101618" strokeWidth="2.4"/>
      <path d="M108 -6V39q0 4 -3 7l-4.4 4.4" fill="none" stroke="url(#arm-metal)" strokeWidth="1.85"/>
      <path d="M107.6 2V40" stroke="#e6f0ef" strokeWidth=".38"/>
      <g transform="translate(101 50) rotate(42)">
        <rect x="-2" y="-2" width="4" height="8" rx=".6" fill="#111719" stroke="#829390" strokeWidth=".25"/>
        <path d="M-1 3h2M-1 4h2" stroke="#8fe3bc" strokeWidth=".4"/>
        <path d="M1 0h5" stroke="url(#arm-metal)" strokeWidth=".8"/>
      </g>
    </g>
    <circle cx="108" cy="-4" r="4" fill="url(#arm-metal)"/>
    <circle cx="108" cy="-4" r="2.7" fill="url(#arm-base)"/>
    <circle cx="108" cy="-4" r=".9" fill="#92d9b6"/>
  </svg>;
}

export function RecordCarousel({ at, position, playing, mode, move, toggle }: {
  at: (offset: number) => Selection | undefined; position: number; playing: boolean;
  mode: 'preview' | 'full' | 'idle'; move: (delta: number) => void; toggle: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const drag = useRef<{ x: number; y: number; time: number; id: number } | null>(null);
  const swiped = useRef(false);
  return <section aria-label="Mint Player" aria-roledescription="carousel" className="record-stage">
    <div className="record-rail"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        swiped.current = false;
        drag.current = { x: event.clientX, y: event.clientY, time: event.timeStamp, id: event.pointerId };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        const dx = event.clientX - start.x;
        if (!swiped.current && (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(event.clientY - start.y))) return;
        swiped.current = true;
        const rail = event.currentTarget;
        rail.setPointerCapture(event.pointerId);
        rail.dataset.dragging = 'true';
        rail.style.setProperty('--drag', Math.max(-rail.clientWidth, Math.min(rail.clientWidth, dx)) + 'px');
      }}
      onLostPointerCapture={event => {
        if (event.target !== event.currentTarget) return;
        drag.current = null;
        delete event.currentTarget.dataset.dragging;
        event.currentTarget.style.removeProperty('--drag');
      }}
      onPointerUp={event => {
        const start = drag.current;
        if (!start || event.pointerId !== start.id) return;
        drag.current = null;
        const dx = event.clientX - start.x;
        if (swiped.current && (Math.abs(dx) > 48 || Math.abs(dx) / Math.max(1, event.timeStamp - start.time) > .45)) move(dx < 0 ? 1 : -1);
      }}
      onPointerCancel={() => { drag.current = null; }}
      onClickCapture={event => { if (swiped.current && event.detail) event.stopPropagation(); }}
      onKeyDown={event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          move(event.key === 'ArrowRight' ? 1 : -1);
        }
      }}>
      {[-2,-1,0,1,2].map(offset => {
        const item = at(offset);
        if (!item) return null;
        const center = offset === 0;
        const title = item.title.replace(item.artist + ' — ', '');
        return <button key={position + offset} className="pressing" data-mode={center ? mode : 'idle'}
          data-distance={Math.abs(offset)} style={{ '--slot': offset } as CSSProperties}
          aria-label={center ? (playing ? 'Pause ' : 'Play ') + title : (offset < 0 ? 'Previous: ' : 'Next: ') + title}
          aria-hidden={!center} tabIndex={center ? 0 : -1} onClick={() => center ? toggle() : move(offset)}>
          <span className="disc-lift">
            <VinylRecord size={360} style={{ width: '100%', height: '100%' }} reducedMotion={reduced}
              spinning={center && playing} artwork={{ from: '#7fc7a5', to: '#285c52', releaseId: item.releaseId, imageUrl: item.coverUrl ?? undefined }} />
          </span>
          <span className="record-sleeve">
            <CoverArt releaseId={item.releaseId} coverUrl={item.coverUrl} />
            {!item.coverUrl && <span className="pressing-type"><b>{title}</b><span>{item.artist}</span></span>}
          </span>
        </button>;
      })}
      <Pickup down={mode === 'full' && playing} />
    </div>
  </section>;
}

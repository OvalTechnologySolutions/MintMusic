import { useState } from 'react';
import Image from 'next/image';
import { usePages } from './client';
import type { OwnedEdition } from './Collection';

const finishes = [
  { id: 'original', name: 'Original Mint', badge: '', series: '', image: 'disc-core' },
  { id: 'chrome', name: 'Chrome Mint', badge: 'Mint Discovery Badge', series: 'alpha-discovery', image: 'chrome-badge' },
  { id: 'gold', name: 'Gold Mint', badge: 'Mint Core Badge', series: 'alpha-core', image: 'gold-badge' },
];

export function useLayouts(userId: string | undefined, revision: number) {
  const editions = usePages<OwnedEdition>('market/editions/mine', revision);
  const [choice, setChoice] = useState<string>();
  const key = 'mint-layout-' + userId;
  let preferred = choice;
  if (userId && !preferred) {
    try { preferred = localStorage.getItem(key) ?? undefined; } catch { /* Session only. */ }
  }
  const available = (series: string) => !series || !!editions.data?.items.some(item => item.seriesId === series);
  const active = finishes.find(row => row.id === preferred && available(row.series)) ?? finishes[0];
  const picker = <section aria-label="Mint layout">
    <h2>Mint layout</h2>
    {editions.error && <button onClick={editions.retry}>Retry badge check</button>}
    <div className="mint-layouts">{finishes.map(row => {
      const unlocked = available(row.series);
      return <button key={row.id} disabled={!unlocked || !userId} aria-pressed={active.id === row.id}
        onClick={() => {
          setChoice(row.id);
          try { localStorage.setItem(key, row.id); } catch { /* Session only. */ }
        }}>
        <Image unoptimized src={'/brand/' + row.image + '.png'} alt="" width={52} height={52} />
        <span>{row.name}<small>{active.id === row.id ? 'Selected' : unlocked ? 'Available' : 'Requires ' + row.badge}</small></span>
      </button>;
    })}</div>
  </section>;
  return { theme: active.id, picker, editions };
}

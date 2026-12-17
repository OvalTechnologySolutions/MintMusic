'use client';

import { useState } from 'react';
import type { SyncOffersResponse } from '@mintmusic/shared';
import { price, type Checkout, useData } from './client';

export function License({ releaseId, checkout, close }: { releaseId: string; checkout: Checkout; close: () => void }) {
  const offers = useData<SyncOffersResponse>('sync/offers/' + encodeURIComponent(releaseId));
  const [tier, setTier] = useState('');
  const selected = offers.data?.tiers.find(item => item.tier === tier) ?? offers.data?.tiers[0];
  return <article><div className="alpha-row"><h2>Micro-sync license</h2><button onClick={close}>Close</button></div>
    {offers.error ? <p>{offers.error.message}</p> : !selected ? <p>Loading offers…</p> :
      <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        checkout({ title: selected.tier + ' license', path: 'sync/licenses', cents: selected.priceCents,
          details: selected.grant + '. Demo receipt only. No legal rights granted.',
          body: { releaseId, tier: selected.tier, licenseeName: form.get('name'), projectName: form.get('project'),
            intendedUse: selected.grant, acceptedTermsVersion: offers.data?.termsVersion } });
      }}>
        <label>License tier <select value={selected.tier} onChange={event => setTier(event.target.value)}>
          {offers.data?.tiers.map(item => <option key={item.tier} value={item.tier}>{item.tier} · {price(item.priceCents)}</option>)}</select></label>
        <label>Licensee<input name="name" maxLength={150} required /></label>
        <label>Project<input name="project" maxLength={160} required /></label>
        <label><input type="checkbox" required /> I accept {offers.data?.termsVersion}: {selected.grant}. Demo only.</label>
        <button className="primary">Review license · {price(selected.priceCents)}</button>
      </form>}
  </article>;
}

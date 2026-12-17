'use client';

import { useState } from 'react';
import { signOut } from 'next-auth/react';
import { mintAccess, mintPlans, type AlphaContext } from '@mintmusic/shared';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { AlphaNotice } from './AlphaNotice';
import { api, ApiFailure, price } from './client';

const plans = [
  { id: 'supporter', detail: 'Mint Player, Discover, Market and your collection.' },
  { id: 'artist_pro', detail: 'Artist Dashboard, music drops, merch and your public page.' },
  { id: 'creators', detail: 'Both views in one account. Switch whenever you like.' },
] as const;

export function Paywall({ context, refresh, cancel }: {
  context: AlphaContext & { fixture: boolean }; refresh: () => void; cancel?: () => void;
}) {
  const access = mintAccess(context.allowedRoles);
  const [selected, setSelected] = useState<keyof typeof mintPlans>(context.member ? 'creators' : 'supporter');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function leave() {
    if (cancel) return cancel();
    if (!context.fixture) return signOut({ redirectTo: '/' });
    try { await api('alpha/demo-account', { account: 'logout' }); refresh(); }
    catch (reason) { setError((reason as Error).message); }
  }
  return <main className="alpha plan-gate">
    <div className="mint-atmosphere mint-grain" aria-hidden />
    <form onSubmit={async event => {
      event.preventDefault();
      if (busy || access.both) return;
      const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
      setBusy(true);
      setError('');
      try {
        if (!context.member) await api('alpha/redeem', { code, plan: selected });
        else await api('alpha/plan', { plan: 'creators', expectedCents: access.upgradeCents });
        refresh();
      } catch (reason) {
        setError(reason instanceof ApiFailure && reason.status === 429 ? 'Too many attempts. Try again in a minute.' : (reason as Error).message);
        setBusy(false);
      }
    }}>
      <MintMusicLogo size={34} />
      <h1>{context.member ? 'Your plans' : 'Choose your plan'}</h1>
      <AlphaNotice />
      <fieldset disabled={busy} aria-label="Subscription plan">
        {plans.map(({ id, detail }) => {
          const current = access.current === mintPlans[id];
          const upgrade = id === 'creators' && context.member && !access.both;
          return <label key={id} className="plan-choice">
            <input type="radio" name="plan" value={id} checked={selected === id}
              disabled={context.member && !upgrade} onChange={() => setSelected(id)} />
            <span><strong>{mintPlans[id].name}</strong><span>{current ? 'Current plan' : detail}</span></span>
            <span className="plan-price">{price(upgrade ? access.upgradeCents : mintPlans[id].cents)}
              <span>{upgrade ? 'upgrade' : '/mo'}</span></span>
          </label>;
        })}
      </fieldset>
      {!context.member && <label className="plan-code">Alpha access code
        <input name="code" required maxLength={128} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          placeholder={'Enter your ' + mintPlans[selected].name + ' code'} onChange={event => {
            const prefix = event.target.value.trim().toUpperCase().split('-')[1];
            if (prefix === 'BOTH') setSelected('creators');
            if (prefix === 'ART') setSelected('artist_pro');
            if (prefix === 'FAN') setSelected('supporter');
          }} />
      </label>}
      {error && <p role="alert">{error}</p>}
      {!access.both && <button className="primary" disabled={busy}>{busy ? 'Checking access…' : context.member ?
        'Join Mint Creator · ' + price(access.upgradeCents) : 'Continue with ' + mintPlans[selected].name}</button>}
      <p className="plan-note">{context.member && !access.both ?
        'Your ' + price(access.current?.cents ?? 0) + ' credit applies to the ' + price(mintPlans.creators.cents) + ' monthly price.' :
        'Alpha passes are sponsored and do not renew automatically.'}</p>
      <button className="plan-exit" disabled={busy} type="button" onClick={leave}>{cancel ? 'Back' : 'Sign out'}</button>
    </form>
  </main>;
}

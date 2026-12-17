'use client';

import { useState } from 'react';
import { signOut } from 'next-auth/react';
import type { AlphaContext, AlphaPlan } from '@mintmusic/shared';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { api, ApiFailure } from './client';

const plans = [
  { id: 'free', name: 'Free', price: '$0.00', detail: 'Discover music, like hooks and build your collection.' },
  { id: 'supporter', name: 'Supporter Pass', price: '$5.99', detail: '70% of your pass supports the artists you listen to.' },
  { id: 'artist_pro', name: 'Artist Pro', price: '$11.99', detail: 'See listener demand by city and track hook conversions.' },
] as const;

export function Paywall({ context, refresh, cancel }: {
  context: AlphaContext & { fixture: boolean }; refresh: () => void; cancel?: () => void;
}) {
  const [selected, setSelected] = useState<AlphaPlan>(context.artistProUntil ? 'artist_pro' : context.supporter ? 'supporter' : 'free');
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
      if (busy) return;
      const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
      setBusy(true);
      setError('');
      try {
        if (!context.member) await api('alpha/redeem', { code, plan: selected });
        else await api('alpha/plan', { plan: selected });
        refresh();
      } catch (reason) {
        setError(reason instanceof ApiFailure && reason.status === 429 ? 'Too many attempts. Try again in a minute.' : (reason as Error).message);
        setBusy(false);
      }
    }}>
      <MintMusicLogo size={34} />
      <h1>{context.sandbox ? 'Choose your plan' : 'Join the alpha'}</h1>
      {context.sandbox && <>
        <p>Alpha preview · No real charges</p>
        <fieldset disabled={busy} aria-label="Subscription plan">
          {plans.map(plan => <label key={plan.id} className="plan-choice">
            <input type="radio" name="plan" value={plan.id} checked={selected === plan.id} onChange={() => setSelected(plan.id)} />
            <span><strong>{plan.name}</strong><span>{plan.detail}</span></span>
            <span className="plan-price">{plan.price}<span>/mo</span></span>
          </label>)}
        </fieldset>
      </>}
      {!context.member && <label className="plan-code">Alpha access code
        <input name="code" required maxLength={128} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          placeholder={selected === 'artist_pro' ? 'Enter your artist code' : 'Enter your listener or artist code'} />
      </label>}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Checking access…' : selected === 'free' ? 'Continue' : 'Continue with ' + plans.find(p => p.id === selected)?.name}</button>
      <p className="plan-note">{selected === 'free' ? 'The free plan includes the Artist Dashboard and press kit for artists.' :
        'Alpha trials last up to one month and won’t renew automatically.'}</p>
      <button className="plan-exit" disabled={busy} type="button" onClick={leave}>{cancel ? 'Back' : 'Sign out'}</button>
    </form>
  </main>;
}

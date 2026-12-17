import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { AlphaNotice } from './AlphaNotice';
import { api } from './client';

export function Landing({ demo, returning, refresh }: { demo: boolean; returning?: boolean; refresh: () => void }) {
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function enter(demoAccount: 'collector' | 'create' | 'personal' = 'collector', name?: string) {
    setBusy(true);
    setError('');
    try {
      if (!demo) {
        const redirect = new URL(window.location.href);
        redirect.searchParams.delete('panel');
        await signIn('google', { redirectTo: redirect.toString() });
        return;
      }
      await api('alpha/demo-account', { account: demoAccount, name });
      refresh();
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  }
  return <main className="alpha mint-landing">
    <div><MintMusicLogo size={48} /><h1>hear it fresh</h1>
      {create && demo ? <form onSubmit={event => {
        event.preventDefault();
        void enter('create', String(new FormData(event.currentTarget).get('name')).trim());
      }}>
        <label>Display name<input name="name" autoComplete="nickname" required maxLength={60} pattern=".*\S.*" /></label>
        <p>Demo accounts stay available in this browser for 30 days.</p>
        <button disabled={busy} className="primary">Create demo account</button>
      </form> : <>
        {create && <p>Have your alpha invitation code ready. You’ll enter it after signing in with Google.</p>}
        <button className="primary" disabled={busy} onClick={() => enter()}>
          {create ? 'Continue' : 'Sign in'} with Google{demo && ' · Demo'}</button>
        {demo && returning && <button disabled={busy} onClick={() => enter('personal')}>Resume my demo account</button>}
      </>}
      <button disabled={busy} onClick={() => { setCreate(!create); setError(''); }}>{create ? 'Back' : 'Create an account'}</button>
      {error && <p role="alert">{error}</p>}
      <AlphaNotice />
    </div>
  </main>;
}

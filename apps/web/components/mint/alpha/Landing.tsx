import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { api } from './client';

export function Landing({ demo, returning, refresh }: { demo: boolean; returning?: boolean; refresh: () => void }) {
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function enter(account: string, name?: string) {
    setBusy(true);
    setError('');
    try {
      if (!demo) {
        const redirect = new URL(window.location.href);
        redirect.searchParams.set('plans', '1');
        await signIn(account, { redirectTo: redirect.toString() });
        return;
      }
      await api('alpha/demo-account', { account, name });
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
        {create && <p>Choose a provider to create your account. An alpha invitation may be required.</p>}
        <button className="primary" disabled={busy} onClick={() => enter(demo ? 'collector' : 'google')}>
          {create ? 'Continue' : 'Sign in'} with Google{demo && ' · Demo'}</button>
        {!demo && create && ['Apple','GitHub'].map(provider => <button disabled={busy} key={provider}
          onClick={() => enter(provider.toLowerCase())}>Continue with {provider}</button>)}
        {demo && returning && <button disabled={busy} onClick={() => enter('personal')}>Resume my demo account</button>}
      </>}
      <button disabled={busy} onClick={() => { setCreate(!create); setError(''); }}>{create ? 'Back' : 'Create an account'}</button>
      {error && <p role="alert">{error}</p>}
    </div>
  </main>;
}

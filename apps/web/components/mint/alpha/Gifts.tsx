import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { CoverArt } from '../player/CoverArt';
import { AlphaNotice } from './AlphaNotice';
import { api } from './client';

type Gift = { code: string; link: string; expiresAt: string };
type Preview = { title: string; artist: string; releaseId: string; coverUrl: string | null; streamUrl: string };

export function SendGift({ releaseId, trackId, title }: { releaseId: string; trackId?: string; title: string }) {
  const [gift, setGift] = useState<Gift>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    setMessage('');
    try { setGift(await api<Gift>('gifts', { releaseId, trackId })); }
    catch (reason) { setMessage((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="gift-share">
    <button type="button" onClick={create} disabled={busy} aria-label={'Create gift link for ' + title}>
      {busy ? 'Creating…' : gift ? 'Create another gift' : 'Create gift link'}</button>
    {gift && <>
      <p>One recipient · Claim by {new Date(gift.expiresAt).toLocaleDateString()}</p>
      <input readOnly aria-label="Gift link" value={gift.link} onFocus={event => event.target.select()} />
      <div className="alpha-row">
        <code>{gift.code}</code>
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(gift.link); setMessage('Link copied.'); }
          catch { setMessage('Select the link above to copy it.'); }
        }}>Copy link</button>
        {typeof navigator !== 'undefined' && !!navigator.share && <button type="button" onClick={() => {
          navigator.share({ title, text: 'A song for you on MintMusic', url: gift.link }).catch(() => {});
        }}>Share</button>}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function RedeemCode({ reload, refresh }: { reload: () => void; refresh: () => void }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  return <article className="redeem-box">
    <form onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const code = String(new FormData(form).get('code')).trim();
      setBusy(true);
      setNotice('');
      try {
        if (/^MINT-BOTH-/i.test(code)) {
          await api('alpha/redeem', { code, plan: 'creators' });
          reload();
        } else {
          const song = await api<{ title: string }>('gifts/claim', { code });
          setNotice(song.title + ' saved to your collection.');
          refresh();
        }
        form.reset();
      } catch (e) { setNotice((e as Error).message); }
      finally { setBusy(false); }
    }}>
      <label htmlFor="redeem-code">Redeem code</label>
      <div className="alpha-row">
        <input id="redeem-code" name="code" required maxLength={128} autoComplete="off" placeholder="Song gift or Mint Creator code" />
        <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Redeem'}</button>
      </div>
    </form>
    {notice && <p role="status">{notice}</p>}
  </article>;
}

export function GiftPlayer({ code, signedIn, collector, member }: {
  code: string; signedIn: boolean; collector: boolean; member: boolean;
}) {
  const [song, setSong] = useState<Preview>();
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const pendingKey = 'mint-gift-claim';
  useEffect(() => {
    let current = true;
    async function load() {
      try {
        if (signedIn && sessionStorage.getItem(pendingKey) === code) {
          const result = await api<{ title: string }>('gifts/claim', { code });
          if (current) { sessionStorage.removeItem(pendingKey); setSaved(result.title); }
        } else {
          const preview = await api<Preview>('gifts/preview', { code });
          if (current) setSong(preview);
        }
      } catch (reason) { if (current) setError((reason as Error).message); }
    }
    void load();
    return () => { current = false; };
  }, [code, signedIn]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      if (!signedIn) {
        sessionStorage.setItem(pendingKey, code);
        const url = new URL('/', window.location.origin);
        url.searchParams.set('gift', code);
        await signIn('google', { redirectTo: url.href });
      } else {
        const claim = await api<{ title: string }>('gifts/claim', { code });
        audio.current?.pause();
        setSaved(claim.title);
      }
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  return <main className="alpha gift-player">
    <MintMusicLogo size={38} />
    <small>Mint Player · {signedIn ? 'Song gift' : 'Free guest'}</small>
    {saved ? <>
      <h1>Saved to your collection</h1><p>{saved}</p>
      {!collector && <p>Your song is saved. Mint Collector or Mint Creator unlocks your collection.</p>}
      <Link href={collector ? '/?tab=Mint+Player&shelf=owned' : member ? '/?tab=Account' : '/'}>
        {collector ? 'Open collection' : member ? 'Go to Account' : 'Choose a plan'}</Link>
    </> : song ? <>
      <div className={'gift-sleeve' + (opened ? ' unwrapped' : '')}>
        <div className="gift-disc" /><div className="gift-art"><CoverArt releaseId={song.releaseId} coverUrl={song.coverUrl} /></div>
        <div className="gift-ribbon" aria-hidden="true"><span>♫</span></div>
      </div>
      <h1>{opened ? song.title : 'A song for you'}</h1><p>{song.artist}</p>
      <audio controls hidden={!opened} ref={audio} preload="none" src={song.streamUrl} />
      {opened ? <>
        <p>{signedIn ? 'Keep this song in your collection.' : 'Create an account or sign in with Google to keep this song.'}</p>
        <button className="primary" disabled={busy} onClick={accept}>
          {busy ? 'One moment…' : signedIn ? 'Save to collection' : 'Continue with Google'}</button>
        {!signedIn && <AlphaNotice />}
      </> : <button className="primary" onClick={() => {
        setOpened(true);
        audio.current?.play().catch(() => setError('Press play to start the song.'));
      }}>Open gift & play</button>}
    </> : !error && <p>Opening your gift…</p>}
    {error && <><p role="alert">{error}</p><Link href="/">Back to MintMusic</Link></>}
  </main>;
}

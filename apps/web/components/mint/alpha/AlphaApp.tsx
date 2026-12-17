'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { License } from './License';
import { useSession } from 'next-auth/react';
import { formatUsdMicros, type AlphaContext, type CollectionItem, type User, type WalletDto } from '@mintmusic/shared';
import { ArtistAccess, MerchDrop, SongDrop } from './ArtistTools';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { tracksFor } from './Collection';
import { PlayerSlider, ListeningHistory } from './PlayerShelf';
import { MintPlayer } from './Discovery';
import { ArtistEditor } from './ArtistEditor';
import { Discover } from './Discover';
import { ProfileButton } from './Profile';
import { Paywall } from './Paywall';
import { Landing } from './Landing';
import { usePlayer } from './Player';
import { Artist, Account, Library, Market } from './Views';
import { api, ApiFailure, price, useData, type Collect, type Order } from './client';
import { Walkthrough } from './Walkthrough';
import './alpha.css';

type Context = AlphaContext & { fixture: boolean; entered: boolean; returning: boolean };
const collectorTabs = ['Mint Player', 'Discover', 'Market', 'Account'] as const;
const artistTabs = ['Artist Dashboard', 'Artist page', 'Drop music', 'Merch & physical', 'Account'] as const;
type Tab = typeof collectorTabs[number] | typeof artistTabs[number];

export function AlphaApp() {
  const { data, status } = useSession();
  const user = data?.user?.id ?? status;
  const identity = useData<Context>('alpha/me', user);
  const params = useSearchParams();
  const [plansOpen, setPlansOpen] = useState(false);
  const context = identity.data;
  const unauthorized = identity.error instanceof ApiFailure && identity.error.status === 401;
  if (unauthorized || (context?.fixture && !context.entered)) {
    return <Landing demo={!!context?.fixture} returning={context?.returning} refresh={identity.retry} />;
  }
  if (context && (!context.member || plansOpen || params.has('plans'))) {
    function closePlans() {
      setPlansOpen(false);
      identity.retry();
      const url = new URL(window.location.href);
      url.searchParams.delete('plans');
      window.history.replaceState(null, '', url);
    }
    return <Paywall context={context} cancel={context.member ? closePlans : undefined}
      refresh={closePlans} />;
  }
  if (context?.member) return <Workspace key={user + context.activeRole} context={context} reload={identity.retry} plans={() => setPlansOpen(true)} />;
  return <main className="alpha mint-landing"><div><MintMusicLogo size={48} /><h1>hear it fresh</h1>
    {identity.error ? <button onClick={identity.retry}>Connection failed · Retry</button> : <p>Connecting…</p>}
  </div></main>;
}

function Workspace({ context, reload, plans }: { context: Context; plans: () => void; reload: () => void }) {
  const params = useSearchParams();
  const [license, setLicense] = useState(params.get('license'));
  const profile = useData<{ user: User }>('alpha/profile');
  const approved = profile.data?.user.creatorStatus === 'approved';
  const [artistMode, setArtistMode] = useState(false);
  const artist = approved && artistMode && !params.get('artist');
  const tabs = artist ? artistTabs : collectorTabs;
  const [showCollection, setShowCollection] = useState(false);
  const [liked, setLiked] = useState(false);
  const [activeTab, selectTab] = useState<Tab>('Mint Player');
  const artistId = params.get('artist');
  const tab = artistId ? 'Discover' : activeTab;
  function setTab(next: Tab) {
    if (artistId) {
      const url = new URL(window.location.href);
      url.searchParams.delete('artist');
      window.history.replaceState(null, '', url);
    }
    selectTab(next);
  }
  const [tourOpen, setTourOpen] = useState(!context.walkthroughComplete);
  const touring = tourOpen && !!profile.data && !license;
  const tourTab = tab === 'Mint Player' && showCollection ? 'Collection' : tab;
  function navigateTour(destination: Tab | 'Collection', artistView: boolean) {
    setArtistMode(artistView);
    setShowCollection(destination === 'Collection');
    setTab(destination === 'Collection' ? 'Mint Player' : destination);
    setNotice('');
  }
  async function dismissTour() {
    setTourOpen(false);
    if (context.walkthroughComplete) return;
    try {
      await api('alpha/walkthrough', {}, { method: 'PUT' });
    } catch {
      setNotice('Could not save your tour preference. You may see the tour again next time.');
    }
  }
  function switchView() {
    setArtistMode(!artist);
    setTab(artist ? 'Mint Player' : 'Artist Dashboard');
    setLicense(null);
    setNotice('');
  }
  const [revision, setRevision] = useState(0);
  const [order, setOrder] = useState<(Order & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const player = usePlayer();
  const wallet = useData<WalletDto>('wallet', revision);
  const collection = useData<{ items: CollectionItem[] }>('collection', revision);
  const owned = new Set(collection.data?.items.map(item => item.releaseId));
  const checkout = (details: Order) => {
    setError('');
    setNotice('');
    setOrder({ ...details, key: crypto.randomUUID() });
    dialog.current?.showModal();
  };
  const collect: Collect = async ({ releaseId, title, priceCents }) => {
    if (busy || owned.has(releaseId)) return;
    if (priceCents === 25) {
      checkout({ title, cents: priceCents, path: 'drops/' + releaseId + '/purchase', body: {},
        details: 'Unlock this release in your collection. 85% goes to rights holders.' });
      return;
    }
    if (priceCents !== 0) return;
    setBusy(true);
    setNotice('');
    try {
      await api('collection/' + releaseId + '/free', {}, { method: 'PUT' });
      setNotice(title + ' · Added to Collection');
      setRevision(value => value + 1);
    } catch (reason) { setNotice((reason as Error).message); }
    finally { setBusy(false); }
  };
  const spending = BigInt(wallet.data?.spendingMicros ?? '0');
  const remaining = spending - BigInt(order?.cents ?? 0) * 10000n;
  useEffect(() => {
    const offline = () => setNotice('Offline. Reconnect and retry your last action.');
    const online = () => { setNotice('Back online.'); setRevision(value => value + 1); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => { window.removeEventListener('offline', offline); window.removeEventListener('online', online); };
  }, []);
  async function confirm() {
    if (!order || busy) return;
    setBusy(true);
    try {
      const result = await api<{ edition?: { serialNumber: number; supply: number }; license?: { licenseCode: string } }>(
        order.path, order.body, { method: order.method ?? 'POST', headers: { 'Idempotency-Key': order.key } });
      dialog.current?.close();
      if (result.license) setLicense(null);
      setNotice(result.edition ? 'Collected edition #' + result.edition.serialNumber + ' / ' + result.edition.supply :
        result.license ? 'License issued. Download your receipt in Collection.' : order.title + ' · Confirmed');
      setRevision(value => value + 1);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <div data-tour={touring ? tourTab : undefined} className={'alpha mint-workspace' + (tab === 'Mint Player' ? ' on-deck' : '')}><div className="mint-atmosphere mint-grain" aria-hidden />
    <header><MintMusicLogo size={32} /><small>{context.sandbox ? 'Alpha sandbox' : 'Alpha'} · {context.fixture ? 'Demo account' : context.cohort}</small>
      <div className="mint-account"><ProfileButton user={profile.data?.user} revision={revision} />
      <button onClick={() => setTab('Account')}>{wallet.data ? formatUsdMicros(wallet.data.spendingMicros) : 'Wallet'} ↗</button></div></header>
    {approved && <div className="alpha-mode"><small>{artist ? 'Artist' : 'Collector'} view</small>
      <button onClick={switchView}>Switch to {artist ? 'collector' : 'artist'} view</button></div>}
    <nav aria-label="Main">{tabs.map(name => <button key={name} aria-current={tab === name ? 'page' : undefined}
      onClick={() => { setTab(name); setNotice(''); }}>{name}</button>)}</nav>
    {context.fixture && <p className="alpha-demo">Demo accounts · Generated audio · Test funds only</p>}
    {touring && <Walkthrough tab={tourTab} approved={approved} navigate={navigateTour} dismiss={dismissTour} />}
    {notice && <p role="status" className="alpha-notice">{notice}</p>}
    {wallet.error && <button onClick={wallet.retry}>Wallet unavailable · Retry</button>}
    {collection.error && <button onClick={collection.retry}>Collection unavailable · Retry</button>}
    <main>
      {license && <License key={license} releaseId={license} checkout={checkout} close={() => setLicense(null)} />}
      {tab === 'Discover' && <Discover {...{ player, revision, artistId, collect }} back={() => setTab('Discover')} />}
      {tab === 'Mint Player' && <PlayerSlider collection={showCollection} change={setShowCollection} />}
      <MintPlayer library={showCollection ? (liked ? player.likes.data?.items : collection.data?.items)?.flatMap(tracksFor) ?? [] : null}
        visible={tab === 'Mint Player'} license={setLicense} {...{ player, collect, owned, revision }} />
      {tab === 'Mint Player' && <section id="player-shelf" className="player-shelf">
        {showCollection ? <Library {...{ player, checkout, revision, liked, setLiked }} items={collection.data?.items} /> :
          <ListeningHistory player={player} />}
      </section>}
      {tab === 'Market' && <Market {...{ checkout, revision }} />}
      {artist && tab === 'Artist Dashboard' && <Artist fixture={profile.data?.user.id === 'artist-lagos-alte'} pro={!context.sandbox || !!context.artistProUntil} revision={revision} plans={plans} />}
      {artist && tab === 'Artist page' && <ArtistEditor collect={collect} artistId={profile.data!.user.id} player={player}
        refresh={() => setRevision(value => value + 1)} />}
      {artist && tab === 'Drop music' && <SongDrop fixture={context.fixture} />}
      {artist && tab === 'Merch & physical' && <MerchDrop />}
      {tab === 'Account' && <>
        {!tourOpen && <button onClick={() => {
          setLicense(null);
          navigateTour('Mint Player', false);
          setTourOpen(true);
          window.scrollTo(0, 0);
        }}>Replay walkthrough</button>}
        <Account {...{ context, reload, checkout, revision, plans }} wallet={wallet.data}>
          {profile.error && <button onClick={profile.retry}>Account unavailable · Retry</button>}
          {profile.data && <ArtistAccess user={profile.data.user} refresh={profile.retry} />}
        </Account>
      </>}
    </main>
    {player.player}
    <dialog ref={dialog} aria-labelledby="confirm-title" onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => setOrder(null)}>
      {order && <><small>{context.sandbox ? 'Alpha sandbox · No real charge' : 'Review transaction'}</small>
        <h2 id="confirm-title">{order.title}</h2><p>{order.details}</p>
        {order.cents !== 0 && <><strong>{order.cents < 0 ? 'Add ' : 'Total '}{price(Math.abs(order.cents))}</strong>
          <p>Balance after: {formatUsdMicros(remaining.toString())}</p></>}
        {remaining < 0n && <p>Insufficient funds. Add funds in Account.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="alpha-row"><button disabled={busy} onClick={() => dialog.current?.close()}>Back</button>
          <button className="primary" disabled={!wallet.data || busy || remaining < 0n} onClick={confirm}>{busy ? 'Processing…' : 'Confirm'}</button></div></>}
    </dialog>
  </div>;
}

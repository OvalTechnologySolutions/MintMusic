'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLayouts } from './Layouts';
import { License } from './License';
import { signOut, useSession } from 'next-auth/react';
import { SONG_PRICE_CENTS, mintAccess, formatUsdMicros, type AlphaContext, type CollectionItem, type User, type WalletDto } from '@mintmusic/shared';
import { MerchDrop, SongDrop } from './ArtistTools';
import { MintMusicLogo } from '../brand/MintMusicLogo';
import { tracksFor } from './Collection';
import { PlayerSlider, ListeningHistory } from './PlayerShelf';
import { MintPlayer } from './Discovery';
import { ArtistEditor } from './ArtistEditor';
import { Discover } from './Discover';
import { ProfileButton } from './Profile';
import { Paywall } from './Paywall';
import { GiftPlayer } from './Gifts';
import { Landing } from './Landing';
import { usePlayer } from './Player';
import { Artist, Account, Library, Market } from './Views';
import { api, ApiFailure, price, songKey, replacePageOption, useData, type Collect, type Order } from './client';
import { HomeScreenPrompt } from '../../../app/components/HomeScreenPrompt';
import { useWebInstall } from '../../../app/components/useWebInstall';
import { Walkthrough } from './Walkthrough';
import './alpha.css';

type Context = AlphaContext & { fixture: boolean; entered: boolean; returning: boolean };
const collectorTabs = ['Mint Player', 'Discover', 'Market', 'Account'] as const;
const artistTabs = ['Artist Dashboard', 'Artist page', 'Drop music', 'Merch & physical', 'Account'] as const;
type Tab = typeof collectorTabs[number] | typeof artistTabs[number];

export function AlphaApp() {
  const { data, status } = useSession();
  const install = useWebInstall(true);
  const user = data?.user?.id ?? status;
  const params = useSearchParams();
  const gift = params.get('gift');
  const identity = useData<Context>('alpha/me', user);
  const plansOpen = params.get('panel') === 'plans';
  const context = identity.data;
  const unauthorized = identity.error instanceof ApiFailure && identity.error.status === 401;
  const signedOut = unauthorized || !!(context?.fixture && !context.entered);
  if (gift && (signedOut || context)) return <GiftPlayer key={gift} code={gift} signedIn={!signedOut}
    collector={!!context && mintAccess(context.allowedRoles).collector} member={!!context?.member} />;
  if (signedOut) {
    return <Landing demo={!!context?.fixture} returning={context?.returning} refresh={identity.retry} />;
  }
  if (context?.member && !mintAccess(context.allowedRoles).current) {
    return <main className="alpha mint-landing"><div><MintMusicLogo size={48} />
      <p>Your pass has ended. Contact the alpha team for renewed access.</p>
      <button onClick={identity.retry}>Check again</button>
      <button onClick={() => signOut({ redirectTo: '/' })}>Sign out</button>
    </div></main>;
  }
  if (context && (!context.member || plansOpen)) {
    function closePlans() {
      replacePageOption('panel', null);
      identity.retry();
    }
    return <>
      <Paywall context={context} cancel={context.member ? closePlans : undefined} refresh={closePlans} />
      {!context.member && <HomeScreenPrompt install={install} />}
    </>;
  }
  if (context?.member) return <Workspace key={user + context.activeRole} install={install} context={context} reload={identity.retry} plans={() => replacePageOption('panel', 'plans')} />;
  return <main className="alpha mint-landing"><div><MintMusicLogo size={48} /><h1>hear it fresh</h1>
    {identity.error ? <button onClick={identity.retry}>Connection failed · Retry</button> : <p>Connecting…</p>}
  </div></main>;
}

function Workspace({ context, reload, plans, install }: {
  context: Context; plans: () => void; reload: () => void; install: ReturnType<typeof useWebInstall>;
}) {
  const params = useSearchParams();
  const access = mintAccess(context.allowedRoles);
  const [license, setLicense] = useState(access.collector ? params.get('license') : null);
  const setup = useRef<() => void>(null);
  const [profileVersion, setProfileVersion] = useState(0);
  const profile = useData<{ user: User }>('alpha/profile');
  const artistId = access.collector ? params.get('artist') : null;
  const [artistMode, setArtistMode] = useState(params.get('view') === 'artist');
  const artist = access.artist && (!access.collector || (artistMode && !artistId));
  const tabs: readonly Tab[] = artist ? artistTabs : collectorTabs;
  const [showCollection, setShowCollection] = useState(['owned','liked'].includes(params.get('shelf') ?? ''));
  const [liked, setLiked] = useState(params.get('shelf') === 'liked');
  const [activeTab, selectTab] = useState(params.get('tab'));
  const tab: Tab = artistId ? 'Discover' : tabs.find(name => name === activeTab) ?? tabs[0];
  useEffect(() => {
    const url = new URL(window.location.href);
    if (artist) url.searchParams.set('view', 'artist');
    else url.searchParams.delete('view');
    url.searchParams.set('tab', tab);
    if (showCollection && access.collector) url.searchParams.set('shelf', liked ? 'liked' : 'owned');
    else url.searchParams.delete('shelf');
    if (!access.collector) url.searchParams.delete('artist');
    if (license) url.searchParams.set('license', license);
    else url.searchParams.delete('license');
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [artist, artistId, tab, liked, showCollection, access.collector, license]);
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
    if (!access.both) return;
    setArtistMode(!artist);
    setTab(artist ? 'Mint Player' : 'Artist Dashboard');
    setLicense(null);
    setNotice('');
  }
  const [revision, setRevision] = useState(0);
  const { theme, picker, editions } = useLayouts(profile.data?.user.id, revision);
  const [order, setOrder] = useState<(Order & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const player = usePlayer(access.collector, revision);
  const wallet = useData<WalletDto>('wallet', revision);
  const collection = useData<{ items: CollectionItem[] }>(access.collector ? 'collection' : null, revision);
  const owned = new Set(collection.data?.items.flatMap(tracksFor).map(songKey));
  for (const key of player.unlocked) owned.add(key);
  const checkout = (details: Order) => {
    setError('');
    setNotice('');
    setOrder({ ...details, key: crypto.randomUUID() });
    dialog.current?.showModal();
  };
  const collect: Collect = song => {
    if (!access.collector) { setNotice('Join Mint Creator to collect music.'); return; }
    if (busy || owned.has(songKey(song))) return;
    player.review(song);
    checkout({ song, title: song.title, cents: SONG_PRICE_CENTS, path: 'drops/' + song.releaseId + '/purchase',
      body: song.trackId ? { trackId: song.trackId } : {},
      details: 'Collect this full song from your wallet. 85% goes to rights holders.' });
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
      if (order.path === 'collection/item') player.clearPurchases();
      if (order.song) {
        player.collected(order.song);
        wallet.retry();
        collection.retry();
      } else setRevision(value => value + 1);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <div data-theme={theme} data-tour={touring ? tourTab : undefined} className={'alpha mint-workspace' + (tab === 'Mint Player' ? ' on-deck' : '')}><div className="mint-atmosphere mint-grain" aria-hidden />
    <header><MintMusicLogo size={32} /><small>{context.sandbox ? 'Alpha sandbox' : 'Alpha'} · {context.fixture ? 'Demo account' : context.cohort}</small>
      <div className="mint-account"><ProfileButton collection={access.collector ? collection : null} setup={setup} onSaved={() => setProfileVersion(version => version + 1)} user={profile.data?.user} revision={revision} />
      <button onClick={() => setTab('Account')}>{wallet.data ? formatUsdMicros(wallet.data.spendingMicros) : 'Wallet'} ↗</button></div></header>
    {access.both && <div className="alpha-mode"><small>{artist ? 'Artist' : 'Collector'} view</small>
      <button onClick={switchView}>Switch to {artist ? 'collector' : 'artist'} view</button></div>}
    <nav aria-label="Main">{tabs.map(name => <button key={name} aria-current={tab === name ? 'page' : undefined}
      onClick={() => { setTab(name); setNotice(''); }}>{name}</button>)}</nav>
    {context.fixture && <p className="alpha-demo">Demo accounts · Generated audio · Test funds only</p>}
    {touring && <Walkthrough setup={() => setup.current?.()} tab={tourTab} approved={access.artist} collector={access.collector} navigate={navigateTour} dismiss={dismissTour} />}
    {notice && <p role="status" className="alpha-notice">{notice}</p>}
    {wallet.error && <button onClick={wallet.retry}>Wallet unavailable · Retry</button>}
    {collection.error && <button onClick={collection.retry}>Collection unavailable · Retry</button>}
    <main>
      {license && <License key={license} releaseId={license} checkout={checkout} close={() => setLicense(null)} />}
      {tab === 'Discover' && <Discover {...{ player, revision, artistId }} back={() => setTab('Discover')} />}
      {tab === 'Mint Player' && <PlayerSlider collection={showCollection} change={setShowCollection} />}
      {access.collector && <MintPlayer library={showCollection ? (liked ? player.likes.data?.items : collection.data?.items)?.filter(item => !item.hidden).flatMap(tracksFor) ?? [] : null}
        visible={tab === 'Mint Player'} license={setLicense} {...{ player, collect, owned }} />}
      {tab === 'Mint Player' && <section id="player-shelf" className="player-shelf">
        {showCollection ? <Library refresh={() => setRevision(value => value + 1)} owned={editions} {...{ player, checkout, revision, liked, setLiked }} items={collection.data?.items} /> :
          <ListeningHistory player={player} owned={owned} revision={revision} />}
      </section>}
      {tab === 'Market' && <Market {...{ checkout, revision }} />}
      {artist && tab === 'Artist Dashboard' && <Artist fixture={profile.data?.user.id === 'artist-lagos-alte'} pro={!context.sandbox || !!context.artistProUntil} revision={revision} plans={plans} />}
      {artist && tab === 'Artist page' && profile.data && <ArtistEditor key={profileVersion} artistId={profile.data.user.id} player={player}
        refresh={() => setRevision(value => value + 1)} />}
      {artist && tab === 'Drop music' && <SongDrop fixture={context.fixture} />}
      {artist && tab === 'Merch & physical' && <MerchDrop />}
      <HomeScreenPrompt install={install} account={tab === 'Account'} autoOpen={!license && !order} />
      {tab === 'Account' && <>
        {!tourOpen && <button onClick={() => {
          setLicense(null);
          navigateTour(artist ? 'Artist Dashboard' : 'Mint Player', artist);
          setTourOpen(true);
          window.scrollTo(0, 0);
        }}>Replay walkthrough</button>}
        <Account refresh={() => setRevision(value => value + 1)} {...{ context, reload, checkout, revision, plans }} wallet={wallet.data}>
          {picker}
          {profile.error && <button onClick={profile.retry}>Account unavailable · Retry</button>}
        </Account>
      </>}
    </main>
    {player.player}
    <dialog ref={dialog} aria-labelledby="confirm-title" onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => { player.cancelReview(); setOrder(null); }}>
      {order && <><small>{context.sandbox ? 'Alpha sandbox · No real charge' : 'Review transaction'}</small>
        <h2 id="confirm-title">{order.title}</h2><p>{order.details}</p>
        {order.cents !== 0 && <><strong>{order.path === 'collection/item' ? 'Refund ' : order.cents < 0 ? 'Add ' : 'Total '}{price(Math.abs(order.cents))}</strong>
          <p>Balance after: {formatUsdMicros(remaining.toString())}</p></>}
        {remaining < 0n && <p>Insufficient funds. Add funds in Account.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="alpha-row"><button disabled={busy} onClick={() => dialog.current?.close()}>Back</button>
          <button className="primary" disabled={!wallet.data || busy || remaining < 0n} onClick={confirm}>{busy ? 'Processing…' : 'Confirm'}</button></div></>}
    </dialog>
  </div>;
}

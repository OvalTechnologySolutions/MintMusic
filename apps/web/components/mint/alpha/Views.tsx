'use client';

import { useRef, useState } from 'react';
import { signOut } from 'next-auth/react';
import { formatUsdMicros, TERMS_VERSION, type AlphaContext, type BookingInquiryDto, type CollectionItem, type DemandMetrics,
  type EditionDetailResponse, type EpkInput, type LicenseSummary, type ListingDto, type Page, type SeriesSummary,
  type SupporterStatusResponse, type WalletDto, type WalletEarnings, type WalletTransactionDto, type VerificationSummary } from '@mintmusic/shared';
import { api, ApiFailure, price, useData, usePages, type Checkout } from './client';
import type { Player } from './Player';
import { Collection, MarketRecord, type OwnedEdition } from './Collection';
import type { FeedResponse } from '@mintmusic/shared';

type Commerce = { checkout: Checkout; revision: number };

function Status({ resource }: { resource: { error?: Error; data?: unknown; retry: () => void } }) {
  if (resource.error) return <button onClick={resource.retry}>{resource.error.message} · Retry</button>;
  return resource.data ? null : <p>Loading…</p>;
}

function Edition({ item, checkout }: { item: OwnedEdition; checkout: Checkout }) {
  const [open, setOpen] = useState(false);
  const details = useData<EditionDetailResponse>(open ? 'market/editions/' + item.id : null);
  const [cents, setCents] = useState(500);
  const listing = details.data?.activeListing;
  return <article><small>{item.first100 ? 'First 100 · ' : ''}#{item.serialNumber} / {item.supply}</small><h2>{item.title}</h2>
    <p>{item.perks.join(' · ')}</p><button onClick={() => setOpen(!open)}>Provenance & resale</button>
    {open && <><Status resource={details} />{details.data?.provenance.map(row => <p key={row.createdAt}>{new Date(row.createdAt).toLocaleDateString()} · {row.collector} · {price(row.priceCents)}</p>)}
      {listing ? <button onClick={() => checkout({ path: 'market/listings/' + listing.id, body: {}, method: 'DELETE', cents: 0,
        title: 'Cancel listing', details: item.title })}>Cancel listing</button> : details.data && <form onSubmit={event => {
          event.preventDefault();
          checkout({ path: 'market/listings', body: { editionId: item.id, priceCents: cents }, cents: 0, title: 'List for ' + price(cents),
            details: 'Your proceeds: ' + formatUsdMicros(String(cents * 8500)) + '. Artist royalty 10% · Platform fee 5%.' });
        }}><label>Resale price in USD<input required type="number" min="3" max="25" step="0.01" defaultValue="5.00" onChange={event => setCents(Math.round(event.target.valueAsNumber * 100))} /></label>
        <button>Review listing</button><p>Listing opens 24 hours after purchase.</p></form>}</>}
  </article>;
}

export function Library({ player, checkout, revision, items, liked, setLiked }: Commerce & {
  liked: boolean; setLiked: (value: boolean) => void; player: Player; items?: CollectionItem[] }) {
  const owned = usePages<OwnedEdition>('market/editions/mine', revision);
  const hooks = player.likes;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<OwnedEdition>();
  const licenses = usePages<LicenseSummary>('sync/licenses', revision);
  return <>
    <Status resource={owned} /><Status resource={hooks} />
    <Collection liked={liked} setLiked={setLiked} items={[...(hooks.data?.items ?? []), ...(items ?? []), ...(owned.data?.items ?? [])]} player={player}
      inspect={edition => { setSelected(edition); dialog.current?.showModal(); }}
      remove={hook => player.like(hook.releaseId, false)} />
    <dialog ref={dialog} aria-label="Edition details" onClose={() => setSelected(undefined)}>
      <button onClick={() => dialog.current?.close()}>Close</button>
      {selected && <Edition item={selected} checkout={order => { dialog.current?.close(); checkout(order); }} />}
    </dialog>
    <details className="collection-receipts"><summary>License receipts</summary><Status resource={licenses} />
      {licenses.data?.items.length === 0 && <p>No licenses yet.</p>}
      {licenses.data?.items.map(item => <p key={item.id}>
        <a href={'/api/sync/licenses/' + item.id + '/receipt.pdf'} download>{item.licenseCode} · PDF ↓</a></p>)}
    </details></>;
}

export function Market({ checkout, revision }: Commerce) {
  const series = useData<Page<SeriesSummary>>('market/series', revision);
  const listings = useData<Page<ListingDto>>('market/listings', revision);
  const feed = useData<FeedResponse>('alpha/feed?limit=50', revision);
  const physical = feed.data?.items.filter(post => post.body.startsWith('Physical drop · '));
  return <><h1>Collector market</h1><p>In-app collectibles and perks only. No copyright transfer.</p>
    <Status resource={series} /><div className="alpha-grid">{series.data?.items.map(row => <article key={row.id}>
      <div className="alpha-edition">
        <MarketRecord tier={row.tier} />
        <div><span className="alpha-badge">{row.tier === 'core' ? 'Core' : 'Discoverer'}</span>
          <h2>{row.title}</h2><small>{row.available} of {row.supply} left</small></div>
      </div><p>{row.perks.join(' · ')}</p>
      <button disabled={!row.available} onClick={() => checkout({ title: row.title, body: { expectedPriceCents: row.primaryPriceCents }, cents: row.primaryPriceCents,
        path: 'market/series/' + row.id + '/purchase', details: 'Next available numbered edition. 80% to artists · 20% platform.' })}>Collect · {price(row.primaryPriceCents)}</button>
    </article>)}</div><h2>Resale listings</h2><Status resource={listings} />
    {listings.data?.items.length === 0 && <p>No active listings.</p>}
    {listings.data?.items.map(row => <Resale key={row.id} row={row} checkout={checkout} />)}
    <h2>Merch & physical drops</h2><Status resource={feed} />
    {physical?.length === 0 && <p>No recent drops. Follow artists in Discover to see their merch and physical releases here.</p>}
    {physical?.map(post => <article key={post.id}>
      <small>{post.creatorName}</small><p>{post.body}</p>
      {post.mediaUrl?.startsWith('https://') && <a href={post.mediaUrl} target="_blank" rel="noopener noreferrer">Visit external shop ↗</a>}
    </article>)}</>;
}

function Resale({ row, checkout }: { row: ListingDto; checkout: Checkout }) {
  const detail = useData<EditionDetailResponse>('market/editions/' + row.editionId);
  const edition = detail.data?.edition;
  if (!edition) return <Status resource={detail} />;
  const title = 'Edition #' + edition.serialNumber + ' / ' + edition.supply;
  return <div className="alpha-offer"><div><strong>{title}</strong><p>{edition.transferCount} transfers · {edition.seriesId}</p></div>
    <button onClick={() => checkout({ title, path: 'market/listings/' + row.id + '/purchase', cents: row.priceCents, body: { expectedPriceCents: row.priceCents },
      details: '85% to seller · 10% artist royalty · 5% platform fee.' })}>Buy · {price(row.priceCents)}</button></div>;
}

export function Account({ context, reload, checkout, revision, wallet, plans }: Commerce & {
  context: AlphaContext & { fixture: boolean }; reload: () => void; wallet?: WalletDto; plans: () => void;
}) {
  const history = useData<Page<WalletTransactionDto>>('wallet/transactions', revision);
  const pass = useData<SupporterStatusResponse>('supporter/me', revision);
  const subscription = pass.data?.subscription;
  const [notice, setNotice] = useState('');
  return <><h1>Account</h1><div className="alpha-grid">
    <article><small>Wallet · USD</small><h2>{wallet && formatUsdMicros(wallet.spendingMicros)}</h2>
      {context.sandbox && <div className="alpha-row">{[500, 1000].map(amountCents => <button key={amountCents} onClick={() => checkout({
        title: 'Add test funds', path: 'wallet/top-ups', body: { amountCents }, cents: -amountCents, details: 'Simulated funds cannot be withdrawn.' })}>+ {price(amountCents)}</button>)}</div>}
      <details><summary>Wallet history</summary><Status resource={history} />
        {history.data?.items.length === 0 && <p>No transactions yet.</p>}
        {history.data?.items.map(row => <p key={row.id}>{row.kind.replaceAll('_', ' ')} · {formatUsdMicros(row.deltaMicros)}</p>)}</details>
    </article>
    <article>{context.sandbox && <div className="alpha-row"><button onClick={plans}>View plans</button>
      {context.artistProUntil && <small>Artist Pro until {new Date(context.artistProUntil).toLocaleDateString()}</small>}</div>}
    <small>Supporter pass</small><h2>$5.99 per month</h2>
    <details><summary>Pass details</summary><p>70% follows your eligible listening. Cancel before renewal.</p>
      <Status resource={pass} />{pass.data && (subscription?.status === 'active' ? <>
      <p>{subscription.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {new Date(subscription.periodEnd).toLocaleDateString()}</p>
      {pass.data.allocationPreview.map(row => <p key={row.releaseId}>{row.releaseId} · {formatUsdMicros(row.amountMicros)}</p>)}
      {!subscription.cancelAtPeriodEnd && <button onClick={() => checkout({ title: 'Stop renewal', details: 'Your current paid period stays active.', path: 'supporter/cancel', body: {}, cents: 0 })}>Cancel renewal</button>}</> :
      <button onClick={() => checkout({ title: 'Supporter pass', details: 'Renews monthly from your wallet for $5.99 until cancelled.', path: 'supporter/subscribe', body: {}, cents: 599 })}>Subscribe</button>)}
    </details></article>
    <article><small>{context.fixture ? 'Demo account' : context.cohort}</small><h2>Alpha feedback</h2>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        try { await api('alpha/feedback', { category: 'usability', message: new FormData(form).get('message'), screen: '/' }); form.reset(); setNotice('Feedback sent.'); }
        catch (error) { setNotice((error as Error).message); }
      }}><label>Your feedback<textarea name="message" required maxLength={2000} /></label><p>Includes the route and cohort. Please omit personal information.</p><button>Send feedback</button></form>
      <p role="status">{notice}</p>
      {context.sandbox && !context.fixture && context.allowedRoles.filter(role => role !== 'artist' && role !== context.activeRole).map(role => <button key={role} onClick={async () => {
        try { await api('alpha/role', { role }); reload(); } catch (error) { setNotice((error as Error).message); }
      }}>Switch to {role}</button>)}
      <button onClick={async () => {
        if (!context.fixture) return signOut();
        try { await api('alpha/demo-account', { account: 'logout' }); reload(); }
        catch (error) { setNotice((error as Error).message); }
      }}>Sign out</button>
    </article></div></>;
}

export function Artist({ fixture, revision, pro, plans }: { fixture: boolean; revision: number; pro: boolean; plans: () => void }) {
  const earnings = useData<WalletEarnings>('analytics/earnings', revision);
  const demand = useData<DemandMetrics>(pro ? 'analytics/heatmap' : null, revision);
  const epk = useData<{ epk: EpkInput }>('epks/me');
  const leads = useData<Page<BookingInquiryDto>>('bookings');
  const verification = useData<{ verification: VerificationSummary | null }>('verification/me');
  const [notice, setNotice] = useState('');
  if (earnings.error instanceof ApiFailure && earnings.error.status === 403) return <p>Artist tools require an approved creator account.</p>;
  return <><h1>Artist Dashboard</h1>{fixture && <p>Sandbox artist · Indigo Garden</p>}
    <div className="alpha-grid"><article><small>Net earnings · 30 days</small><Status resource={earnings} />
      {earnings.data && <><h2>{formatUsdMicros(earnings.data.netMicros)}</h2>{Object.entries(earnings.data.byChannel).map(([key, amount]) =>
        <p key={key}>{key.replaceAll('_', ' ')} · {formatUsdMicros(amount!)}</p>)}</>}</article>
    <article><small>Listener demand</small>{pro ? <Status resource={demand} /> : <><p>See which cities are listening with Artist Pro.</p><button onClick={plans}>View plans</button></>}
      {demand.data && <><h2>{demand.data.conversions} / {demand.data.hookStarts} hooks expanded</h2>
        {demand.data.cities.map(row => <p key={row.countryCode + row.city}>{row.city}, {row.countryCode} · {row.listeners} listeners</p>)}<p>Cities with fewer than five listeners are hidden.</p></>}</article>
    <article><small>Human verification</small><Status resource={verification} /><h2>{verification.data?.verification?.status ?? 'Not submitted'}</h2>
      {verification.data && !['approved','pending'].includes(verification.data.verification?.status ?? '') && <form onSubmit={async event => {
        event.preventDefault();
        try { await api('verification', { proofProfileUrl: new FormData(event.currentTarget).get('url'), attested: true, attestationVersion: TERMS_VERSION }); verification.retry(); }
        catch (error) { setNotice((error as Error).message); }
      }}><label>Profile URL<input type="url" name="url" required /></label><label><input type="checkbox" required /> I attest to human authorship or performance.</label><button>Submit for review</button></form>}</article>
    <article><small>Press kit</small><Status resource={epk} />{epk.data && <><h2>{epk.data.epk.slug}</h2>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const { slug, headline, pressLinks, pressPhotos, highlights, techRiderUrl } = epk.data!.epk;
        try {
          await api('epks/me', { slug, headline, pressLinks, pressPhotos, highlights, techRiderUrl,
            bio: form.get('bio') || null, techRider: form.get('rider') || null, published: form.has('published'),
            bookingEnabled: form.has('booking') }, { method: 'PUT' });
          epk.retry(); setNotice('Press kit saved.');
        } catch (error) { setNotice((error as Error).message); }
      }}>
        <label>Bio<textarea name="bio" maxLength={5000} defaultValue={epk.data.epk.bio ?? ''} /></label>
        <label>Tech rider<textarea name="rider" maxLength={5000} defaultValue={epk.data.epk.techRider ?? ''} /></label>
        <label><input type="checkbox" name="published" defaultChecked={epk.data.epk.published} /> Published</label>
        <label><input type="checkbox" name="booking" defaultChecked={epk.data.epk.bookingEnabled} /> Accept inquiries</label>
        <button>Save press kit</button>
      </form>
      {epk.data.epk.published && <a href={'/epk/' + epk.data.epk.slug}>Open public EPK ↗</a>}</>}</article>
    <article><small>Booking inquiries</small><Status resource={leads} />{leads.data?.items.length === 0 && <p>No inquiries yet.</p>}
      {leads.data?.items.map(row => <div key={row.id}><h2>{row.contactName}</h2><p>{row.email} · {row.message}</p>
        <select aria-label="Inquiry status" value={row.status} onChange={async event => {
          try { await api('bookings/' + row.id, { status: event.target.value }, { method: 'PATCH' }); leads.retry(); }
          catch (error) { setNotice((error as Error).message); }
        }}>{['new','contacted','accepted','declined','archived'].map(value => <option key={value}>{value}</option>)}</select></div>)}</article>
    </div><p role="status">{notice}</p></>;
}

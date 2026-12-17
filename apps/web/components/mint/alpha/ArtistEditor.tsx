import { SendGift } from './Gifts';
import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, replacePageOption, useData, type Collect } from './client';
import { ArtistIcon, PublicArtist, type ArtistInfo, type Drop } from './Discover';
import { thumbnail } from './Profile';
import { waitForMedia } from './ArtistTools';
import type { Player } from './Player';

type Recording = { id: string; durationMs: number | null; hookStartMs: number | null; hookStatus: string };
type Song = { id: string; title: string; mediaAsset: Recording | null };
type Release = Song & { showOnPage: boolean; tracks: Song[]; hookTrackId: string | null };
type Inventory = { releases: Release[]; posts: (Drop & { showOnPage: boolean })[] };

export function ArtistEditor({ artistId, player, refresh, collect }: { collect: Collect; artistId: string; player: Player; refresh: () => void }) {
  const profile = useData<ArtistInfo>('artist-pages/' + encodeURIComponent(artistId));
  const inventory = useData<Inventory>('artist-page');
  const [opened, setOpened] = useState<string[]>([]);
  const clip = useRef<HTMLAudioElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const [clipTitle, setClipTitle] = useState('');
  async function listen(assetId: string, title: string) {
    setClipTitle(title);
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>('alpha/media/' + assetId + '/hook');
      if (!clip.current || !modal.current) return;
      player.stop();
      clip.current.src = url;
      modal.current.showModal();
      await clip.current.play().catch(() => { /* Native controls remain available. */ });
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  const preview = useSearchParams().get('preview') === 'artist';
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage('Saving…');
    try {
      await action();
      setMessage(success);
      inventory.retry();
      refresh();
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  function change(body: object) {
    return save(() => api('artist-page', body, { method: 'PATCH' }), 'Artist page updated.');
  }
  function visibility(item: { showOnPage: boolean }, key: object) {
    return <label className="page-visible"><input type="checkbox" checked={item.showOnPage}
      onChange={() => change({ ...key, showOnPage: !item.showOnPage })} /> Show on page</label>;
  }

  return <>
    <div className="collection-heading"><h1>Artist page</h1>
      <button disabled={busy} onClick={() => replacePageOption('preview', preview ? null : 'artist')}>{preview ? 'Back to editor' : 'Collector preview'}</button>
    </div>
    {preview && <PublicArtist collect={collect} artistId={artistId} player={player} revision={0} />}
    <dialog ref={modal} aria-label="Hook preview" onClose={() => clip.current?.pause()}>
      <small>15-second hook</small><h2>{clipTitle}</h2>
      <audio controls ref={clip} style={{ maxWidth: '100%' }} />
      <div><button onClick={() => modal.current?.close()}>Close preview</button></div>
    </dialog>
    <div hidden={preview}>
      {message && <p className="page-update" role="status">{message}</p>}
      {profile.error ? <button onClick={profile.retry}>Retry profile</button> : profile.data &&
        <Identity initial={profile.data} busy={busy} publish={body => save(() => api('artist-page', body, { method: 'PUT' }), 'Public profile saved.')} />}
      <h2>Music & hooks</h2>
      <p>Choose what appears on your page. Hidden drops stay in Discover, the market and existing collections.
        Each recording shares its 15-second hook across releases.</p>
      {inventory.error ? <button onClick={inventory.retry}>Retry drops</button> : !inventory.data ? <p>Loading drops…</p> :
        <fieldset disabled={busy} className="page-inventory">
          <legend className="sr-only">Published drops</legend>
          {!inventory.data.releases.length && <p>Publish a release in Drop music to manage it here.</p>}
          {inventory.data.releases.map(release => <article key={release.id}>
            <div className="page-row"><strong>{release.title}</strong>{visibility(release, { releaseId: release.id })}</div>
            {!release.tracks.length && release.mediaAsset && <SendGift releaseId={release.id} title={release.title} />}
            <details open={opened.includes(release.id)} onToggle={event => {
              const open = event.currentTarget.open;
              setOpened(ids => open === ids.includes(release.id) ? ids : open ? [...ids, release.id] : ids.filter(id => id !== release.id));
            }}><summary>Edit hooks · {release.tracks.length || 1}</summary>
              {(release.tracks.length ? release.tracks : [release]).map(song => {
                const asset = song.mediaAsset;
                const gift = release.tracks.length && asset ? <SendGift releaseId={release.id} trackId={song.id} title={song.title} /> : null;
                if (!asset?.durationMs || asset.durationMs < 15000) return <div key={song.id}><p>{song.title} · Requires at least 15 seconds of audio.</p>{gift}</div>;
                return <form key={song.id} className="page-row" onSubmit={event => {
                  event.preventDefault();
                  const startMs = Math.round(Number(new FormData(event.currentTarget).get('start')) * 1000);
                  save(async () => {
                    await api('alpha/media/' + asset.id + '/hook', { startMs, endMs: startMs + 15000 }, { method: 'PUT' });
                    await waitForMedia(asset.id, 'hookStatus');
                  }, 'Hook saved for ' + song.title + '.');
                }}>
                  <label>{song.title} · Start in seconds
                    <input name="start" type="number" required min={0} step="0.001" max={(asset.durationMs - 15000) / 1000}
                      defaultValue={(asset.hookStartMs ?? 0) / 1000} /></label>
                  <button>Save hook</button>
                  {asset.hookStatus === 'ready' && <button type="button" onClick={() => listen(asset.id, song.title)}>Listen to hook</button>}
                  {!!release.tracks.length && (song.id === release.hookTrackId ? <small>Mint Player hook</small> :
                    <button type="button" disabled={asset.hookStatus !== 'ready'}
                      onClick={() => change({ releaseId: release.id, trackId: song.id })}>Use in Mint Player</button>)}
                  {gift}
                </form>;
              })}
            </details>
          </article>)}
          <h2>Merch & physical</h2>
          {!inventory.data.posts.length && <p>Announce a drop in Merch & physical to show it here.</p>}
          {inventory.data.posts.map(post => <article className="page-row" key={post.id}>
            <a href={post.mediaUrl} target="_blank" rel="noopener noreferrer">{post.body.replace('Physical drop · ', '')} ↗</a>
            {visibility(post, { postId: post.id })}
          </article>)}
        </fieldset>}
    </div>
  </>;
}

function Identity({ initial, busy, publish }: { initial: ArtistInfo; busy: boolean; publish: (body: object) => void }) {
  const [photo, setPhoto] = useState(initial.photo);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [links, setLinks] = useState(initial.links.length ? initial.links : ['']);
  return <article><form onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    publish({ name: form.get('name'), bio: form.get('bio'), photo, links: links.map(url => url.trim()).filter(Boolean) });
  }}><fieldset disabled={busy || processing} className="page-identity">
    <legend>Public profile</legend>
    <div className="page-row"><ArtistIcon name={initial.name} photo={photo} />
      <label>Artist photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        event.target.value = '';
        setProcessing(true);
        setError('');
        try { setPhoto(await thumbnail(file)); }
        catch (reason) { setError((reason as Error).message); }
        finally { setProcessing(false); }
      }} /></label>
      {photo && <button type="button" onClick={() => setPhoto(null)}>Remove photo</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <label>Artist name<input name="name" defaultValue={initial.name} maxLength={80} required /></label>
    <label>Bio<textarea name="bio" rows={3} maxLength={1000} defaultValue={initial.bio} /></label>
    <strong>Social & music links</strong>
    <p>Link your Instagram, TikTok, Spotify, Apple Music, SoundCloud or other profiles.</p>
    {links.map((link, index) => <div className="page-row" key={index}>
      <input aria-label={'Profile URL ' + (index + 1)} value={link} type="url" pattern="https://.+" maxLength={2048}
        placeholder="https://…" onChange={event => setLinks(links.map((url, i) => i === index ? event.target.value : url))} />
      <button type="button" onClick={() => setLinks(links.filter((_, i) => i !== index))}>Remove</button>
    </div>)}
    <div className="alpha-row">{links.length < 10 && <button type="button" onClick={() => setLinks([...links, ''])}>Add link</button>}
      <button className="primary">Save public profile</button></div>
  </fieldset></form></article>;
}

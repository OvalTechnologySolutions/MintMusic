'use client';

import { MerchFormats, MerchIcon } from './Merch';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { mediaProviders, providerKeys, validMediaLink, uploadLimits, localAudioLimit, TERMS_VERSION,
  type MediaStatusResponse, type Page, type SceneSummary, type User } from '@mintmusic/shared';
import { api, price, useData } from './client';

type Release = { id: string; title: string; published: boolean; mediaAssetId: string | null; streamPolicy: string; creatorId: string };
type Catalog = { releases: Release[] };

export function ArtistAccess({ user, refresh }: { user: User; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const approved = user.creatorStatus === 'approved';
  const pending = user.creatorStatus === 'pending';
  if (approved) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await api('alpha/apply', fields);
      refresh();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  return <article className="alpha-access">
    {!approved && <><small>Artist membership</small>
      {pending ? <><h2>Application under review</h2><p>Keep collecting while we review your profile. Once approved, you can switch views at the top of the page.</p>
        <button onClick={refresh}>Check status</button></> :
        <><h2>Release your music</h2><p>Keep your collection and wallet. Unlock the Artist Dashboard to publish songs, share merch and manage bookings.</p>
          {user.creatorStatus === 'rejected' && <p>Your previous application wasn’t approved. Update your details to reapply.</p>}
          <button className="primary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close application' : 'Join as an artist'}</button>
          {open && <form onSubmit={submit}>
            <h2>1 · Your artist profile</h2>
            <label>Artist name<input name="artistName" required maxLength={100} /></label>
            <label>Genre<input name="genre" required maxLength={80} /></label>
            <label>Short bio<textarea name="bio" required maxLength={1000} /></label>
            <h2>2 · Your music</h2>
            <label>Music or portfolio link (optional)<input type="url" name="portfolioUrl" pattern="https://.+" placeholder="https://" maxLength={500} /></label>
            <label>What do you want to release?<textarea name="whyJoin" required maxLength={1000} /></label>
            <p>We’ll review your application before granting access to the Artist Dashboard. Artist verification is a separate step for paid releases.</p>
            <button disabled={busy} className="primary">Submit for review</button>
          </form>}
        </>}
    </>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

async function waitForMedia(asset: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const status = await api<MediaStatusResponse>('alpha/media/' + asset + '/status');
    if (status.processingStatus === 'ready') return;
    if (status.processingStatus === 'failed') throw new Error('Processing failed. Check the recording and try again.');
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Processing timed out. Check your media worker before retrying.');
}

async function prepareTrack(file: File, startMs: number, fixture: boolean) {
  const mimeType = /\.wav$/i.test(file.name) ? 'audio/wav' : 'audio/mpeg';
  if (fixture) {
    const query = '?startMs=' + startMs;
    const response = await fetch('/api/alpha/media/local-audio' + query, {
      method: 'PUT', body: file, headers: { 'Content-Type': mimeType },
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message ?? 'Audio upload failed.');
    return result.mediaAssetId as string;
  }
  const intent = await api<{ uploadUrl: string; mediaAssetId: string }>('alpha/media', {
    filename: file.name, mimeType, byteSize: file.size,
  });
  const upload = await fetch(intent.uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': mimeType } });
  if (!upload.ok) throw new Error('Upload failed. Try again.');
  const asset = intent.mediaAssetId;
  await api('alpha/media/' + asset + '/complete', {});
  await waitForMedia(asset);
  await api('alpha/media/' + asset + '/preview', { startMs }, { method: 'PUT' });
  return asset;
}

function MediaInput({ kind }: { kind: keyof typeof uploadLimits }) {
  const [preview, setPreview] = useState('');
  const cover = kind === 'cover';
  const limit = uploadLimits[kind] / 1024 / 1024;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  return <>
    <label>{cover ? 'Cover art · JPEG, PNG or WebP' : 'Music video · MP4'} (up to {limit} MB)
      <input name={kind} type="file" accept={cover ? 'image/jpeg,image/png,image/webp' : 'video/mp4'}
        onChange={event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          const tooLarge = file && file.size > uploadLimits[kind];
          input.setCustomValidity(tooLarge ? 'Choose a file up to ' + limit + ' MB.' : '');
          if (tooLarge) input.reportValidity();
          setPreview(file && !tooLarge ? URL.createObjectURL(file) : '');
        }} />
    </label>
    {preview && (cover
      ? <Image className="drop-cover" alt="Cover preview" src={preview} width={200} height={200} unoptimized />
      : <video className="drop-preview" aria-label="Video preview" src={preview} controls playsInline preload="metadata" />)}
  </>;
}

async function uploadAttachment(path: string, kind: keyof typeof uploadLimits, file: File, fixture: boolean) {
  if (!fixture && file.size > 4 * 1024 * 1024) {
    const target = path + '/assets/' + kind;
    const { uploadId, uploadUrl } = await api<{ uploadId: string; uploadUrl: string }>(target + '/intent',
      { byteSize: file.size, mimeType: file.type });
    const upload = await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
    if (!upload.ok) throw new Error('Upload failed. Check your file and try again.');
    await api(target + '/complete', { uploadId });
    return;
  }
  const response = await fetch('/api/' + path + '/assets/' + kind, {
    method: 'PUT', body: file, headers: { 'Content-Type': file.type },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message ?? 'Upload failed. Check your file and try again.');
  }
}

type DraftTrack = { id: string; title: string; file?: File };
const formats = { single: 'Single', ep: 'EP', album: 'Album' } as const;

export function SongDrop({ fixture }: { fixture: boolean }) {
  const verification = useData<{ verification: { status: string } | null }>('verification/me');
  const [draft, setDraft] = useState(0);
  const [format, setFormat] = useState<keyof typeof formats>('single');
  const [tracks, setTracks] = useState<DraftTrack[]>([]);
  const [featured, setFeatured] = useState('');
  const prepared = useRef(new WeakMap<File, { startMs: number; asset: string }>());
  const multiple = format !== 'single';
  const lead = tracks.find(track => track.id === featured) ?? tracks[0];
  const scenes = useData<Page<SceneSummary>>('scenes?limit=50');
  const catalog = useData<Catalog>(fixture ? 'alpha/releases/mine' : null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  function addTracks(next: DraftTrack[]) {
    if (tracks.length + next.length > (multiple ? 100 : 1)) {
      setNotice(multiple ? 'Choose up to 100 tracks.' : 'Remove the current recording to replace it.');
      return;
    }
    if (next.some(track => track.file && (!/\.(mp3|wav)$/i.test(track.file.name) || !track.file.size ||
        (fixture && track.file.size > localAudioLimit)))) {
      setNotice(fixture ? 'Choose MP3 or WAV files up to 200 MB each.' : 'Choose MP3 or WAV files.');
      return;
    }
    if (!tracks.length && next.length) setFeatured(next[0].id);
    setTracks([...tracks, ...next]);
    setNotice('');
  }
  function move(index: number, direction: number) {
    const updated = [...tracks];
    const [track] = updated.splice(index, 1);
    updated.splice(index + direction, 0, track);
    setTracks(updated);
  }
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setNotice('Preparing your recording…');
    try {
      const links: Partial<Record<typeof providerKeys[number], string>> = {};
      for (const key of providerKeys) {
        const value = String(data.get(key) ?? '').trim();
        if (!value) continue;
        if (!validMediaLink(key, value)) throw new Error('Enter a valid HTTPS link for ' + mediaProviders[key].label + '.');
        links[key] = value;
      }
      if (!lead || (multiple && tracks.length < 2)) throw new Error(multiple ? 'Add at least two tracks.' : 'Choose a recording.');
      if (multiple && tracks.some(track => !track.title.trim())) throw new Error('Name each track before publishing.');
      const recordings = [];
      for (const [index, track] of tracks.entries()) {
        let mediaAssetId = track.id;
        if (track.file) {
          const startMs = Math.round(Number(data.get('start-' + track.id)) * 1000);
          const ready = prepared.current.get(track.file);
          if (ready && ready.startMs === startMs) mediaAssetId = ready.asset;
          else {
            setNotice('Processing track ' + (index + 1) + ' of ' + tracks.length + ' · ' + track.file.name);
            try {
              mediaAssetId = await prepareTrack(track.file, startMs, fixture);
              prepared.current.set(track.file, { asset: mediaAssetId, startMs });
            } catch (reason) { throw new Error(track.file.name + ' · ' + (reason as Error).message); }
          }
        }
        recordings.push({ mediaAssetId, trackNumber: index + 1, title: track.title.trim() });
      }
      const { release } = await api<{ release: Release }>('alpha/releases', {
        title: data.get('title'), type: format, sceneSlug: data.get('scene'),
        ...(multiple ? { tracks: recordings, featuredTrackNumber: tracks.indexOf(lead) + 1 } : { mediaAssetId: recordings[0].mediaAssetId }),
        ...links,
        genreTags: scenes.data?.items.filter(scene => scene.slug === data.get('scene')).map(scene => scene.genre),
        priceCents: Number(data.get('price') ?? 0), streamPolicy: 'public_full',
      });
      const path = 'alpha/releases/' + release.id;
      for (const kind of ['cover', 'video'] as const) {
        const file = data.get(kind);
        if (file instanceof File && file.size) {
          setNotice(kind === 'cover' ? 'Uploading cover art…' : 'Uploading video…');
          await uploadAttachment(path, kind, file, fixture);
        }
      }
      setNotice('Publishing to Discover…');
      await api(path + '/rights', { attested: true, termsVersion: TERMS_VERSION,
        splits: [{ beneficiaryId: release.creatorId, shareBps: 10000 }] }, { method: 'PUT' });
      await api(path + '/publish', {}, { method: 'PATCH' });
      setDraft(previous => previous + 1);
      setTracks([]);
      setFeatured('');
      setNotice(release.title + ' is live in Discover.');
    } catch (reason) { setNotice((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <><h1>Drop music</h1><article>
    <form onSubmit={publish} key={draft}><fieldset disabled={busy}>
      <div className="collection-layout" role="group" aria-label="Release type">
        {(['single', 'ep', 'album'] as const).map(value =>
          <button key={value} type="button" aria-pressed={format === value} disabled={value === 'single' && tracks.length > 1}
            onClick={() => { setFormat(value); setNotice(''); }}>{formats[value]}</button>)}
      </div>
      <label>{multiple ? formats[format] : 'Song'} title<input name="title" required maxLength={160} /></label>
      {verification.data?.verification?.status === 'approved' ? <label>Collect full release
        <select name="price" defaultValue="25"><option value="25">$0.25</option><option value="0">Free</option></select>
      </label> : <p>Free to collect. Artist verification unlocks paid releases.</p>}
      <MediaInput kind="cover" />
      <label>Scene<select name="scene" required><option value="">Choose a scene</option>
        {scenes.data?.items.map(scene => <option key={scene.slug} value={scene.slug}>{scene.name}</option>)}</select></label>
      <h2>{multiple ? 'Tracklist' : 'Recording'}</h2>
      {multiple && <p>Select multiple MP3 or WAV files or add them individually. Choose which song plays first in Fresh Finds.</p>}
      {(multiple || !tracks.length) && <>
        <label>{multiple ? 'Add tracks' : 'Upload MP3 or WAV'}
          <input type="file" multiple={multiple} accept=".wav,.mp3" onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            addTracks(files.map(file => ({ id: crypto.randomUUID(), file, title: file.name.replace(/\.[^.]+$/, '').slice(0, 160) })));
            event.currentTarget.value = '';
          }} />
        </label>
        {fixture && <label>Or use a demo recording<select value="" onChange={event => {
          const row = catalog.data?.releases.find(entry => entry.id === event.target.value);
          if (row?.mediaAssetId) addTracks([{ id: row.mediaAssetId, title: row.title.split(' — ').pop()! }]);
        }}><option value="">Choose a recording</option>
          {catalog.data?.releases.filter(row => row.published && row.mediaAssetId && row.streamPolicy === 'public_full' &&
            !tracks.some(track => track.id === row.mediaAssetId))
            .map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </select></label>}
      </>}
      {tracks.map((track, index) => <div className="drop-track" key={track.id}>
        <small>{index + 1} · {track.file?.name ?? track.title}</small>
        {track.file && <label>20-second preview starts at (seconds)
          <input name={'start-' + track.id} type="number" required min="0" step="0.001" defaultValue="0" /></label>}
        {multiple && <label>Track title<input required maxLength={160} value={track.title} onChange={event => {
          setTracks(tracks.map(row => row === track ? { ...row, title: event.target.value } : row));
        }} /></label>}
        <div className="alpha-row">
          {multiple && <>
            <label><input type="radio" checked={track === lead} name="featured" onChange={() => setFeatured(track.id)} /> Feature first</label>
            <button type="button" aria-label={'Move track ' + (index + 1) + ' up'} disabled={!index} onClick={() => move(index, -1)}>↑</button>
            <button type="button" aria-label={'Move track ' + (index + 1) + ' down'} disabled={index === tracks.length - 1} onClick={() => move(index, 1)}>↓</button>
          </>}
          <button type="button" onClick={() => {
            const remaining = tracks.filter(row => row !== track);
            if (track === lead) setFeatured(remaining[0]?.id ?? '');
            setTracks(remaining);
          }}>Remove</button>
        </div>
      </div>)}
      <fieldset className="drop-links">
        <legend>Video & streaming links (optional)</legend>
        <MediaInput kind="video" />
        {providerKeys.map(key => <label key={key}>{mediaProviders[key].label}
          <input name={key} type="url" maxLength={2048} placeholder={'https://' + mediaProviders[key].hosts[0] + '/…'} />
        </label>)}
      </fieldset>
      <label><input type="checkbox" required /> I control 100% of the rights and authorize full playback under {TERMS_VERSION}.</label>
      <button className="primary">Publish {formats[format]} to Discover</button>
    </fieldset></form>
    <p role="status">{notice || scenes.error?.message || catalog.error?.message}</p>
  </article></>;
}

export function MerchDrop() {
  const catalog = useData<Catalog>('alpha/releases/mine');
  const history = useData<{ posts: { id: string; body: string }[] }>('alpha/posts/mine');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function announce(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const release = catalog.data?.releases.find(row => row.id === data.get('release'));
    if (!release) return;
    const cents = Math.round(Number(data.get('price')) * 100);
    const body = ['Physical drop', release.title, data.get('format'), data.get('item'), price(cents)].join(' · ');
    setBusy(true);
    try {
      await api('alpha/posts', { type: 'announcement', body, releaseId: release.id, mediaUrl: data.get('shop') });
      setNotice('Drop announced to your followers.');
      form.reset();
      history.retry();
    } catch (reason) { setNotice((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <><h1>Merch & physical</h1><article><small>Release drop</small>
    <p>Announce a drop to your followers. Your external shop handles checkout and shipping.</p>
    <form onSubmit={announce}>
      <label>Release<select name="release" required><option value="">Choose a published release</option>
        {catalog.data?.releases.filter(row => row.published).map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
      <MerchFormats />
      <label>Item name<input required name="item" maxLength={120} placeholder="First pressing · Midnight blue" /></label>
      <label>Price (USD)<input name="price" required type="number" min="0.01" max="99999.99" step="0.01" placeholder="25.00" /></label>
      <label>Shop link<input required name="shop" type="url" pattern="https://.+" placeholder="https://" maxLength={500} /></label>
      <button className="primary" disabled={busy}>Announce drop</button>
    </form><p role="status">{notice || catalog.error?.message}</p>
    {history.data?.posts.filter(row => row.body.startsWith('Physical drop · ')).map(row => <p className="page-row" key={row.id}><MerchIcon body={row.body} />{row.body}</p>)}
  </article></>;
}

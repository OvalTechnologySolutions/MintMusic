import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import Image from 'next/image';
import type { SceneSummary, SupporterStatusResponse, User } from '@mintmusic/shared';
import { api, useData, usePages } from './client';
import type { OwnedEdition } from './Collection';
import { genreName, type CatalogRelease } from './catalog';

type Profile = { bio: string; photo: string | null; links: string[]; genres: string[]; artists: string[] };
const empty: Profile = { bio: '', photo: null, genres: [], artists: [], links: [] };

export async function thumbnail(file: File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10485760) {
    throw new Error('Choose a JPEG, PNG or WebP up to 10 MB.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 384;
    const size = Math.min(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo preview unavailable.');
    context.drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 384, 384);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally { bitmap.close(); }
}

function Portrait({ photo }: { photo?: string | null }) {
  return photo ? <Image unoptimized width={96} height={96} src={photo} alt="" /> :
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>
    </svg>;
}

export function ProfileButton({ user, revision, setup, onSaved }: { setup: Ref<() => void>; onSaved: () => void; user?: User; revision: number }) {
  const resource = useData<{ profile: Profile | null }>('alpha/listener');
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  function show(edit: boolean) {
    setEditing(edit);
    setOpen(true);
    dialog.current?.showModal();
  }
  useImperativeHandle(setup, () => () => show(true), []);
  return <>
    <button className="mint-avatar" aria-label="My profile" aria-haspopup="dialog"
      onClick={() => show(false)}>
      <Portrait photo={resource.data?.profile?.photo} />
    </button>
    <dialog className="mint-profile" ref={dialog} aria-label="My profile" onClose={() => setOpen(false)}>
      <div className="collection-heading"><h2>My profile</h2><button aria-label="Close profile" onClick={() => dialog.current?.close()}>✕</button></div>
      {open && (resource.error ? <button onClick={resource.retry}>Retry profile</button> : !resource.data ? <p>Loading profile…</p> :
        <ProfileContent startEditing={editing} initial={resource.data.profile ?? empty} name={user?.id === 'alpha-buyer' ? 'Demo collector' : user?.id === 'artist-lagos-alte' ? 'Indigo Garden' : user?.name ?? ''} revision={revision} saved={() => { setEditing(false); resource.retry(); onSaved(); }} />)}
    </dialog>
  </>;
}

function ProfileContent({ initial, name, revision, saved, startEditing }: { startEditing: boolean; initial: Profile; name: string; revision: number; saved: () => void }) {
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editions = usePages<OwnedEdition>('market/editions/mine', revision);
  const pass = useData<SupporterStatusResponse>('supporter/me', revision);
  const scenes = usePages<SceneSummary>('scenes', 0);
  const catalog = usePages<CatalogRelease>('discover', revision);
  const genres = [...new Set([...draft.genres, ...(scenes.data?.items.map(scene => scene.genre) ?? []),
    ...(catalog.data?.items.flatMap(row => row.genres) ?? [])])].sort();
  const artists = [...new Set(catalog.data?.items.map(item => item.artist))].sort();
  const badges = [...new Set(editions.data?.items.flatMap(item => [item.title + ' #' + item.serialNumber, ...(item.first100 ? ['First 100'] : [])]))];
  if (pass.data?.subscription?.status === 'active') badges.push('Mint Collector');
  const photo = <div className="mint-portrait"><Portrait photo={draft.photo} /></div>;
  if (!editing) return <>
    <div className="alpha-row">{photo}<h2>{name}</h2></div>
    {draft.bio && <p className="mint-bio">{draft.bio}</p>}
    <div className="alpha-row">{draft.genres.map(value => <span className="alpha-badge" key={value}>{genreName(value)}</span>)}</div>
    {draft.links.map(url => <p key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>)}
    <small>Badges</small>
    <div className="alpha-row">{badges.map(value => <span key={value} className="alpha-badge">✦ {value}</span>)}
      {editions.error || pass.error ? <button onClick={() => { editions.retry(); pass.retry(); }}>Retry badges</button> :
        (!editions.data || !pass.data) ? <p>Loading badges…</p> : !badges.length && <p>Collect an edition or join Mint Collector to earn a badge.</p>}</div>
    <small>Favorite five</small>
    {draft.artists.length ? draft.artists.map((artist, index) => <p key={artist}>{index + 1}. {artist}</p>) : <p>Choose up to five artists to feature here.</p>}
    <button className="primary" onClick={() => setEditing(true)}>Edit profile</button>
  </>;
  return <form onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const list = (key: string) => [...new Set(fields.getAll(key).map(value => String(value).trim()).filter(Boolean))];
    setBusy(true);
    try {
      await api('alpha/listener', { photo: draft.photo, genres: draft.genres, bio: fields.get('bio'), artists: list('artist'), links: list('link') }, { method: 'PUT' });
      saved();
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  }}>
    {photo}
    <label>Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      setBusy(true);
      setError('');
      try { const photo = await thumbnail(file); setDraft(previous => ({ ...previous, photo })); }
      catch (reason) { setError((reason as Error).message); }
      finally { setBusy(false); }
    }} /></label>
    {draft.photo && <button type="button" disabled={busy} onClick={() => setDraft({ ...draft, photo: null })}>Remove photo</button>}
    <label>Bio<textarea name="bio" rows={3} maxLength={500} defaultValue={draft.bio} /></label>
    <small>Favorite genres</small>
    <div className="alpha-row">{genres.map(value => {
      const selected = draft.genres.includes(value);
      return <button key={value} type="button" aria-pressed={selected} onClick={() => setDraft({ ...draft,
        genres: selected ? draft.genres.filter(item => item !== value) : [...draft.genres, value] })}>{genreName(value)}</button>;
    })}</div>
    {(catalog.error || scenes.error) && <button type="button" onClick={() => { catalog.retry(); scenes.retry(); }}>Retry suggestions</button>}
    <small>Favorite five</small>
    <datalist id="mint-artists">{artists.map(name => <option key={name} value={name} />)}</datalist>
    {Array.from({ length: 5 }, (_, i) => <input key={i} list="mint-artists" name="artist" maxLength={100}
      aria-label={'Favorite artist ' + (i + 1)} placeholder={'Artist ' + (i + 1)} defaultValue={draft.artists[i]} />)}
    <small>Social links</small>
    {Array.from({ length: 5 }, (_, i) => <input key={i} type="url" name="link" placeholder="https://" maxLength={512}
      aria-label={'Social link ' + (i + 1)} pattern="https://.+" defaultValue={draft.links[i]} />)}
    {error && <p role="alert">{error}</p>}
    <div className="alpha-row"><button disabled={busy} className="primary">Save profile</button>
      <button type="button" disabled={busy} onClick={() => { setEditing(false); setDraft(initial); setError(''); }}>Cancel</button></div>
  </form>;
}

import { useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import Image from 'next/image';
import type { CollectionItem, SupporterStatusResponse, User } from '@mintmusic/shared';
import { api, songKey, useData, usePages } from './client';
import { tracksFor, type OwnedEdition } from './Collection';
import { genreOptions, genreName, type CatalogRelease } from './catalog';

type Profile = {
  username: string | null; city: string; bio: string; photo: string | null;
  links: string[]; genres: string[]; favoriteSongs: string[];
};
type Library = { data?: { items: CollectionItem[] }; error?: Error; retry: () => void } | null;
const empty: Profile = { username: null, city: '', bio: '', photo: null, genres: [], favoriteSongs: [], links: [] };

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

function FavoriteFive({ collection, songs, selected, onChange }: {
  collection: NonNullable<Library>; songs: Map<string, string>; selected: string[]; onChange?: (keys: string[]) => void;
}) {
  const heading = <small>Favorite five</small>;
  if (collection.error) return <>{heading}<button type="button" onClick={collection.retry}>Retry collection</button></>;
  if (!collection.data) return <>{heading}<p>Loading collection…</p></>;
  if (!songs.size) return <>{heading}<p>Collect a song to feature it here.</p></>;
  return <>
    {heading}
    {!onChange && !selected.length && <p>Choose up to five songs from your collection.</p>}
    {selected.map((key, index) => <div className="profile-song" key={key}>
      <span>{index + 1}.</span><span>{songs.get(key)}</span>
      {onChange && <>
        {index > 0 && <button type="button" aria-label={'Move ' + songs.get(key) + ' up'} onClick={() => {
          const next = [...selected];
          [next[index - 1], next[index]] = [key, next[index - 1]];
          onChange(next);
        }}>↑</button>}
        <button type="button" aria-label={'Remove ' + songs.get(key) + ' from favorites'}
          onClick={() => onChange(selected.filter(value => value !== key))}>✕</button>
      </>}
    </div>)}
    {onChange && selected.length < Math.min(5, songs.size) &&
      <select aria-label="Add a favorite song" value="" onChange={event => onChange([...selected, event.target.value])}>
        <option value="" disabled>Choose a song from your collection</option>
        {[...songs].filter(([key]) => !selected.includes(key)).map(([key, label]) =>
          <option key={key} value={key}>{label}</option>)}
      </select>}
  </>;
}

export function ProfileButton({ user, revision, setup, onSaved, collection }: { collection: Library; setup: Ref<() => void>; onSaved: () => void; user?: User; revision: number }) {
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
        <ProfileContent collection={collection} startEditing={editing} initial={{ ...empty, ...resource.data.profile }} name={user?.id === 'alpha-buyer' ? 'Demo collector' : user?.id === 'artist-lagos-alte' ? 'Indigo Garden' : user?.name ?? ''} revision={revision} saved={() => { setEditing(false); resource.retry(); onSaved(); }} />)}
    </dialog>
  </>;
}

function ProfileContent({ initial, name, revision, saved, startEditing, collection }: { collection: Library; startEditing: boolean; initial: Profile; name: string; revision: number; saved: () => void }) {
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState(initial);
  const fileInput = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editions = usePages<OwnedEdition>('market/editions/mine', revision);
  const pass = useData<SupporterStatusResponse>('supporter/me', revision);
  const catalog = usePages<CatalogRelease>('discover', revision);
  const genres = genreOptions([...draft.genres, ...(catalog.data?.items.flatMap(row =>
    row.tracks.flatMap(track => track.genres?.length ? track.genres : row.genres)) ?? [])]);
  const items = collection?.data?.items;
  const songs = useMemo(() => new Map(items?.filter(item => !item.hidden).flatMap(tracksFor).map(track => {
    const title = track.title.replace(track.artist + ' — ', '');
    return [songKey(track), track.artist ? title + ' · ' + track.artist : title];
  })), [items]);
  const selectedSongs = draft.favoriteSongs.filter(key => songs.has(key));
  const favorites = collection && <FavoriteFive collection={collection} songs={songs} selected={selectedSongs}
    onChange={editing ? favoriteSongs => setDraft({ ...draft, favoriteSongs }) : undefined} />;
  const badges = [...new Set(editions.data?.items.filter(item => !item.hidden).flatMap(item => [item.title + ' #' + item.serialNumber, ...(item.first100 ? ['First 100'] : [])]))];
  if (pass.data?.subscription?.status === 'active') badges.push('Mint Collector');
  const photo = <div className="mint-portrait"><Portrait photo={draft.photo} /></div>;
  if (!editing) return <>
    <div className="alpha-row">{photo}<div className="profile-identity">
      <h2>{draft.username ? '@' + draft.username : name}</h2>
      {draft.city && <p>{draft.city}</p>}
    </div></div>
    {draft.bio && <p className="mint-bio">{draft.bio}</p>}
    <div className="alpha-row">{draft.genres.map(value => <span className="alpha-badge" key={value}>{genreName(value)}</span>)}</div>
    {draft.links.map(url => <p key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>)}
    <small>Badges</small>
    <div className="alpha-row">{badges.map(value => <span key={value} className="alpha-badge">✦ {value}</span>)}
      {editions.error || pass.error ? <button onClick={() => { editions.retry(); pass.retry(); }}>Retry badges</button> :
        (!editions.data || !pass.data) ? <p>Loading badges…</p> : !badges.length && <p>Collect an edition or join Mint Collector to earn a badge.</p>}</div>
    {favorites}
    <button className="primary" onClick={() => setEditing(true)}>Edit profile</button>
  </>;
  return <form onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const links = [...new Set(fields.getAll('link').map(value => String(value).trim()).filter(Boolean))];
    setBusy(true);
    try {
      await api('alpha/listener', {
        username: String(fields.get('username')).trim() || null, city: fields.get('city'),
        photo: draft.photo, genres: draft.genres, bio: fields.get('bio'), links,
        favoriteSongs: collection?.data ? selectedSongs : undefined,
      }, { method: 'PUT' });
      saved();
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  }}>
    <div className="alpha-row">
      {photo}
      <div className="profile-photo-controls">
        <strong>Profile photo</strong>
        <input ref={fileInput} type="file" aria-label="Profile photo" accept="image/jpeg,image/png,image/webp" disabled={busy}
          onChange={async event => {
            const file = event.target.files?.[0];
            if (!file) return;
            event.target.value = '';
            setBusy(true);
            setPhotoError('');
            try {
              const photo = await thumbnail(file);
              setDraft(previous => ({ ...previous, photo }));
              setFilename(file.name);
            } catch (reason) { setPhotoError((reason as Error).message); }
            finally { setBusy(false); }
          }} />
        <div className="alpha-row">
          <button className="primary" type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
            {filename ? 'Change file' : 'Choose file'}
          </button>
          {draft.photo && <button type="button" disabled={busy} onClick={() => {
            setDraft({ ...draft, photo: null });
            setFilename('');
            setPhotoError('');
          }}>Remove photo</button>}
        </div>
        <span role="status">{filename || 'JPEG, PNG or WebP up to 10 MB'}</span>
        {photoError && <p role="alert">{photoError}</p>}
      </div>
    </div>
    <label>Username
      <input name="username" autoCapitalize="none" spellCheck={false} maxLength={30} pattern="[A-Za-z0-9_]{3,30}"
        title="Use 3–30 letters, numbers or underscores" defaultValue={draft.username ?? ''} aria-describedby="username-hint" />
      <span id="username-hint">3–30 letters, numbers or underscores. Saved in lowercase.</span>
    </label>
    <label>City<input name="city" autoComplete="address-level2" maxLength={100} defaultValue={draft.city} /></label>
    <label>Bio<textarea name="bio" rows={3} maxLength={500} defaultValue={draft.bio} /></label>
    {favorites}
    <small>Favorite genres</small>
    <div className="alpha-row">{genres.map(value => {
      const selected = draft.genres.includes(value);
      return <button key={value} type="button" aria-pressed={selected} onClick={() => setDraft({ ...draft,
        genres: selected ? draft.genres.filter(item => item !== value) : [...draft.genres, value] })}>{genreName(value)}</button>;
    })}</div>
    {catalog.error && <button type="button" onClick={catalog.retry}>Retry suggestions</button>}
    <small>Social links</small>
    {Array.from({ length: 5 }, (_, i) => <input key={i} type="url" name="link" placeholder="https://" maxLength={512}
      aria-label={'Social link ' + (i + 1)} pattern="https://.+" defaultValue={draft.links[i]} />)}
    {error && <p role="alert">{error}</p>}
    <div className="alpha-row"><button disabled={busy} className="primary">Save profile</button>
      <button type="button" disabled={busy} onClick={() => { setEditing(false); setDraft(initial); setFilename(''); setPhotoError(''); setError(''); }}>Cancel</button></div>
  </form>;
}

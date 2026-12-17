import { useRef, useState } from 'react';
import { api, useData } from './client';

const path = 'users/me/deletion-request';
const phrase = 'delete account';

export function DeleteAccount() {
  const dialog = useRef<HTMLDialogElement>(null);
  const status = useData<{ request: { status: string } | null }>(path);
  const [confirmation, setConfirmation] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const confirmed = understood && confirmation === phrase;

  async function update(cancel: boolean) {
    if (busy || (!cancel && !confirmed)) return;
    setBusy(true);
    setError('');
    try {
      if (cancel) {
        const result = await api<{ cancelled: boolean }>(path, undefined, { method: 'DELETE' });
        setMessage(result.cancelled ? 'Deletion request canceled.' : 'No pending request found.');
      } else {
        await api(path, { confirmation, understood });
        dialog.current?.close();
        setMessage('Deletion request received.');
      }
      status.retry();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="account-deletion" aria-label="Account deletion">
    {message && <p role="status">{message}</p>}
    {status.error ? <button onClick={status.retry}>Retry loading deletion status</button> :
      status.data?.request ? <>
        <p>Account deletion is {status.data.request.status}.</p>
        {status.data.request.status === 'pending' &&
          <button disabled={busy} onClick={() => update(true)}>Cancel deletion request</button>}
        {error && <p role="alert">{error}</p>}
      </> : <button className="delete-account" disabled={!status.data || busy} onClick={() => {
        setConfirmation('');
        setUnderstood(false);
        setMessage('');
        setError('');
        dialog.current?.showModal();
      }}>Delete account</button>}
    <dialog ref={dialog} aria-labelledby="delete-title" aria-describedby="delete-description"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={event => { event.preventDefault(); void update(false); }}>
        <h2 id="delete-title">Delete your account?</h2>
        <p id="delete-description">We’ll review your request before deleting your MintMusic account.
          Once deleted, you’ll permanently lose access to your collection, profile, listening history and artist tools.</p>
        <p>You can cancel while the request is pending. We may keep transaction and licensing records as required by law.</p>
        <label><input type="checkbox" required checked={understood} disabled={busy}
          onChange={event => setUnderstood(event.target.checked)} /> I understand that deletion is permanent.</label>
        <label>Type <strong>delete account</strong> to confirm
          <input required autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy}
            value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="alpha-row">
          <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Keep account</button>
          <button type="submit" className="delete-account" disabled={busy || !confirmed}>{busy ? 'Sending…' : 'Request deletion'}</button>
        </div>
      </form>
    </dialog>
  </section>;
}

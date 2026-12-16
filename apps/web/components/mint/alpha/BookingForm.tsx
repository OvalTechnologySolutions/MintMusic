'use client';

import { useState } from 'react';
import { api } from './client';

export function BookingForm({ slug }: { slug: string }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  return <article><h2>Booking inquiry</h2><form onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    try {
      await api('epks/' + slug + '/inquiries', Object.fromEntries(new FormData(form)));
      form.reset();
      setStatus('Inquiry sent to the artist.');
    } catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); }
  }}>
    <label>Name<input name="contactName" autoComplete="name" maxLength={120} required /></label>
    <label>Email<input name="email" type="email" autoComplete="email" required /></label>
    <label>Event details<textarea name="message" maxLength={3000} required /></label>
    <button disabled={busy} className="primary">Send inquiry</button><p role="status">{status}</p>
  </form></article>;
}

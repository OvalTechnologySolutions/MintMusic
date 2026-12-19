'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InstallSteps } from './InstallSteps';
import type { useWebInstall } from './useWebInstall';
import styles from './HomeScreenPrompt.module.css';

const seenKey = 'mintmusic:home-screen-guide';
let dismissedThisVisit = false;

export function HomeScreenPrompt({ install, account = false, autoOpen = true }: {
  install: ReturnType<typeof useWebInstall>; account?: boolean; autoOpen?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const { platform, installed } = install;
  const mobile = !installed && (platform === 'ios' || platform === 'android');

  useEffect(() => {
    if (!mobile || !autoOpen || dismissedThisVisit) return;
    try { if (localStorage.getItem(seenKey)) return; } catch { /* Storage may be disabled. */ }
    const sheet = dialog.current;
    if (!sheet?.showModal || document.querySelector('dialog[open]')) return;
    sheet.showModal();
  }, [autoOpen, mobile]);

  if (!mobile) return null;
  const ios = platform === 'ios';
  const nativePrompt = !ios && install.install;
  function remember() {
    dismissedThisVisit = true;
    try { localStorage.setItem(seenKey, 'seen'); } catch { /* Still suppressed for this visit. */ }
  }
  async function confirm() {
    if (!nativePrompt) return dialog.current?.close();
    setBusy(true);
    try {
      const outcome = await nativePrompt();
      if (outcome === 'accepted') remember();
      dialog.current?.close();
    } catch {
      // The one-shot browser prompt was consumed. The manual steps are now visible.
    } finally { setBusy(false); }
  }

  return <>
    {account && <button type="button" className={styles.reopen} aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal?.()}>Add to Home Screen</button>}
    {createPortal(<dialog ref={dialog} className={styles.sheet} aria-labelledby="install-title" aria-describedby="install-detail"
      onClose={remember}>
      <button type="button" aria-label="Close installation guide" className={styles.close}
        onClick={() => dialog.current?.close()}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="m4 4 10 10M14 4 4 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      <Image src="/icons/icon-192.png?v=leaf" width={74} height={74} alt="" className={styles.icon} unoptimized />
      <h2 id="install-title">Add to Home Screen</h2>
      <p id="install-detail">Add mintmusic for one-tap access to your music.</p>
      {!nativePrompt && !busy && <InstallSteps ios={ios} className={styles.steps} />}
      <button type="button" className={styles.confirm} onClick={confirm} disabled={busy}>
        {busy ? 'Opening installer…' : nativePrompt ? 'Install mintmusic' : 'Got it'}
      </button>
      {nativePrompt && <button type="button" className={styles.later} onClick={() => dialog.current?.close()}>Not now</button>}
    </dialog>, document.body)}
  </>;
}

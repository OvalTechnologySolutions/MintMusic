'use client';

import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function devicePlatform(userAgent: string, touchPoints: number) {
  // iPadOS can request the desktop version of a site.
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) return 'ios';
  if (/Android/i.test(userAgent)) return 'android';
  return 'desktop';
}

function runningAsApp() {
  return Capacitor.isNativePlatform() || (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches;
}

export function useWebInstall(mobileOnly = false) {
  const [platform, setPlatform] = useState<ReturnType<typeof devicePlatform>>();
  const [installed, setInstalled] = useState(false);
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const device = devicePlatform(navigator.userAgent, navigator.maxTouchPoints);
    if (mobileOnly && device === 'desktop') return;
    const frame = window.requestAnimationFrame(() => {
      setPlatform(device);
      if (runningAsApp()) setInstalled(true);
    });
    function capture(event: Event) {
      if (device === 'ios' || runningAsApp()) return;
      event.preventDefault();
      setPrompt(event as BeforeInstallPromptEvent);
    }
    function complete() {
      setInstalled(true);
      setPrompt(null);
    }
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', complete);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', complete);
    };
  }, [mobileOnly]);

  async function install() {
    if (!prompt) return;
    setPrompt(null);
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === 'accepted') setInstalled(true);
    return outcome;
  }

  return { platform, installed, install: prompt ? install : null };
}

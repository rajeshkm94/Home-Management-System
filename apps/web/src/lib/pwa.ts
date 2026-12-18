import { useEffect, useState } from 'react';

/**
 * PWA install support.
 * - Chromium/Android/desktop Edge fire `beforeinstallprompt`: we keep the event and show our own "Install app" button.
 * - iOS Safari never fires it: we show an "Add to Home Screen" hint instead.
 * - Installability needs HTTPS (or http://localhost) and a registered service worker (production build only).
 */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; notify(); });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  const installed = isStandalone();
  return {
    installed,
    /** The browser offered installation (Chromium). */
    canInstall: !installed && deferred !== null,
    /** iOS Safari: installation is manual via Share > Add to Home Screen. */
    showIosHint: !installed && isIos(),
    secure: window.isSecureContext,
    async install() {
      if (!deferred) return 'unavailable' as const;
      const e = deferred;
      deferred = null;
      await e.prompt();
      const { outcome } = await e.userChoice;
      notify();
      return outcome;
    },
  };
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

/** Called on sign-out. Nothing private is cached by the service worker, but drop any non-shell cache anyway. */
export function clearPrivateCaches() {
  navigator.serviceWorker?.controller?.postMessage('CLEAR_PRIVATE');
}

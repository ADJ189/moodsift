// src/lib/pwa.ts
//
// Registers the strictly scoped app-shell Service Worker in production only
// and notifies the user with a non-blocking reload toast when an update is
// ready — never force-reloads mid-quiz or mid-rating.

import { showToast } from './toast.ts';

export function registerPwaServiceWorker(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  const isProd = (import.meta as { env?: { PROD?: boolean } }).env?.PROD === true;
  if (!isProd) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        const notifyUpdate = () => {
          showToast('A newer version of Moodsift is ready.', {
            action: {
              label: 'Reload',
              run: () => window.location.reload(),
            },
            duration: 12_000,
          });
        };

        if (reg.waiting && navigator.serviceWorker.controller) {
          notifyUpdate();
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUpdate();
            }
          });
        });
      })
      .catch(() => {
        // Service Worker registration is strictly progressive enhancement.
      });
  });
}

'use client';

import { useEffect } from 'react';

/**
 * Registers the field-portal service worker that caches the offline app shell
 * (STE-561). Mounted once by the field layout, so every field screen registers
 * it while the technician still has a connection.
 *
 * Registration is best effort: a browser without service-worker support, a
 * private mode that blocks it, or a dev server all keep the pages working.
 */
export default function FieldServiceWorker() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;

    function register() {
      if (cancelled) return;
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Offline-first is an improvement, never a page-blocking requirement.
      });
    }

    if (document.readyState === 'complete') {
      register();
      return () => {
        cancelled = true;
      };
    }

    window.addEventListener('load', register, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('load', register);
    };
  }, []);

  return null;
}

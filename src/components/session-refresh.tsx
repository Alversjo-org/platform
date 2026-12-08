'use client';

import { useEffect } from 'react';
import { authClient } from '@/lib/auth-client';

const MIN_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Keeps the session cookie sliding. The API route moves the session's end forward (at most once a
 * day, see `updateAge` in auth.ts) and re-sends the cookie with the new expiry. Runs on load and
 * when a backgrounded tab or home-screen app comes back, at most once an hour. Renders nothing.
 */
export function SessionRefresh() {
  useEffect(() => {
    let last = 0;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < MIN_INTERVAL_MS) return;
      last = Date.now();
      void authClient.getSession();
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  return null;
}

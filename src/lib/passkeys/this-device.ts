'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether a passkey was saved or used in this browser (or home-screen app). Only a hint for the
 * login page: browsers don't let a site ask "is there a passkey for me here?" without opening the
 * system sheet, and that sheet is a dead end ("You don't have any passkeys saved") for someone
 * who hasn't made one yet.
 */
const KEY = 'alversjo:passkey-on-device';
/** Set once a member says "Not now" to the passkey offer after a code login. */
export const OFFER_DISMISSED_KEY = 'alversjo:passkey-offer-dismissed';

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const read = () => localStorage.getItem(KEY) === '1';
export const passkeyOnDevice = read;

export function markPasskeyOnDevice() {
  localStorage.setItem(KEY, '1');
  localStorage.removeItem(OFFER_DISMISSED_KEY);
  listeners.forEach((fn) => fn());
}

/** The member tried a passkey and had none: they want one, so ask again after the next code login. */
export function wantsPasskeyOffer() {
  localStorage.removeItem(OFFER_DISMISSED_KEY);
}

/** False during server rendering and hydration. */
export function usePasskeyOnDevice(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

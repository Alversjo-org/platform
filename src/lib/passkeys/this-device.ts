/**
 * Whether a passkey was saved or used in this browser (or home-screen app). Decides whether to
 * offer saving one after a code login: the offer is per device, since a passkey on your laptop
 * doesn't help on your phone.
 */
const KEY = 'alversjo:passkey-on-device';
/** Set once a member says "Not now" to the passkey offer after a code login. */
export const OFFER_DISMISSED_KEY = 'alversjo:passkey-offer-dismissed';

export const passkeyOnDevice = () => localStorage.getItem(KEY) === '1';

export function markPasskeyOnDevice() {
  localStorage.setItem(KEY, '1');
  localStorage.removeItem(OFFER_DISMISSED_KEY);
}

/** The member tried a passkey and had none: they want one, so ask again after the next code login. */
export function wantsPasskeyOffer() {
  localStorage.removeItem(OFFER_DISMISSED_KEY);
}

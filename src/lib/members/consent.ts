/**
 * Acting visibly: some things on the platform put your name on the result (editing the Manual,
 * changing the task board, submitting an outlay, adding a wishlist item, publishing an event). Before a
 * member does one for the first time the platform asks whether others may see their name; yes
 * makes them a public member. Each reason has the phrase the consent page shows.
 */
export const CONSENT_REASONS = {
  wiki: { doing: 'edit the Manual', source: 'the author of your edits' },
  board: { doing: 'change the task board', source: 'the person who made the change' },
  outlays: { doing: 'submit an outlay', source: 'the person who paid and is to be paid back' },
  wishlist: { doing: 'add to the wishlist', source: 'the person who added the item' },
  events: { doing: 'publish an event', source: 'the person who published it' },
  feedback: { doing: 'reply to feedback on the app', source: 'the person who replied' },
} as const;

export type ConsentReason = keyof typeof CONSENT_REASONS;

export function isConsentReason(v: string | undefined | null): v is ConsentReason {
  return !!v && Object.hasOwn(CONSENT_REASONS, v);
}

/** Only same-site paths: `next` comes from the URL, so anything else (other hosts, `//x`) goes home. */
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  return next;
}

export function consentUrl(reason: ConsentReason, next: string, opts: { declined?: boolean } = {}): string {
  const params = new URLSearchParams({ for: reason, next: safeNext(next) });
  if (opts.declined) params.set('declined', '1');
  return `/consent?${params.toString()}`;
}

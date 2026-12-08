/** Size limits on what the browser sends with a feedback item. The client clips to these; the server rejects anything larger. */
export const ANCHOR_LIMITS = {
  anchorKey: 200,
  selector: 2000,
  xpath: 2000,
  quoteExact: 200,
  quoteContext: 64,
  fingerprint: 200,
  label: 120,
} as const;

export const CONTEXT_LIMITS = {
  pageTitle: 300,
  userAgent: 500,
  appVersion: 64,
} as const;

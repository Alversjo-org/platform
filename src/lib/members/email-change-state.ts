/** What the "Change email" box shows: the address field, the code field (members only) or the result. */
export type EmailChangeState = { step: 'enter' | 'code' | 'done'; newEmail?: string; error?: string; notice?: string };

export const EMAIL_CHANGED = 'Email changed.';
export const STRIPE_STILL_OLD = 'Your email is changed, but the payment provider still has the old one — tell a Member-Manager.';

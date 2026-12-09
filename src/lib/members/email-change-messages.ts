import { isAPIError } from 'better-auth/api';
import { EmailInUseError, InvalidEmailError, RoleHolderEmailError, SameEmailError, StripeEmailUpdateError } from './email-change';

export const WRONG_CODE_MESSAGE = 'That code is wrong or has expired.';

/** A plain message for the "Change email" box, or undefined for errors that should surface as real errors. */
export function emailChangeErrorMessage(e: unknown): string | undefined {
  if (e instanceof InvalidEmailError || e instanceof SameEmailError || e instanceof EmailInUseError || e instanceof RoleHolderEmailError || e instanceof StripeEmailUpdateError) {
    return e.message;
  }
  if (isAPIError(e)) {
    if (e.message === 'Email already in use') return new EmailInUseError().message;
    if (e.message === 'Email is the same') return new SameEmailError().message;
    if (e.message === 'Invalid email') return new InvalidEmailError().message;
    if (/OTP|Too many attempts/i.test(e.message)) return WRONG_CODE_MESSAGE;
  }
  return undefined;
}

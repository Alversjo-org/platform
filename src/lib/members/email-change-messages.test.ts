import { APIError } from 'better-auth/api';
import { describe, expect, it } from 'vitest';
import { EmailInUseError, InvalidEmailError, RoleHolderEmailError, SameEmailError, StripeEmailUpdateError } from './email-change';
import { emailChangeErrorMessage } from './email-change-messages';

describe('emailChangeErrorMessage', () => {
  it('uses the message of our own errors', () => {
    expect(emailChangeErrorMessage(new InvalidEmailError())).toBe('Not a valid email address.');
    expect(emailChangeErrorMessage(new SameEmailError())).toBe('That is already the current email.');
    expect(emailChangeErrorMessage(new EmailInUseError())).toBe('That email is already used by another account.');
    expect(emailChangeErrorMessage(new RoleHolderEmailError())).toBe('Only a Superadmin can change the email of a Superadmin, Role-Manager, Treasurer or Member-Manager.');
    expect(emailChangeErrorMessage(new StripeEmailUpdateError(new Error('x')))).toBe("Stripe couldn't be updated, so nothing was changed. Try again later.");
  });

  it('turns better-auth errors into the same plain messages', () => {
    expect(emailChangeErrorMessage(new APIError('BAD_REQUEST', { message: 'Email already in use' }))).toBe('That email is already used by another account.');
    expect(emailChangeErrorMessage(new APIError('BAD_REQUEST', { message: 'Email is the same' }))).toBe('That is already the current email.');
    expect(emailChangeErrorMessage(new APIError('BAD_REQUEST', { message: 'Invalid email' }))).toBe('Not a valid email address.');
    for (const message of ['Invalid OTP', 'OTP expired', 'Too many attempts']) {
      expect(emailChangeErrorMessage(new APIError('BAD_REQUEST', { message }))).toBe('That code is wrong or has expired.');
    }
  });

  it('leaves unexpected errors to be rethrown', () => {
    expect(emailChangeErrorMessage(new Error('boom'))).toBeUndefined();
  });
});

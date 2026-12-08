import { describe, expect, it } from 'vitest';
import { isPasskeyCancel, passkeyLabel } from './device';

describe('passkeyLabel', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15', 'iPhone'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile Safari/537.36', 'Android phone'],
    ['Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Safari/537.36', 'Android tablet'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Windows'],
    ['curl/8', 'Passkey'],
  ])('%s → %s', (ua, label) => expect(passkeyLabel(ua)).toBe(label));
});

describe('isPasskeyCancel', () => {
  it('treats a dismissed system sheet as a cancel, other errors not', () => {
    expect(isPasskeyCancel({ message: 'NotAllowedError: The operation either timed out or was not allowed.' })).toBe(true);
    expect(isPasskeyCancel({ code: 'AUTH_CANCELLED' })).toBe(true);
    expect(isPasskeyCancel({ message: 'Passkey not found' })).toBe(false);
    expect(isPasskeyCancel(null)).toBe(false);
  });
});

describe('isAlreadyRegistered', () => {
  it('recognises only the previously-registered code', async () => {
    const { isAlreadyRegistered } = await import('./device');
    expect(isAlreadyRegistered({ code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', message: 'x' })).toBe(true);
    expect(isAlreadyRegistered({ code: 'AUTH_CANCELLED' })).toBe(false);
    expect(isAlreadyRegistered({ message: 'x' })).toBe(false);
    expect(isAlreadyRegistered(null)).toBe(false);
  });
});

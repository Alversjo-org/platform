/** A name for a new passkey, so a member can tell their phone's from their laptop's later. */
export function passkeyLabel(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('android')) return ua.includes('mobile') ? 'Android phone' : 'Android tablet';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac';
  if (ua.includes('windows')) return 'Windows';
  if (ua.includes('cros')) return 'Chromebook';
  if (ua.includes('linux')) return 'Linux';
  return 'Passkey';
}

/** Whether this browser can create and use passkeys at all (every current iPhone, Android and desktop browser can). */
export function passkeysAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';
}

/** Autofill ("conditional mediation"): the passkey shows up as a suggestion on the email field. */
export async function passkeyAutofillAvailable(): Promise<boolean> {
  if (!passkeysAvailable()) return false;
  const pkc = window.PublicKeyCredential as typeof PublicKeyCredential & { isConditionalMediationAvailable?: () => Promise<boolean> };
  return (await pkc.isConditionalMediationAvailable?.()) ?? false;
}

/** The member cancelled the system sheet (or it timed out): not an error worth showing. */
export function isPasskeyCancel(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return text.includes('notallowed') || text.includes('cancel') || text.includes('abort') || text.includes('timed out');
}

/** Saving a passkey this device already holds for us: nothing to do, it's set up. */
export function isAlreadyRegistered(error: object | null | undefined): boolean {
  return !!error && 'code' in error && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED';
}

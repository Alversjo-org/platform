'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { Backdrop } from '@/components/backdrop';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';
import { isPasskeyCancel, passkeyAutofillAvailable, passkeyLabel, passkeysAvailable } from '@/lib/passkeys/device';
import { usePasskeysAvailable } from '@/lib/passkeys/use-passkeys-available';

/** Set once a member says "Not now" to a passkey on this device, so we stop asking after every login. */
const OFFER_DISMISSED_KEY = 'alversjo:passkey-offer-dismissed';

/**
 * Replace, not push: the login page must not stay in history, or the back button lands on it
 * again. A full load also drops any client-side cache of the pages that sent us here.
 */
function goHome() {
  window.location.replace('/');
}

export function LoginForm() {
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'email' | 'otp' | 'offer-passkey'>('email');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canUsePasskeys = usePasskeysAvailable();

  useEffect(() => {
    // Passkey autofill: on phones the saved passkey is offered right on the email field (above
    // the keyboard on iPhone). This request waits quietly until the member picks it, and is
    // cancelled by any other passkey request, such as the button below.
    let active = true;
    void passkeyAutofillAvailable().then(async (ok) => {
      if (!ok || !active) return;
      const { data } = await authClient.signIn.passkey({ autoFill: true });
      if (data && active) goHome();
    });
    return () => { active = false; };
  }, []);

  async function signInWithPasskey() {
    setBusy(true);
    setError(null);
    const { data, error } = await authClient.signIn.passkey();
    setBusy(false);
    if (data) return goHome();
    if (!isPasskeyCancel(error)) setError(error?.message ?? 'That passkey did not work. Use an email code instead.');
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' });
    setBusy(false);
    if (error) return setError(error.message ?? 'Could not send the code');
    setStep('otp');
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.signIn.emailOtp({ email, otp });
    if (error) {
      setBusy(false);
      return setError(error.message ?? 'Wrong or expired code');
    }
    if (await shouldOfferPasskey()) {
      setBusy(false);
      return setStep('offer-passkey');
    }
    goHome();
  }

  async function shouldOfferPasskey(): Promise<boolean> {
    if (!passkeysAvailable() || localStorage.getItem(OFFER_DISMISSED_KEY)) return false;
    const { data } = await authClient.passkey.listUserPasskeys();
    return Array.isArray(data) && data.length === 0;
  }

  async function addPasskey() {
    setBusy(true);
    setError(null);
    const { error } = await authClient.passkey.addPasskey({ name: passkeyLabel(navigator.userAgent) });
    setBusy(false);
    if (!error) return goHome();
    if (!isPasskeyCancel(error)) setError(error.message ?? 'Could not save a passkey. You can try again from your profile.');
  }

  function skipPasskey() {
    localStorage.setItem(OFFER_DISMISSED_KEY, '1');
    goHome();
  }

  const heading = { email: 'Welcome to Alversjö', otp: 'Check your email', 'offer-passkey': 'Sign in faster next time' }[step];

  return (
    <main className="flex min-h-svh flex-col justify-end p-4 pb-[max(4rem,env(safe-area-inset-bottom))] md:justify-center md:px-[120px] md:py-10">
      <Backdrop photo="winterSun" wash="linear-gradient(180deg, rgb(11 26 51 / 0) 0%, rgb(11 26 51 / 0.15) 100%)" caption />
      <div className="glass w-full rounded-[36px] p-7 md:max-w-[440px] md:rounded-[40px] md:p-11">
        <div className="flex flex-col gap-4 md:gap-5">
          <Image src="/alversjo-logo.png" alt="Alversjö" width={88} height={88} priority className="size-14 md:size-[88px]" />
          <h1 className="font-serif text-[32px] leading-[1.1] font-bold text-ink md:text-[40px]">
            {heading}
          </h1>
          <p className="text-[15px] leading-normal text-ink-soft md:text-base">
            {step === 'email' && 'A place for co-creation and exploration, in close collaboration with nature and wildlife.'}
            {step === 'otp' && <>We sent a 6-digit code to <span className="font-medium text-ink">{email}</span>. It works for 5 minutes.</>}
            {step === 'offer-passkey' && 'Save a passkey on this device and sign in with Face ID, your fingerprint or your screen lock instead of waiting for an email. No password, and the email code keeps working too.'}
          </p>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {step === 'email' ? (
            <form onSubmit={sendCode} className="flex flex-col gap-4 md:gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" autoComplete="email webauthn" placeholder="you@example.org" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? 'Sending…' : 'Email me a code'}</Button>
              {canUsePasskeys && (
                <Button type="button" size="lg" variant="outline" className="w-full" disabled={busy} onClick={signInWithPasskey}>Sign in with a passkey</Button>
              )}
              <p className="text-sm text-ink-soft">We send you a 6-digit code. There’s no password to remember.</p>
            </form>
          ) : step === 'offer-passkey' ? (
            <div className="flex flex-col gap-4 md:gap-5">
              <Button type="button" size="lg" className="w-full" disabled={busy} onClick={addPasskey}>{busy ? 'Saving…' : 'Save a passkey'}</Button>
              <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={skipPasskey}>Not now</Button>
              <p className="text-sm text-ink-soft">You can add or remove passkeys later on your profile.</p>
            </div>
          ) : (
            <form onSubmit={verify} className="flex flex-col gap-4 md:gap-5">
              <div className="flex flex-col gap-2">
                <Label htmlFor="otp">Code</Label>
                <Input id="otp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="123456" required autoFocus value={otp} onChange={(e) => setOtp(e.target.value)} className="tabular tracking-[0.3em]" />
              </div>
              <Button type="submit" size="lg" className="w-full" disabled={busy}>Sign in</Button>
              <Button type="button" variant="ghost" className="w-full" onClick={() => { setError(null); setOtp(''); setStep('email'); }}>Use another email</Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}

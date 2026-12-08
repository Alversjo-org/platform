'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { Backdrop } from '@/components/backdrop';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';
import { isAlreadyRegistered, isPasskeyCancel, passkeyAutofillAvailable, passkeyLabel, passkeysAvailable } from '@/lib/passkeys/device';
import { OFFER_DISMISSED_KEY, markPasskeyOnDevice, passkeyOnDevice, usePasskeyOnDevice, wantsPasskeyOffer } from '@/lib/passkeys/this-device';
import { usePasskeysAvailable } from '@/lib/passkeys/use-passkeys-available';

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
  const [showPasskeyHelp, setShowPasskeyHelp] = useState(false);
  const canUsePasskeys = usePasskeysAvailable();
  const passkeyHere = usePasskeyOnDevice();

  useEffect(() => {
    // Passkey autofill: on phones the saved passkey is offered right on the email field (above
    // the keyboard on iPhone). This request waits quietly until the member picks it, and is
    // cancelled by any other passkey request, such as the button below.
    let active = true;
    void passkeyAutofillAvailable().then(async (ok) => {
      if (!ok || !active) return;
      const { data } = await authClient.signIn.passkey({ autoFill: true });
      if (data && active) {
        markPasskeyOnDevice();
        goHome();
      }
    });
    return () => { active = false; };
  }, []);

  async function signInWithPasskey() {
    setBusy(true);
    setError(null);
    const { data, error } = await authClient.signIn.passkey();
    setBusy(false);
    if (data) {
      markPasskeyOnDevice();
      return goHome();
    }
    // iOS and Android don't say whether the sheet was closed or had no passkey to offer, so
    // either way explain how to get one.
    wantsPasskeyOffer();
    setShowPasskeyHelp(true);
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

  // Per device, not per account: a passkey on your laptop doesn't help on your phone. If this
  // device already holds one (synced, or made in Safari before adding the home-screen app),
  // saving again just reports it as registered, which counts as done.
  async function shouldOfferPasskey(): Promise<boolean> {
    return passkeysAvailable() && !passkeyOnDevice() && !localStorage.getItem(OFFER_DISMISSED_KEY);
  }

  async function addPasskey() {
    setBusy(true);
    setError(null);
    const { error } = await authClient.passkey.addPasskey({ name: passkeyLabel(navigator.userAgent) });
    setBusy(false);
    if (!error || isAlreadyRegistered(error)) {
      markPasskeyOnDevice();
      return goHome();
    }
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
              {canUsePasskeys && passkeyHere && (
                <Button type="button" size="lg" variant="outline" className="w-full" disabled={busy} onClick={signInWithPasskey}>Sign in with a passkey</Button>
              )}
              <p className="text-sm text-ink-soft">We send you a 6-digit code. There’s no password to remember.</p>
              {canUsePasskeys && (!passkeyHere || showPasskeyHelp) && (
                <PasskeyHelp highlight={showPasskeyHelp} onTry={passkeyHere ? undefined : signInWithPasskey} busy={busy} />
              )}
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

/** How to get a passkey, for a device that hasn't used one here (or after the system sheet found none). */
function PasskeyHelp({ highlight, onTry, busy }: { highlight: boolean; onTry?: () => void; busy: boolean }) {
  return (
    <div className={`rounded-2xl p-4 text-sm leading-normal text-ink-soft ${highlight ? 'bg-white/80 ring-1 ring-ink/15' : 'bg-white/40'}`}>
      <p className="font-medium text-ink">{highlight ? 'No passkey on this device yet' : 'Sign in with Face ID or your fingerprint'}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>Sign in once with an email code above.</li>
        <li>Tap <span className="font-medium text-ink">Save a passkey</span> when we ask, and confirm with Face ID, your fingerprint or your screen lock.</li>
        <li>Next time, tap <span className="font-medium text-ink">Sign in with a passkey</span>, or pick it above the keyboard.</li>
      </ol>
      <p className="mt-2">Already signed in? Go to <span className="font-medium text-ink">More → Edit profile → Passkeys</span>.</p>
      {onTry && (
        <button type="button" disabled={busy} onClick={onTry} className="mt-2 font-medium text-ink underline underline-offset-2">
          I already have a passkey
        </button>
      )}
    </div>
  );
}

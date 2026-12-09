'use client';

import { useActionState } from 'react';
import { changeMemberEmailAction } from '@/app/members/email-actions';
import { confirmOwnEmailChangeAction, requestOwnEmailChangeAction } from '@/app/profile/email-actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { EmailChangeState } from '@/lib/members/email-change-state';

const initial: EmailChangeState = { step: 'enter' };

/**
 * Its own form, never nested in the member or profile form. Member-Managers change the address
 * straight away; a member first confirms a code sent to the new address.
 */
export function ChangeEmailBox({ mode, memberId, currentEmail }: { mode: 'admin' | 'self'; memberId?: string; currentEmail: string }) {
  const [state, dispatch, pending] = useActionState(async (prev: EmailChangeState, formData: FormData) => {
    if (mode === 'admin') return changeMemberEmailAction(prev, formData);
    return formData.get('otp') === null ? requestOwnEmailChangeAction(prev, formData) : confirmOwnEmailChangeAction(prev, formData);
  }, initial);

  return (
    <div data-testid="change-email" className="flex flex-col gap-3" data-feedback-private>
      <p className="text-sm">Current: <span className="font-medium break-all">{currentEmail}</span></p>
      {state.error && <Alert variant="destructive"><AlertDescription>{state.error}</AlertDescription></Alert>}
      {state.notice && <Alert><AlertDescription>{state.notice}</AlertDescription></Alert>}

      {state.step === 'code' ? (
        <form action={dispatch} className="flex flex-col gap-3">
          <p className="text-sm">We sent a code to {state.newEmail}.</p>
          <input type="hidden" name="email" value={state.newEmail ?? ''} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="change-email-otp">Code</Label>
            <Input id="change-email-otp" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>Confirm</Button>
            {/* Reloading the page is the simplest way back to an empty address field. */}
            <Button type="button" variant="ghost" onClick={() => window.location.reload()}>Use another address</Button>
          </div>
        </form>
      ) : (
        <form action={dispatch} className="flex flex-col gap-3">
          {memberId && <input type="hidden" name="id" value={memberId} />}
          <div className="flex flex-col gap-2">
            <Label htmlFor="change-email-new">New email address</Label>
            <Input id="change-email-new" name="email" type="email" autoComplete="email" required />
            {mode === 'admin' && <p className="text-sm text-ink-soft">They&apos;ll sign in with the new address from now on.</p>}
          </div>
          <div><Button type="submit" disabled={pending}>Change email</Button></div>
        </form>
      )}
    </div>
  );
}

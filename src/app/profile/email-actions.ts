'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { getDb } from '@/db';
import { getAuth } from '@/lib/auth';
import { assertEmailAvailable, normalizeEmail, pushEmailToStripe } from '@/lib/members/email-change';
import { emailChangeErrorMessage } from '@/lib/members/email-change-messages';
import { EMAIL_CHANGED, STRIPE_STILL_OLD, type EmailChangeState } from '@/lib/members/email-change-state';
import { requireUser } from '@/lib/session';
import { getStripe } from '@/lib/stripe/client';

/** Step 1 for a member: check the new address, then better-auth emails a code to it. */
export async function requestOwnEmailChangeAction(_prev: EmailChangeState, formData: FormData): Promise<EmailChangeState> {
  const user = await requireUser();
  try {
    const newEmail = normalizeEmail(String(formData.get('email') ?? ''));
    // better-auth quietly sends nothing for an address that has an account; say so instead.
    await assertEmailAvailable(await getDb(), user.id, newEmail);
    await (await getAuth()).api.requestEmailChangeEmailOTP({ headers: await headers(), body: { newEmail } });
    return { step: 'code', newEmail };
  } catch (e) {
    const error = emailChangeErrorMessage(e);
    if (error === undefined) throw e;
    return { step: 'enter', error };
  }
}

/** Step 2: better-auth checks the code and saves the email; then the Stripe customer follows. */
export async function confirmOwnEmailChangeAction(_prev: EmailChangeState, formData: FormData): Promise<EmailChangeState> {
  const user = await requireUser();
  const newEmail = String(formData.get('email') ?? '');
  try {
    await (await getAuth()).api.changeEmailEmailOTP({
      headers: await headers(),
      body: { newEmail, otp: String(formData.get('otp') ?? '').trim() },
    });
  } catch (e) {
    const error = emailChangeErrorMessage(e);
    if (error === undefined) throw e;
    return { step: 'code', newEmail, error };
  }
  const stripeUpdated = await pushEmailToStripe(await getDb(), getStripe, user.id);
  revalidatePath('/profile');
  return { step: 'done', notice: stripeUpdated ? EMAIL_CHANGED : STRIPE_STILL_OLD };
}

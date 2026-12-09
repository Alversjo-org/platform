'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/db';
import { changeMemberEmail } from '@/lib/members/email-change';
import { emailChangeErrorMessage } from '@/lib/members/email-change-messages';
import { EMAIL_CHANGED, type EmailChangeState } from '@/lib/members/email-change-state';
import { requireMemberAdmin } from '@/lib/session';
import { getStripe } from '@/lib/stripe/client';

/** Member-Manager changes a member's email: no code, the Stripe customer is updated first. */
export async function changeMemberEmailAction(_prev: EmailChangeState, formData: FormData): Promise<EmailChangeState> {
  const actor = await requireMemberAdmin();
  const id = String(formData.get('id') ?? '');
  try {
    await changeMemberEmail(await getDb(), getStripe, { actor, id, email: String(formData.get('email') ?? '') });
  } catch (e) {
    const error = emailChangeErrorMessage(e);
    if (error === undefined) throw e;
    return { step: 'enter', error };
  }
  revalidatePath('/members');
  return { step: 'done', notice: EMAIL_CHANGED };
}

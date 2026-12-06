'use server';

import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { getDb, schema } from '@/db';
import { isConsentReason, safeNext } from '@/lib/members/consent';
import { setPublicMember } from '@/lib/members/service';
import { requireUser } from '@/lib/session';

/** "Yes, show my name": the member becomes a public member and carries on where they were. */
export async function acceptPublicMemberAction(formData: FormData) {
  const user = await requireUser();
  const next = safeNext(String(formData.get('next') ?? ''));
  const reason = String(formData.get('for') ?? '');
  const db = await getDb();
  const [member] = await db.select({ name: schema.user.name, nickname: schema.user.nickname }).from(schema.user).where(eq(schema.user.id, user.id));
  // The consent is to show "the name you have set", so there has to be one.
  if (!member?.nickname?.trim() && !member?.name.trim()) {
    redirect(`/profile?error=${encodeURIComponent('Set a name on your profile first, so there is a name to show.')}`);
  }
  await setPublicMember(db, { id: user.id, isPublicMember: true });
  redirect(isConsentReason(reason) ? next : '/');
}

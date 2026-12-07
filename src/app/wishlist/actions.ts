'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { createPurchaseProject } from '@/lib/projects/purchase-service';
import { transitionStatus } from '@/lib/projects/service';
import { requirePaidMember, requirePublicMember } from '@/lib/session';

export async function createPurchaseProjectAction(formData: FormData) {
  const actor = await requirePaidMember();
  await requirePublicMember(actor, 'wishlist', '/wishlist/new');
  const title = String(formData.get('title') ?? '').trim();
  if (!title) redirect('/wishlist/new');
  await createPurchaseProject(await getDb(), {
    title,
    summary: String(formData.get('summary') ?? '').trim(),
    body: String(formData.get('body') ?? ''),
    ownerUserId: actor.id,
  });
  redirect('/wishlist');
}

export async function markFulfilledAction(formData: FormData) {
  const actor = await requirePaidMember();
  await transitionStatus(await getDb(), { projectId: String(formData.get('projectId')), to: 'closed', actorUserId: actor.id });
  revalidatePath('/wishlist');
}

/** Puts a got item back on the wishlist (closed → published). Open to any paid member, like "Got it". */
export async function undoFulfilledAction(formData: FormData) {
  const actor = await requirePaidMember();
  await transitionStatus(await getDb(), { projectId: String(formData.get('projectId')), to: 'published', actorUserId: actor.id });
  revalidatePath('/wishlist');
}

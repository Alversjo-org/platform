'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb, type Db } from '@/db';
import { createPurchaseProject, fulfillPurchase, undoFulfilledPurchase } from '@/lib/projects/purchase-service';
import { InvalidTransitionError, ProjectNotFoundError } from '@/lib/projects/service';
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

type PurchaseTransition = (db: Db, input: { projectId: string; actorUserId: string }) => Promise<unknown>;

/** Runs a wishlist status change for any paid member; a stale or forged id changes nothing and just goes back to /wishlist. */
async function runPurchaseTransition(formData: FormData, transition: PurchaseTransition) {
  const actor = await requirePaidMember();
  try {
    await transition(await getDb(), { projectId: String(formData.get('projectId') ?? ''), actorUserId: actor.id });
  } catch (e) {
    if (!(e instanceof ProjectNotFoundError || e instanceof InvalidTransitionError)) throw e;
  }
  revalidatePath('/wishlist');
  redirect('/wishlist');
}

export async function markFulfilledAction(formData: FormData) {
  await runPurchaseTransition(formData, fulfillPurchase);
}

/** Puts a got item back on the wishlist (closed → published). Open to any paid member, like "Got it". */
export async function undoFulfilledAction(formData: FormData) {
  await runPurchaseTransition(formData, undoFulfilledPurchase);
}

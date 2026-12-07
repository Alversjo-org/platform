'use server';

import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { formDataToRaw, parseEventForm, type EventFormState } from '@/lib/events/event-form';
import { createEventWithDetails, EventCreationBlockedError } from '@/lib/projects/service';
import { requireEventAccess } from '@/lib/session';

/** Validates the whole form, then creates the event in one transaction; on error returns the input so nothing is lost. */
export async function createEventAction(_prev: EventFormState, formData: FormData): Promise<EventFormState> {
  const user = await requireEventAccess();
  const parsed = parseEventForm(formData);
  if (!parsed.ok) return { errors: parsed.errors, raw: parsed.raw };
  const db = await getDb();
  let slug: string;
  try {
    slug = (await createEventWithDetails(db, { ownerUserId: user.id, values: parsed.value })).slug;
  } catch (e) {
    if (e instanceof EventCreationBlockedError) return { errors: { form: 'You are not allowed to create events.' }, raw: formDataToRaw(formData) };
    if (e instanceof InvalidCapacityError) return { errors: { capacity: e.message }, raw: formDataToRaw(formData) };
    throw e;
  }
  redirect(`/events/${slug}/edit`);
}

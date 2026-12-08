'use server';

import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { formDataToRaw, parseEventForm, type EventFormState } from '@/lib/events/event-form';
import { InvalidSeriesError } from '@/lib/events/series-dates';
import { createEventSeries, createEventWithDetails, EventCreationBlockedError } from '@/lib/projects/service';
import { requireEventAccess } from '@/lib/session';

/**
 * Validates the whole form, then creates the event (or every date of a repeating event) in one
 * transaction; on error returns the input so nothing is lost. A series opens its first date's edit page.
 */
export async function createEventAction(_prev: EventFormState, formData: FormData): Promise<EventFormState> {
  const user = await requireEventAccess();
  const parsed = parseEventForm(formData);
  if (!parsed.ok) return { errors: parsed.errors, raw: parsed.raw };
  const { value } = parsed;
  const db = await getDb();
  let slug: string;
  try {
    slug = value.repeat
      ? (await createEventSeries(db, { ownerUserId: user.id, values: value, rule: value.repeat }))[0].slug
      : (await createEventWithDetails(db, { ownerUserId: user.id, values: value })).slug;
  } catch (e) {
    if (e instanceof EventCreationBlockedError) return { errors: { form: 'You are not allowed to create events.' }, raw: formDataToRaw(formData) };
    if (e instanceof InvalidCapacityError) return { errors: { capacity: e.message }, raw: formDataToRaw(formData) };
    if (e instanceof InvalidSeriesError) return { errors: { repeat: e.message }, raw: formDataToRaw(formData) };
    throw e;
  }
  redirect(`/events/${slug}/edit`);
}

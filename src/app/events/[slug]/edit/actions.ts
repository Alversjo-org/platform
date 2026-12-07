'use server';

import { revalidatePath } from 'next/cache';
import { notFound, redirect } from 'next/navigation';
import { getDb } from '@/db';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { formDataToRaw, parseEventForm, type EventFormState } from '@/lib/events/event-form';
import { InvalidEventSpanError, saveAndPublishEvent, saveEvent } from '@/lib/events/save-event';
import { assertEventPermission, NotAuthorizedError } from '@/lib/projects/authorization';
import { getProjectBySlug, IncompleteEventError, InvalidTransitionError } from '@/lib/projects/service';
import { requireEventAccess, requirePublicMember } from '@/lib/session';

export type EventEditState = EventFormState & {
  saved?: boolean;
  /** Set on each successful save so the client can tell two saves apart. */
  savedAt?: number;
  published?: boolean;
  /** Overlap warnings from booking areas, shown after saving. */
  warning?: string;
};

/**
 * The edit page's one form. `intent=save` saves everything in one transaction; `intent=publish`
 * (drafts) also needs consent and the manage permission, saves, then publishes — if saving fails
 * nothing is published and the form keeps the input.
 */
export async function saveEventAction(_prev: EventEditState, formData: FormData): Promise<EventEditState> {
  const slug = String(formData.get('slug'));
  const publish = formData.get('intent') === 'publish';
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await getProjectBySlug(db, slug);
  if (!project) notFound();
  if (publish) await requirePublicMember(user, 'events', `/events/${slug}/edit`); // publishing puts your name behind the event
  try {
    await assertEventPermission(db, project.id, user, publish ? 'manage' : 'editDetails');
  } catch (e) {
    if (!(e instanceof NotAuthorizedError)) throw e;
    if (!publish) redirect('/events');
    return { errors: { form: 'Only the event lead can publish. Your changes are not saved yet.' }, raw: formDataToRaw(formData) };
  }

  const parsed = parseEventForm(formData);
  if (!parsed.ok) return { errors: parsed.errors, raw: parsed.raw };

  let overlaps;
  try {
    ({ overlaps } = publish
      ? await saveAndPublishEvent(db, { projectId: project.id, values: parsed.value, actorUserId: user.id })
      : await saveEvent(db, { projectId: project.id, values: parsed.value }));
  } catch (e) {
    const raw = formDataToRaw(formData);
    if (e instanceof InvalidEventSpanError) return { errors: { endsDate: e.message }, raw };
    if (e instanceof InvalidCapacityError) return { errors: { capacity: e.message }, raw };
    if (e instanceof InvalidTransitionError || e instanceof IncompleteEventError) return { errors: { form: e.message }, raw };
    throw e;
  }

  revalidatePath(`/events/${slug}/edit`);
  revalidatePath(`/events/${slug}`);
  revalidatePath('/events');
  const names = [...new Set(overlaps.map((o) => o.eventTitle))];
  return {
    saved: true,
    raw: formDataToRaw(formData), // re-fill the form with what was just saved
    savedAt: Date.now(),
    published: publish,
    warning: names.length > 0 ? `Also booked by: ${names.join(', ')}` : undefined,
  };
}

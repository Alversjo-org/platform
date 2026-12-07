'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { formDataToRaw, parseEventForm, type EventFormState } from '@/lib/events/event-form';
import { InvalidEventSpanError, submitEventForm } from '@/lib/events/save-event';
import { loadEventOrNotFound } from '@/lib/events/load-event';
import { consentUrl } from '@/lib/members/consent';
import { assertEventPermission, NotAuthorizedError } from '@/lib/projects/authorization';
import { IncompleteEventError, InvalidTransitionError } from '@/lib/projects/service';
import { isPublicMember, requireEventAccess, requirePublicMember } from '@/lib/session';

export type EventEditState = EventFormState & {
  saved?: boolean;
  /** Set on each successful save so the client can tell two saves apart. */
  savedAt?: number;
  published?: boolean;
  /** Set when a private member pressed Publish: the content was saved, publishing waits for consent. */
  consentUrl?: string;
  /** Overlap warnings from booking areas, shown after saving. */
  warning?: string;
};

/**
 * The edit page's one form. `intent=save` saves everything in one transaction; `intent=publish`
 * (drafts) also needs the manage permission, saves, then publishes — if saving fails nothing is
 * published and the form keeps the input. A private member's Publish saves and returns `consentUrl`.
 */
export async function saveEventAction(_prev: EventEditState, formData: FormData): Promise<EventEditState> {
  const slug = String(formData.get('slug'));
  const publish = formData.get('intent') === 'publish';
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  try {
    await assertEventPermission(db, project.id, user, publish ? 'manage' : 'editDetails');
  } catch (e) {
    if (!(e instanceof NotAuthorizedError)) throw e;
    if (!publish) redirect('/events');
    return { errors: { form: 'Only the event lead can publish. Your changes are not saved yet.' }, raw: formDataToRaw(formData) };
  }

  const parsed = parseEventForm(formData);
  if (!parsed.ok) return { errors: parsed.errors, raw: parsed.raw };

  // Publishing puts your name behind the event. A private member's Publish saves first and then asks
  // for consent with a link, instead of redirecting away and losing the typed edits.
  const editUrl = `/events/${slug}/edit`;
  const publicMember = publish && await isPublicMember(user.id);
  if (publish && publicMember) await requirePublicMember(user, 'events', editUrl); // still guards the actual publish
  let result;
  try {
    result = await submitEventForm(db, {
      projectId: project.id, values: parsed.value, actorUserId: user.id, intent: publish ? 'publish' : 'save', isPublicMember: publicMember,
    });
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
  const names = [...new Set(result.overlaps.map((o) => o.eventTitle))];
  return {
    saved: true,
    raw: formDataToRaw(formData), // re-fill the form with what was just saved
    savedAt: Date.now(),
    published: result.published,
    consentUrl: result.needsConsent ? consentUrl('events', editUrl) : undefined,
    warning: names.length > 0 ? `Also booked by: ${names.join(', ')}` : undefined,
  };
}

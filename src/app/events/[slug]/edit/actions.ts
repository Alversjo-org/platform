'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { InvalidCapacityError } from '@/lib/events/details-service';
import { formDataToRaw, parseEventForm, type EventFormState } from '@/lib/events/event-form';
import { InvalidEventSpanError, NotInSeriesError, submitEventForm, type EventFormIntent } from '@/lib/events/save-event';
import { loadEventOrNotFound } from '@/lib/events/load-event';
import { consentUrl } from '@/lib/members/consent';
import { assertEventPermission, assertSeriesPublishable, NotAuthorizedError } from '@/lib/projects/authorization';
import { IncompleteEventError, InvalidTransitionError } from '@/lib/projects/service';
import { isPublicMember, requireEventAccess, requirePublicMember } from '@/lib/session';

export type EventEditState = EventFormState & {
  saved?: boolean;
  /** Set on each successful save so the client can tell two saves apart. */
  savedAt?: number;
  published?: boolean;
  /** How many dates were published (more than 1 after "Publish all N dates"). */
  publishedCount?: number;
  /** How many later series dates the edit was also applied to ("Also apply to the upcoming dates"). */
  upcomingCount?: number;
  /** Set when a private member pressed Publish: the content was saved, publishing waits for consent. */
  consentUrl?: string;
  /** Overlap warnings from booking areas, shown after saving. */
  warning?: string;
};

function intentOf(formData: FormData): EventFormIntent {
  const intent = formData.get('intent');
  return intent === 'publish' || intent === 'publishSeries' ? intent : 'save';
}

/**
 * The edit page's one form. `intent=save` saves everything in one transaction; `intent=publish`
 * (drafts) also needs the manage permission, saves, then publishes — if saving fails nothing is
 * published and the form keeps the input. `intent=publishSeries` ("Publish all N dates" on a series
 * date) needs manage on this date and on every other draft date of the series, saves this date,
 * then publishes all draft dates in one go. A private member's Publish saves and returns `consentUrl`.
 */
export async function saveEventAction(_prev: EventEditState, formData: FormData): Promise<EventEditState> {
  const slug = String(formData.get('slug'));
  const intent = intentOf(formData);
  const publish = intent !== 'save';
  // Checked again inside saveEvent: edit permission on every later date, and refused on a one-off event.
  const applyToUpcoming = formData.get('applyToUpcoming') === 'on';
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
  if (intent === 'publishSeries') {
    try {
      await assertSeriesPublishable(db, project, user); // series date, exactly a draft, manage on every draft date
    } catch (e) {
      if (!(e instanceof NotAuthorizedError || e instanceof NotInSeriesError || e instanceof InvalidTransitionError)) throw e;
      return { errors: { form: `${e.message.replace(/\.?$/, '.')} Your changes are not saved yet.` }, raw: formDataToRaw(formData) };
    }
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
      projectId: project.id, values: parsed.value, actorUserId: user.id, intent, isPublicMember: publicMember, applyToUpcoming,
    });
  } catch (e) {
    const raw = formDataToRaw(formData);
    if (e instanceof InvalidEventSpanError) return { errors: { endsDate: e.message }, raw };
    if (e instanceof InvalidCapacityError) return { errors: { capacity: e.message }, raw };
    if (e instanceof InvalidTransitionError || e instanceof NotInSeriesError) return { errors: { form: e.message }, raw };
    if (e instanceof NotAuthorizedError) return { errors: { form: e.message }, raw }; // UpcomingEditNotAllowedError: nothing was saved
    if (e instanceof IncompleteEventError) {
      // "Publish all" saves this date before publishing the series, so say that the save went through.
      const saved = intent === 'publishSeries' ? ' Your changes to this date are saved.' : '';
      return { errors: { form: `${e.message}.${saved}` }, raw };
    }
    throw e;
  }

  revalidatePath(`/events/${slug}/edit`);
  revalidatePath(`/events/${slug}`);
  revalidatePath('/events');
  if (intent === 'publishSeries' || result.upcomingCount > 0) revalidatePath('/events/[slug]', 'page'); // other dates changed too
  const names = [...new Set(result.overlaps.map((o) => o.eventTitle))];
  return {
    saved: true,
    raw: formDataToRaw(formData), // re-fill the form with what was just saved
    savedAt: Date.now(),
    published: result.published,
    publishedCount: result.publishedCount,
    upcomingCount: result.upcomingCount,
    consentUrl: result.needsConsent ? consentUrl('events', editUrl) : undefined,
    warning: names.length > 0 ? `Also booked by: ${names.join(', ')}` : undefined,
  };
}

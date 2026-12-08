import { type Db } from '@/db';
import { syncEventAreas, type AreaOverlapWarning } from '@/lib/areas/booking-service';
import {
  ALLOWED_TRANSITIONS, getProject, InvalidTransitionError, publishSeries, setProjectGroup, transitionStatus, updateProjectMeta,
} from '@/lib/projects/service';
import { getEventDetails, upsertEventDetails } from './details-service';
import type { EventFormValues } from './event-form';

export class InvalidEventSpanError extends Error {
  constructor(message = 'The end must be after the start.') { super(message); this.name = 'InvalidEventSpanError'; }
}

export class NotInSeriesError extends Error {
  constructor() { super('This event is not part of a series.'); this.name = 'NotInSeriesError'; }
}

export type EventFormIntent = 'save' | 'publish' | 'publishSeries';

/**
 * Saves the whole edit form in one transaction: title/summary/body, project group, details and
 * area bookings (which follow the event's dates, see `syncEventAreas`). Any failure rolls back
 * every step; an unknown project throws ProjectNotFoundError. Callers own the permission check and should validate with `parseEventForm` first.
 */
export async function saveEvent(
  db: Db,
  input: { projectId: string; values: EventFormValues },
): Promise<{ overlaps: AreaOverlapWarning[] }> {
  const { projectId, values } = input;
  if (values.details.endsAt.getTime() <= values.details.startsAt.getTime()) throw new InvalidEventSpanError();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    await updateProjectMeta(txDb, { projectId, title: values.title, summary: values.summary, body: values.body });
    await setProjectGroup(txDb, { projectId, projectGroupId: values.projectGroupId });
    const old = await getEventDetails(txDb, projectId);
    await upsertEventDetails(txDb, { projectId, ...values.details });
    return syncEventAreas(txDb, {
      eventProjectId: projectId,
      areaIds: values.areaIds,
      oldSpan: old ? { from: old.startsAt, to: old.endsAt } : null,
      newSpan: { from: values.details.startsAt, to: values.details.endsAt },
    });
  });
}

/**
 * "Publish" on the edit form: saves the form, then publishes. The transition is checked before
 * anything is written, and a failing save throws before the status changes, so a failure never
 * leaves a published event with the old content. Callers own the permission and consent checks.
 */
export async function saveAndPublishEvent(
  db: Db,
  input: { projectId: string; values: EventFormValues; actorUserId: string },
): Promise<{ overlaps: AreaOverlapWarning[] }> {
  const current = await getProject(db, input.projectId);
  if (!ALLOWED_TRANSITIONS[current.status].includes('published')) throw new InvalidTransitionError(current.status, 'published');
  const result = await saveEvent(db, { projectId: input.projectId, values: input.values });
  await transitionStatus(db, { projectId: input.projectId, to: 'published', actorUserId: input.actorUserId });
  return result;
}

/**
 * "Publish all N dates" on a series date's edit form: saves this date's form (as Publish does), then
 * publishes every draft date of its series in one transaction (`publishSeries`). Checked before
 * anything is written: the event must be in a series and publishable from its status. If another
 * date cannot be published, this date's save stays but nothing is published. Callers own the
 * permission checks (manage on every draft date, see `assertCanPublishSeries`) and consent.
 */
export async function saveAndPublishSeries(
  db: Db,
  input: { projectId: string; values: EventFormValues; actorUserId: string },
): Promise<{ overlaps: AreaOverlapWarning[]; publishedCount: number }> {
  const current = await getProject(db, input.projectId);
  if (!current.seriesId) throw new NotInSeriesError();
  if (!ALLOWED_TRANSITIONS[current.status].includes('published')) throw new InvalidTransitionError(current.status, 'published');
  const result = await saveEvent(db, { projectId: input.projectId, values: input.values });
  const published = await publishSeries(db, { seriesId: current.seriesId, actorUserId: input.actorUserId });
  return { ...result, publishedCount: published.length };
}

/**
 * The edit form's submit: `save` saves; `publish` saves and publishes this event and `publishSeries`
 * saves and publishes every draft date of its series, for a public member. A private member's
 * Publish (either kind) still saves (so no typed edit is lost) but publishes nothing and reports
 * `needsConsent`, because publishing puts their name behind the event.
 */
export async function submitEventForm(
  db: Db,
  input: { projectId: string; values: EventFormValues; actorUserId: string; intent: EventFormIntent; isPublicMember: boolean },
): Promise<{ overlaps: AreaOverlapWarning[]; published: boolean; publishedCount: number; needsConsent: boolean }> {
  const { projectId, values, actorUserId } = input;
  if (input.intent === 'publishSeries') {
    const current = await getProject(db, projectId);
    if (!current.seriesId) throw new NotInSeriesError();
    if (input.isPublicMember) {
      const res = await saveAndPublishSeries(db, { projectId, values, actorUserId });
      return { ...res, published: true, needsConsent: false };
    }
  } else if (input.intent === 'publish' && input.isPublicMember) {
    return { ...(await saveAndPublishEvent(db, { projectId, values, actorUserId })), published: true, publishedCount: 1, needsConsent: false };
  }
  return { ...(await saveEvent(db, { projectId, values })), published: false, publishedCount: 0, needsConsent: input.intent !== 'save' };
}

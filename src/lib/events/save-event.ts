import { type Db } from '@/db';
import { syncEventAreas, type AreaOverlapWarning } from '@/lib/areas/booking-service';
import { actorById, hasPermissionOnAll, UpcomingEditNotAllowedError } from '@/lib/projects/authorization';
import {
  ALLOWED_TRANSITIONS, assertSeriesDraft, getProject, InvalidTransitionError, listLiveSeriesDatesFrom, NotInSeriesError, publishSeries, setProjectGroup,
  transitionStatus, updateProjectMeta,
} from '@/lib/projects/service';
import { getEventDetails, upsertEventDetails } from './details-service';
import type { EventFormValues } from './event-form';

export class InvalidEventSpanError extends Error {
  constructor(message = 'The end must be after the start.') { super(message); this.name = 'InvalidEventSpanError'; }
}

export { NotInSeriesError };

export type EventFormIntent = 'save' | 'publish' | 'publishSeries';

export type SaveEventInput = {
  projectId: string;
  values: EventFormValues;
  /** Also copy the content (not the dates) to the later live dates of this date's series; see `saveEvent`. */
  applyToUpcoming?: boolean;
  /** Required with `applyToUpcoming`: whose edit permission on the later dates is checked. */
  actorUserId?: string;
};

/**
 * Saves the whole edit form in one transaction: title/summary/body, project group, details and
 * area bookings (which follow the event's dates, see `syncEventAreas`). Any failure rolls back
 * every step; an unknown project throws ProjectNotFoundError. Callers own the permission check on
 * this event and should validate with `parseEventForm` first.
 *
 * With `applyToUpcoming` (series dates only, otherwise NotInSeriesError) the same transaction also
 * copies title, summary, body, capacity, price, price note, contact note, online link and the area
 * choice to every later date (`seriesIndex` greater) that is draft, published or closed. Each later
 * date keeps its own start/end and sign-up window, and its areas are synced for its own span. The
 * actor needs the edit permission on every one of those dates, checked here (UpcomingEditNotAllowedError,
 * nothing saved). `upcomingCount` is how many later dates were changed.
 */
export async function saveEvent(db: Db, input: SaveEventInput): Promise<{ overlaps: AreaOverlapWarning[]; upcomingCount: number }> {
  const { projectId, values } = input;
  if (values.details.endsAt.getTime() <= values.details.startsAt.getTime()) throw new InvalidEventSpanError();
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const later = input.applyToUpcoming ? await upcomingDatesToChange(txDb, projectId, input.actorUserId) : [];
    await updateProjectMeta(txDb, { projectId, title: values.title, summary: values.summary, body: values.body });
    await setProjectGroup(txDb, { projectId, projectGroupId: values.projectGroupId });
    const old = await getEventDetails(txDb, projectId);
    await upsertEventDetails(txDb, { projectId, ...values.details });
    const { overlaps } = await syncEventAreas(txDb, {
      eventProjectId: projectId,
      areaIds: values.areaIds,
      oldSpan: old ? { from: old.startsAt, to: old.endsAt } : null,
      newSpan: { from: values.details.startsAt, to: values.details.endsAt },
    });
    const v = values.details;
    for (const { project, details: own } of later) {
      await updateProjectMeta(txDb, { projectId: project.id, title: values.title, summary: values.summary, body: values.body });
      if (!own) continue; // no dates to keep or book areas for
      await upsertEventDetails(txDb, {
        projectId: project.id,
        startsAt: own.startsAt, endsAt: own.endsAt, signupOpensAt: own.signupOpensAt, signupClosesAt: own.signupClosesAt,
        showSignupsToParticipants: own.showSignupsToParticipants,
        hasCapacityLimit: v.hasCapacityLimit, capacity: v.capacity, priceSek: v.priceSek, priceNote: v.priceNote, contactNote: v.contactNote,
        onlineUrl: v.onlineUrl ?? null,
      });
      const span = { from: own.startsAt, to: own.endsAt };
      overlaps.push(...(await syncEventAreas(txDb, { eventProjectId: project.id, areaIds: values.areaIds, oldSpan: span, newSpan: span })).overlaps);
    }
    return { overlaps, upcomingCount: later.length };
  });
}

/** The later live dates "apply to upcoming" would change, after checking the series and the actor's edit permission on all of them. */
async function upcomingDatesToChange(txDb: Db, projectId: string, actorUserId: string | undefined) {
  if (!actorUserId) throw new Error('applyToUpcoming needs actorUserId');
  const current = await getProject(txDb, projectId);
  if (!current.seriesId) throw new NotInSeriesError();
  const later = await listLiveSeriesDatesFrom(txDb, current, { includeThis: false });
  if (!(await hasPermissionOnAll(txDb, later.map((d) => d.project.id), await actorById(txDb, actorUserId), 'editDetails'))) {
    throw new UpcomingEditNotAllowedError();
  }
  return later;
}

/**
 * "Publish" on the edit form: saves the form, then publishes. The transition is checked before
 * anything is written, and a failing save throws before the status changes, so a failure never
 * leaves a published event with the old content. Callers own the permission and consent checks.
 */
export async function saveAndPublishEvent(
  db: Db,
  input: { projectId: string; values: EventFormValues; actorUserId: string; applyToUpcoming?: boolean },
): Promise<{ overlaps: AreaOverlapWarning[]; upcomingCount: number }> {
  const current = await getProject(db, input.projectId);
  if (!ALLOWED_TRANSITIONS[current.status].includes('published')) throw new InvalidTransitionError(current.status, 'published');
  const result = await saveEvent(db, input);
  await transitionStatus(db, { projectId: input.projectId, to: 'published', actorUserId: input.actorUserId });
  return result;
}

/**
 * "Publish all N dates" on a series date's edit form: saves this date's form (as Publish does), then
 * publishes every draft date of its series in one transaction (`publishSeries`). Checked before
 * anything is written: the event must be a draft series date (`assertSeriesDraft`). If another
 * date cannot be published, this date's save stays but nothing is published. Callers own the
 * permission checks (manage on every draft date, see `assertCanPublishSeries`) and consent.
 */
export async function saveAndPublishSeries(
  db: Db,
  input: { projectId: string; values: EventFormValues; actorUserId: string; applyToUpcoming?: boolean },
): Promise<{ overlaps: AreaOverlapWarning[]; upcomingCount: number; publishedCount: number }> {
  const seriesId = assertSeriesDraft(await getProject(db, input.projectId));
  const result = await saveEvent(db, input);
  const published = await publishSeries(db, { seriesId, actorUserId: input.actorUserId });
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
  input: { projectId: string; values: EventFormValues; actorUserId: string; intent: EventFormIntent; isPublicMember: boolean; applyToUpcoming?: boolean },
): Promise<{ overlaps: AreaOverlapWarning[]; upcomingCount: number; published: boolean; publishedCount: number; needsConsent: boolean }> {
  const { projectId, values, actorUserId, applyToUpcoming } = input;
  if (input.intent === 'publishSeries') {
    const current = await getProject(db, projectId);
    if (!current.seriesId) throw new NotInSeriesError();
    if (input.isPublicMember) {
      const res = await saveAndPublishSeries(db, { projectId, values, actorUserId, applyToUpcoming });
      return { ...res, published: true, needsConsent: false };
    }
  } else if (input.intent === 'publish' && input.isPublicMember) {
    return { ...(await saveAndPublishEvent(db, { projectId, values, actorUserId, applyToUpcoming })), published: true, publishedCount: 1, needsConsent: false };
  }
  return { ...(await saveEvent(db, { projectId, values, actorUserId, applyToUpcoming })), published: false, publishedCount: 0, needsConsent: input.intent !== 'save' };
}

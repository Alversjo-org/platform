'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { notFound, redirect } from 'next/navigation';
import { getDb, schema } from '@/db';
import { sendNoticeEmail, sendSignupPromotedEmail } from '@/lib/email';
import { cancelEvent, cancelRestOfSeries, listReinvitable, markReinvited } from '@/lib/events/cancellation';
import { getEventDetails } from '@/lib/events/details-service';
import { formatEventSpan } from '@/lib/events/format';
import { loadEventOrNotFound } from '@/lib/events/load-event';
import { backOnNotice, cancelledNotice, joinEventDates } from '@/lib/events/notices';
import { cancelSignup, signUp, SignupNotOpenError } from '@/lib/events/signup-service';
import { assertEventPermission, assertSeriesPublishable, NotAuthorizedError } from '@/lib/projects/authorization';
import {
  duplicateEvent, EventCreationBlockedError, getProjectBySlug, IncompleteEventError, InvalidTransitionError, NotInSeriesError, publishSeries, transitionStatus,
} from '@/lib/projects/service';
import { requireEventAccess, requirePublicMember } from '@/lib/session';
import type { ProjectStatus } from '@/db/schema';

export async function duplicateEventAction(formData: FormData) {
  const user = await requireEventAccess();
  const slug = String(formData.get('slug'));
  const db = await getDb();
  const source = await loadEventOrNotFound(db, slug);
  let dup;
  try {
    await assertEventPermission(db, source.id, user, 'editDetails');
    dup = await duplicateEvent(db, { sourceProjectId: source.id, actorUserId: user.id });
  } catch (e) {
    if (e instanceof NotAuthorizedError) redirect(`/events/${slug}?error=${encodeURIComponent('You are not authorized to duplicate this event.')}`);
    if (e instanceof EventCreationBlockedError) redirect(`/events/${slug}?error=${encodeURIComponent('You are not allowed to create events.')}`);
    throw e;
  }
  redirect(`/events/${dup.slug}/edit`);
}

export async function signUpAction(formData: FormData) {
  const user = await requireEventAccess();
  const slug = String(formData.get('slug'));
  const db = await getDb();
  const project = await getProjectBySlug(db, slug);
  if (!project) notFound();
  try {
    await signUp(db, { eventProjectId: project.id, userId: user.id, seats: 1, note: null });
  } catch (e) {
    if (e instanceof SignupNotOpenError) redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath(`/events/${slug}`);
  redirect(`/events/${slug}`);
}

export async function cancelSignupAction(formData: FormData) {
  const user = await requireEventAccess();
  const slug = String(formData.get('slug'));
  const db = await getDb();
  const project = await getProjectBySlug(db, slug);
  if (!project) notFound();
  const { promoted } = await cancelSignup(db, { eventProjectId: project.id, userId: user.id });
  for (const row of promoted) {
    const [promotedUser] = await db.select().from(schema.user).where(eq(schema.user.id, row.userId));
    if (promotedUser) {
      await sendSignupPromotedEmail({
        to: promotedUser.email, eventTitle: project.title,
        eventUrl: `${process.env.PLATFORM_URL ?? 'http://localhost:3000'}/events/${slug}`,
      });
    }
  }
  revalidatePath(`/events/${slug}`);
  redirect(`/events/${slug}`);
}

async function transition(slug: string, to: ProjectStatus, onlyFrom?: ProjectStatus[]) {
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  try {
    await assertEventPermission(db, project.id, user, 'manage');
    if (onlyFrom && !onlyFrom.includes(project.status)) throw new InvalidTransitionError(project.status, to);
    await transitionStatus(db, { projectId: project.id, to, actorUserId: user.id });
  } catch (e) {
    if (e instanceof NotAuthorizedError || e instanceof InvalidTransitionError || e instanceof IncompleteEventError) {
      redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    }
    throw e;
  }
  revalidatePath(`/events/${slug}`);
  revalidatePath('/events');
  redirect(`/events/${slug}`);
}

export async function publishAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  await requirePublicMember(await requireEventAccess(), 'events', `/events/${slug}`); // publishing puts your name behind the event
  await transition(slug, 'published');
}

/**
 * "Publish all N dates" on a series date's page: a public member with manage on this date and on
 * every other draft date of the series publishes all draft dates in one transaction.
 */
export async function publishSeriesAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  const user = await requireEventAccess();
  await requirePublicMember(user, 'events', `/events/${slug}`); // publishing puts your name behind the events
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  try {
    const seriesId = await assertSeriesPublishable(db, project, user);
    await publishSeries(db, { seriesId, actorUserId: user.id });
  } catch (e) {
    if (e instanceof NotAuthorizedError || e instanceof NotInSeriesError || e instanceof InvalidTransitionError || e instanceof IncompleteEventError) {
      redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    }
    throw e;
  }
  revalidatePath('/events/[slug]', 'page');
  revalidatePath('/events');
  redirect(`/events/${slug}`);
}
async function eventNoticeInput(db: Awaited<ReturnType<typeof getDb>>, project: { id: string; title: string }, slug: string) {
  const details = await getEventDetails(db, project.id);
  return {
    title: project.title,
    when: details ? formatEventSpan(details.startsAt, details.endsAt) : 'the planned date',
    eventUrl: `${process.env.PLATFORM_URL ?? 'http://localhost:3000'}/events/${slug}`,
  };
}

async function mailAll(members: { email: string }[], notice: { subject: string; text: string }) {
  for (const m of members) {
    try {
      await sendNoticeEmail({ to: m.email, ...notice });
    } catch (err) {
      console.error('[events] notice e-mail failed', err); // never undo the cancellation / re-invite over a mail failure
    }
  }
}

export async function cancelEventAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  let cleared;
  let notice;
  try {
    await assertEventPermission(db, project.id, user, 'manage');
    // Built before the state change: if this read throws, nothing is cancelled yet and the press can be retried.
    notice = cancelledNotice(await eventNoticeInput(db, project, slug));
    ({ cleared } = await cancelEvent(db, { projectId: project.id, actorUserId: user.id }));
  } catch (e) {
    if (e instanceof NotAuthorizedError || e instanceof InvalidTransitionError) redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  await mailAll(cleared, notice);
  revalidatePath(`/events/${slug}`);
  revalidatePath('/events');
  redirect(`/events/${slug}`);
}

/**
 * "Cancel the rest of this series" on a date's page: needs manage on this date and on every date it
 * changes (checked again inside `cancelRestOfSeries`). Cancels this and the later published/closed
 * dates (sign-ups cleared), archives later drafts, then mails each cleared member once, listing all of
 * their cancelled dates. Mail failures are logged and never undo the cancellation.
 */
export async function cancelRestOfSeriesAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  let result;
  let noticeFor;
  try {
    await assertEventPermission(db, project.id, user, 'manage');
    // Built before the state change: if this read throws, nothing is cancelled yet. The per-member
    // date lists come back from cancelRestOfSeries, formatted before its first status change.
    const base = await eventNoticeInput(db, project, slug);
    noticeFor = (dates: string[]) => cancelledNotice({ ...base, when: joinEventDates(dates), dates });
    result = await cancelRestOfSeries(db, { projectId: project.id, actorUserId: user.id });
  } catch (e) {
    if (e instanceof NotAuthorizedError || e instanceof InvalidTransitionError || e instanceof NotInSeriesError) {
      redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    }
    throw e;
  }
  for (const member of result.cleared) await mailAll([member], noticeFor(member.dates));
  revalidatePath('/events/[slug]', 'page'); // every later date changed status too
  revalidatePath('/events');
  const n = result.cancelled.length + result.archived.length;
  const people = result.cleared.length;
  const notice = `Cancelled the rest of this series: ${n} ${n === 1 ? 'date' : 'dates'}. ${people} ${people === 1 ? 'person was' : 'people were'} e-mailed.`;
  redirect(`/events/${slug}?notice=${encodeURIComponent(notice)}`);
}

export async function reinviteAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await loadEventOrNotFound(db, slug);
  try {
    await assertEventPermission(db, project.id, user, 'manage');
  } catch (e) {
    if (e instanceof NotAuthorizedError) redirect(`/events/${slug}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  // Built before the state change: if this read throws, nobody is marked invited yet and the press can be retried.
  const notice = backOnNotice(await eventNoticeInput(db, project, slug));
  const candidates = await listReinvitable(db, project.id);
  // Only rows this call actually flips are mailed, so a double press sends nothing twice.
  const invited = await markReinvited(db, { projectId: project.id, userIds: candidates.map((c) => c.userId) });
  await mailAll(invited, notice);
  revalidatePath(`/events/${slug}`);
  redirect(`/events/${slug}`);
}
export async function closeEventAction(formData: FormData) {
  await transition(String(formData.get('slug')), 'closed');
}
export async function archiveEventAction(formData: FormData) {
  await transition(String(formData.get('slug')), 'archived');
}
/** Brings a cancelled or archived event back as a draft, so the organiser checks it before publishing again. */
export async function restoreEventAction(formData: FormData) {
  await transition(String(formData.get('slug')), 'draft', ['cancelled', 'archived']);
}
/** Opens sign-ups again on a closed event. Like publishing, it puts your name behind the event. */
export async function reopenEventAction(formData: FormData) {
  const slug = String(formData.get('slug'));
  await requirePublicMember(await requireEventAccess(), 'events', `/events/${slug}`);
  await transition(slug, 'published', ['closed']);
}

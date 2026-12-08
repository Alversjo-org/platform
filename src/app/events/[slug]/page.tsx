import { inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { Backdrop } from '@/components/backdrop';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
import { SeriesPublishChoice } from '@/components/events/series-publish-choice';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getDb, schema } from '@/db';
import { listEventAreas } from '@/lib/areas/booking-service';
import { listAreas } from '@/lib/areas/service';
import { eventCalendarFilePath, eventPageUrl } from '@/lib/events/calendar-export';
import { getEventDetails } from '@/lib/events/details-service';
import { googleCalendarUrl } from '@/lib/events/google-calendar';
import { isWebLink } from '@/lib/events/event-form';
import { formatEventSpan } from '@/lib/events/format';
import { countActiveSignups, listReinvitable } from '@/lib/events/cancellation';
import { listSignups } from '@/lib/events/signup-service';
import { oreToSek } from '@/lib/money';
import { ALLOWED_TRANSITIONS, getProjectBySlug } from '@/lib/projects/service';
import { cancelRestChoice, canViewEvent, getEventRole, listVisibleSeriesDates, seriesPublishChoice } from '@/lib/projects/authorization';
import { canSeeMember, visibleName } from '@/lib/members/privacy';
import { getOrCreateIcalToken } from '@/lib/members/service';
import { requireEventAccess } from '@/lib/session';
import { cn } from 'cn';
import {
  archiveEventAction, cancelEventAction, cancelRestOfSeriesAction, cancelSignupAction, closeEventAction, duplicateEventAction, publishAction, publishSeriesAction, reinviteAction, reopenEventAction,
  restoreEventAction, signUpAction,
} from './actions';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', published: 'Published', cancelled: 'Cancelled', closed: 'Closed', archived: 'Archived' };
// Avatar colours in the stack, after sun.
const STACK = ['bg-sun', 'bg-[#9ed8b4]', 'bg-[#f2a37a]', 'bg-[#b9a6f2]'];

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass flex flex-col gap-1 rounded-[22px] px-5 py-4">
      <span className="text-xs font-semibold tracking-[0.08em] text-white/65 uppercase">{label}</span>
      <span className="text-base font-semibold">{value}</span>
    </div>
  );
}

/** "Add to my calendar" (a file download) and "Add to Google Calendar", side by side, wrapping on narrow phones. */
function AddToCalendar({ icsHref, googleHref, className }: { icsHref: string; googleHref: string; className?: string }) {
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      <Button variant="outline" nativeButton={false} render={<a href={icsHref} download />}>Add to my calendar</Button>
      <Button variant="outline" nativeButton={false} render={<a href={googleHref} target="_blank" rel="noopener noreferrer" />}>Add to Google Calendar</Button>
    </div>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What "Cancel the rest of this series" will do, in the confirmation dialog. */
function restOfSeriesDescription(rest: { cancelCount: number; archiveCount: number; peopleCount: number }, total: number): string {
  const parts = [
    rest.cancelCount > 0 && `${plural(rest.cancelCount, 'published or closed date is', 'published or closed dates are')} cancelled; everyone signed up (${plural(rest.peopleCount, 'person', 'people')}) gets one e-mail listing their dates and their sign-ups are cleared.`,
    rest.archiveCount > 0 && `${plural(rest.archiveCount, 'draft date is', 'draft dates are')} archived.`,
  ].filter(Boolean).join(' ');
  return `This date and every later one (${plural(total, 'date', 'dates')}) are called off. ${parts} Earlier dates stay as they are. You can restore dates one by one later.`;
}

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { slug } = await params;
  const { error, notice } = await searchParams;
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await getProjectBySlug(db, slug);
  if (!project) notFound();
  const role = await getEventRole(db, project.id, user);
  if (!canViewEvent(project.status, role)) notFound();

  const details = await getEventDetails(db, project.id);
  const bookings = await listEventAreas(db, project.id);
  const areas = await listAreas(db);
  const isOrganiser = role !== null;
  const canManage = role === 'lead' || role === 'override';
  const allSignups = await listSignups(db, project.id);
  const reinvitable = canManage ? await listReinvitable(db, project.id) : [];
  const mySignup = allSignups.find((s) => s.userId === user.id && s.status !== 'cancelled' && s.status !== 'event_cancelled');
  const going = allSignups.filter((s) => s.status === 'going');
  const waitlisted = allSignups.filter((s) => s.status === 'waitlist');
  const goingSeats = going.reduce((n, s) => n + s.seats, 0);
  const waitlistSeats = waitlisted.reduce((n, s) => n + s.seats, 0);
  const signupUsers = allSignups.length > 0
    ? await db.select({ id: schema.user.id, name: schema.user.name, nickname: schema.user.nickname, email: schema.user.email, image: schema.user.image, isPublicMember: schema.user.isPublicMember })
      .from(schema.user).where(inArray(schema.user.id, allSignups.map((s) => s.userId)))
    : [];
  const people = new Map(signupUsers.map((u) => [u.id, u]));
  const showAttendeeList = isOrganiser || details?.showSignupsToParticipants;
  const allowedNext = ALLOWED_TRANSITIONS[project.status];
  const signupCount = canManage && allowedNext.includes('cancelled') ? await countActiveSignups(db, project.id) : 0;
  const peopleCount = `${signupCount} ${signupCount === 1 ? 'person' : 'people'}`;
  // Only the other dates this viewer may see (drafts to organisers, cancelled/archived to managers).
  const otherDates = await listVisibleSeriesDates(db, project, user);
  // "Publish all N dates" only for someone who may publish them all; otherwise the plain Publish.
  const choice = await seriesPublishChoice(db, project, user);
  const seriesDraftCount = choice.canPublishAll ? choice.draftCount : 0;
  // "Cancel the rest of this series" only for someone who manages every date it would change.
  const rest = canManage ? await cancelRestChoice(db, project, user) : null;
  const restDates = rest ? rest.cancelCount + rest.archiveCount : 0;
  const areaNames = [...new Set(bookings.map((b) => areas.find((a) => a.id === b.areaId)?.name ?? b.areaId))];
  // Calendar links carry only title, time, areas and the event page (never an online link).
  const calendarLinks = details && (
    <AddToCalendar
      icsHref={eventCalendarFilePath(project.slug, await getOrCreateIcalToken(db, user.id))}
      googleHref={googleCalendarUrl({
        title: project.title, startsAt: details.startsAt, endsAt: details.endsAt,
        eventUrl: eventPageUrl(project.slug), location: areaNames.length > 0 ? areaNames.join(', ') : null,
        online: details.onlineUrl !== null,
      })}
    />
  );
  // The online link is only ever rendered here, on a page that requires a logged-in member (requireEventAccess).
  // Re-checked as http(s) so a bad stored value can never become a script link.
  const joinOnline = details?.onlineUrl && isWebLink(details.onlineUrl) && project.status !== 'cancelled' && project.status !== 'archived' && (
    <Button size="lg" className="min-h-11" nativeButton={false} render={<a href={details.onlineUrl} target="_blank" rel="noopener noreferrer" />}>
      Join online
    </Button>
  );
  // Private members show as "A member" with no photo, except to organisers, member-admins and themselves.
  const seeAll = isOrganiser; // member-admins count as organisers here
  const shown = (u: { id: string; name: string; nickname: string | null; email: string; image: string | null; isPublicMember: boolean } | undefined) =>
    u && (seeAll || canSeeMember(user, u)) ? u : undefined;
  const stack = going.slice(0, 4).map((s) => people.get(s.userId));
  const counts = [`${goingSeats} going`, waitlistSeats > 0 ? `${waitlistSeats} on the waitlist` : null].filter(Boolean).join(' · ');

  const avatars = (
    <div className="flex -space-x-2">
      {stack.map((u, i) => (
        <Avatar key={u?.id ?? `private-${i}`} image={shown(u)?.image ?? null} name={shown(u)?.name ?? '?'} email={shown(u)?.email ?? ''} className={cn('size-10 text-sm text-ink ring-2 ring-night', STACK[i])} />
      ))}
      {going.length > stack.length && (
        <span className="flex size-10 items-center justify-center rounded-full bg-white text-sm font-semibold text-ink ring-2 ring-night">+{going.length - stack.length}</span>
      )}
    </div>
  );
  const signupForm = (size: 'lg' | 'default') => project.status === 'closed' ? (
    <p className="text-center text-sm font-semibold text-white/70">Sign-ups closed</p>
  ) : project.status === 'published' && (
    mySignup ? (
      <form action={cancelSignupAction}>
        <input type="hidden" name="slug" value={slug} />
        <Button type="submit" variant="outline" size={size} className="w-full">{size === 'lg' ? 'Cancel my place' : 'Cancel'}</Button>
      </form>
    ) : (
      <form action={signUpAction}>
        <input type="hidden" name="slug" value={slug} />
        <Button type="submit" size={size} className="w-full px-6">Sign up</Button>
      </form>
    )
  );

  return (
    <AppShell
      user={user}
      theme="dark"
      tabBar={false}
      backdrop={<Backdrop photo="night" wash="linear-gradient(180deg, rgb(10 6 26 / 0) 0%, rgb(10 6 26 / 0.9) 100%)" />}
      className="pb-36 md:pb-16"
    >
      <Link href="/events" aria-label="All events" className="glass flex size-11 items-center justify-center rounded-full text-xl md:hidden">←</Link>
      <Link href="/events" className="hidden self-start px-2 py-3 text-[15px] font-medium text-white/85 md:-mt-5 md:ml-8 md:block">← All events</Link>
      {error && <Alert variant="destructive" className="mt-4"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert role="status" className="mt-4"><AlertDescription>{notice}</AlertDescription></Alert>}

      <div className="flex min-h-[calc(100svh-15rem)] flex-col justify-end gap-8 md:min-h-[calc(100svh-23rem)] md:flex-row md:items-end md:justify-between md:px-10">
        <div className="flex max-w-[840px] flex-col items-start gap-4 md:gap-[18px]">
          <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', project.status === 'published' ? 'bg-sun/95 text-ink' : 'bg-white/15 text-white')}>
            {STATUS_LABEL[project.status] ?? project.status}
          </span>
          <h1 className="font-serif text-[40px] leading-[1.05] font-bold text-balance md:text-[64px]">{project.title}</h1>
          {project.summary && <p className="max-w-[640px] text-[17px] leading-relaxed text-white/85 md:text-[19px]">{project.summary}</p>}
          {details && (
            <div className="grid w-full grid-cols-2 gap-3 pt-3 md:flex md:w-auto md:flex-wrap">
              <Fact label="When" value={formatEventSpan(details.startsAt, details.endsAt)} />
              <Fact label="Capacity" value={details.hasCapacityLimit ? `${details.capacity} places` : 'No limit'} />
              <Fact label="Price" value={details.priceSek === 0 ? 'Free' : `${oreToSek(details.priceSek)} kr`} />
              {areaNames.length > 0 && <Fact label={areaNames.length > 1 ? 'Areas' : 'Area'} value={areaNames.join(', ')} />}
            </div>
          )}
          {joinOnline}
          {calendarLinks && <div className="md:hidden">{calendarLinks}</div>}
        </div>

        <aside className="glass hidden w-[380px] shrink-0 flex-col gap-4 rounded-[28px] p-8 md:flex">
          <h2 className="font-serif text-[28px] font-bold">Join us</h2>
          {stack.length > 0 && avatars}
          <p className="text-[15px] text-white/80">{counts}</p>
          {mySignup && <p className="text-[15px] font-semibold text-sun">{mySignup.status === 'going' ? 'You have a place.' : 'You’re on the waitlist.'}</p>}
          {signupForm('lg')}
          {calendarLinks && <div className="pt-2">{calendarLinks}</div>}
        </aside>
      </div>

      {project.body && project.body !== project.summary && (
        <section className="glass mt-8 max-w-[840px] rounded-[28px] p-6 md:mx-10 md:p-8">
          <p className="text-base leading-relaxed whitespace-pre-wrap text-white/90">{project.body}</p>
          {details?.priceNote && <p className="mt-3 text-sm text-white/70">Price: {details.priceNote}</p>}
        </section>
      )}

      {otherDates.length > 0 && (
        <section aria-labelledby="series-heading" className="glass mt-6 flex flex-col gap-3 rounded-[28px] p-6 md:mx-10 md:p-8">
          <h2 id="series-heading" className="font-serif text-xl font-bold">
            Part of a series: {otherDates.length} more {otherDates.length === 1 ? 'date' : 'dates'}
          </h2>
          <ul className="flex flex-col">
            {otherDates.map(({ project: date, details: d }) => (
              <li key={date.id}>
                <Link href={`/events/${date.slug}`} className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-2 py-2 text-[15px] font-medium hover:bg-white/10">
                  <span className="tabular">{formatEventSpan(d.startsAt, d.endsAt)}</span>
                  {date.status !== 'published' && (
                    <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold">{STATUS_LABEL[date.status] ?? date.status}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(isOrganiser || canManage) && (
        <section className="glass mt-6 flex flex-col gap-4 rounded-[28px] p-6 md:mx-10 md:p-8">
          <h2 className="font-serif text-xl font-bold">Organise</h2>
          <div className="flex flex-wrap gap-2">
            {isOrganiser && <Button variant="outline" nativeButton={false} render={<Link href={`/events/${slug}/edit`} />}>Edit</Button>}
            {isOrganiser && <form action={duplicateEventAction}><input type="hidden" name="slug" value={slug} /><Button type="submit" variant="outline">Duplicate as new event</Button></form>}
            {isOrganiser && <Button variant="outline" nativeButton={false} render={<a href={`/events/${slug}/signups.csv`} />}>Export sign-ups (CSV)</Button>}
            {canManage && project.status === 'draft' && allowedNext.includes('published') && (seriesDraftCount > 1
              ? <SeriesPublishChoice slug={slug} draftCount={seriesDraftCount} publishAll={publishSeriesAction} publishOne={publishAction} />
              : <form action={publishAction}><input type="hidden" name="slug" value={slug} /><Button type="submit" className="min-h-11">Publish</Button></form>)}
            {canManage && project.status === 'closed' && allowedNext.includes('published') && <form action={reopenEventAction}><input type="hidden" name="slug" value={slug} /><Button type="submit" className="min-h-11">Reopen sign-ups</Button></form>}
            {canManage && allowedNext.includes('draft') && (
              <ConfirmSubmit
                action={restoreEventAction} hidden={{ slug }}
                label="Restore" title="Restore this event?" confirmLabel="Restore"
                description="It goes back to draft so you can check it before publishing."
              />
            )}
            {canManage && allowedNext.includes('closed') && (
              <ConfirmSubmit
                action={closeEventAction} hidden={{ slug }} variant="outline"
                label="Close sign-ups" title="Close sign-ups?" confirmLabel="Close sign-ups"
                description="Sign-ups stop. The event stays listed and in calendars."
              />
            )}
            {canManage && allowedNext.includes('cancelled') && (
              <ConfirmSubmit
                action={cancelEventAction} hidden={{ slug }} variant="destructive"
                label="Cancel event" title="Cancel this event?" confirmLabel="Cancel event"
                description={`Everyone signed up (${peopleCount}) gets an e-mail that it's cancelled and their sign-up is cleared. You can restore it later.`}
              />
            )}
            {rest?.canCancel && (
              <ConfirmSubmit
                action={cancelRestOfSeriesAction} hidden={{ slug }} variant="destructive"
                label="Cancel the rest of this series" title="Cancel the rest of this series?" confirmLabel="Cancel the rest"
                description={restOfSeriesDescription(rest, restDates)}
              />
            )}
            {canManage && allowedNext.includes('archived') && (
              <ConfirmSubmit
                action={archiveEventAction} hidden={{ slug }} variant="outline"
                label="Archive" title="Archive this event?" confirmLabel="Archive"
                description="It disappears from Events. You can restore it from 'Archived and cancelled'."
              />
            )}
          </div>
          {canManage && reinvitable.length > 0 && (
            <form action={reinviteAction} className="flex flex-col items-start gap-3 border-t border-white/15 pt-4">
              <input type="hidden" name="slug" value={slug} />
              <p className="text-[15px] text-white/85">
                {reinvitable.length} {reinvitable.length === 1 ? 'person was' : 'people were'} signed up before it was cancelled. Let them know it’s back on
              </p>
              <Button type="submit">Let them know it’s back on</Button>
            </form>
          )}
        </section>
      )}

      {showAttendeeList && allSignups.some((s) => s.status !== 'cancelled' && s.status !== 'event_cancelled') && (
        <section className="glass mt-6 flex flex-col gap-3 rounded-[28px] p-6 md:mx-10 md:p-8">
          <h2 className="font-serif text-xl font-bold">Who’s coming</h2>
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Status</TableHead><TableHead>Seats</TableHead>{isOrganiser && <TableHead>Note</TableHead>}</TableRow></TableHeader>
              <TableBody>
                {allSignups.filter((s) => s.status !== 'cancelled' && s.status !== 'event_cancelled').map((s) => {
                  const u = people.get(s.userId);
                  return (
                    <TableRow key={s.userId}>
                      <TableCell>{seeAll && u ? u.nickname || u.name || u.email : visibleName(user, u)}</TableCell>
                      <TableCell>{s.status}</TableCell>
                      <TableCell className="tabular">{s.seats}</TableCell>
                      {isOrganiser && <TableCell>{s.note ?? '—'}</TableCell>}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
        </section>
      )}

      {/* Phones: Sign up lives in a bar fixed to the bottom, in place of the tab bar. */}
      {(project.status === 'published' || project.status === 'closed') && (
        <div className="glass fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex items-center gap-3 rounded-[32px] p-4 md:hidden">
          {!mySignup && stack.length > 0 && <div className="shrink-0">{avatars}</div>}
          <div className="min-w-0 flex-1">
            <p className={cn('truncate text-base font-semibold', mySignup && 'text-sun')}>
              {mySignup ? (mySignup.status === 'going' ? 'You have a place' : 'On the waitlist') : `${goingSeats} going`}
            </p>
            <p className="truncate text-sm text-white/70">
              {mySignup ? counts : project.status === 'closed' ? 'Sign-ups closed' : waitlistSeats > 0 ? `${waitlistSeats} on the waitlist` : 'Be one of them'}
            </p>
          </div>
          {project.status === 'published' && <div className="shrink-0">{signupForm('default')}</div>}
        </div>
      )}
    </AppShell>
  );
}

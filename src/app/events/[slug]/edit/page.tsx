import { notFound, redirect } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { Badge } from '@/components/ui/badge';
import type { AreaBookingRow } from '@/components/events/area-booking-list';
import { EventEditForm } from '@/components/events/event-edit-form';
import { getDb } from '@/db';
import { listAreas } from '@/lib/areas/service';
import { listEventAreas } from '@/lib/areas/booking-service';
import { countActiveSignups } from '@/lib/events/cancellation';
import { getEventDetails } from '@/lib/events/details-service';
import type { EventFormRaw } from '@/lib/events/event-form';
import { formatEventSpan } from '@/lib/events/format';
import { listProjectGroups } from '@/lib/project-groups/service';
import { assertEventPermission, getEventRole, NotAuthorizedError, seriesPublishChoice, upcomingEditChoice } from '@/lib/projects/authorization';
import { ALLOWED_TRANSITIONS, getProjectBySlug } from '@/lib/projects/service';
import { requireEventAccess } from '@/lib/session';
import { oreToSek } from '@/lib/money';
import { splitStockholmDateAndTime, utcToStockholmWallClock } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

function toLocalInput(date: Date | null | undefined): string {
  return date ? utcToStockholmWallClock(date) : '';
}

export default async function EditEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireEventAccess();
  const db = await getDb();
  const project = await getProjectBySlug(db, slug);
  if (!project) notFound();
  try {
    await assertEventPermission(db, project.id, user, 'editDetails');
  } catch (e) {
    if (e instanceof NotAuthorizedError) redirect('/events');
    throw e;
  }
  const role = await getEventRole(db, project.id, user);
  const canManage = role === 'lead' || role === 'override';
  const [details, bookings, areas, projectGroups, signupCount] = await Promise.all([
    getEventDetails(db, project.id), listEventAreas(db, project.id), listAreas(db), listProjectGroups(db), countActiveSignups(db, project.id),
  ]);
  // "Publish all N dates" only for someone who may publish them all; otherwise the plain Publish.
  const choice = await seriesPublishChoice(db, project, user);
  const seriesDraftCount = choice.canPublishAll ? choice.draftCount : 0;
  // "Also apply to the upcoming dates" only on a series date with later live dates this user may all edit.
  const upcoming = await upcomingEditChoice(db, project, user);
  const starts = details ? splitStockholmDateAndTime(details.startsAt) : { date: '', time: null };
  const ends = details ? splitStockholmDateAndTime(details.endsAt) : { date: '', time: null };

  const initial: EventFormRaw = {
    title: project.title,
    summary: project.summary ?? '',
    body: project.body ?? '',
    projectGroupId: project.projectGroupId ?? '',
    startsDate: starts.date,
    startsTime: starts.time ?? '',
    endsDate: ends.date,
    endsTime: ends.time ?? '',
    capacityMode: (details?.hasCapacityLimit ?? true) ? 'limited' : 'unlimited',
    capacity: details?.capacity != null ? String(details.capacity) : '',
    signupOpensAt: toLocalInput(details?.signupOpensAt),
    signupClosesAt: toLocalInput(details?.signupClosesAt),
    priceKr: String(details ? oreToSek(details.priceSek) : 0),
    priceNote: details?.priceNote ?? '',
    contactNote: details?.contactNote ?? '',
    onlineUrl: details?.onlineUrl ?? '',
    ...(details?.showSignupsToParticipants ? { showSignupsToParticipants: 'on' } : {}),
    areaIds: bookings.map((b) => b.areaId),
  };

  const areaName = new Map(areas.map((a) => [a.id, a.name]));
  const rows: AreaBookingRow[] = bookings.map((b) => ({
    id: b.id,
    areaId: b.areaId,
    areaName: areaName.get(b.areaId) ?? b.areaId,
    spanLabel: formatEventSpan(b.from, b.to),
    differsFromEvent: !!details && (b.from.getTime() !== details.startsAt.getTime() || b.to.getTime() !== details.endsAt.getTime()),
  }));
  const bookedAreaIds = new Set(bookings.map((b) => b.areaId));

  return (
    <AppShell user={user} className="md:px-20 [&>*]:max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 font-serif text-[36px] leading-tight font-bold break-words md:text-[52px]">Edit: {project.title}</h1>
        <Badge variant="secondary">{project.status}</Badge>
      </div>
      <EventEditForm
        slug={slug}
        status={project.status}
        allowedNext={ALLOWED_TRANSITIONS[project.status]}
        canManage={canManage}
        seriesDraftCount={seriesDraftCount}
        upcomingCount={upcoming.canApply ? upcoming.count : 0}
        signupCount={signupCount}
        initial={initial}
        projectGroups={projectGroups}
        bookings={rows}
        unbookedAreas={areas.filter((a) => !bookedAreaIds.has(a.id))}
      />
    </AppShell>
  );
}

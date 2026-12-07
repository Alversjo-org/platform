import { AppShell } from '@/components/app-shell';
import { EventCreateForm } from '@/components/events/event-create-form';
import { getDb } from '@/db';
import { listAreas } from '@/lib/areas/service';
import { listProjectGroups } from '@/lib/project-groups/service';
import { requireEventAccess } from '@/lib/session';
import { createEventAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ area?: string }> }) {
  const user = await requireEventAccess();
  const { area } = await searchParams;
  const db = await getDb();
  const [areas, projectGroups] = await Promise.all([listAreas(db), listProjectGroups(db)]);
  return (
    <AppShell user={user} className="md:px-20">
      <h1 className="mb-4 font-serif text-[36px] leading-tight font-bold md:text-[52px]">New event</h1>
      <EventCreateForm action={createEventAction} areas={areas} projectGroups={projectGroups} initialAreaId={area} />
    </AppShell>
  );
}

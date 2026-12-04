import { AppShell } from '@/components/app-shell';
import { MapView } from '@/components/map/map-view';
import { getDb } from '@/db';
import { listUpcomingAreaBookings } from '@/lib/areas/booking-service';
import { listMappedAreas } from '@/lib/map/area-geometry';
import { listMapFeatures, toMapFeatureData } from '@/lib/map/features';
import { buildMapAreaData } from '@/lib/map/view-model';
import { canSeeEvents, hasAnyRole, MAPPER_ROLES, requirePaidMember } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function MapPage({ searchParams }: { searchParams: Promise<{ area?: string }> }) {
  const user = await requirePaidMember();
  const { area } = await searchParams;
  const db = await getDb();
  const [mapped, features, bookings] = await Promise.all([
    listMappedAreas(db),
    listMapFeatures(db),
    // Bookings name events, so only those who can see events get them.
    canSeeEvents(user).then((ok) => (ok ? listUpcomingAreaBookings(db, new Date()) : [])),
  ]);
  const areas = buildMapAreaData(mapped, bookings);
  return (
    <AppShell user={user} theme="dark">
      <h1 className="sr-only">Map</h1>
      <MapView areas={areas} features={toMapFeatureData(features)} canEditFeatures={hasAnyRole(user, MAPPER_ROLES)} canEditOutlines={hasAnyRole(user, MAPPER_ROLES)} initialSelectedId={area ?? null} />
    </AppShell>
  );
}

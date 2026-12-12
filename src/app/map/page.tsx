import { AppShell } from '@/components/app-shell';
import { MapView } from '@/components/map/map-view';
import { getDb } from '@/db';
import { listUpcomingAreaBookings } from '@/lib/areas/booking-service';
import { listMappedAreas } from '@/lib/areas/service';
import { listMapFeatures, toMapFeatureData, withoutAreas } from '@/lib/map/features';
import { buildMapAreaData } from '@/lib/map/view-model';
import { parseMapLayers, parseMapView } from '@/lib/map/view-params';
import { listPinnedTasks, toTaskPins } from '@/lib/tasks/map-pins';
import { canSeeEvents, hasAnyRole, MAPPER_ROLES, requirePaidMember } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function MapPage({ searchParams }: { searchParams: Promise<{ area?: string; lat?: string; lon?: string; zoom?: string; layers?: string | string[] }> }) {
  const user = await requirePaidMember();
  const sp = await searchParams;
  const { area } = sp;
  const db = await getDb();
  const [mapped, features, bookings, pinnable] = await Promise.all([
    listMappedAreas(db),
    listMapFeatures(db),
    // Bookings name events, so only those who can see events get them.
    canSeeEvents(user).then((ok) => (ok ? listUpcomingAreaBookings(db, new Date()) : [])),
    listPinnedTasks(db),
  ]);
  const areas = buildMapAreaData(mapped, bookings);
  // Areas are drawn from `areas` (with their bookings), not as plain features.
  const featureData = withoutAreas(toMapFeatureData(features));
  return (
    <AppShell user={user} theme="dark">
      <h1 className="sr-only">Map</h1>
      <MapView areas={areas} features={featureData} canEditFeatures={hasAnyRole(user, MAPPER_ROLES)} canEditOutlines={hasAnyRole(user, MAPPER_ROLES)} initialSelectedId={area ?? null} taskPins={toTaskPins(pinnable, featureData)} initialView={parseMapView(sp)} initialLayers={parseMapLayers(sp.layers)} />
    </AppShell>
  );
}

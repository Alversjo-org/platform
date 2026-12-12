import { getDb } from '@/db';
import { FEATURE_KINDS } from '@/lib/map/feature-kinds';
import { listMapFeatures, toMapFeatureData, withoutAreas } from '@/lib/map/features';
import { getSessionUser, isPaidMember } from '@/lib/session';

/** Every map feature but areas (places, borders, paths, zones) as GeoJSON; areas are in /map/areas.geojson. Members only. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response('Log in to download map data.', { status: 401 });
  if (!(await isPaidMember(user))) return new Response('Map data is for paying members.', { status: 403 });
  const features = withoutAreas(toMapFeatureData(await listMapFeatures(await getDb())));
  const fc = {
    type: 'FeatureCollection',
    features: features.map((f) => ({
      type: 'Feature',
      id: f.id,
      geometry: f.geometry,
      properties: { ...f.properties, id: f.id, kind: f.kind, layer: FEATURE_KINDS[f.kind].layer, name: f.name, description: f.description },
    })),
  };
  return new Response(JSON.stringify(fc), {
    headers: {
      'Content-Type': 'application/geo+json; charset=utf-8',
      'Content-Disposition': 'inline; filename="alversjo-features.geojson"',
      'Cache-Control': 'private, no-store',
    },
  });
}

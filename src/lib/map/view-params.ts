import { MEMBER_MAP_LAYERS, type MapLayerId } from './feature-kinds';
import { isInsideSite } from './geometry';

export type MapViewParams = { lat: number; lon: number; zoom: number };

const DEFAULT_ZOOM = 19;

function num(v: string | string[] | undefined): number | null {
  const s = Array.isArray(v) ? v[0] : v;
  if (typeof s !== 'string' || s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** `/map?lat=..&lon=..&zoom=..`: a centre inside the site box (zoom clamped to 1..22), or null if invalid. */
export function parseMapView(sp: { lat?: string | string[]; lon?: string | string[]; zoom?: string | string[] }): MapViewParams | null {
  const lat = num(sp.lat);
  const lon = num(sp.lon);
  if (lat === null || lon === null || !isInsideSite(lon, lat)) return null;
  const z = num(sp.zoom);
  return { lat, lon, zoom: Math.min(22, Math.max(1, z ?? DEFAULT_ZOOM)) };
}

const LAYER_IDS = new Set<string>(MEMBER_MAP_LAYERS.map((l) => l.id));

/** `/map?layers=tasks,paths`: the known layer ids, in order and once each; unknown ids are ignored. */
export function parseMapLayers(v: string | string[] | undefined): MapLayerId[] {
  const s = Array.isArray(v) ? v[0] : v;
  if (typeof s !== 'string') return [];
  const out: MapLayerId[] = [];
  for (const raw of s.split(',')) {
    const id = raw.trim();
    if (LAYER_IDS.has(id) && !out.includes(id as MapLayerId)) out.push(id as MapLayerId);
  }
  return out;
}

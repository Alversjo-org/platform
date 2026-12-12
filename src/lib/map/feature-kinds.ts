/**
 * What can be put on the map, areas included. Each kind belongs to one layer in the map's layer
 * switcher and has one shape family. Safe to import from client code.
 */
export type ShapeFamily = 'point' | 'line' | 'polygon';

export const MAP_LAYERS = [
  // The member map draws areas itself (booking colours, labels) behind its own Areas toggle;
  // this entry is for the editor's list and map.
  { id: 'areas', label: 'Areas', defaultOn: false },
  { id: 'borders', label: 'Property border', defaultOn: false },
  { id: 'places', label: 'Places (barns, water, toilets)', defaultOn: false },
  { id: 'buildings', label: 'Buildings', defaultOn: false },
  { id: 'water', label: 'Lakes & water protection zone', defaultOn: false },
  { id: 'paths', label: 'Paths', defaultOn: false },
  { id: 'biotopes', label: 'Protected biotopes', defaultOn: false },
  { id: 'flood', label: 'Flood-prone spots', defaultOn: false },
  { id: 'neighbours', label: 'Neighbours', defaultOn: false },
  { id: 'sound', label: 'Sound zones', defaultOn: false },
  // Not a feature layer: task pins (see lib/tasks/map-pins).
  { id: 'tasks', label: 'Tasks', defaultOn: false },
] as const;
export type MapLayerId = (typeof MAP_LAYERS)[number]['id'];

/** The member map's Layers panel and `?layers=`: areas there are their own toggle, not a feature layer. */
export const MEMBER_MAP_LAYERS = MAP_LAYERS.filter((l) => l.id !== 'areas');

type KindInfo = { label: string; layer: MapLayerId; shape: ShapeFamily; color: string };

export const FEATURE_KINDS = {
  // Bookable for events; capacity and bookable live in the `area` table (same id).
  area: { label: 'Area', layer: 'areas', shape: 'polygon', color: '#f2a37a' },
  venue: { label: 'Building / venue', layer: 'places', shape: 'point', color: '#f97316' },
  water: { label: 'Drinking water', layer: 'places', shape: 'point', color: '#0ea5e9' },
  toilet: { label: 'Toilet', layer: 'places', shape: 'point', color: '#a855f7' },
  biotope: { label: 'Protected biotope', layer: 'biotopes', shape: 'point', color: '#16a34a' },
  flood: { label: 'Flood-prone spot', layer: 'flood', shape: 'point', color: '#2563eb' },
  neighbour: { label: 'Neighbour', layer: 'neighbours', shape: 'point', color: '#dc2626' },
  property: { label: 'Property border', layer: 'borders', shape: 'polygon', color: '#facc15' },
  'nature-reserve': { label: 'Nature reserve', layer: 'borders', shape: 'polygon', color: '#4ade80' },
  building: { label: 'Building outline', layer: 'buildings', shape: 'polygon', color: '#ef4444' },
  lake: { label: 'Lake', layer: 'water', shape: 'polygon', color: '#0284c7' },
  'water-protection': { label: 'Water protection zone', layer: 'water', shape: 'polygon', color: '#38bdf8' },
  path: { label: 'Path', layer: 'paths', shape: 'line', color: '#fde68a' },
  'sound-zone': { label: 'Sound zone', layer: 'sound', shape: 'polygon', color: '#e89422' },
} as const satisfies Record<string, KindInfo>;

export type FeatureKind = keyof typeof FEATURE_KINDS;

export function isFeatureKind(k: unknown): k is FeatureKind {
  return typeof k === 'string' && Object.hasOwn(FEATURE_KINDS, k);
}

/**
 * Kinds a feature can be given in the editor: the same shape family, so it needn't be redrawn.
 * An area has bookings, so it can't become something else, nor something else become an area;
 * only a new shape can be either.
 */
export function kindsForShape(shape: ShapeFamily, current?: FeatureKind): FeatureKind[] {
  if (current === 'area') return ['area'];
  return (Object.keys(FEATURE_KINDS) as FeatureKind[])
    .filter((k) => FEATURE_KINDS[k].shape === shape && (current === undefined || k !== 'area'));
}

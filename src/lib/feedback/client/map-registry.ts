import type { Map as LeafletMap } from 'leaflet';

/**
 * Maps that pin mode can place a pin on. A map's DOM moves with every pan and zoom, so a pin on
 * it stores the coordinate under the click (and the clicked map feature) as well as the DOM anchor.
 * Only types come from Leaflet: it touches `window` on import, and this runs during SSR too.
 */
const maps = new Set<LeafletMap>();
const watchers = new Set<(maps: LeafletMap[]) => void>();

function notify() {
  const list = [...maps];
  for (const w of watchers) w(list);
}

export type FeedbackMapPoint = { lon: number; lat: number; featureId: string | null };

/** Called by a map component once its Leaflet map exists; returns the matching unregister. */
export function registerFeedbackMap(map: LeafletMap): () => void {
  maps.add(map);
  notify();
  return () => {
    maps.delete(map);
    notify();
  };
}

/**
 * Calls `listener` with the registered maps now and on every change (maps load lazily, so they
 * often register after whoever wants to draw on them). Returns the matching stop.
 */
export function watchFeedbackMaps(listener: (maps: LeafletMap[]) => void): () => void {
  watchers.add(listener);
  listener([...maps]);
  return () => {
    watchers.delete(listener);
  };
}

/** The coordinate under a screen point, or null when the point isn't inside a registered map. */
export function mapPointAt(clientX: number, clientY: number): { lon: number; lat: number } | null {
  for (const map of maps) {
    const r = map.getContainer().getBoundingClientRect();
    if (inside(r, clientX, clientY)) return pointOn(map, r, clientX, clientY);
  }
  return null;
}

/**
 * What a pin on a map stores when `target` (the clicked element) is inside a registered map:
 * the map's container (its DOM anchor), the coordinate, and the id of the clicked feature layer
 * (`feature.id`, set on map_feature rows by FeatureLayers) with its name for the label.
 */
export function mapPinAt(target: Element, clientX: number, clientY: number):
  { container: HTMLElement; map: FeedbackMapPoint; featureName: string | null } | null {
  for (const map of maps) {
    const container = map.getContainer();
    if (!container.contains(target)) continue;
    // A keyboard pick uses the element's centre, which may lie off the map area: no coordinate then.
    const r = container.getBoundingClientRect();
    if (!inside(r, clientX, clientY)) return null;
    const point = pointOn(map, r, clientX, clientY);
    const feature = clickedFeature(map, target);
    const id = feature?.id;
    return {
      container,
      map: { ...point, featureId: typeof id === 'string' || typeof id === 'number' ? String(id) : null },
      featureName: typeof feature?.properties?.name === 'string' && feature.properties.name ? feature.properties.name : null,
    };
  }
  return null;
}

function inside(r: DOMRect, x: number, y: number): boolean {
  return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}

function pointOn(map: LeafletMap, r: DOMRect, clientX: number, clientY: number): { lon: number; lat: number } {
  const ll = map.containerPointToLatLng([clientX - r.left, clientY - r.top]);
  return { lon: ll.lng, lat: ll.lat };
}

type FeatureLike = { id?: unknown; properties?: { name?: unknown } | null };

/** The GeoJSON feature of the layer whose element (marker icon or SVG path) holds `target`. */
function clickedFeature(map: LeafletMap, target: Element): FeatureLike | null {
  let found: FeatureLike | null = null;
  map.eachLayer((layer) => {
    if (found) return;
    const l = layer as unknown as { feature?: FeatureLike; getElement?: () => Element | undefined };
    if (!l.feature || typeof l.getElement !== 'function') return;
    const el = l.getElement();
    if (el && el.contains(target)) found = l.feature;
  });
  return found;
}

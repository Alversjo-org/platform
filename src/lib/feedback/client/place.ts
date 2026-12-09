import type { FeedbackAnchor } from '@/db/schema';
import { resolveAnchor, type ResolveOptions } from './resolve';

type PlaceablePin = { id: string; anchor: FeedbackAnchor | null; map: { lon: number; lat: number } | null };

export type Placement<P> = {
  pin: P;
  /** 1-based position in the page's list, so numbers don't shift when one pin can't be placed. */
  number: number;
  /** A dot on this element, unless the pin goes on a map. */
  dot: { el: Element; approximate: boolean } | null;
  onMap: boolean;
};

/**
 * Where each pin goes now: a map pin on the page's map (when one is registered), any other pin
 * on the element its anchor resolves to. The rest are returned as `unplaced` ids.
 */
export function placePins<P extends PlaceablePin>(
  doc: Document,
  pins: P[],
  { mapsAvailable, ...options }: { mapsAvailable: boolean } & ResolveOptions,
): { placed: Placement<P>[]; unplaced: string[] } {
  const placed: Placement<P>[] = [];
  const unplaced: string[] = [];
  pins.forEach((pin, i) => {
    if (pin.map) {
      if (mapsAvailable) placed.push({ pin, number: i + 1, dot: null, onMap: true });
      else unplaced.push(pin.id);
      return;
    }
    const found = pin.anchor ? resolveAnchor(doc, pin.anchor, options) : null;
    if (found) placed.push({ pin, number: i + 1, dot: { el: found.el, approximate: found.approximate }, onMap: false });
    else unplaced.push(pin.id);
  });
  return { placed, unplaced };
}

'use client';

import type { Map as LeafletMap, Marker } from 'leaflet';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { cn } from 'cn';
import { watchFeedbackMaps } from '@/lib/feedback/client/map-registry';
import { placePins, type Placement } from '@/lib/feedback/client/place';
import {
  getHidePins, getShowAllPins, PINS_CHANGED_EVENT, pinsUrl, recordPlacement, subscribePinPrefs, visiblePins, type PinView,
} from '@/lib/feedback/client/pin-state';
import { pinPosition } from '@/lib/feedback/client/resolve';
import { STATUS_LABELS } from '@/lib/feedback/labels';
import type { PagePin } from '@/lib/feedback/pins';

/** Only after this long is a pin that still can't be placed remembered as "couldn't find its place". */
const SETTLE_MS = 2000;
const REPLACE_DEBOUNCE_MS = 300;
const POPOVER_W = 260;

type Point = { x: number; y: number };
type Placed = Placement<PagePin>;

/**
 * The member's own open notes on this page as small numbered dots (board users: everyone's, after
 * "Show feedback on this page"; and the one opened from the board with `?feedback=<id>`). Dots
 * follow their element on scroll, resize and DOM changes; map pins are Leaflet markers on the
 * page's map. Pins that can't be placed are remembered in localStorage for My feedback.
 */
export function PagePins({ isBoard }: { isBoard: boolean }) {
  const pathname = usePathname();
  const focus = useSearchParams().get('feedback');
  const hide = useSyncExternalStore(subscribePinPrefs, getHidePins, () => false);
  const showAll = useSyncExternalStore(subscribePinPrefs, getShowAllPins, () => false);
  const view: PinView = useMemo(() => ({ isBoard, showAll, hide, focus }), [isBoard, showAll, hide, focus]);
  const url = pinsUrl(pathname, view);

  // Bumped when a note is sent from this page, to fetch again.
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener(PINS_CHANGED_EVENT, bump);
    return () => window.removeEventListener(PINS_CHANGED_EVENT, bump);
  }, []);
  const [loaded, setLoaded] = useState<{ url: string; pins: PagePin[] } | null>(null);
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    fetch(url, { cache: 'no-store', signal: abort.signal })
      .then((r) => (r.ok ? r.json() as Promise<PagePin[]> : []))
      .then((pins) => setLoaded({ url, pins }))
      .catch(() => {});
    return () => abort.abort();
  }, [url, version]);
  const fetched = url && loaded?.url === url ? loaded.pins : null;
  const pins = useMemo(() => (fetched ? visiblePins(fetched, view) : NONE), [fetched, view]);

  const [maps, setMaps] = useState<LeafletMap[]>([]);
  useEffect(() => watchFeedbackMaps(setMaps), []);

  // Kept with the pins it was computed for, so a new pin list never shows stale dots.
  const [placement, setPlacement] = useState<{ pins: PagePin[]; placed: Placed[] } | null>(null);
  const placed = placement?.pins === pins ? placement.placed : NO_PLACEMENTS;
  const [, remeasure] = useReducer((n: number) => n + 1, 0);

  // Place now, again on noticeable DOM changes (debounced), and remember the unplaced ones only
  // once the page has had time to settle.
  useEffect(() => {
    if (pins.length === 0) return;
    const place = (settled: boolean) => {
      const result = placePins(document, pins, { mapsAvailable: maps.length > 0 });
      setPlacement({ pins, placed: result.placed });
      recordPlacement({ placed: result.placed.map((p) => p.pin.id), unplaced: settled ? result.unplaced : [] });
    };
    place(false);
    let settled = false;
    const settle = window.setTimeout(() => {
      settled = true;
      place(true);
    }, SETTLE_MS);
    let debounce: number | undefined;
    const observer = new MutationObserver((records) => {
      if (records.every(isOwnOrMapMutation)) return;
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => place(settled), REPLACE_DEBOUNCE_MS);
    });
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'style'],
    });
    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
      window.clearTimeout(debounce);
    };
  }, [pins, maps]);

  // Dots move with their element: re-measure once per frame at most on scroll and resize.
  useEffect(() => {
    if (placed.length === 0) return;
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        remeasure();
      });
    };
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    for (const m of maps) m.on('move zoom', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      for (const m of maps) m.off('move zoom', schedule);
    };
  }, [placed, maps]);

  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = useCallback((id: string) => setOpenId((cur) => (cur === id ? null : id)), []);
  const label = (pin: PagePin) => `${isBoard ? 'Feedback' : 'Your note'}: ${pin.bodyPreview}`;
  const labelRef = useRef(label);
  useEffect(() => {
    labelRef.current = label;
  });

  const onMap = placed.filter((p) => p.onMap);
  useMapMarkers(maps, onMap, focus, toggle, labelRef);

  // `?feedback=<id>`: bring the pin into view once, when it is first placed.
  const focused = useRef<string | null>(null);
  const focusPlacement = placed.find((p) => p.pin.id === focus);
  useEffect(() => {
    if (!focusPlacement || focused.current === focusPlacement.pin.id) return;
    focused.current = focusPlacement.pin.id;
    if (focusPlacement.dot) focusPlacement.dot.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    else if (focusPlacement.pin.map) {
      const { lat, lon } = focusPlacement.pin.map;
      maps[0]?.getContainer().scrollIntoView({ block: 'center', behavior: 'smooth' });
      maps[0]?.setView([lat, lon], Math.max(maps[0].getZoom(), 17));
    }
  }, [focusPlacement, maps]);

  const open = placed.find((p) => p.pin.id === openId) ?? null;
  const openPoint = open ? pointOf(open) : null;

  if (placed.length === 0) return null;
  return createPortal(
    <>
      {placed.filter((p) => p.dot?.el.isConnected).map((p) => (
        <PinDot
          key={p.pin.id}
          placement={p}
          point={pinPosition(p.dot!.el, p.pin.anchor!.offset)}
          label={label(p.pin)}
          focused={p.pin.id === focus}
          open={p.pin.id === openId}
          onToggle={() => toggle(p.pin.id)}
        />
      ))}
      {open && openPoint && (
        <PinPopover
          key={open.pin.id}
          placement={open}
          point={openPoint}
          isBoard={isBoard}
          onClose={(refocus) => {
            setOpenId(null);
            if (refocus) pinElement(open.pin.id)?.focus();
          }}
        />
      )}
    </>,
    document.body,
  );
}

const NONE: PagePin[] = [];
const NO_PLACEMENTS: Placed[] = [];

/** Mutations of the pins themselves or of map panes (tiles, markers) don't move anything we pin. */
function isOwnOrMapMutation(r: MutationRecord): boolean {
  const el = r.target instanceof Element ? r.target : r.target.parentElement;
  return !el || el.closest('[data-feedback-ui], .leaflet-pane') !== null;
}

/** A pin's dot or map marker (both carry `data-feedback-pin`). */
function pinElement(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-feedback-pin="${CSS.escape(id)}"]`);
}

/** Where a pin is, in page coordinates: its dot, or the centre of its map marker. */
function pointOf(p: Placed): Point | null {
  if (p.dot) return p.dot.el.isConnected ? pinPosition(p.dot.el, p.pin.anchor!.offset) : null;
  const marker = pinElement(p.pin.id);
  if (!marker) return null;
  const r = marker.getBoundingClientRect();
  return { x: r.left + r.width / 2 + window.scrollX, y: r.top + r.height / 2 + window.scrollY };
}

const DOT = 'flex size-6 items-center justify-center rounded-full border-2 border-white bg-red-500 text-[11px] font-bold text-white shadow-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-sky-500';
const APPROXIMATE = 'border-dashed border-red-900 bg-red-500/80';
const FOCUSED = 'ring-4 ring-amber-300';

function PinDot({ placement, point, label, focused, open, onToggle }: {
  placement: Placed; point: Point; label: string; focused: boolean; open: boolean; onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-feedback-ui
      data-feedback-pin={placement.pin.id}
      aria-label={label}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onToggle}
      className={cn('absolute z-30 -translate-x-1/2 -translate-y-1/2', DOT, placement.dot?.approximate && APPROXIMATE, focused && FOCUSED)}
      style={{ left: point.x, top: point.y }}
    >
      {placement.number}
    </button>
  );
}

function PinPopover({ placement, point, isBoard, onClose }: {
  placement: Placed; point: Point; isBoard: boolean; onClose: (refocus: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close.current(true);
    };
    const outside = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node) || ref.current?.contains(t)) return;
      // A press on this pin's own dot toggles it closed through its click handler.
      if (t instanceof Element && t.closest(`[data-feedback-pin="${CSS.escape(placement.pin.id)}"]`)) return;
      close.current(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [placement.pin.id]);

  const { pin } = placement;
  const left = Math.max(window.scrollX + 8, Math.min(point.x - 16, window.scrollX + document.documentElement.clientWidth - POPOVER_W - 8));
  const title = isBoard ? 'Feedback' : 'Your note';
  return (
    <div
      ref={ref}
      data-feedback-ui
      role="dialog"
      aria-label={`${title} ${placement.number}`}
      className="absolute z-40 flex flex-col gap-2 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
      style={{ left, top: point.y + 18, width: POPOVER_W }}
    >
      <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{title} {placement.number}</span>
        <span>{STATUS_LABELS[pin.status]}</span>
      </p>
      <p className="break-words">{pin.bodyPreview}</p>
      {placement.dot?.approximate && <p className="text-xs text-muted-foreground">This note may have moved a little.</p>}
      <p className="text-xs text-muted-foreground">
        {pin.replies === 0 ? 'No replies yet' : pin.replies === 1 ? '1 reply' : `${pin.replies} replies`}
      </p>
      <Link
        href={isBoard ? `/feedback?card=${encodeURIComponent(pin.id)}` : '/feedback/mine'}
        className="font-semibold underline underline-offset-4"
      >
        {isBoard ? 'Open on the board' : 'Open in My feedback'}
      </Link>
    </div>
  );
}

/**
 * Map pins as Leaflet markers on every registered map (in practice the page has one). Leaflet is
 * imported lazily: it touches `window` on import.
 */
function useMapMarkers(
  maps: LeafletMap[],
  placed: Placed[],
  focus: string | null,
  onToggle: (id: string) => void,
  label: React.RefObject<(pin: PagePin) => string>,
) {
  // Re-create markers only when the set of map pins changes, not on every placement pass.
  const key = placed.map((p) => `${p.pin.id}:${p.number}`).join(',');
  const latest = useRef(placed);
  useEffect(() => {
    latest.current = placed;
  });
  useEffect(() => {
    const pins = latest.current;
    if (maps.length === 0 || pins.length === 0) return;
    let cancelled = false;
    const markers: Marker[] = [];
    void import('leaflet').then((L) => {
      if (cancelled) return;
      for (const map of maps) {
        for (const p of pins) {
          if (!p.pin.map) continue;
          const marker = L.marker([p.pin.map.lat, p.pin.map.lon], {
            icon: L.divIcon({
              className: '',
              html: `<span class="${cn(DOT, p.pin.id === focus && FOCUSED)}">${p.number}</span>`,
              iconSize: [24, 24],
              iconAnchor: [12, 12],
            }),
            keyboard: true,
            zIndexOffset: 1000,
          }).on('click', () => onToggle(p.pin.id)).addTo(map);
          const el = marker.getElement();
          if (el) {
            el.setAttribute('data-feedback-ui', '');
            el.setAttribute('data-feedback-pin', p.pin.id);
            el.setAttribute('role', 'button');
            el.setAttribute('aria-label', label.current(p.pin));
            // Leaflet only handles Enter on markers with a bound popup; a role=button needs both keys.
            el.addEventListener('keydown', (e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              onToggle(p.pin.id);
            });
          }
          markers.push(marker);
        }
      }
    });
    return () => {
      cancelled = true;
      for (const m of markers) m.remove();
    };
    // `key` stands for `placed`; labels are read through a ref.
  }, [maps, key, focus, onToggle, label]);
}

'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import type { FeedbackAnchor } from '@/db/schema';
import { buildAnchor } from '@/lib/feedback/client/anchor';
import { type FeedbackMapPoint, mapPinAt } from '@/lib/feedback/client/map-registry';
import { pickPoint, pickTarget } from '@/lib/feedback/client/pick';

/** A picked pin. `element` is kept only to mark the pin on a screenshot taken later. */
export type PickedPin = { anchor: FeedbackAnchor; map: FeedbackMapPoint | null; element: Element };

/** What a pointer target resolves to: on a map, the map's container plus the coordinate. */
type Target = { el: Element; map: FeedbackMapPoint | null; featureName: string | null };
/** A tap waiting for "Use this"; the point is kept as a fraction of the element's box. */
type Selection = { target: Target; x: number; y: number; fx: number; fy: number };

const LABEL_MAX = 40;

/** Events that would reach the page's own handlers while pin mode is on. */
const BLOCKED = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'submit'] as const;
/** Cancelling these would stop scrolling or the click itself on touch screens: only stop them spreading. */
const STOPPED = ['touchstart', 'touchend'] as const;

const inFeedbackUi = (t: EventTarget | null) => t instanceof Element && t.closest('[data-feedback-ui]') !== null;

function resolve(target: EventTarget | null, x: number, y: number): Target | null {
  const el = pickTarget(target instanceof Element ? target : null);
  if (!el || !(target instanceof Element)) return null;
  const onMap = mapPinAt(target, x, y);
  return onMap ? { el: onMap.container, map: onMap.map, featureName: onMap.featureName } : { el, map: null, featureName: null };
}

function toPin(target: Target, x: number, y: number): PickedPin {
  const anchor = buildAnchor(target.el, { clientX: x, clientY: y });
  if (target.map) {
    const name = target.featureName;
    anchor.label = name ? `map "${name.length > LABEL_MAX ? `${name.slice(0, LABEL_MAX - 1)}…` : name}"` : 'map';
  }
  return { anchor, map: target.map, element: target.el };
}

/**
 * "Point at something": a banner, an outline over the element under the pointer, and a click
 * picks it. The page's own click handlers don't run meanwhile (capture-phase listeners cancel
 * the events), and everything is put back when this unmounts. On touch a tap only selects, and
 * the banner asks "Use this" / "Try again", because taps are imprecise.
 */
export function PinMode({ onPick, onCancel }: { onPick: (pin: PickedPin) => void; onCancel: () => void }) {
  const [hover, setHover] = useState<Element | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  // Re-measure the outline when the page scrolls or resizes under it.
  const [, remeasure] = useReducer((n: number) => n + 1, 0);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onPick, onCancel });
  useEffect(() => {
    handlers.current = { onPick, onCancel };
  });

  useEffect(() => {
    let pointerType = 'mouse';
    const block = (e: Event) => {
      if (e.type === 'pointerdown') pointerType = (e as PointerEvent).pointerType || 'mouse';
      if (inFeedbackUi(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== 'click') return;
      const picked = pickTarget(e.target instanceof Element ? e.target : null);
      if (!picked) return;
      const { x, y } = pickPoint(e as MouseEvent, picked);
      const target = resolve(e.target, x, y);
      if (!target) return;
      // A keyboard pick (detail 0) is exact: no "Use this" step, whatever the last pointer was.
      if (pointerType === 'touch' && (e as MouseEvent).detail !== 0) {
        const r = target.el.getBoundingClientRect();
        setSelection({ target, x, y, fx: r.width > 0 ? (x - r.left) / r.width : 0.5, fy: r.height > 0 ? (y - r.top) / r.height : 0.5 });
      } else {
        handlers.current.onPick(toPin(target, x, y));
      }
    };
    const stop = (e: Event) => {
      if (!inFeedbackUi(e.target)) e.stopPropagation();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      setHover(inFeedbackUi(e.target) ? null : (resolve(e.target, e.clientX, e.clientY)?.el ?? null));
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      handlers.current.onCancel();
    };
    for (const type of BLOCKED) window.addEventListener(type, block, true);
    for (const type of STOPPED) window.addEventListener(type, stop, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', remeasure, true);
    window.addEventListener('resize', remeasure);
    // Keyboard focus leaves the page (Enter would press whatever was focused) for the banner.
    cancelRef.current?.focus({ preventScroll: true });
    return () => {
      for (const type of BLOCKED) window.removeEventListener(type, block, true);
      for (const type of STOPPED) window.removeEventListener(type, stop, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', remeasure, true);
      window.removeEventListener('resize', remeasure);
    };
  }, []);

  const outlined = selection?.target.el ?? hover;
  const box = outlined?.isConnected ? outlined.getBoundingClientRect() : null;
  const dot = selection && box ? { left: box.left + selection.fx * box.width, top: box.top + selection.fy * box.height } : null;

  function confirmSelection() {
    if (!selection) return;
    const r = selection.target.el.getBoundingClientRect();
    // The element may have scrolled since the tap: the stored click point moves with it.
    onPick(toPin(selection.target, r.left + selection.fx * r.width, r.top + selection.fy * r.height));
  }

  return createPortal(
    <>
      {box && (
        <div
          data-feedback-ui
          aria-hidden
          className="pointer-events-none fixed z-[9998] rounded-sm border-2 border-sky-500 bg-sky-400/15 shadow-[0_0_0_1px_white]"
          style={{ left: box.left - 2, top: box.top - 2, width: box.width + 4, height: box.height + 4 }}
        />
      )}
      {dot && (
        <div
          data-feedback-ui
          aria-hidden
          className="pointer-events-none fixed z-[9998] size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-red-500"
          style={dot}
        />
      )}
      <div
        data-feedback-ui
        role="region"
        aria-label="Point at something"
        className="fixed inset-x-0 top-0 z-[9999] flex justify-center p-2"
      >
        <div className="flex max-w-full flex-wrap items-center gap-2 rounded-full border bg-background/95 px-4 py-1.5 text-sm shadow-lg">
          <span>Click the thing you mean · Esc to cancel</span>
          {selection && (
            <>
              <Button type="button" size="xs" onClick={confirmSelection}>Use this</Button>
              <Button type="button" size="xs" variant="outline" onClick={() => setSelection(null)}>Try again</Button>
            </>
          )}
          <Button ref={cancelRef} type="button" size="xs" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </>,
    document.body,
  );
}

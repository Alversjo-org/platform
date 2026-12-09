import { isPickable } from './anchor';

/** Clicking text or an icon inside one of these means the whole control. */
const CONTROL = 'a[href], button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], summary, label';

/**
 * What pin mode outlines and picks for a pointer `target`: the control it is inside (a button,
 * not the span or icon in it), else the element holding a decorative SVG icon, else the target
 * itself. Null when that isn't pickable (the page itself, private areas, the feedback UI).
 */
export function pickTarget(target: Element | null): Element | null {
  if (!target || !isPickable(target)) return null;
  const control = target.closest(CONTROL);
  if (control) return isPickable(control) ? control : null;
  const svg = outermostSvg(target);
  const el = svg ? (svg.parentElement ?? svg) : target;
  return isPickable(el) ? el : null;
}

function outermostSvg(el: Element): Element | null {
  let svg: Element | null = null;
  for (let node: Element | null = el; node; node = node.parentElement) if (node.localName === 'svg') svg = node;
  return svg;
}

/**
 * Where a pick lands. A click from the keyboard (Enter or Space on a focused control, `detail` 0)
 * reports (0,0), so the picked element's centre is used instead.
 */
export function pickPoint(click: { detail: number; clientX: number; clientY: number }, el: Element): { x: number; y: number } {
  if (click.detail !== 0) return { x: click.clientX, y: click.clientY };
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

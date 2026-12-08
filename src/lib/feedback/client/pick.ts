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

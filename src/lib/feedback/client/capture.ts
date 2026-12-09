import { snapdom, type CaptureMeta, type SnapdomPlugin } from '@zumer/snapdom';
import { encodeCanvas } from './encode';
import { isMasked, maskedElements } from './mask';

const MAX_WIDTH = 1920;
const MASK_COLOUR = '#9ca3af';

type Box = { x: number; y: number; w: number; h: number };

/**
 * Photo backdrops are `fixed -z-10` children of body. On the page they paint above the canvas
 * background, but in snapdom's clone body becomes an ordinary element with its own background,
 * and without a stacking context of its own the negative-z backdrop paints behind it (the photo
 * comes out as a pale plain background). Isolating the clone root keeps it in front.
 */
const isolateRoot: SnapdomPlugin = {
  name: 'isolate-root',
  afterClone(context) {
    if (context.clone instanceof HTMLElement) context.clone.style.isolation = 'isolate';
  },
};

/**
 * Screenshot of what the user sees (the viewport, at CSS-pixel size, at most 1920 wide).
 *
 * Masked elements are excluded from snapdom's clone, decided per element as it is cloned (so
 * one React mounts mid-capture is excluded too), and their content never reaches the image.
 * A grey box of their size is painted where each one is before the image is encoded, from the
 * elements present both before and after the clone. The live page is not touched.
 */
export async function capturePage(opts: { waitForTiles?: number } = {}): Promise<Blob> {
  await waitForMapTiles(opts.waitForTiles ?? 3000);

  const before = maskedElements(document).map(pageBox);
  const viewportWidth = document.documentElement.clientWidth;

  const result = await snapdom(document.body, {
    clip: 'viewport',
    dpr: 1,
    scale: Math.min(1, MAX_WIDTH / viewportWidth),
    exclude: isMasked,
    excludeMode: 'hide',
    backgroundColor: '#ffffff',
    plugins: [isolateRoot],
  });
  const after = maskedElements(document).map(pageBox);
  const boxes = [...before, ...after].filter((b) => b.w > 0 && b.h > 0);
  const canvas = await result.toCanvas();
  paintMasks(canvas, result.meta, boxes);
  return encodeCanvas(canvas);
}

/** Waits until Leaflet's map tiles have loaded (or failed), but no longer than `maxMs`. */
async function waitForMapTiles(maxMs: number): Promise<void> {
  const pending = [...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')].filter((img) => !img.complete);
  if (pending.length === 0) return;
  const stop = new AbortController();
  const settled = (img: HTMLImageElement) =>
    new Promise<void>((resolve) => {
      img.addEventListener('load', () => resolve(), { once: true, signal: stop.signal });
      img.addEventListener('error', () => resolve(), { once: true, signal: stop.signal });
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(pending.map(settled)), new Promise((resolve) => (timer = setTimeout(resolve, maxMs)))]);
  clearTimeout(timer);
  stop.abort();
}

/** An element's border box in page coordinates (the ones snapdom's `clip` uses). */
function pageBox(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
}

/** Paints a grey box over each masked element, mapping page coordinates to canvas pixels. */
function paintMasks(canvas: HTMLCanvasElement, meta: Readonly<CaptureMeta>, boxes: Box[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  // The capture box starts at the clip window's page origin; with no clip it is the body's box.
  const origin = meta.clip ?? pageBox(document.body);
  const sx = canvas.width / meta.vbW;
  const sy = canvas.height / meta.vbH;
  ctx.fillStyle = MASK_COLOUR;
  for (const b of boxes) {
    ctx.fillRect((meta.contentX + b.x - origin.x) * sx, (meta.contentY + b.y - origin.y) * sy, b.w * sx, b.h * sy);
  }
}

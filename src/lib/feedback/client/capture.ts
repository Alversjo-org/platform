import { snapdom, type CaptureMeta } from '@zumer/snapdom';
import { encodeCanvas } from './encode';
import { maskedElements } from './mask';

const MAX_WIDTH = 1920;
const MASK_COLOUR = '#9ca3af';

type Box = { x: number; y: number; w: number; h: number };

/**
 * Screenshot of what the user sees (the viewport, at CSS-pixel size, at most 1920 wide).
 *
 * Masked elements (see `maskedElements`) are excluded from snapdom's clone, so their content
 * never reaches the image, and a grey box of their size is painted where each one was before
 * the image is encoded. The live page is not touched.
 */
export async function capturePage(opts: { waitForTiles?: number } = {}): Promise<Blob> {
  await waitForMapTiles(opts.waitForTiles ?? 3000);

  const masked = new Set(maskedElements(document));
  const boxes = [...masked].map(pageBox).filter((b) => b.w > 0 && b.h > 0);
  const viewportWidth = document.documentElement.clientWidth;

  const result = await snapdom(document.body, {
    clip: 'viewport',
    dpr: 1,
    scale: Math.min(1, MAX_WIDTH / viewportWidth),
    exclude: (el) => masked.has(el),
    excludeMode: 'hide',
    backgroundColor: '#ffffff',
  });
  const canvas = await result.toCanvas();
  paintMasks(canvas, result.meta, boxes);
  return encodeCanvas(canvas);
}

/** Waits until Leaflet's map tiles have loaded (or failed), but no longer than `maxMs`. */
async function waitForMapTiles(maxMs: number): Promise<void> {
  const pending = [...document.querySelectorAll<HTMLImageElement>('img.leaflet-tile')].filter((img) => !img.complete);
  if (pending.length === 0) return;
  const settled = (img: HTMLImageElement) =>
    new Promise<void>((resolve) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => resolve(), { once: true });
    });
  await Promise.race([Promise.all(pending.map(settled)), new Promise((resolve) => setTimeout(resolve, maxMs))]);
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

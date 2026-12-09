import { encodeCanvas } from './encode';

/** A rectangle drawn on the screenshot, as fractions (0–1) of the image size. */
export type MarkupShape = { kind: 'highlight' | 'blackout'; x: number; y: number; w: number; h: number };

type Point = { x: number; y: number };

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** The rectangle spanned by a drag from `a` to `b` in any direction, clamped to the image. */
export function normaliseRect(a: Point, b: Point): { x: number; y: number; w: number; h: number } {
  const [x1, x2] = [clamp(a.x), clamp(b.x)].sort((p, q) => p - q);
  const [y1, y2] = [clamp(a.y), clamp(b.y)].sort((p, q) => p - q);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * Burns highlights, blackouts and the pin into the screenshot. Blackouts are drawn after
 * highlights so a highlight can never show through one.
 */
export async function flattenMarkup(
  image: ImageBitmap | HTMLImageElement,
  shapes: MarkupShape[],
  pin?: Point | null,
): Promise<Blob> {
  const width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(image, 0, 0, width, height);

  const box = (s: MarkupShape) => [s.x * width, s.y * height, s.w * width, s.h * height] as const;

  ctx.fillStyle = 'rgba(250,204,21,0.35)';
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 2;
  for (const s of shapes.filter((s) => s.kind === 'highlight')) {
    ctx.fillRect(...box(s));
    ctx.strokeRect(...box(s));
  }

  ctx.fillStyle = '#000';
  for (const s of shapes.filter((s) => s.kind === 'blackout')) ctx.fillRect(...box(s));

  if (pin) {
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(pin.x * width, pin.y * height, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  return encodeCanvas(canvas);
}

import { describe, expect, it } from 'vitest';
import { normaliseRect } from './markup';

describe('normaliseRect', () => {
  it('handles a drag from bottom-right to top-left', () => {
    const r = normaliseRect({ x: 0.8, y: 0.6 }, { x: 0.2, y: 0.1 });
    expect(r.x).toBeCloseTo(0.2);
    expect(r.y).toBeCloseTo(0.1);
    expect(r.w).toBeCloseTo(0.6);
    expect(r.h).toBeCloseTo(0.5);
  });

  it('clamps points outside the image to 0–1', () => {
    expect(normaliseRect({ x: -0.5, y: 1.4 }, { x: 0.5, y: 0.25 })).toEqual({ x: 0, y: 0.25, w: 0.5, h: 0.75 });
    expect(normaliseRect({ x: 2, y: -1 }, { x: 3, y: -2 })).toEqual({ x: 1, y: 0, w: 0, h: 0 });
  });
});

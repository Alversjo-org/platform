import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEdgePager, edgeDirection } from './edge-pager';

afterEach(() => vi.useRealTimers());

describe('edge pager', () => {
  it('edgeDirection', () => {
    expect(edgeDirection(10, 390)).toBe(-1);
    expect(edgeDirection(380, 390)).toBe(1);
    expect(edgeDirection(195, 390)).toBe(0);
    expect(edgeDirection(40, 390)).toBe(0); // the edge zone is strictly inside 40 px
  });
  it('pages after 400 ms at an edge and repeats while held', () => {
    vi.useFakeTimers(); const page = vi.fn(); const p = createEdgePager({ page });
    p.update(385, 390); vi.advanceTimersByTime(399); expect(page).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); expect(page).toHaveBeenLastCalledWith(1);
    p.update(386, 390); vi.advanceTimersByTime(400); expect(page).toHaveBeenCalledTimes(2);
  });
  it('leaving the edge, switching edges or stop() cancels', () => {
    vi.useFakeTimers(); const page = vi.fn(); const p = createEdgePager({ page });
    p.update(385, 390); vi.advanceTimersByTime(300); p.update(200, 390); vi.advanceTimersByTime(500);
    p.update(5, 390); vi.advanceTimersByTime(300); p.update(385, 390); vi.advanceTimersByTime(300);
    p.stop(); vi.advanceTimersByTime(1000);
    expect(page).not.toHaveBeenCalled();
  });
});

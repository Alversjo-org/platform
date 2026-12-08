// Paging the board while a card is held: dwell near the left/right edge of the screen and the
// board slides one list over, then again every `dwellMs` while the card stays there.

export type Direction = -1 | 0 | 1;

/** -1 within `edgePx` of the left edge, 1 within it of the right edge, else 0. */
export function edgeDirection(x: number, width: number, edgePx = 40): Direction {
  if (x < edgePx) return -1;
  if (x > width - edgePx) return 1;
  return 0;
}

export function createEdgePager({ page, dwellMs = 400, edgePx = 40 }: { page: (dir: -1 | 1) => void; dwellMs?: number; edgePx?: number }) {
  let current: Direction = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    current = 0;
  };
  return {
    update(x: number, width: number) {
      const dir = edgeDirection(x, width, edgePx);
      if (dir === current) return;
      stop();
      current = dir;
      if (dir !== 0) timer = setInterval(() => page(dir), dwellMs);
    },
    stop,
  };
}

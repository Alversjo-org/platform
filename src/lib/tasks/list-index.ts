/** Which of `count` side-by-side lists (each `listWidth` wide, `gap` apart) is mostly in view. */
export function listIndexAt(scrollLeft: number, listWidth: number, gap: number, count: number): number {
  const i = Math.round(scrollLeft / (listWidth + gap));
  return Math.min(Math.max(i, 0), count - 1);
}

/**
 * What a feedback screenshot greys out: private areas, every form field and editable region
 * (their values or draft text may be private) and the feedback dialog itself.
 */
export const MASKED_SELECTOR =
  '[data-feedback-private], input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-feedback-ui]';

/** Whether `el` is masked or sits inside a masked element. Checked by snapdom as it clones. */
export function isMasked(el: Element): boolean {
  return el.closest(MASKED_SELECTOR) !== null;
}

/** Masked elements under `root` in document order, skipping those inside one already returned. */
export function maskedElements(root: ParentNode): Element[] {
  const result: Element[] = [];
  for (const el of root.querySelectorAll(MASKED_SELECTOR)) {
    const last = result.at(-1);
    // Document order puts an element right after its masked ancestor's earlier descendants,
    // so an ancestor still covering `el` is always the most recently kept element.
    if (last && last.contains(el)) continue;
    result.push(el);
  }
  return result;
}

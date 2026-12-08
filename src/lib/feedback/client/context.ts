import { CONTEXT_LIMITS } from '@/lib/feedback/limits';
import { normalizePagePath } from '@/lib/feedback/page-path';
import type { FeedbackContext } from '@/lib/feedback/service';

const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);

/**
 * What is sent with every feedback item, within the limits the server accepts. The path is in its
 * stored form (decoded, no query string or hash), the same form the pins are looked up with.
 */
export function collectContext(win: Window, appVersion: string): FeedbackContext {
  return {
    pagePath: normalizePagePath(win.location.pathname) ?? '/',
    pageTitle: win.document.title.slice(0, CONTEXT_LIMITS.pageTitle),
    viewportW: clamp(win.innerWidth, 1, 10000),
    viewportH: clamp(win.innerHeight, 1, 10000),
    dpr: clamp(win.devicePixelRatio, 0.5, 8),
    userAgent: win.navigator.userAgent.slice(0, CONTEXT_LIMITS.userAgent),
    appVersion: appVersion.slice(0, CONTEXT_LIMITS.appVersion),
  };
}

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** The `f` shortcut: a plain `f`, not typed into a field or editable region. */
export function shouldOpenOnKey(e: KeyboardEvent): boolean {
  if (e.key !== 'f' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return false;
  const target = e.target;
  return !(target instanceof Element && target.closest(EDITABLE));
}

/** Whether a dialog or menu is open, so the shortcut leaves it alone. */
export function isOverlayOpen(doc: Document): boolean {
  return doc.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null;
}

/**
 * Whether pin mode, started on `pinningOn`, has been left by navigating to `pathname`. Pin mode
 * then ends for good: going Back to that page must not bring it (and its click blocking) back.
 */
export function pinModeLeft(pinningOn: string | null, pathname: string): boolean {
  return pinningOn !== null && pinningOn !== pathname;
}

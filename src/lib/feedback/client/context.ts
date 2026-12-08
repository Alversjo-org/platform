import type { FeedbackContext } from '@/lib/feedback/service';

/** What is sent with every feedback item. The path never includes the query string or hash. */
export function collectContext(win: Window, appVersion: string): FeedbackContext {
  return {
    pagePath: win.location.pathname,
    pageTitle: win.document.title,
    viewportW: win.innerWidth,
    viewportH: win.innerHeight,
    dpr: win.devicePixelRatio,
    userAgent: win.navigator.userAgent,
    appVersion,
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

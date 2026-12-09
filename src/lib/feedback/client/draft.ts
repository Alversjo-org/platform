/**
 * The Feedback draft outlives the dialog: `AppShell` (and with it the dialog's provider) is
 * rendered by each page, so it remounts on every navigation. The draft is kept here, in module
 * state, which lasts as long as the tab's app does (client navigations, not a reload).
 *
 * `parked` is true while the member has put the draft aside to go to the page they mean; the
 * draft bar then shows on every page until they point, take a screenshot, open it or close the bar.
 */
export type Draft<Shot, Pin> = { kind: string | null; body: string; shot: Shot | null; pin: Pin | null; parked: boolean };

export function emptyDraft<Shot, Pin>(): Draft<Shot, Pin> {
  return { kind: null, body: '', shot: null, pin: null, parked: false };
}

let kept: Draft<unknown, unknown> = emptyDraft();

export function keptDraft<Shot, Pin>(): Draft<Shot, Pin> {
  return kept as Draft<Shot, Pin>;
}

export function keepDraft<Shot, Pin>(draft: Draft<Shot, Pin>): void {
  kept = draft;
}

/**
 * Pages where pointing at something or taking a screenshot can't be what the member means: the
 * phone's More page is only where the Feedback button lives. There, those buttons park the draft.
 */
export function pointsElsewhere(pathname: string): boolean {
  return pathname === '/more';
}

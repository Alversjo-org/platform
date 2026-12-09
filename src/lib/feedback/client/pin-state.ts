import { isStaffOnlyPath } from '../staff-paths';

/** "Hide my notes": `'1'` while on, removed when off. */
export const HIDE_PINS_KEY = 'feedback-hide-pins';
/** Ids of the member's pins that couldn't be placed on their page (JSON array), for My feedback. */
export const UNPLACED_KEY = 'feedback-unplaced';
const UNPLACED_MAX = 200;
/** Fired on `window` after the member sends feedback, so the page's pins are fetched again. */
export const PINS_CHANGED_EVENT = 'feedback-pins-changed';

// Storage can throw (private mode, blocked cookies): then preferences simply don't stick.
function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignored: see read().
  }
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** For `useSyncExternalStore`: the stored values below, also when another tab changes them. */
export function subscribePinPrefs(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === HIDE_PINS_KEY || e.key === UNPLACED_KEY || e.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const getHidePins = () => read(HIDE_PINS_KEY) === '1';

export function setHidePins(on: boolean) {
  write(HIDE_PINS_KEY, on ? '1' : null);
  changed();
}

// "Show feedback on this page" (board users) lasts until the tab reloads: it is for looking at a
// report in context, not a setting.
let showAll = false;
export const getShowAllPins = () => showAll;

export function setShowAllPins(on: boolean) {
  showAll = on;
  changed();
}

/** The stored list as a string: a stable snapshot for `useSyncExternalStore`. */
export const unplacedSnapshot = () => read(UNPLACED_KEY);

export const readUnplaced = () => parseUnplaced(unplacedSnapshot());

export function parseUnplaced(raw: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** After a placement pass: forget the pins that were placed, remember those that weren't. */
export function recordPlacement({ placed, unplaced }: { placed: string[]; unplaced: string[] }) {
  const before = readUnplaced();
  const gone = new Set(placed);
  const next = before.filter((id) => !gone.has(id));
  for (const id of unplaced) if (!next.includes(id)) next.push(id);
  const kept = next.slice(-UNPLACED_MAX);
  if (kept.length === before.length && kept.every((id, i) => id === before[i])) return;
  write(UNPLACED_KEY, kept.length ? JSON.stringify(kept) : null);
}

export type PinView = { isBoard: boolean; showAll: boolean; hide: boolean; focus: string | null };

/** What to ask `/feedback/pins` for on `path`, or null when nothing would be shown. */
export function pinsUrl(path: string, v: PinView): string | null {
  if (isStaffOnlyPath(path)) return null;
  const all = v.isBoard && v.showAll;
  if (v.hide && !all && !v.focus) return null;
  const q = new URLSearchParams({ path });
  if (all) q.set('all', '1');
  if (v.isBoard && v.focus) q.set('focus', v.focus);
  return `/feedback/pins?${q}`;
}

/** "Hide my notes" leaves only what was asked for: the board's "show all", or the focused pin. */
export function visiblePins<T extends { id: string }>(pins: T[], v: PinView): T[] {
  if (!v.hide || (v.isBoard && v.showAll)) return pins;
  return pins.filter((p) => p.id === v.focus);
}

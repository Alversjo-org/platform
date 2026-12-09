import type { FeedbackKind } from '@/db/schema';
import type { FeedbackBoardFilters } from './board';

/** The board's URL state: `?view=kanban|list&kind&label&page&shot=1&reporter`. */
export type FeedbackBoardQuery = {
  view: 'kanban' | 'list';
  kind?: FeedbackKind;
  label?: string;
  page?: string;
  shot?: boolean;
  reporter?: string;
};

type SearchParams = Record<string, string | string[] | undefined>;

const KINDS: readonly string[] = ['bug', 'idea', 'other'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export function parseFeedbackQuery(sp: SearchParams): FeedbackBoardQuery {
  const q: FeedbackBoardQuery = { view: one(sp.view) === 'list' ? 'list' : 'kanban' };
  const kind = one(sp.kind);
  if (kind && KINDS.includes(kind)) q.kind = kind as FeedbackKind;
  const label = one(sp.label);
  if (label) q.label = label;
  const page = one(sp.page);
  if (page) q.page = page;
  if (one(sp.shot) === '1') q.shot = true;
  const reporter = one(sp.reporter);
  if (reporter) q.reporter = reporter;
  return q;
}

export function toBoardFilters(q: FeedbackBoardQuery): FeedbackBoardFilters {
  return {
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.label ? { labelId: q.label } : {}),
    ...(q.page ? { pagePath: q.page } : {}),
    ...(q.shot ? { hasScreenshot: true } : {}),
    ...(q.reporter ? { reporterId: q.reporter } : {}),
  };
}

/** The board URL for `q`, optionally with a card open. */
export function feedbackHref(q: FeedbackBoardQuery, cardId?: string): string {
  const p = new URLSearchParams();
  if (q.view !== 'kanban') p.set('view', q.view);
  if (q.kind) p.set('kind', q.kind);
  if (q.label) p.set('label', q.label);
  if (q.page) p.set('page', q.page);
  if (q.shot) p.set('shot', '1');
  if (q.reporter) p.set('reporter', q.reporter);
  if (cardId) p.set('card', cardId);
  const s = p.toString();
  return s ? `/feedback?${s}` : '/feedback';
}

/**
 * "Open page" link for a report's page path, which the reporter's browser supplied: only a
 * same-site path ("/…", not "//host" or "/\host") becomes a link. With `feedbackId`, the page
 * opens with that item's pin shown (`?feedback=<id>`).
 */
export function openPageHref(pagePath: string, feedbackId?: string): string | null {
  if (!/^\/(?![/\\])/.test(pagePath)) return null;
  return feedbackId ? `${pagePath}?${new URLSearchParams({ feedback: feedbackId })}` : pagePath;
}

/** The members' map (`/map`, any paid member) centred on a pin's coordinate. */
export function mapPointHref(lat: number, lon: number): string {
  return `/map?${new URLSearchParams({ lat: lat.toFixed(6), lon: lon.toFixed(6) })}`;
}

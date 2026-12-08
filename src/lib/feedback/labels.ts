import type { FeedbackKind, FeedbackStatus } from '@/db/schema';

/** Display names, shared by the feedback dialog, the board and My feedback. */
export const FEEDBACK_KINDS: ReadonlyArray<{ value: FeedbackKind; label: string }> = [
  { value: 'bug', label: 'Something’s wrong' },
  { value: 'idea', label: 'Idea for a feature' },
  { value: 'other', label: 'Other' },
];

export const KIND_LABELS = Object.fromEntries(FEEDBACK_KINDS.map((k) => [k.value, k.label])) as Record<FeedbackKind, string>;

/** The kanban columns, in order. Won't do is not a column: it is a collapsed list below the board. */
export const FEEDBACK_COLUMNS: ReadonlyArray<{ status: Exclude<FeedbackStatus, 'wont_do'>; label: string }> = [
  { status: 'new', label: 'New' },
  { status: 'planned', label: 'Planned' },
  { status: 'doing', label: 'Doing' },
  { status: 'done', label: 'Done' },
];

export const STATUS_LABELS: Record<FeedbackStatus, string> = {
  ...(Object.fromEntries(FEEDBACK_COLUMNS.map((c) => [c.status, c.label])) as Record<Exclude<FeedbackStatus, 'wont_do'>, string>),
  wont_do: 'Won’t do',
};

const statusLabel = (s: unknown) => (typeof s === 'string' && s in STATUS_LABELS ? STATUS_LABELS[s as FeedbackStatus] : String(s));
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** One activity row as a phrase after the actor's name ("Anna moved it from New to Planned"). */
export function describeFeedbackActivity(kind: string, detail: unknown): string {
  const d = (detail && typeof detail === 'object' ? detail : {}) as Record<string, unknown>;
  switch (kind) {
    case 'created': return 'sent this';
    case 'status_changed': {
      const base = `moved it from ${statusLabel(d.from)} to ${statusLabel(d.to)}`;
      return d.reason ? `${base}: ${str(d.reason)}` : base;
    }
    case 'commented': return d.teamOnly ? 'wrote a team-only note' : 'commented';
    case 'merged': return d.intoId ? 'merged it into another report' : 'merged another report into this one';
    case 'unmerged': return 'un-merged it';
    case 'label_added': return `added the label ${str(d.name)}`.trimEnd();
    case 'label_removed': return 'removed a label';
    case 'link_added': return `linked ${str(d.url)}`.trimEnd();
    case 'withdrawn': return 'withdrew it';
    case 'screenshot_expired': return 'screenshot deleted (kept 180 days after closing)';
    default: return kind;
  }
}

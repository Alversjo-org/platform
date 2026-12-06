import type { ActivityKind } from './activity';

const STATUS: Record<string, string> = { backlog: 'Backlog', doing: 'Doing', done: 'Done' };

/** A non-empty string field of an unknown detail blob, else null. */
function field(detail: unknown, key: string): string | null {
  if (typeof detail !== 'object' || detail === null || Array.isArray(detail)) return null;
  const v = (detail as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

const status = (v: string | null) => (v ? (STATUS[v] ?? null) : null);

/** The sentence after the actor's name ("moved this from Doing to Done"). Total: odd `detail` falls back to a plain sentence. */
export function describeActivity(kind: ActivityKind, detail: unknown): string {
  switch (kind) {
    case 'created': return 'created this task';
    case 'moved': {
      const from = status(field(detail, 'from'));
      const to = status(field(detail, 'to'));
      if (from && to) return `moved this from ${from} to ${to}`;
      return to ? `moved this to ${to}` : 'moved this task';
    }
    case 'assigned': return 'took this task';
    case 'unassigned': return 'let go of this task';
    case 'label_added': { const n = field(detail, 'name'); return n ? `added the label ${n}` : 'added a label'; }
    case 'label_removed': { const n = field(detail, 'name'); return n ? `removed the label ${n}` : 'removed a label'; }
    case 'due_set': { const d = field(detail, 'date'); return d ? `set the due date to ${d}` : 'set the due date'; }
    case 'due_cleared': return 'cleared the due date';
    case 'place_set': { const n = field(detail, 'name'); return n ? `set the place to ${n}` : 'set the place'; }
    case 'place_cleared': return 'cleared the place';
    case 'checklist_done': { const t = field(detail, 'text'); return t ? `ticked "${t}"` : 'ticked a checklist item'; }
    case 'checklist_undone': { const t = field(detail, 'text'); return t ? `unticked "${t}"` : 'unticked a checklist item'; }
    case 'comment_added': return 'added a comment';
    case 'file_added': { const n = field(detail, 'name'); return n ? `uploaded ${n}` : 'uploaded a file'; }
    case 'file_removed': {
      const n = field(detail, 'name');
      if (n) return `removed ${n}`;
      return typeof detail === 'object' && detail !== null && (detail as Record<string, unknown>).legacy === true
        ? 'removed the original image' : 'removed a file';
    }
    case 'deleted': return 'deleted this task';
    case 'restored': return 'restored this task';
    default: return 'changed this task';
  }
}

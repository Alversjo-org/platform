import type { TaskLabel } from '@/db/schema';
import type { BoardCard } from '@/lib/tasks/board';
import { dueChipLabel } from '@/lib/tasks/board-view-model';

const chip = 'inline-flex items-center rounded-full border px-2 py-0.5 text-xs whitespace-nowrap';

/** Black or white, whichever reads better on a #rrggbb background. */
export function readableTextColor(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#000000';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.4 ? '#000000' : '#ffffff';
}

export function LabelChip({ label }: { label: TaskLabel }) {
  return (
    <span className={`${chip} border-transparent`} style={{ backgroundColor: label.color, color: readableTextColor(label.color) }}>
      {label.name}
    </span>
  );
}

const dueClass: Record<BoardCard['dueState'], string> = {
  none: 'text-muted-foreground',
  plain: 'text-muted-foreground',
  soon: 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  overdue: 'border-destructive/50 bg-destructive/10 text-destructive',
};

export function DueChip({ card }: { card: BoardCard }) {
  const text = dueChipLabel(card);
  if (!text) return null;
  return <span className={`${chip} ${dueClass[card.dueState]}`}>{text}</span>;
}

/** A "has details" marker and the checklist, comment and attachment counts; each only when there is something to show. */
export function CountBadges({ card }: { card: BoardCard }) {
  return (
    <>
      {card.hasDetails && (
        <span className={`${chip} text-muted-foreground`} title="Has details">≡ Details</span>
      )}
      {card.checklistTotal > 0 && (
        <span className={`${chip} text-muted-foreground`} title="Checklist">☑ {card.checklistDone}/{card.checklistTotal}</span>
      )}
      {card.commentCount > 0 && (
        <span className={`${chip} text-muted-foreground`} title="Comments">💬 {card.commentCount}</span>
      )}
      {card.attachmentCount > 0 && (
        <span className={`${chip} text-muted-foreground`} title="Attachments">📎 {card.attachmentCount}</span>
      )}
    </>
  );
}

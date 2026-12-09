import Link from 'next/link';
import type { BoardCard } from '@/lib/tasks/board';
import { CountBadges, DueChip, LabelChip } from './badges';

/** The compact card body shared by the sortable card and the drag overlay. */
export function KanbanCard({ card, href, assignee, onLinkClick }: {
  card: BoardCard;
  href: string;
  /** Already resolved with `visibleName` by the page; null when unassigned. */
  assignee: string | null;
  onLinkClick?: (e: React.MouseEvent) => void;
}) {
  return (
    <div data-feedback-anchor={`task-${card.id}`} className="flex flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-sm shadow-xs">
      <Link href={href} draggable={false} onClick={onLinkClick} className="line-clamp-3 select-none whitespace-pre-wrap break-words font-medium [-webkit-touch-callout:none] hover:underline">
        {card.description}
      </Link>
      {card.placeLabel && <p className="text-xs text-muted-foreground">📍 {card.placeLabel}</p>}
      {card.labels.length > 0 && <div className="flex flex-wrap gap-1">{card.labels.map((l) => <LabelChip key={l.id} label={l} />)}</div>}
      <div className="flex flex-wrap gap-1 empty:hidden">
        <DueChip card={card} />
        <CountBadges card={card} />
      </div>
      {assignee && <p className="text-xs text-muted-foreground">{assignee}</p>}
    </div>
  );
}

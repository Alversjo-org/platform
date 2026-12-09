import Link from 'next/link';
import { readableTextColor } from '@/components/tasks/badges';
import type { FeedbackCard, FeedbackLabel } from '@/lib/feedback/board';
import { KIND_LABELS } from '@/lib/feedback/labels';

export const chip = 'inline-flex items-center rounded-full border px-2 py-0.5 text-xs whitespace-nowrap';

export function FeedbackLabelChip({ label }: { label: FeedbackLabel }) {
  return (
    <span className={`${chip} border-transparent`} style={{ backgroundColor: label.color, color: readableTextColor(label.color) }}>
      {label.name}
    </span>
  );
}

export function NeedsReplyBadge() {
  return <span className={`${chip} border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300`}>Needs reply</span>;
}

/** Kind, needs-reply, screenshot and comment markers; each only when it applies. */
export function FeedbackBadges({ card }: { card: Pick<FeedbackCard, 'kind' | 'needsReply' | 'hasScreenshot' | 'commentCount'> }) {
  return (
    <>
      <span className={`${chip} text-muted-foreground`}>{KIND_LABELS[card.kind]}</span>
      {card.needsReply && <NeedsReplyBadge />}
      {card.hasScreenshot && <span className={`${chip} text-muted-foreground`} title="Has a screenshot">📷 Screenshot</span>}
      {card.commentCount > 0 && <span className={`${chip} text-muted-foreground`} title="Comments">💬 {card.commentCount}</span>}
    </>
  );
}

/** The compact kanban card. The text is plain text, never HTML. */
export function FeedbackCardBody({ card, href, onLinkClick }: { card: FeedbackCard; href: string; onLinkClick?: (e: React.MouseEvent) => void }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border bg-card p-2.5 text-sm shadow-xs">
      <Link href={href} draggable={false} onClick={onLinkClick} className="line-clamp-3 select-none whitespace-pre-wrap break-words font-medium [-webkit-touch-callout:none] hover:underline">
        {card.bodyPreview}
      </Link>
      <div className="flex flex-wrap gap-1"><FeedbackBadges card={card} /></div>
      {card.labels.length > 0 && <div className="flex flex-wrap gap-1">{card.labels.map((l) => <FeedbackLabelChip key={l.id} label={l} />)}</div>}
      <p className="truncate text-xs text-muted-foreground">{card.reporterName} · {card.pagePath}</p>
    </div>
  );
}

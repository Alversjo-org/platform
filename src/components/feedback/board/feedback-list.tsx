import Link from 'next/link';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { FeedbackCard } from '@/lib/feedback/board';
import { FEEDBACK_COLUMNS, STATUS_LABELS } from '@/lib/feedback/labels';
import { FeedbackBadges, FeedbackLabelChip } from './feedback-card-body';

const sent = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Europe/Stockholm', dateStyle: 'medium' });

/** Every open item in one table, column order then rank. Changes are made in the card panel. */
export function FeedbackList({ cards, hrefs }: { cards: FeedbackCard[]; hrefs: Record<string, string> }) {
  const order = (c: FeedbackCard) => FEEDBACK_COLUMNS.findIndex((x) => x.status === c.status);
  const rows = [...cards].sort((a, b) => order(a) - order(b));
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing here.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Feedback</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Page</TableHead>
          <TableHead>Reporter</TableHead>
          <TableHead>Labels</TableHead>
          <TableHead>Sent</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((c) => (
          <TableRow key={c.id}>
            <TableCell className="max-w-96 whitespace-normal">
              <Link href={hrefs[c.id] ?? '/feedback'} className="line-clamp-2 whitespace-pre-wrap break-words font-medium hover:underline">{c.bodyPreview}</Link>
              <div className="mt-1 flex flex-wrap gap-1"><FeedbackBadges card={c} /></div>
            </TableCell>
            <TableCell>{STATUS_LABELS[c.status]}</TableCell>
            <TableCell className="max-w-48 truncate">{c.pagePath}</TableCell>
            <TableCell>{c.reporterName}</TableCell>
            <TableCell><div className="flex flex-wrap gap-1">{c.labels.map((l) => <FeedbackLabelChip key={l.id} label={l} />)}</div></TableCell>
            <TableCell className="whitespace-nowrap">{sent(c.createdAt)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

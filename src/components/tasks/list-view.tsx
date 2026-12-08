import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { updateTaskStatusAction, claimTaskAction, releaseTaskAction, deleteTaskAction } from '@/app/tasks/actions';
import { boardHref, type BoardCard, type BoardFilters } from '@/lib/tasks/board';
import { groupCards, sortCards, STATUS_COLUMNS, type SortKey } from '@/lib/tasks/board-view-model';
import { CountBadges, DueChip, LabelChip } from './badges';

const selectClass = 'h-8 rounded-md border bg-background px-2 text-sm';

const COLUMNS: { key: SortKey | null; label: string }[] = [
  { key: null, label: 'Task' },
  { key: 'status', label: 'Status' },
  { key: 'place', label: 'Place' },
  { key: null, label: 'Labels' },
  { key: 'due', label: 'Due' },
  { key: null, label: 'Assignee' },
  { key: null, label: 'Actions' },
];

function sortHref(filters: BoardFilters, key: SortKey): string {
  const href = boardHref(filters);
  return `${href}${href.includes('?') ? '&' : '?'}sort=${key}`;
}

export function ListView({ cards, filters, sort, me, nameOf }: {
  cards: BoardCard[];
  filters: BoardFilters;
  sort: SortKey | undefined;
  me: string;
  nameOf: (id: string | null) => string | null;
}) {
  const groups = groupCards(sortCards(cards, sort), filters.group);
  // Row forms return to this list (view, filters, sort) after consent, success or a typed error.
  const here = sort ? sortHref(filters, sort) : boardHref(filters);
  const hidden = (taskId: string) => (
    <>
      <input type="hidden" name="back" value={here} />
      <input type="hidden" name="taskId" value={taskId} />
    </>
  );
  const statusLabel = (s: BoardCard['status']) => STATUS_COLUMNS.find((c) => c.status === s)?.label ?? s;
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title}>
          <h2 className="mb-2 font-medium">{g.title} <span className="text-sm font-normal text-muted-foreground">({g.cards.length})</span></h2>
          {g.cards.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing here.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((c) => (
                    <TableHead key={c.label} aria-sort={c.key && c.key === sort ? 'ascending' : undefined}>
                      {c.key ? <Link href={sortHref(filters, c.key)} className="hover:underline">{c.label}{c.key === sort ? ' ↓' : ''}</Link> : c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {g.cards.map((card) => (
                  <TableRow key={card.id} data-feedback-anchor={`task-${card.id}`}>
                    <TableCell className="max-w-80 whitespace-normal">
                      <Link href={boardHref(filters, card.id)} className="whitespace-pre-wrap font-medium hover:underline">{card.description}</Link>
                      <div className="mt-1 flex flex-wrap gap-1"><CountBadges card={card} /></div>
                    </TableCell>
                    <TableCell>{statusLabel(card.status)}</TableCell>
                    <TableCell>{card.placeLabel ?? <span className="text-muted-foreground">-</span>}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">{card.labels.map((l) => <LabelChip key={l.id} label={l} />)}</div>
                    </TableCell>
                    <TableCell><DueChip card={card} /></TableCell>
                    <TableCell>{nameOf(card.assigneeUserId) ?? <span className="text-muted-foreground">Unassigned</span>}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <form action={updateTaskStatusAction} className="flex gap-1">
                          {hidden(card.id)}
                          <select name="status" defaultValue={card.status} className={selectClass} aria-label={`Move to, ${card.description}`}>
                            {STATUS_COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
                          </select>
                          <Button type="submit" size="sm" variant="outline">Move</Button>
                        </form>
                        {card.assigneeUserId === me ? (
                          <form action={releaseTaskAction}>
                            {hidden(card.id)}
                            <Button type="submit" size="sm" variant="outline">Unassign me</Button>
                          </form>
                        ) : !card.assigneeUserId && (
                          <form action={claimTaskAction}>
                            {hidden(card.id)}
                            <Button type="submit" size="sm" variant="outline">Assign to me</Button>
                          </form>
                        )}
                        <form action={deleteTaskAction}>
                          {hidden(card.id)}
                          <Button type="submit" size="sm" variant="destructive">Delete</Button>
                        </form>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      ))}
    </div>
  );
}

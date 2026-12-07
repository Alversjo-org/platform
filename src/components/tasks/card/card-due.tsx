import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { setDueDateAction } from '@/app/tasks/card-actions';
import { DueChip } from '@/components/tasks/badges';
import type { BoardCard } from '@/lib/tasks/board';

export function CardDue({ card, backHref }: { card: BoardCard; backHref: string }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-2"><span className="font-medium">Due date</span><DueChip card={card} /></div>
      <form action={setDueDateAction} className="flex flex-wrap items-center gap-2">
        <BackField href={backHref} />
        <input type="hidden" name="taskId" value={card.id} />
        <input type="date" name="date" aria-label="Due date" defaultValue={card.dueDate ?? ''} className="h-8 rounded-md border bg-background px-2" />
        <Button type="submit" size="sm" variant="outline">Save</Button>
      </form>
      {card.dueDate && (
        <form action={setDueDateAction}>
          <BackField href={backHref} />
          <input type="hidden" name="taskId" value={card.id} />
          <input type="hidden" name="date" value="" />
          <Button type="submit" size="sm" variant="ghost">Clear</Button>
        </form>
      )}
    </div>
  );
}

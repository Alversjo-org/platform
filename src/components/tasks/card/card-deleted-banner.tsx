import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { restoreTaskAction } from '@/app/tasks/actions';

export function CardDeletedBanner({ taskId, deletedAt, deletedByName, backHref }: { backHref: string; taskId: string; deletedAt: Date; deletedByName: string | null }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm">
      <div>
        <p className="font-medium">This task was deleted</p>
        <p className="text-xs text-muted-foreground">
          {deletedAt.toLocaleString('en-GB', { timeZone: 'Europe/Stockholm' })}{deletedByName ? ` by ${deletedByName}` : ''}
        </p>
      </div>
      <form action={restoreTaskAction}>
        <BackField href={backHref} />
        <input type="hidden" name="taskId" value={taskId} />
        <Button type="submit" size="sm" variant="outline">Restore</Button>
      </form>
    </div>
  );
}

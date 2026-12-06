import { Button } from '@/components/ui/button';
import { updateTaskStatusAction } from '@/app/tasks/actions';
import type { Task } from '@/db/schema';
import { STATUS_COLUMNS } from '@/lib/tasks/board-view-model';

export function CardStatus({ task }: { task: Task }) {
  return (
    <form action={updateTaskStatusAction} className="flex items-end gap-2">
      <input type="hidden" name="taskId" value={task.id} />
      <label className="flex flex-col gap-1 text-sm font-medium">
        Status
        <select name="status" defaultValue={task.status} className="h-8 rounded-md border bg-background px-2 text-sm font-normal">
          {STATUS_COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
        </select>
      </label>
      <Button type="submit" size="sm" variant="outline">Move</Button>
    </form>
  );
}

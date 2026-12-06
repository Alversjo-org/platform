import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { updateTaskTextAction } from '@/app/tasks/card-actions';
import type { Task } from '@/db/schema';

export function CardHeader({ task, backHref }: { task: Task; backHref: string }) {
  return (
    <form action={updateTaskTextAction} className="flex flex-col gap-2">
      <BackField href={backHref} />
      <input type="hidden" name="taskId" value={task.id} />
      <label className="flex flex-col gap-1 text-sm font-medium">
        Description
        <textarea
          name="description"
          required
          maxLength={500}
          rows={3}
          defaultValue={task.description}
          className="rounded-md border bg-background px-2 py-1 text-base font-normal"
        />
      </label>
      <div><Button type="submit" size="sm" variant="outline">Save description</Button></div>
    </form>
  );
}

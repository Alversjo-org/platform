import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { updateTaskDetailsAction } from '@/app/tasks/card-actions';
import type { Task } from '@/db/schema';

/** The card's optional longer text (R15), under the title. Empty clears it. */
export function CardDetails({ task, backHref }: { task: Task; backHref: string }) {
  return (
    <form action={updateTaskDetailsAction} className="flex flex-col gap-2">
      <BackField href={backHref} />
      <input type="hidden" name="taskId" value={task.id} />
      <label className="flex flex-col gap-1 text-sm font-medium">
        Details
        <textarea
          name="details"
          maxLength={5000}
          rows={6}
          defaultValue={task.details ?? ''}
          placeholder="Steps, measurements, links…"
          className="rounded-md border bg-background px-2 py-1 text-base font-normal"
        />
      </label>
      <div><Button type="submit" size="sm" variant="outline">Save details</Button></div>
    </form>
  );
}

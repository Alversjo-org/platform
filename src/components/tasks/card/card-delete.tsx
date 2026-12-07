import { Button } from '@/components/ui/button';
import { deleteTaskAction } from '@/app/tasks/actions';

/**
 * One click is enough: deleting is soft and the task can be restored from "Deleted tasks".
 * `boardHref` is the board with the current view and filters but WITHOUT the card, where the member lands afterwards.
 */
export function CardDelete({ taskId, boardHref }: { taskId: string; boardHref: string }) {
  return (
    <form action={deleteTaskAction}>
      <input type="hidden" name="back" value={boardHref} />
      <input type="hidden" name="taskId" value={taskId} />
      <Button type="submit" size="sm" variant="destructive">Delete task</Button>
    </form>
  );
}

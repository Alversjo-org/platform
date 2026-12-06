import { Button } from '@/components/ui/button';
import { claimTaskAction, releaseTaskAction } from '@/app/tasks/actions';
import type { Task } from '@/db/schema';

export function CardAssignee({ task, me, assigneeName }: { task: Task; me: string; assigneeName: string | null }) {
  const action = task.assigneeUserId === null ? claimTaskAction : task.assigneeUserId === me ? releaseTaskAction : null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Assignee</span>
      <span>{task.assigneeUserId ? (task.assigneeUserId === me ? 'You' : (assigneeName ?? 'A member')) : 'Unassigned'}</span>
      {action && (
        <form action={action}>
          <input type="hidden" name="taskId" value={task.id} />
          <Button type="submit" size="sm" variant="outline">{task.assigneeUserId === null ? 'Assign to me' : 'Unassign me'}</Button>
        </form>
      )}
    </div>
  );
}

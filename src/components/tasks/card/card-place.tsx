import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import { setPlaceAction } from '@/app/tasks/card-actions';

/** Read-only place for now; the pin picker arrives with Task 17. */
export function CardPlace({ taskId, placeLabel, backHref }: { taskId: string; placeLabel: string | null; backHref: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Place</span>
      <span>{placeLabel ?? 'No place'}</span>
      {placeLabel && (
        <form action={setPlaceAction}>
          <BackField href={backHref} />
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="mode" value="clear" />
          <Button type="submit" size="sm" variant="outline">Clear place</Button>
        </form>
      )}
    </div>
  );
}

import { BackField } from '@/components/tasks/card/back-field';
import { Button } from '@/components/ui/button';
import {
  addChecklistItemAction, deleteChecklistItemAction, moveChecklistItemAction, renameChecklistItemAction, toggleChecklistItemAction,
} from '@/app/tasks/card-actions';
import type { TaskChecklistItem } from '@/db/schema';

const input = 'h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm';

export function CardChecklist({ taskId, items, backHref }: { taskId: string; items: TaskChecklistItem[]; backHref: string }) {
  const done = items.filter((i) => i.done).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  return (
    <section aria-label="Checklist" className="flex flex-col gap-2 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">Checklist</h3>
        {items.length > 0 && <span className="text-muted-foreground">{done}/{items.length}</span>}
      </div>
      {items.length > 0 && (
        <div role="progressbar" aria-label="Checklist progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {items.map((item, idx) => (
          <li key={item.id} className="flex flex-wrap items-center gap-1">
            <form action={toggleChecklistItemAction}>
              <BackField href={backHref} />
              <input type="hidden" name="taskId" value={taskId} />
              <input type="hidden" name="itemId" value={item.id} />
              <input type="hidden" name="done" value={item.done ? 'false' : 'true'} />
              <button type="submit" role="checkbox" aria-checked={item.done} aria-label={item.done ? `Untick ${item.text}` : `Tick ${item.text}`} className="flex size-6 items-center justify-center rounded border">
                {item.done ? '✓' : ''}
              </button>
            </form>
            <form action={renameChecklistItemAction} className="flex min-w-0 flex-1 items-center gap-1">
              <BackField href={backHref} />
              <input type="hidden" name="taskId" value={taskId} />
              <input type="hidden" name="itemId" value={item.id} />
              <input name="text" required defaultValue={item.text} aria-label={`Text of ${item.text}`} className={`${input} ${item.done ? 'text-muted-foreground line-through' : ''}`} />
              <Button type="submit" size="sm" variant="ghost">Rename</Button>
            </form>
            {([['Move up', idx - 1, idx > 0, '↑'], ['Move down', idx + 1, idx < items.length - 1, '↓']] as const).map(([label, to, enabled, glyph]) => (
              <form key={label} action={moveChecklistItemAction}>
                <BackField href={backHref} />
                <input type="hidden" name="taskId" value={taskId} />
                <input type="hidden" name="itemId" value={item.id} />
                <input type="hidden" name="toPosition" value={to} />
                <button type="submit" disabled={!enabled} aria-label={`${label}: ${item.text}`} className="rounded px-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30">{glyph}</button>
              </form>
            ))}
            <form action={deleteChecklistItemAction}>
              <BackField href={backHref} />
              <input type="hidden" name="taskId" value={taskId} />
              <input type="hidden" name="itemId" value={item.id} />
              <button type="submit" aria-label={`Delete ${item.text}`} className="rounded px-1.5 text-muted-foreground hover:text-destructive">×</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={addChecklistItemAction} className="flex items-center gap-2">
        <BackField href={backHref} />
        <input type="hidden" name="taskId" value={taskId} />
        <input name="text" required placeholder="Add an item" aria-label="New checklist item" className={input} />
        <Button type="submit" size="sm" variant="outline">Add</Button>
      </form>
    </section>
  );
}

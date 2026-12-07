import { BackField } from '@/components/tasks/card/back-field';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { createLabelAction, deleteLabelAction, toggleLabelOnTaskAction, updateLabelAction } from '@/app/tasks/card-actions';
import type { TaskLabel } from '@/db/schema';
import { LabelChip } from '@/components/tasks/badges';

export const LABEL_PALETTE = ['#e11d48', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#2563eb', '#7c3aed', '#6b7280'];

const input = 'h-8 rounded-md border bg-background px-2 text-sm';

function Swatches({ name, current }: { name: string; current?: string }) {
  const colors = current && !LABEL_PALETTE.includes(current) ? [current, ...LABEL_PALETTE] : LABEL_PALETTE;
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Colour</legend>
      {colors.map((c, i) => (
        <label key={c} className="flex items-center">
          <input type="radio" name={name} value={c} defaultChecked={current ? c === current : i === 0} className="peer sr-only" />
          <span aria-hidden className="size-6 rounded-full border-2 border-transparent peer-checked:border-foreground peer-focus-visible:ring-2" style={{ backgroundColor: c }} />
          <span className="sr-only">{c}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function CardLabels({ backHref, taskId, labels, allLabels, viewer, confirmDeleteLabelHref, confirmingLabelId }: {
  taskId: string;
  labels: TaskLabel[];
  allLabels: TaskLabel[];
  viewer: { id: string; roles: string[] };
  backHref: string;
  /** Builds the link that asks for delete confirmation for a label. */
  confirmDeleteLabelHref: (labelId: string) => string;
  confirmingLabelId: string | null;
}) {
  const onCard = new Set(labels.map((l) => l.id));
  const addable = allLabels.filter((l) => !onCard.has(l.id));
  const canDelete = (l: TaskLabel) => l.createdByUserId === viewer.id || viewer.roles.includes('admin');
  return (
    <div className="flex flex-col gap-3 text-sm">
      <span className="font-medium">Labels</span>
      <ul className="flex flex-wrap gap-2">
        {labels.length === 0 && <li className="text-muted-foreground">No labels</li>}
        {labels.map((l) => (
          <li key={l.id} className="flex items-center gap-1">
            <LabelChip label={l} />
            <form action={toggleLabelOnTaskAction}>
              <BackField href={backHref} />
              <input type="hidden" name="taskId" value={taskId} />
              <input type="hidden" name="labelId" value={l.id} />
              <input type="hidden" name="on" value="false" />
              <button type="submit" aria-label={`Remove label ${l.name}`} className="rounded px-1 text-muted-foreground hover:text-foreground">×</button>
            </form>
          </li>
        ))}
      </ul>
      {addable.length > 0 && (
        <form action={toggleLabelOnTaskAction} className="flex items-center gap-2">
          <BackField href={backHref} />
          <input type="hidden" name="taskId" value={taskId} />
          <input type="hidden" name="on" value="true" />
          <select name="labelId" aria-label="Add a label" className={input}>
            {addable.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <Button type="submit" size="sm" variant="outline">Add label</Button>
        </form>
      )}

      <details className="rounded-md border p-2">
        <summary className="cursor-pointer">New label</summary>
        <form action={createLabelAction} className="mt-2 flex flex-col gap-2">
          <BackField href={backHref} />
          <input type="hidden" name="taskId" value={taskId} />
          <input name="name" required maxLength={30} placeholder="Label name" aria-label="Label name" className={input} />
          <Swatches name="color" />
          <div><Button type="submit" size="sm" variant="outline">Create label</Button></div>
        </form>
      </details>

      {allLabels.length > 0 && (
        <details open={confirmingLabelId !== null} className="rounded-md border p-2">
          <summary className="cursor-pointer">Manage labels</summary>
          <ul className="mt-2 flex flex-col gap-3">
            {allLabels.map((l) => (
              <li key={l.id} className="flex flex-col gap-2 border-b pb-3 last:border-b-0">
                <form action={updateLabelAction} className="flex flex-col gap-2">
                  <BackField href={backHref} />
                  <input type="hidden" name="taskId" value={taskId} />
                  <input type="hidden" name="labelId" value={l.id} />
                  <input name="name" required maxLength={30} defaultValue={l.name} aria-label={`Name of ${l.name}`} className={input} />
                  <Swatches name="color" current={l.color} />
                  <div><Button type="submit" size="sm" variant="outline">Save label</Button></div>
                </form>
                {canDelete(l) && (confirmingLabelId === l.id ? (
                  <form action={deleteLabelAction} className="flex flex-wrap items-center gap-2">
                    <BackField href={backHref} />
                    <input type="hidden" name="taskId" value={taskId} />
                    <input type="hidden" name="labelId" value={l.id} />
                    <span>Really delete label {l.name}? It is removed from every task.</span>
                    <Button type="submit" size="sm" variant="destructive">Yes, delete</Button>
                  </form>
                ) : (
                  <Button nativeButton={false} size="sm" variant="ghost" render={<Link href={confirmDeleteLabelHref(l.id)} />}>Delete label…</Button>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

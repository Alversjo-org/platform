'use client';

import { useState } from 'react';
import { createTaskAction } from '@/app/tasks/actions';
import { Button } from '@/components/ui/button';

/** The header's New button: opens the new-task form, which is hidden otherwise. */
export function NewTaskButton({ back }: { back: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant={open ? 'outline' : 'default'} aria-expanded={open} aria-controls="new-task-form" onClick={() => setOpen((o) => !o)}>
        {open ? 'Cancel' : 'New'}
      </Button>
      {open && (
        <form
          id="new-task-form"
          action={createTaskAction}
          // The action redirects back to this page, which keeps client state: close the form once it's sent.
          onSubmit={() => setTimeout(() => setOpen(false), 0)}
          className="order-last flex w-full flex-wrap items-end gap-2 pt-3"
        >
          <input type="hidden" name="back" value={back} />
          <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
            New task
            <input name="description" required maxLength={500} autoFocus placeholder="What needs doing?" className="h-8 rounded-md border bg-background px-2" />
          </label>
          <label className="flex items-center gap-2 pb-1 text-sm">
            <input type="checkbox" name="assignToMe" /> Assign to me
          </label>
          <Button type="submit">Add task</Button>
        </form>
      )}
    </>
  );
}

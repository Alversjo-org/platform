'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle } from '@/components/ui/dialog';

type Variant = 'default' | 'destructive' | 'outline';

function ConfirmButton({ label, variant }: { label: string; variant: Variant }) {
  const { pending } = useFormStatus();
  return <Button type="submit" variant={variant} className="min-h-11" disabled={pending}>{pending ? 'Working…' : label}</Button>;
}

/**
 * A button for a status change that opens a dialog saying what will happen, and submits `action`
 * (with the `hidden` fields) only when the member confirms.
 */
export function ConfirmSubmit({ action, hidden, label, title, description, confirmLabel, variant = 'default', disabled }: {
  action: (formData: FormData) => Promise<void>;
  hidden: Record<string, string>;
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  variant?: Variant;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant={variant} className="min-h-11" disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogTitle>{title}</DialogTitle>
          <p className="text-sm text-ink-soft">{description}</p>
          <form action={action} className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Go back</Button>
            <ConfirmButton label={confirmLabel} variant={variant === 'outline' ? 'default' : variant} />
          </form>
        </DialogPopup>
      </Dialog>
    </>
  );
}

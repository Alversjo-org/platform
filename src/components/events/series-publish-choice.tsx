'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogPopup, DialogTitle } from '@/components/ui/dialog';

function Submit({ label, variant }: { label: string; variant: 'default' | 'outline' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" variant={variant} className="min-h-11 w-full" disabled={pending}>{pending ? 'Working…' : label}</Button>;
}

/**
 * Publish on a draft series date's page: asks whether to publish every draft date of the series
 * (the default, first and filled) or only this one. Each choice is its own form and server action.
 */
export function SeriesPublishChoice({ slug, draftCount, publishAll, publishOne }: {
  slug: string;
  /** Draft dates in the series, this one included. */
  draftCount: number;
  publishAll: (formData: FormData) => Promise<void>;
  publishOne: (formData: FormData) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" className="min-h-11" onClick={() => setOpen(true)}>Publish</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogTitle>Publish all {draftCount} dates in this series?</DialogTitle>
          <p className="text-sm text-ink-soft">Every draft date of this series becomes visible and open for sign-ups. You can also publish only this date.</p>
          <div className="mt-4 flex flex-col gap-2">
            <form action={publishAll}>
              <input type="hidden" name="slug" value={slug} />
              <Submit label={`Publish all ${draftCount} dates`} variant="default" />
            </form>
            <form action={publishOne}>
              <input type="hidden" name="slug" value={slug} />
              <Submit label="Only this date" variant="outline" />
            </form>
            <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => setOpen(false)}>Go back</Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

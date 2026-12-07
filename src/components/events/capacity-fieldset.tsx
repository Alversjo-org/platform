'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/events/field-error';

export function CapacityFieldset({ defaultHasLimit, defaultCapacity, error }: { defaultHasLimit: boolean; defaultCapacity: number | string; error?: string }) {
  const [hasLimit, setHasLimit] = useState(defaultHasLimit);
  return (
    <fieldset className="space-y-2" aria-describedby={error ? 'capacity-error' : undefined}>
      <Label>Capacity</Label>
      <div className="flex min-h-11 items-center gap-2">
        <input type="radio" id="capacityLimited" name="capacityMode" value="limited" className="size-5" checked={hasLimit} onChange={() => setHasLimit(true)} />
        <Label htmlFor="capacityLimited" className="min-h-11">Limited to</Label>
        <Input
          name="capacity" type="number" min={1} className="w-24" aria-label="Capacity" defaultValue={defaultCapacity}
          required={hasLimit} disabled={!hasLimit} aria-invalid={error ? true : undefined}
        />
      </div>
      <div className="flex min-h-11 items-center gap-2">
        <input type="radio" id="capacityUnlimited" name="capacityMode" value="unlimited" className="size-5" checked={!hasLimit} onChange={() => setHasLimit(false)} />
        <Label htmlFor="capacityUnlimited" className="min-h-11">No limit</Label>
      </div>
      <FieldError id="capacity-error" message={error} />
    </fieldset>
  );
}

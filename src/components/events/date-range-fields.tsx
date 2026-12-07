'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/events/field-error';
import { syncEndDateOnStartChange } from '@/lib/events/date-sync';

export function DateRangeFields({ defaultStartsDate = '', defaultEndsDate = '', startsError, endsError }: {
  defaultStartsDate?: string; defaultEndsDate?: string; startsError?: string; endsError?: string;
}) {
  const [startsDate, setStartsDate] = useState(defaultStartsDate);
  const [endsDate, setEndsDate] = useState(defaultEndsDate);
  const [endTouched, setEndTouched] = useState(defaultEndsDate !== '' && defaultEndsDate !== defaultStartsDate);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="startsDate">Starts (Europe/Stockholm)</Label>
        <Input
          id="startsDate"
          name="startsDate"
          type="date"
          required
          aria-invalid={startsError ? true : undefined}
          aria-describedby={startsError ? 'startsDate-error' : undefined}
          value={startsDate}
          onChange={(e) => {
            setStartsDate(e.target.value);
            setEndsDate((prev) => syncEndDateOnStartChange(e.target.value, prev, endTouched));
          }}
        />
        <FieldError id="startsDate-error" message={startsError} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="endsDate">Ends (Europe/Stockholm)</Label>
        <Input
          id="endsDate"
          name="endsDate"
          type="date"
          required
          aria-invalid={endsError ? true : undefined}
          aria-describedby={endsError ? 'endsDate-error' : undefined}
          value={endsDate}
          onChange={(e) => {
            setEndsDate(e.target.value);
            setEndTouched(true);
          }}
        />
        <FieldError id="endsDate-error" message={endsError} />
      </div>
    </div>
  );
}

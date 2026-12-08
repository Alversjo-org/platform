'use client';

import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/events/field-error';
import { rawReaders } from '@/components/events/event-fields';
import type { EventFormErrors, EventFormRaw } from '@/lib/events/event-form';
import { seriesPreview } from '@/lib/events/series-preview';

type DateInputs = { startsDate: string; startsTime: string; endsDate: string; endsTime: string };
const DATE_FIELDS = ['startsDate', 'startsTime', 'endsDate', 'endsTime'] as const;

/**
 * "Repeats" and "Ends" on the create form (never on the edit form), with a live preview of the dates
 * computed by the same rules the server uses. The preview follows the form's start/end inputs by
 * listening to the form's input events, so the date fields need no changes.
 */
export function RepeatFields({ source, errors }: { source: EventFormRaw | undefined; errors: EventFormErrors }) {
  const { text } = rawReaders(source);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [freq, setFreq] = useState(text('repeatFreq', 'none'));
  const [ends, setEnds] = useState(text('repeatEnds', 'count'));
  const [count, setCount] = useState(text('repeatCount', '8'));
  const [until, setUntil] = useState(text('repeatUntil'));
  const [dates, setDates] = useState<DateInputs>(() => ({
    startsDate: text('startsDate'), startsTime: text('startsTime'), endsDate: text('endsDate'), endsTime: text('endsTime'),
  }));

  useEffect(() => {
    const form = anchorRef.current?.closest('form');
    if (!form) return;
    const read = (e: Event) => {
      const target = e.target as HTMLInputElement | null;
      if (!target || !(DATE_FIELDS as readonly string[]).includes(target.name)) return;
      const fd = new FormData(form);
      const value = (name: string) => String(fd.get(name) ?? '');
      setDates({ startsDate: value('startsDate'), startsTime: value('startsTime'), endsDate: value('endsDate'), endsTime: value('endsTime') });
    };
    form.addEventListener('input', read);
    form.addEventListener('change', read);
    return () => {
      form.removeEventListener('input', read);
      form.removeEventListener('change', read);
    };
  }, []);

  const repeats = freq !== 'none';
  const preview = repeats ? seriesPreview({ ...dates, repeatFreq: freq, repeatEnds: ends, repeatCount: count, repeatUntil: until }) : null;
  // The live preview shows the reason a rule is refused; the server's message is the fallback (e.g. no start date yet).
  const message = preview ? (preview.ok ? undefined : preview.text) : errors.repeat;
  const describedBy = message ? 'repeat-error' : preview ? 'repeat-preview' : undefined;
  const invalid = message ? { 'aria-invalid': true as const } : {};

  return (
    <div ref={anchorRef} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="repeatFreq">Repeats</Label>
        <select
          id="repeatFreq" name="repeatFreq" value={freq} onChange={(e) => setFreq(e.target.value)}
          aria-describedby={describedBy} {...invalid}
          className="h-12 w-full rounded-full border border-input bg-field px-[18px] text-base"
        >
          <option value="none">Does not repeat</option>
          <option value="weekly">Weekly</option>
          <option value="biweekly">Every 2 weeks</option>
          <option value="monthly">Monthly</option>
        </select>
      </div>

      {repeats && (
        <fieldset className="space-y-2" aria-describedby={describedBy}>
          <legend className="text-sm font-medium">Ends</legend>
          <div className="flex min-h-11 flex-wrap items-center gap-2">
            <input
              type="radio" id="repeatEndsCount" name="repeatEnds" value="count" className="size-5"
              checked={ends === 'count'} onChange={() => setEnds('count')}
            />
            <Label htmlFor="repeatEndsCount" className="min-h-11">After</Label>
            <Input
              name="repeatCount" type="number" inputMode="numeric" min={1} max={26} className="w-20" aria-label="Number of dates"
              value={count} onChange={(e) => { setCount(e.target.value); setEnds('count'); }}
              {...(ends === 'count' ? invalid : {})}
            />
            <span>times</span>
          </div>
          <div className="flex min-h-11 flex-wrap items-center gap-2">
            <input
              type="radio" id="repeatEndsUntil" name="repeatEnds" value="until" className="size-5"
              checked={ends === 'until'} onChange={() => setEnds('until')}
            />
            <Label htmlFor="repeatEndsUntil" className="min-h-11">On</Label>
            <Input
              name="repeatUntil" type="date" className="w-auto min-w-0 flex-1" aria-label="Last date"
              value={until} onChange={(e) => { setUntil(e.target.value); setEnds('until'); }}
              {...(ends === 'until' ? invalid : {})}
            />
          </div>
          <div aria-live="polite">
            {preview?.ok
              ? <p id="repeat-preview" className="text-sm font-medium">{preview.text}</p>
              : <FieldError id="repeat-error" message={message} />}
          </div>
          <p className="text-sm text-ink-soft">
            {freq === 'monthly' && 'On the same weekday each month, e.g. the 2nd Thursday. '}
            Every date becomes its own draft event, with its own sign-ups.
          </p>
        </fieldset>
      )}
      {!repeats && <FieldError id="repeat-error" message={message} />}
    </div>
  );
}

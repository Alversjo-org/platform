'use client';

import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AddSectionToggle } from '@/components/events/add-section-toggle';
import { CapacityFieldset } from '@/components/events/capacity-fieldset';
import { DateRangeFields } from '@/components/events/date-range-fields';
import { FieldError } from '@/components/events/field-error';
import type { ProjectGroup } from '@/db/schema';
import type { EventFormErrors, EventFormRaw } from '@/lib/events/event-form';

/** Reads a single value or a list out of raw form input (as returned by `formDataToRaw`). */
export function rawReaders(source: EventFormRaw | undefined) {
  const text = (name: string, fallback = '') => {
    const v = source?.[name];
    return Array.isArray(v) ? (v[0] ?? fallback) : (v ?? fallback);
  };
  const list = (name: string) => {
    const v = source?.[name];
    return v === undefined ? [] : Array.isArray(v) ? v : [v];
  };
  return { text, list };
}

function invalid(message: string | undefined, id: string) {
  return message ? { 'aria-invalid': true as const, 'aria-describedby': id } : {};
}

/**
 * "Online link (optional)", shown under the areas in both the create and the edit form. A plain text
 * input with the URL keyboard, so a bad link gets the server's message rather than a browser popup.
 */
export function OnlineLinkField({ source, errors }: { source: EventFormRaw | undefined; errors: EventFormErrors }) {
  const { text } = rawReaders(source);
  return (
    <div className="space-y-2">
      <Label htmlFor="onlineUrl">Online link (optional)</Label>
      <Input
        id="onlineUrl" name="onlineUrl" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false}
        placeholder="https://meet.jit.si/…" defaultValue={text('onlineUrl')}
        aria-describedby={errors.onlineUrl ? 'onlineUrl-error onlineUrl-hint' : 'onlineUrl-hint'}
        {...(errors.onlineUrl ? { 'aria-invalid': true as const } : {})}
      />
      <p id="onlineUrl-hint" className="text-sm text-ink-soft">Only logged-in members see it, on the event page. It is not put in calendars.</p>
      <FieldError id="onlineUrl-error" message={errors.onlineUrl} />
    </div>
  );
}

/**
 * The event fields shared by the create and edit forms: details, dates, capacity, sign-up window,
 * price and notes. Defaults come from `source` (raw form input: the submitted values after an error,
 * or the saved event on the edit page); `afterDates` is rendered right after the dates and times
 * (the create form's "Repeats"), `whenExtra` at the end of the second card.
 */
export function EventFields({ source, errors, projectGroups, afterDates, whenExtra }: {
  source: EventFormRaw | undefined;
  errors: EventFormErrors;
  projectGroups: ProjectGroup[];
  afterDates?: ReactNode;
  whenExtra?: ReactNode;
}) {
  const { text } = rawReaders(source);
  return (
    <>
      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" required maxLength={200} defaultValue={text('title')} {...invalid(errors.title, 'title-error')} />
            <FieldError id="title-error" message={errors.title} />
          </div>
          <div className="space-y-2"><Label htmlFor="summary">Summary</Label><Textarea id="summary" name="summary" defaultValue={text('summary')} /></div>
          <div className="space-y-2"><Label htmlFor="body">Body</Label><Textarea id="body" name="body" rows={6} defaultValue={text('body')} /></div>
          {projectGroups.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="projectGroupId">Project group</Label>
              <select
                id="projectGroupId" name="projectGroupId" defaultValue={text('projectGroupId')}
                className="h-12 w-full rounded-full border border-input bg-field px-[18px] text-base"
              >
                <option value="">No group</option>
                {projectGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>When, capacity & price</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <DateRangeFields
            defaultStartsDate={text('startsDate')} defaultEndsDate={text('endsDate')}
            startsError={errors.startsDate} endsError={errors.endsDate}
          />
          <AddSectionToggle label="+ Add time" defaultOpen={!!(text('startsTime') || text('endsTime'))}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="startsTime">Starts at</Label><Input id="startsTime" name="startsTime" type="time" defaultValue={text('startsTime')} /></div>
              <div className="space-y-2"><Label htmlFor="endsTime">Ends at</Label><Input id="endsTime" name="endsTime" type="time" defaultValue={text('endsTime')} /></div>
            </div>
          </AddSectionToggle>
          {afterDates}
          <CapacityFieldset
            defaultHasLimit={source ? text('capacityMode') === 'limited' : true}
            defaultCapacity={text('capacity')}
            error={errors.capacity}
          />
          <AddSectionToggle
            label="+ Add Sign-up window"
            defaultOpen={!!(text('signupOpensAt') || text('signupClosesAt') || errors.signup)}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="signupOpensAt">Sign-up opens (Europe/Stockholm)</Label>
                <Input id="signupOpensAt" name="signupOpensAt" type="datetime-local" defaultValue={text('signupOpensAt')} {...invalid(errors.signup, 'signup-error')} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signupClosesAt">Sign-up closes (Europe/Stockholm)</Label>
                <Input id="signupClosesAt" name="signupClosesAt" type="datetime-local" defaultValue={text('signupClosesAt')} {...invalid(errors.signup, 'signup-error')} />
              </div>
            </div>
            <FieldError id="signup-error" message={errors.signup} />
          </AddSectionToggle>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="priceKr">Price (SEK, 0 = free)</Label><Input id="priceKr" name="priceKr" type="number" min={0} step="0.01" defaultValue={text('priceKr', '0')} /></div>
            <div className="space-y-2"><Label htmlFor="priceNote">Price note</Label><Input id="priceNote" name="priceNote" defaultValue={text('priceNote')} /></div>
          </div>
          <div className="space-y-2"><Label htmlFor="contactNote">Contact note</Label><Textarea id="contactNote" name="contactNote" defaultValue={text('contactNote')} /></div>
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox id="showSignupsToParticipants" name="showSignupsToParticipants" defaultChecked={source?.showSignupsToParticipants !== undefined} />
            <Label htmlFor="showSignupsToParticipants" className="min-h-11 flex-1">Show sign-up list to other participants</Label>
          </div>
          {whenExtra}
        </CardContent>
      </Card>
    </>
  );
}

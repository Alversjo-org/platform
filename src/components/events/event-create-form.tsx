'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AddSectionToggle } from '@/components/events/add-section-toggle';
import { AreaCheckboxes } from '@/components/events/area-checkboxes';
import { CapacityFieldset } from '@/components/events/capacity-fieldset';
import { DateRangeFields } from '@/components/events/date-range-fields';
import { FieldError } from '@/components/events/field-error';
import type { Area, ProjectGroup } from '@/db/schema';
import type { EventFormState } from '@/lib/events/event-form';

type Props = {
  action: (prev: EventFormState, formData: FormData) => Promise<EventFormState>;
  areas: Area[];
  projectGroups: ProjectGroup[];
  /** Area preselected from the map ("Plan an event here"). */
  initialAreaId?: string;
};

function invalid(message: string | undefined, id: string) {
  return message ? { 'aria-invalid': true as const, 'aria-describedby': id } : {};
}

/**
 * The "New event" form. Submits through `useActionState`; when the server returns errors the form is
 * re-mounted with every field filled from `state.raw`, so nothing the member typed is lost.
 */
export function EventCreateForm({ action, areas, projectGroups, initialAreaId }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  const raw = state.raw;
  const errors = state.errors ?? {};

  const text = (name: string, fallback = '') => {
    const v = raw?.[name];
    return Array.isArray(v) ? (v[0] ?? fallback) : (v ?? fallback);
  };
  const list = (name: string) => {
    const v = raw?.[name];
    return v === undefined ? [] : Array.isArray(v) ? v : [v];
  };

  const checkedAreaIds = raw ? list('areaIds') : (initialAreaId && areas.some((a) => a.id === initialAreaId) ? [initialAreaId] : []);
  const hasFieldErrors = Object.keys(errors).some((k) => k !== 'form');
  // Re-mount the fields whenever the server sends back a new state, so defaults come from the submitted input.
  const formKey = JSON.stringify([raw ?? null, errors]);

  useEffect(() => {
    if (!state.errors) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (first) first.focus();
    else formRef.current?.scrollIntoView({ block: 'start' });
  }, [state]);

  return (
    <form key={formKey} ref={formRef} action={formAction} className="max-w-3xl space-y-6">
      {(errors.form || hasFieldErrors) && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {errors.form ?? 'Please fix the highlighted fields. Everything you entered is still here.'}
            {errors.form && hasFieldErrors && <> Please also fix the highlighted fields.</>}
          </AlertDescription>
        </Alert>
      )}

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
          <CapacityFieldset
            defaultHasLimit={raw ? text('capacityMode') === 'limited' : true}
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
            <Checkbox id="showSignupsToParticipants" name="showSignupsToParticipants" defaultChecked={raw?.showSignupsToParticipants !== undefined} />
            <Label htmlFor="showSignupsToParticipants" className="min-h-11 flex-1">Show sign-up list to other participants</Label>
          </div>
          <AddSectionToggle label="+ Add area" defaultOpen={checkedAreaIds.length > 0}>
            <AreaCheckboxes areas={areas} defaultCheckedAreaIds={checkedAreaIds} />
          </AddSectionToggle>
        </CardContent>
      </Card>

      <Button type="submit" size="lg" className="min-h-11 w-full sm:w-auto" disabled={pending}>
        {pending ? 'Creating…' : 'Create event'}
      </Button>
    </form>
  );
}

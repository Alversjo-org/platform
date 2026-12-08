'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { AddSectionToggle } from '@/components/events/add-section-toggle';
import { AreaCheckboxes } from '@/components/events/area-checkboxes';
import { EventFields, OnlineLinkField, rawReaders } from '@/components/events/event-fields';
import { RepeatFields } from '@/components/events/repeat-fields';
import type { Area, ProjectGroup } from '@/db/schema';
import type { EventFormState } from '@/lib/events/event-form';

type Props = {
  action: (prev: EventFormState, formData: FormData) => Promise<EventFormState>;
  areas: Area[];
  projectGroups: ProjectGroup[];
  /** Area preselected from the map ("Plan an event here"). */
  initialAreaId?: string;
};

/**
 * The "New event" form. Submits through `useActionState`; when the server returns errors the form is
 * re-mounted with every field filled from `state.raw`, so nothing the member typed is lost.
 */
export function EventCreateForm({ action, areas, projectGroups, initialAreaId }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  const raw = state.raw;
  const errors = state.errors ?? {};

  const { list } = rawReaders(raw);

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

      <EventFields
        source={raw}
        errors={errors}
        projectGroups={projectGroups}
        afterDates={<RepeatFields source={raw} errors={errors} />}
        whenExtra={(
          <>
            <AddSectionToggle label="+ Add area" defaultOpen={checkedAreaIds.length > 0}>
              <AreaCheckboxes areas={areas} defaultCheckedAreaIds={checkedAreaIds} />
            </AddSectionToggle>
            <OnlineLinkField source={raw} errors={errors} />
          </>
        )}
      />

      <Button type="submit" size="lg" className="min-h-11 w-full sm:w-auto" disabled={pending}>
        {pending ? 'Creating…' : 'Create event'}
      </Button>
    </form>
  );
}

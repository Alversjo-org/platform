'use client';

import { useActionState, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AreaBookingList, type AreaBookingRow } from '@/components/events/area-booking-list';
import { ConfirmSubmit } from '@/components/events/confirm-submit';
import { EventFields, OnlineLinkField, rawReaders } from '@/components/events/event-fields';
import { archiveEventAction, cancelEventAction, closeEventAction, publishAction } from '@/app/events/[slug]/actions';
import { saveEventAction, type EventEditState } from '@/app/events/[slug]/edit/actions';
import type { Area, ProjectGroup, ProjectStatus } from '@/db/schema';
import type { EventFormRaw } from '@/lib/events/event-form';

const LEAVE_MESSAGE = 'You have unsaved changes. Leave anyway?';

function savedMessage(state: EventEditState): string {
  const base = state.published ? ((state.publishedCount ?? 1) > 1 ? `Saved and published ${state.publishedCount} dates` : 'Saved and published') : 'Saved';
  const n = state.upcomingCount ?? 0;
  return n > 0 ? `${base}, also on the ${n === 1 ? 'next date' : `next ${n} dates`}` : base;
}

/** The form's current values as a stable string; empty values are skipped so opening an empty optional section is not a change. */
function snapshot(form: HTMLFormElement): string {
  const pairs: string[] = [];
  for (const [k, v] of new FormData(form)) {
    if (typeof v !== 'string' || v === '' || k.startsWith('$ACTION')) continue;
    pairs.push(`${k}=${v}`);
  }
  return pairs.sort().join('&');
}

type Props = {
  slug: string;
  status: ProjectStatus;
  allowedNext: ProjectStatus[];
  canManage: boolean;
  /** Draft dates in this event's series (this one included); above 1, Publish becomes "Publish all N dates" / "Only this date". */
  seriesDraftCount?: number;
  /** Later live dates of this series the user may edit; above 0 the form offers "Also apply to the upcoming dates". */
  upcomingCount?: number;
  /** Going + waitlist sign-ups: the people a cancellation e-mails. */
  signupCount: number;
  /** The saved event as raw form input. */
  initial: EventFormRaw;
  projectGroups: ProjectGroup[];
  bookings: AreaBookingRow[];
  unbookedAreas: Area[];
};

/**
 * The edit page: every content field in one form with one Save (and Publish for drafts, which saves
 * first). Tracks unsaved changes: leaving asks first and the status buttons wait for a save.
 */
export function EventEditForm({ slug, status, allowedNext, canManage, seriesDraftCount = 0, upcomingCount = 0, signupCount, initial, projectGroups, bookings, unbookedAreas }: Props) {
  const [state, formAction, pending] = useActionState<EventEditState, FormData>(saveEventAction, {});
  const formRef = useRef<HTMLFormElement>(null);
  const baseline = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedShownFor, setSavedShownFor] = useState<number | undefined>(undefined);

  // After an error or a save the server returns the submitted input, so the fields are re-filled from it.
  const source = state.raw ?? initial;
  const errors = state.errors ?? {};
  const hasFieldErrors = Object.keys(errors).some((k) => k !== 'form');
  const formKey = JSON.stringify([state.raw ?? null, state.errors ?? null, state.savedAt ?? null]);
  const { list } = rawReaders(source);
  const wantedAreaIds = list('areaIds');
  const removedAreaIds = state.raw ? bookings.filter((b) => !wantedAreaIds.includes(b.areaId)).map((b) => b.areaId) : [];
  const bookingsKey = bookings.map((b) => `${b.id}:${b.spanLabel}`).join('|');

  const recompute = useCallback(() => {
    // Deferred so React has re-rendered (e.g. a removed area's hidden input is gone) before comparing.
    setTimeout(() => {
      const form = formRef.current;
      if (form && baseline.current !== null) setDirty(snapshot(form) !== baseline.current);
    }, 0);
  }, []);

  // A fresh mount or a successful save sets what "unchanged" means; after an error the input stays dirty.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    if (!state.errors) baseline.current = snapshot(form);
    recompute();
    if (state.errors) {
      const first = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (first) first.focus();
      else form.scrollIntoView({ block: 'start' });
    }
  }, [state, recompute]);

  // A new booking list from the server (after saving) changes the form without an input event.
  useEffect(() => { recompute(); }, [bookingsKey, recompute]);

  useEffect(() => {
    if (state.savedAt === undefined) return;
    const savedAt = state.savedAt;
    const t = setTimeout(() => setSavedShownFor(savedAt), 3000);
    return () => clearTimeout(t);
  }, [state.savedAt]);
  const showSaved = state.saved && state.savedAt !== savedShownFor;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement) || a.target === '_blank' || a.hasAttribute('download')) return;
      if (!window.confirm(LEAVE_MESSAGE)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true); // capture: runs before Next's <Link> handler
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  const statusLocked = dirty || pending;
  const people = `${signupCount} ${signupCount === 1 ? 'person' : 'people'}`;
  const showStatusBar = canManage && (
    (status === 'closed' && allowedNext.includes('published')) ||
    allowedNext.includes('closed') || allowedNext.includes('cancelled') || allowedNext.includes('archived')
  );

  return (
    <div className="space-y-6">
      {showStatusBar && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {status === 'closed' && allowedNext.includes('published') && (
              <form action={publishAction}>
                <input type="hidden" name="slug" value={slug} />
                <Button type="submit" className="min-h-11" disabled={statusLocked}>Reopen sign-ups</Button>
              </form>
            )}
            {allowedNext.includes('closed') && (
              <ConfirmSubmit
                action={closeEventAction} hidden={{ slug }} variant="outline" disabled={statusLocked}
                label="Close sign-ups" title="Close sign-ups?" confirmLabel="Close sign-ups"
                description="Sign-ups stop. The event stays listed and in calendars."
              />
            )}
            {allowedNext.includes('cancelled') && (
              <ConfirmSubmit
                action={cancelEventAction} hidden={{ slug }} variant="destructive" disabled={statusLocked}
                label="Cancel event" title="Cancel this event?" confirmLabel="Cancel event"
                description={`Everyone signed up (${people}) gets an e-mail that it's cancelled and their sign-up is cleared. You can restore it later.`}
              />
            )}
            {allowedNext.includes('archived') && (
              <ConfirmSubmit
                action={archiveEventAction} hidden={{ slug }} variant="outline" disabled={statusLocked}
                label="Archive" title="Archive this event?" confirmLabel="Archive"
                description="It disappears from Events. You can restore it from 'Archived and cancelled'."
              />
            )}
          </div>
          {dirty && <p className="text-sm text-ink-soft">Save your changes first</p>}
        </div>
      )}

      <form key={formKey} ref={formRef} action={formAction} onInput={recompute} onChange={recompute} onClick={recompute} className="space-y-6">
        <input type="hidden" name="slug" value={slug} />
        {(errors.form || hasFieldErrors) && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              {errors.form ?? 'Please fix the highlighted fields. Nothing was saved, and everything you entered is still here.'}
              {errors.form && hasFieldErrors && <> Please also fix the highlighted fields.</>}
            </AlertDescription>
          </Alert>
        )}

        <EventFields source={source} errors={errors} projectGroups={projectGroups} />

        <Card>
          <CardHeader><CardTitle>Areas</CardTitle></CardHeader>
          <CardContent>
            <AreaBookingList
              key={bookingsKey}
              bookings={bookings}
              unbookedAreas={unbookedAreas}
              defaultRemovedAreaIds={removedAreaIds}
              defaultCheckedAreaIds={state.raw ? wantedAreaIds : []}
            />
            <div className="mt-6"><OnlineLinkField source={source} errors={errors} /></div>
          </CardContent>
        </Card>

        {upcomingCount > 0 && (
          // Unticked by default and after each save, so a later edit to this date alone stays the default.
          <label className="flex min-h-11 items-start gap-3 rounded-xl text-[15px]">
            <input
              type="checkbox" name="applyToUpcoming" value="on" className="mt-0.5 size-5 shrink-0"
              defaultChecked={!!state.errors && source.applyToUpcoming === 'on'}
            />
            <span>
              Also apply to the upcoming dates in this series
              <span className="block text-sm text-ink-soft">
                Title, texts, price, notes, online link, capacity and areas go to the {upcomingCount === 1 ? 'next date' : `next ${upcomingCount} dates`}. Their dates and times stay as they are.
              </span>
            </span>
          </label>
        )}

        {state.saved && state.consentUrl && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              Your changes are saved, but the event is not published yet. Publishing puts your name on the event, so{' '}
              <a href={state.consentUrl} className="font-semibold underline">give consent first</a>, then come back and press Publish.
            </AlertDescription>
          </Alert>
        )}
        {state.saved && state.warning && <Alert><AlertDescription>{state.warning}</AlertDescription></Alert>}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" name="intent" value="save" size="lg" className="min-h-11 w-full sm:w-auto" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
          {canManage && status === 'draft' && seriesDraftCount <= 1 && (
            <Button type="submit" name="intent" value="publish" size="lg" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={pending}>
              Publish
            </Button>
          )}
          {canManage && status === 'draft' && seriesDraftCount > 1 && (
            // A series date: publishing all draft dates is the default, this date alone the alternative. Both save the form first.
            <fieldset className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <legend className="sr-only">Publish this series</legend>
              <Button type="submit" name="intent" value="publishSeries" size="lg" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={pending}>
                Publish all {seriesDraftCount} dates
              </Button>
              <Button type="submit" name="intent" value="publish" size="lg" variant="ghost" className="min-h-11 w-full sm:w-auto" disabled={pending}>
                Only this date
              </Button>
            </fieldset>
          )}
          <p role="status" aria-live="polite" className="text-sm font-medium">
            {showSaved ? savedMessage(state) : ''}
          </p>
        </div>
      </form>
    </div>
  );
}

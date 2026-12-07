# Events Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make creating, editing, publishing and undoing events and wishlist items safe on a phone, then add online links and repeating events.

**Architecture:** Three parts, each its own branch and pull request off `main`, in order: **Part 1 fixes** (Tasks 1–9), **Part 2 online link** (Task 10), **Part 3 repeating events** (Tasks 11–14). Business rules live in services under `src/lib/` (take `db` first, throw typed errors, tested with PGlite); pages and server actions stay thin. The event edit page becomes one client form posting to one server action.

**Tech Stack:** Next.js 16 App Router (server actions, `useActionState`), Drizzle + Postgres (PGlite `createDb('pglite://memory')` in tests), vitest, existing UI kit in `src/components/ui` (incl. `dialog.tsx`), Resend mail via `src/lib/email.ts`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-events-feedback-design.md` (executors read both; section numbers below refer to it).

## Global Constraints

- **Never merge.** Merging to `main` deploys to production. At the end of each part: push the branch, open a PR, and **stop until a human has merged it**. Start the next part from fresh `main`. Do not stack PRs (a stacked PR once landed on a dead branch).
- Migrations: `npx drizzle-kit generate --name <name>` (data-only ones with `--custom`); a second `npx drizzle-kit generate` must report no changes.
- Times: UI in Europe/Stockholm, DB in UTC, via `src/lib/timezone.ts`. Readable spans via `formatEventSpan` (`src/lib/events/format.ts`).
- Phone first: every page touched works at 390 px wide with no horizontal scroll; touch targets at least 44 px.
- Public repo: no member names, e-mails or screenshots of real data in commits, tests or docs.
- Publishing keeps `requirePublicMember`. Status changes need `assertEventPermission(…, 'manage')` (lead or admin).
- The online link never appears in `.ics` files, the members feed or the Google Calendar link (spec 3, 6.1).
- Series limit: at most 26 dates and at most 6 months after the first date (spec 3).
- Before each commit: `npx vitest run <touched tests>`; before each PR: `npm test`, `npx tsc --noEmit`, `npm run lint`.

## Review Focus

1. A title with no letters or digits ("🎉!!") must still get a working address, not an empty slug (Task 1).
2. Pressing Cancel or Re-invite twice (double tap, reload) must not e-mail anyone twice (Task 3).
3. A member who cancelled their own sign-up before the event was cancelled must not be re-invited; a re-invited member must be able to sign up again (Task 3).
4. A weekly series crossing the end of summer time (25 Oct 2026 / 31 Oct 2027) must keep the same local start time (Task 11).
5. A calendar token of a member whose membership lapsed must get 404 from the per-event `.ics`, like the feed (Task 8).

---

## Part 1: fixes (branch `events-feedback-fixes`)

### Task 1: ASCII addresses for any title

**Files:**
- Modify: `src/lib/slug.ts`, `src/lib/slug.test.ts`
- Modify: `src/lib/projects/service.ts` (`getProjectBySlug`), `src/lib/wiki/page-service.ts` (`getPageBySlug`)
- Create: custom migration `drizzle/0023_ascii_slugs.sql`
- Test: `src/lib/projects/service.test.ts`, `src/lib/wiki/page-service.test.ts`

**Interfaces:**
- Produces: `slugify(title: string): string` (ASCII `[a-z0-9-]`, never empty: falls back to `'item'`), `slugCandidates(raw: string): string[]` (raw, `decodeURIComponent(raw)` if it decodes, ASCII form; deduplicated).

- [ ] **Step 1: Failing tests** in `slug.test.ts`: replace "keeps non-ASCII letters" with `expect(slugify('Midsommarfest på Alversjö!')).toBe('midsommarfest-pa-alversjo')`; `expect(slugify('Ærø Straße café')).toBe('aero-strasse-cafe')`; `expect(slugify('🎉!!')).toBe('item')`; `expect(slugCandidates('alversj%C3%B6-talk')).toEqual(['alversj%C3%B6-talk', 'alversjö-talk', 'alversjo-talk'])`; `slugCandidates('%E0%A4%A')` does not throw. In `service.test.ts`: create an event titled "Alversjö talk"; assert its slug is `alversjo-talk` and that `getProjectBySlug(db, 'alversjö-talk')` and `getProjectBySlug(db, 'alversj%C3%B6-talk')` both return it. Same pair for `getPageBySlug`.
- [ ] **Step 2:** `npx vitest run src/lib/slug.test.ts src/lib/projects/service.test.ts src/lib/wiki/page-service.test.ts` → FAIL.
- [ ] **Step 3:** Implement. `slugify`: map `æ→ae, ø→o, ß→ss, œ→oe, đ→d, ł→l` first, then `normalize('NFKD')` and drop `\p{M}`, lowercase, non-`[a-z0-9]` runs → `-`, trim dashes, empty → `'item'`. Lookups try each candidate in order and return the first hit.
- [ ] **Step 4:** `npx drizzle-kit generate --custom --name ascii_slugs`; in it, for `project` and `wiki_page`, rewrite slugs matching `[^a-z0-9-]` using `translate(lower(slug), 'åäöéèêëüúùíìóòøáàç', 'aaoeeeeuuuiioooaac')`, `replace` for `æ→ae`/`ß→ss`, then `regexp_replace(…, '[^a-z0-9-]+', '-', 'g')`, collapse `--`, trim `-`; on collision append `-2` (`-3`, …) with a `DO $$ … $$` loop. Add a test that runs the migration SQL on PGlite with rows `alversjö-x` and `alversjo-x` and expects `alversjo-x` and `alversjo-x-2`.
- [ ] **Step 5:** Run the three test files → PASS; `npx drizzle-kit generate` → no changes.
- [ ] **Step 6:** Commit `fix(slug): ASCII addresses so titles with å/ä/ö open`.

### Task 2: Status rules, closed stays visible, publishedAt set once

**Files:**
- Modify: `src/lib/projects/service.ts` (`ALLOWED_TRANSITIONS`, `transitionStatus`), `src/lib/projects/authorization.ts` (`canViewEvent`), `src/lib/events/coming-up.ts`, `src/lib/areas/booking-service.ts` (`listUpcomingAreaBookings`), `src/app/events/[slug]/page.tsx` (hide sign-up for closed, show "Sign-ups closed")
- Test: `src/lib/projects/service.test.ts`, `src/lib/events/coming-up.test.ts`, `src/lib/projects/authorization.test.ts`

**Interfaces:**
- Produces: `ALLOWED_TRANSITIONS = { draft: ['published','archived'], published: ['cancelled','closed'], closed: ['published','archived'], cancelled: ['draft','archived'], archived: ['draft'] }`; `VISIBLE_EVENT_STATUSES: ProjectStatus[] = ['published','closed']` exported from `src/lib/projects/service.ts`.

- [ ] **Step 1: Failing tests:** `transitionStatus` allows archived→draft, cancelled→draft, closed→published and still rejects archived→published; publishing, closing and reopening keeps the first `publishedAt` (assert equal to the value after the first publish); `listPublishedEvents` and `listComingUp` include a `closed` event and exclude `cancelled`/`archived`; `canViewEvent('closed', null)` is `true`.
- [ ] **Step 2:** Run them → FAIL.
- [ ] **Step 3:** Implement; every query that filtered `status = 'published'` for display uses `inArray(status, VISIBLE_EVENT_STATUSES)`. `publishedAt` is written only when it is null. Event page: when `closed`, replace the sign-up button with the text "Sign-ups closed".
- [ ] **Step 4:** Run → PASS. Commit `fix(events): reversible statuses; closed events stay listed`.

### Task 3: Cancelling clears sign-ups and tells people; re-invite

**Files:**
- Modify: `src/db/schema.ts` (`SignupStatus` adds `'event_cancelled'`; `eventSignup.reinvitedAt timestamp('reinvited_at')`), generated migration
- Create: `src/lib/events/cancellation.ts`, `src/lib/events/cancellation.test.ts`, `src/lib/events/notices.ts`
- Modify: `src/lib/events/signup-service.ts` (`signUp` revives an `event_cancelled` row), `src/app/events/[slug]/actions.ts` (`cancelEventAction`, new `reinviteAction`), `src/app/events/[slug]/page.tsx` (re-invite box for organisers)

**Interfaces:**
- Produces:
  - `cancelEvent(db, { projectId: string; actorUserId: string }): Promise<{ project: Project; cleared: { userId: string; email: string }[] }>`: one transaction: `transitionStatus` to `cancelled`, then every `going`/`waitlist` sign-up → `event_cancelled` with `reinvitedAt = null`; returns those members. Already-cancelled event → `InvalidTransitionError` (so a second press sends nothing).
  - `listReinvitable(db, projectId): Promise<{ userId: string; email: string }[]>`: `event_cancelled` rows with `reinvitedAt` null, only while the event is `published`.
  - `markReinvited(db, { projectId: string; userIds: string[] }): Promise<{ userId: string; email: string }[]>`: sets `reinvitedAt = now()` where still null, returns only rows it changed (`UPDATE … RETURNING`).
  - `cancelledNotice(input: { title: string; when: string; eventUrl: string }): { subject: string; text: string }` and `backOnNotice(same): { subject; text }` in `notices.ts`. Subjects: `"<title> on <when> has been cancelled"` and `"<title> is back on"`; the back-on text ends with "Sign up again: <eventUrl>".

- [ ] **Step 1: Failing tests** (`cancellation.test.ts`): cancelling an event with one `going`, one `waitlist`, one self-`cancelled` sign-up returns exactly the first two and sets them to `event_cancelled`; cancelling again throws `InvalidTransitionError`; after restore→draft→publish, `listReinvitable` returns the two; `markReinvited` called twice returns them the first time and `[]` the second; `signUp` for a re-invited member gives `going`; the self-cancelled member is never in `listReinvitable`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; generate migration `signup_reinvite`.
- [ ] **Step 4:** Actions: `cancelEventAction` calls `cancelEvent` then `sendNoticeEmail` for each cleared member (log and continue on mail errors). `reinviteAction` calls `markReinvited` with `listReinvitable` ids, then mails only the returned rows. Organiser box on the event page: "N people were signed up before it was cancelled. Let them know it's back on" + button, shown when `listReinvitable` is non-empty.
- [ ] **Step 5:** Run → PASS. Commit `feat(events): cancelling clears sign-ups and notifies; re-invite`.

### Task 4: Create an event all-or-nothing, input kept on error

**Files:**
- Create: `src/lib/events/event-form.ts`, `src/lib/events/event-form.test.ts`
- Modify: `src/lib/projects/service.ts` (new `createEventWithDetails`), `src/app/events/new/actions.ts`, `src/app/events/new/page.tsx` (becomes a client form using `useActionState`)
- Test: `src/lib/projects/service.test.ts`

**Interfaces:**
- Produces:
  - `type EventFormValues = { title: string; summary: string; body: string; projectGroupId: string | null; details: Omit<UpsertEventDetailsInput, 'projectId'>; areaIds: string[] }`
  - `parseEventForm(fd: FormData): { ok: true; value: EventFormValues } | { ok: false; errors: Partial<Record<'title' | 'startsDate' | 'endsDate' | 'capacity' | 'signup' | 'form', string>>; raw: Record<string, string | string[]> }`: never throws; reuses `parseEventDetailsForm` pieces. Rules: title 1–200 chars; start and end dates present and parse; end strictly after start; capacity rule as `upsertEventDetails`; sign-up opens before it closes.
  - `createEventWithDetails(db, { ownerUserId: string; values: EventFormValues }): Promise<Project>`: one transaction: project, lead membership, details, area bookings.
  - `type EventFormState = { errors?: …same keys…; raw?: Record<string, string | string[]> }`; `createEventAction(prev: EventFormState, fd: FormData): Promise<EventFormState>` (redirects to `/events/<slug>/edit` on success).
- [ ] **Step 1: Failing tests:** `parseEventForm` rejects end before start and end equal to start with `errors.endsDate = 'The end must be after the start.'`; rejects an invalid date string without throwing; returns `raw` with every submitted field. `createEventWithDetails` with an unknown `areaId` (FK violation) leaves **no** `project`, `project_member` or `event_details` rows.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; the page re-renders every field from `state.raw` on error (text, dates, times, capacity mode, areas).
- [ ] **Step 4:** Run → PASS. Commit `fix(events): create events in one step and keep input on errors`.

### Task 5: Saving an event in one go, area bookings that follow the dates

**Files:**
- Create: `src/lib/events/save-event.ts`, `src/lib/events/save-event.test.ts`
- Modify: `src/lib/areas/booking-service.ts`

**Interfaces:**
- Consumes: `EventFormValues`, `parseEventForm` (Task 4).
- Produces: `saveEvent(db, { projectId: string; values: EventFormValues }): Promise<{ overlaps: AreaOverlapWarning[] }>`: one transaction: meta, project group, details, then `syncEventAreas`. `syncEventAreas(tx, { eventProjectId: string; areaIds: string[]; oldSpan: { from: Date; to: Date } | null; newSpan: { from: Date; to: Date } }): Promise<{ overlaps: AreaOverlapWarning[] }>`: removes bookings whose area is not in `areaIds`, books new ones for `newSpan`, and moves bookings whose span equals `oldSpan` to `newSpan`; other spans are left alone.
- [ ] **Step 1: Failing tests:** removing an area from `areaIds` deletes its booking; changing the event from 7 Dec to 10 Dec 19:00–20:30 moves a booking that matched the old span; a booking with a custom setup span is unchanged; a failure in details validation leaves the title unchanged (transaction).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. Commit `feat(events): save event, group, details and areas in one transaction`.

### Task 6: One-form edit page, phone-friendly areas, Publish saves first

**Files:**
- Create: `src/components/events/event-edit-form.tsx` (client), `src/components/events/area-booking-list.tsx`, `src/components/events/confirm-submit.tsx` (client)
- Modify: `src/app/events/[slug]/edit/page.tsx`, `src/app/events/[slug]/edit/actions.ts`

**Interfaces:**
- Consumes: `saveEvent` (Task 5), `parseEventForm` (Task 4), `transitionStatus` (Task 2).
- Produces:
  - `saveEventAction(prev: EventFormState, fd: FormData): Promise<EventFormState & { saved?: boolean }>`; `fd.get('intent')` is `'save'` or `'publish'`. Publish: `requirePublicMember`, save, then transition to `published`; if saving fails nothing is published.
  - `<ConfirmSubmit action={(fd) => Promise<void>} hidden={Record<string,string>} label={string} title={string} description={string} confirmLabel={string} variant?={'default'|'destructive'|'outline'} disabled?={boolean} />`: button that opens `ui/dialog` and submits only on confirm. Used by Tasks 7 and 8.
- [ ] **Step 1:** Replace the four content forms with `<EventEditForm>`: all fields from spec 5.3 in one `<form action={formAction}>`, buttons `Save` (`intent=save`) and, for drafts, `Publish` (`intent=publish`). Areas: `<AreaBookingList>` rows of name + `formatEventSpan(from, to)` + a "Remove" toggle button (unchecks a hidden `areaIds` input; removed rows shown struck through until saved) and a "different time from the event" note when the span differs; then checkboxes for unbooked areas. Remove `bookAreasAction`, `removeAreaAction`, `updateEventMetaAction`, `setProjectGroupAction`, `updateEventDetailsAction`.
- [ ] **Step 2:** Dirty tracking: compare the form's current `FormData` to the initial one on `input`/`change`; while dirty, `beforeunload` warns, in-app `<a>` clicks ask `confirm('You have unsaved changes. Leave anyway?')`, and the Close/Cancel/Archive buttons are disabled with "Save your changes first". After save show "Saved" for 3 s.
- [ ] **Step 3:** Close/Cancel/Archive on the edit page use `<ConfirmSubmit>` with the texts from Task 7.
- [ ] **Step 4: Check in the browser** (dev server; on the laptop the screenshot tools in `tools/screenshots` exist, on the box use Playwright directly): at 390×844, type a new title, change the date, remove an area, press Publish → page shows published, new title, new date, area gone. Type in title then reload → browser warns. `document.documentElement.scrollWidth <= 390` on the edit page.
- [ ] **Step 5:** `npx tsc --noEmit`, `npm run lint`, `npm test` → clean. Commit `fix(events): one form on the edit page; publish saves first; phone-friendly areas`.

### Task 7: Confirmations, restore and the "Archived and cancelled" list

**Files:**
- Modify: `src/app/events/[slug]/page.tsx`, `src/app/events/[slug]/actions.ts` (add `restoreEventAction`, `reopenEventAction`), `src/app/events/page.tsx`, `src/lib/projects/service.ts`
- Test: `src/lib/projects/service.test.ts`

**Interfaces:**
- Consumes: `<ConfirmSubmit>` (Task 6), `cancelEvent` (Task 3).
- Produces: `listHiddenEventsForManager(db, user: SessionUser): Promise<{ project: Project; details: EventDetails | null }[]>`: `cancelled`/`archived` events where the user is lead, or all of them for admins; newest `updatedAt` first.
- [ ] **Step 1: Failing test:** `listHiddenEventsForManager` returns a lead's archived event, not a cocreator's, and all for an admin.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement.
- [ ] **Step 4:** Every Close/Cancel/Archive/Restore button uses `<ConfirmSubmit>` with these descriptions: Close — "Sign-ups stop. The event stays listed and in calendars."; Cancel — "Everyone signed up (N people) gets an e-mail that it's cancelled and their sign-up is cleared. You can restore it later."; Archive — "It disappears from Events. You can restore it from 'Archived and cancelled'."; Restore — "It goes back to draft so you can check it before publishing." Closed events get "Reopen sign-ups". `/events` gets a collapsed `<details>` "Archived and cancelled (N)" with a Restore button per row, shown when non-empty.
- [ ] **Step 5:** Run tests → PASS; check at 390 px that the dialog fits. Commit `feat(events): confirm status changes; restore archived and cancelled events`.

### Task 8: Calendar files and Google Calendar link

**Files:**
- Modify: `src/lib/events/ical.ts`, `src/lib/events/ical.test.ts`, `src/app/events/members.ics/route.ts`, `src/app/events/[slug]/ics/route.ts` (becomes a redirect), `src/app/events/[slug]/page.tsx`, `src/app/events/page.tsx`
- Create: `src/app/events/[slug]/calendar.ics/route.ts`, `src/lib/events/google-calendar.ts`, `src/lib/events/google-calendar.test.ts`, `src/app/events/[slug]/calendar.ics/route.test.ts`

**Interfaces:**
- Produces: `IcsEvent` gains `url: string; location: string | null; status?: 'CONFIRMED' | 'CANCELLED'`; `foldIcsLine(line: string): string` (75-octet UTF-8 folding with CRLF + space, never splitting a multi-byte character); `googleCalendarUrl(e: { title: string; startsAt: Date; endsAt: Date; eventUrl: string; location: string | null }): string`.
- Decision: the per-event file lives at `/events/<slug>/calendar.ics?token=<icalToken>` (a dotted dynamic segment would clash with `[slug]`); the old `/events/<slug>/ics` redirects there for logged-in members.
- [ ] **Step 1: Failing tests:** a 200-character Swedish title is folded so every line is ≤ 75 octets and unfolding restores it; output contains `URL:<event url>` and `LOCATION:Downtown, Bison South`; a cancelled event renders `STATUS:CANCELLED`. `googleCalendarUrl` contains `action=TEMPLATE`, `dates=20261210T180000Z/20261210T193000Z` and the event URL in `details`. Route: valid token → 200 with `Content-Disposition: attachment; filename="<slug>.ics"`; unknown token → 404; token of a member who is not paid → 404; draft event of someone else → 404.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Feed: `published` and `closed` events, plus `cancelled` ones updated in the last 30 days with `STATUS:CANCELLED`. Event page: "Add to my calendar" (download) and "Add to Google Calendar" side by side. Events page: on phones the feed button links `webcal://<host>/events/members.ics?token=…`; on desktop a tooltip with a "Copy link" button for the https URL.
- [ ] **Step 4:** Run → PASS. Commit `fix(events): working calendar downloads, Google Calendar link, closed events in the feed`.

### Task 9: Wishlist "Got it" with confirmation, Fulfilled list and Undo

**Files:**
- Modify: `src/lib/projects/purchase-service.ts`, `src/lib/projects/purchase-service.test.ts`, `src/app/wishlist/actions.ts`, `src/app/wishlist/page.tsx`, `src/lib/projects/service.ts`

**Interfaces:**
- Consumes: `<ConfirmSubmit>` (Task 6).
- Produces: `listFulfilledPurchaseProjects(db): Promise<{ project: Project; fulfilledAt: Date }[]>` (`closed` purchases; `fulfilledAt` from the latest `decision_log` `status_change` to `closed`, else `updatedAt`); `undoFulfilledAction(fd)` → `transitionStatus` closed → published. `transitionStatus` allows closed → published for purchases already (Task 2 table).
- [ ] **Step 1: Failing test:** after `transitionStatus` to closed, the item is in `listFulfilledPurchaseProjects` with a `fulfilledAt`, not in `listPurchaseProjects`; after undo it is back and `publishedAt` is unchanged.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; "Got it" uses `<ConfirmSubmit>` ("Mark '<title>' as got? It moves to Fulfilled, where you can undo it."); collapsed "Fulfilled (N)" section with date and Undo.
- [ ] **Step 4:** Run → PASS. Full check: `npm test`, `npx tsc --noEmit`, `npm run lint`; phone check of `/wishlist`, `/events`, an event page and its edit page at 390 px.
- [ ] **Step 5:** Commit `feat(wishlist): confirm, fulfilled list and undo`. Push, open PR "Events and wishlist: fixes from member feedback" listing spec 5.1–5.6 and the manual checks (Samsung Browser and iOS download of the `.ics`). **Stop until merged.** After deploy, tell the human that spec 5.7 (restore "Alversjö test talk", tidy the test events) can be done by an admin with the new Restore/Archive buttons.

## Part 2: online link (branch `events-online-link`, from `main` after Part 1 is merged)

### Task 10: Optional online link

**Files:**
- Modify: `src/db/schema.ts` (`eventDetails.onlineUrl text('online_url')`), generated migration; `src/lib/events/event-form.ts`, `src/components/events/event-edit-form.tsx`, `src/app/events/new/page.tsx`, `src/app/events/[slug]/page.tsx`, `src/lib/events/coming-up.ts` (`EventSummary.online: boolean`), event list rows and month calendar, `src/lib/events/ical.ts`
- Test: `src/lib/events/event-form.test.ts`, `src/lib/events/ical.test.ts`, `src/lib/events/coming-up.test.ts`

**Interfaces:**
- Produces: `EventFormValues.details.onlineUrl: string | null`; `EventSummary.online: boolean`.
- [ ] **Step 1: Failing tests:** `parseEventForm` accepts `https://meet.jit.si/alversjo`, trims it, rejects `javascript:alert(1)`, `meet.jit.si/x` (no scheme) and 501 characters with `errors.onlineUrl`; ICS for an event with only an online link has `LOCATION:Online (link on the event page)` and does **not** contain the link anywhere; `googleCalendarUrl` likewise; `EventSummary.online` is true when set.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; field "Online link (optional)" under areas; event page shows a "Join online" button (only rendered for logged-in members, which every event page already requires); "Online" badge in lists.
- [ ] **Step 4:** Run → PASS; full check. Commit `feat(events): optional online link`. Push, open PR. **Stop until merged.**

## Part 3: repeating events (branch `events-repeating`, from `main` after Part 2 is merged)

### Task 11: Series dates

**Files:**
- Create: `src/lib/events/series-dates.ts`, `src/lib/events/series-dates.test.ts`

**Interfaces:**
- Produces: `type SeriesRule = { freq: 'weekly' | 'biweekly' | 'monthly'; count?: number; until?: string /* yyyy-mm-dd, Stockholm */ }`; `class InvalidSeriesError extends Error`; `buildSeriesDates(first: { startsAt: Date; endsAt: Date }, rule: SeriesRule): { startsAt: Date; endsAt: Date }[]` (includes the first date).
- [ ] **Step 1: Failing tests:** weekly ×8 from Thu 10 Dec 2026 19:00 Stockholm gives 8 Thursdays at 19:00 local; weekly from Thu 15 Oct 2026 19:00 ×3 gives 19:00 local on 22 and 29 Oct (after the summer-time change); biweekly ×3 steps 14 days; monthly from Thu 10 Dec 2026 (2nd Thursday) ×3 gives 14 Jan and 11 Feb 2027; monthly from a 5th weekday throws `InvalidSeriesError('Monthly repeats can't start on a 5th weekday.')`; `count: 30` throws (max 26); `until` more than 6 months after the first date throws; neither `count` nor `until` throws; multi-day events keep their length.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement in Stockholm wall-clock terms (`splitStockholmDateAndTime` / `combineStockholmDateAndTime`), never by adding milliseconds. **Step 4:** Run → PASS. Commit `feat(events): series date rules`.

### Task 12: Create a series

**Files:**
- Modify: `src/db/schema.ts` (`eventSeries` table: `id`, `rule jsonb $type<SeriesRule>`, `createdByUserId`, `createdAt`; `project.seriesId text('series_id')` → `eventSeries.id` on delete set null; `project.seriesIndex integer('series_index')`), generated migration; `src/lib/projects/service.ts`, `src/lib/events/event-form.ts`, `src/app/events/new/page.tsx`, `src/app/events/new/actions.ts`
- Test: `src/lib/projects/series.test.ts`

**Interfaces:**
- Consumes: `buildSeriesDates` (Task 11), `createEventWithDetails` internals (Task 4).
- Produces: `EventFormValues.repeat: SeriesRule | null`; `createEventSeries(db, { ownerUserId: string; values: EventFormValues; rule: SeriesRule }): Promise<Project[]>`: one transaction; each date a draft with the same texts, capacity, price, notes, online link, its own details and area bookings for its own span; slugs `slugify(title) + '-' + yyyy-mm-dd` (Stockholm date), made unique.
- [ ] **Step 1: Failing tests:** a weekly ×4 series creates 4 drafts sharing one `seriesId` with `seriesIndex` 1–4, 4 `event_details` rows, area bookings per date at that date's span, slugs ending `-2026-12-10` … `-2026-12-31`; an invalid rule creates nothing.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; form: "Repeats" select (Does not repeat / Weekly / Every 2 weeks / Monthly), "Ends" (after N times / on date), and a live preview line "8 dates: 10 Dec, 17 Dec, …" computed client-side with `buildSeriesDates`. After creating, redirect to the first date's edit page.
- [ ] **Step 4:** Run → PASS. Commit `feat(events): create repeating events as a series of dates`.

### Task 13: Publish, view and navigate a series

**Files:**
- Modify: `src/lib/projects/service.ts`, `src/app/events/[slug]/actions.ts`, `src/app/events/[slug]/page.tsx`, `src/components/events/event-edit-form.tsx`
- Test: `src/lib/projects/series.test.ts`

**Interfaces:**
- Produces: `listSeriesDates(db, seriesId: string): Promise<{ project: Project; details: EventDetails }[]>` (by `seriesIndex`); `publishSeries(db, { seriesId: string; actorUserId: string }): Promise<Project[]>` (publishes every `draft` date in one transaction).
- [ ] **Step 1: Failing tests:** `publishSeries` publishes all drafts, leaves archived dates alone; `listSeriesDates` orders by index.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Publishing a series date opens `<ConfirmSubmit>`-style choice: "Publish all N dates" (default) or "Only this date". Event page: "Part of a series: N more dates" with links (dates via `formatEventSpan`).
- [ ] **Step 4:** Run → PASS. Commit `feat(events): publish and navigate a series`.

### Task 14: Apply to upcoming dates; cancel the rest of a series

**Files:**
- Modify: `src/lib/projects/service.ts`, `src/lib/events/save-event.ts`, `src/lib/events/cancellation.ts`, `src/app/events/[slug]/edit/actions.ts`, `src/app/events/[slug]/actions.ts`, `src/components/events/event-edit-form.tsx`, `src/app/events/[slug]/page.tsx`
- Test: `src/lib/events/save-event.test.ts`, `src/lib/events/cancellation.test.ts`

**Interfaces:**
- Consumes: `saveEvent` (Task 5), `cancelEvent` (Task 3), `listSeriesDates` (Task 13).
- Produces: `saveEvent` input gains `applyToUpcoming?: boolean`: also copies title, summary, body, price, price note, contact note, online link, capacity and area choice (not dates) to later dates (`seriesIndex` greater) whose status is `draft`, `published` or `closed`. `cancelRestOfSeries(db, { projectId: string; actorUserId: string }): Promise<{ cancelled: Project[]; archived: Project[]; cleared: { userId: string; email: string; dates: string[] }[] }>`: published/closed dates → `cancelEvent` logic, drafts → archived; `cleared` grouped per member.
- [ ] **Step 1: Failing tests:** applying a new title to date 2 of 4 changes dates 2–4, not 1, and not their start times; a cancelled date 3 is skipped; `cancelRestOfSeries` from date 2 cancels published dates 2–4, archives a draft date, leaves date 1 alone, and a member signed up for dates 2 and 3 appears once in `cleared` with both dates.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; checkbox "Also apply to the upcoming dates in this series" in the edit form for series dates; "Cancel the rest of this series" button with `<ConfirmSubmit>` stating how many dates and people; one e-mail per member listing their dates (`cancelledNotice` with `when` = the joined dates).
- [ ] **Step 4:** Run → PASS; full check (`npm test`, `npx tsc --noEmit`, `npm run lint`, phone check of the create form with a series and a series date page). Commit `feat(events): apply edits to upcoming dates; cancel the rest of a series`. Push, open PR. **Stop until merged.**

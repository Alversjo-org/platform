# Events and wishlist feedback: design

Status: draft for approval. Source: written feedback and nine phone screenshots from a member who
tried the events and wishlist pages on 2026-12-06 (Android, Samsung Browser), cross-checked against
the production data and the code on `main` (2026-12-07).

## 1. Intent

The first real member to try creating events liked the look and feel ("really nice casual pretty
smooth look and feel, love it") but lost work several times in half an hour, and ended up with
events titled "A", two drafts they could not open, an event archived by one wrong click, and a
wrong area booking they could not remove. The aim is that a member can create, edit, publish and
undo things on events and the wishlist **from a phone** without losing work, plus two features they
asked for: online gatherings and repeating events.

### What happened (evidence)

All times 2026-12-06, Swedish time.

| Time | What the member did | What went wrong | Root cause in the code |
|---|---|---|---|
| 19:27 | Pressed "Got it" on a wishlist item | Item vanished; no list of fulfilled items | `markFulfilledAction` closes the item; `/wishlist` lists only `published`; no undo (`closed → archived` only) |
| 19:31–19:32 | Created "Alversjö Co-Living Talk Series" (10 Dec, 19:00–20:30) | **404** straight after "Create event"; the draft shows under "Your drafts" but every link to it 404s | `slugify` keeps non-ASCII letters (`alversjö-…`); the page lookup by slug does not find it (the encoded path segment never matches the stored slug). Both stuck drafts are the only project slugs in production with non-ASCII characters |
| 19:33 | Retried with the title "A", published, renamed it "Alversjö test talk" | Works because the address is `a` | (same) |
| 19:36 | Changed the area from Bison South to Downtown | Could add Downtown, could not remove Bison South; the booking still shows 7 Dec 00:00 while the event is 10 Dec 19:00 | The areas table on the edit page is wider than a phone; the "Remove" column is off-screen (screenshot shows even the "To" column cut off). Raw `2026-12-07T00:00` timestamps. Changing the event's dates never moves its area bookings |
| 19:37 | Pressed Close, then Archive (23 s apart) | Event archived; cannot be listed or brought back | No confirmation on Close/Cancel/Archive; `archived` has no way out; no page lists archived events |
| 19:37 | "Add this event to my calendar" on the event page | Browser says "unable to launch" | `/events/<slug>/ics` returns `text/calendar` with no `Content-Disposition`/filename and the path has no `.ics`; Samsung Browser tries to hand it to an app. Lines are not folded at 75 octets (RFC 5545) |
| 19:38 | Created "Alversjö test talk?" | Another unreachable draft (start = end = midnight) | Same slug bug; nothing checks that the end is after the start |
| (general) | Edit page | "Several different save and publish options that overrule each other; typed updates get lost" | The edit page has five separate forms (Details, Group, When, Publish/Close/…, Areas). Each submit reloads the page and drops what was typed in the others; Publish does not save pending edits |

Also asked for: "repeating event" and "online gathering".

## 2. Goals, non-goals, anti-goals

Goals
- Any title works, including å/ä/ö, and every page for an event is reachable.
- Creating an event either fully succeeds or leaves nothing behind and keeps what was typed.
- One Save on the edit page; Publish never discards edits.
- Every state change that hides something (Close, Cancel, Archive, wishlist "Got it") asks first and
  can be undone; hidden things are listed somewhere.
- Area bookings are easy to see, remove and keep in step with the event's time, on a phone.
- "Add to calendar" works on Android/Samsung Browser, iOS Safari and desktop.
- Events can have an optional online link.
- Events can repeat (weekly, every 2 weeks, monthly), each date being its own event.

Non-goals
- Video-call integration (creating Zoom/Jitsi rooms). The link is typed in.
- Recurring events as one event with many dates (one sign-up for a whole series). Decided against.
- Editing every date of a series in one form beyond the "apply to upcoming dates" fields in 6.3.
- Notifications about other changes (time, place, text). Only cancellation and "it's back on" mail
  are in scope (5.5).
- Autosave while typing.
- A deeper rework of calendar subscriptions (per-member feeds of only "my" events, update
  notifications). The product owner expects a separate session for calendars later; this work keeps
  the current feed and fixes what is broken.

Anti-goals (a failure even if it technically works)
- Any path where a member's typed input is silently thrown away.
- A one-click action that makes something disappear with no way back.
- A repeating series that floods the calendar (hundreds of dates from one click).
- The online link visible to people who are not logged-in members (it is never put in calendar
  files or the feed; see 6.1).
- People silently signed up again for an event that was cancelled and later brought back.

## 3. Decided, and builder calls

Decided by the product owner (2026-12-07):
- Repeating events: **every date is its own event** (own sign-ups, capacity, areas), linked as a series.
- Online gatherings: one optional **online link** field. In person, online, or both is simply which of
  areas/link are filled in. All members who can see the event can see the link.
- All fixes in section 5 as proposed, including cleaning up the tester's events after the fix is live.
- Delivery: one spec and one plan, shipped as **three pull requests in order**: (1) fixes,
  (2) online link, (3) repeating events. Each PR is independently deployable.
- Edit page: a normal form with one Save (no autosave) and an unsaved-changes warning.
- Series stored as a small `event_series` record that each date points to.
- "Close sign-ups" (status `closed`) **keeps the event visible** everywhere (Events, the month
  calendar, "coming up", area bookings, the subscribed feed); only the sign-up button goes.
- Calendar entries **link back to the event page**; the online link is not put in calendar files.
- An **"Add to Google Calendar"** link sits next to the `.ics` download.
- **Cancelling clears sign-ups and tells people.** Everyone who was going or on the waitlist is
  e-mailed that the event is cancelled. If the event is later restored and published again, nobody
  is signed up; the organiser can **re-invite** the people from before (one e-mail, "it's back on,
  sign up again"). Nobody is signed up again automatically.

Calls made while writing this (reviewable):
- Restore, reopen and archive need the same permission as other status changes today (`manage`:
  the event's lead or an admin). The "Archived and cancelled" list shows only events the viewer can
  act on. Restore does not need a public member; publishing still does.
- Wishlist Undo is open to any paid member, like "Got it".
- `publishedAt` is set only the first time an event is published (the schema comment already says
  "set once"; `transitionStatus` currently overwrites it, which shifts the default sign-up window).
- Sign-ups cleared by a cancellation get the new sign-up status `event_cancelled` (the column is
  text, so no enum migration), so re-invite knows exactly who to mail and a member's own
  cancellations are never re-invited.
- Per-event `.ics` downloads work without the login cookie: the link carries the member's existing
  calendar token (as the members feed does), because some Android download managers fetch again
  without cookies and would save the login page.
- "Cancel the rest of this series": published dates become `cancelled` (with the mails above),
  draft dates become `archived`. Both can be restored.
- Slugs become ASCII: transliterate (å→a, ä→a, ö→o, é→e, ü→u, ß→ss, æ→ae, ø→o; anything else
  decomposed with NFKD and its marks dropped), then the existing dash rules. Existing non-ASCII
  slugs are rewritten by a migration. Lookups also decode the incoming slug, so an old or hand-typed
  `alversjö` link still resolves.
- The link is shown only to logged-in members even if an event is marked public.
- Restore of an archived/cancelled event goes back to **draft** (not straight to published), so the
  organiser checks dates before republishing. A closed event can be **reopened** (closed → published).
- Wishlist "Got it" undo returns the item to the wishlist (closed → published) for purchase projects.
- Series limit: at most 26 dates and at most 6 months from the first date, whichever comes first.
- Monthly repeat = same weekday and week of the month as the first date ("2nd Thursday"); a series
  whose first date is the 5th weekday of a month is refused with a clear message.

## 4. Constraints

- Next.js 16 App Router, server actions, Drizzle on Postgres (PGlite in tests), vitest. Follow the
  existing service pattern: services take `db` first and throw typed errors; actions map errors to
  `?error=` redirects.
- Migrations are additive or data-only and generated with `npx drizzle-kit generate`; a second
  generate must report no changes. Merging to `main` deploys to production and runs migrations.
- Times are Europe/Stockholm in the UI, UTC in the database (`src/lib/timezone.ts`).
- The repo is public: no member names, e-mails or screenshots in commits or docs.
- Phone first: every page touched must work at 390 px wide without horizontal scrolling.
- Publishing still requires a public member (`requirePublicMember`), as today.

## 5. PR 1: fixes

### 5.1 Addresses with å/ä/ö (top priority)
- `slugify` produces ASCII only (see 3). Update `src/lib/slug.test.ts` (it currently asserts that
  non-ASCII is kept). Applies to events, purchases and wiki pages, which all use `slugify`.
- Data migration: for every `project` (and `wiki_page`) whose slug contains anything outside
  `[a-z0-9-]`, set the ASCII slug, adding `-2`, `-3`… on collision.
- Slug lookups (`getProjectBySlug` and the wiki equivalent) try the slug as given, then
  `decodeURIComponent` of it, then its ASCII form, so stale links keep working.
- Test that a title with "Alversjö" can be created and its detail, edit and `.ics` routes return 200.

### 5.2 Creating an event is all or nothing
- `createEventAction` validates the whole form **before** writing anything (title present, dates
  parse, end after start, capacity rule, sign-up window inside sensible bounds).
- Project, membership, details and area bookings are written in **one transaction**.
- On a validation error the member is returned to `/events/new` with the error shown and every field
  still filled in. Choose the mechanism (e.g. `useActionState` returning errors instead of
  redirecting); query-string round-tripping of the body text is not acceptable (length, privacy).
- Same end-after-start check on the edit page.

### 5.3 Edit page: one form, one Save
- Title, summary, body, project group, dates/times, capacity, sign-up window, price, notes,
  show-signups, online link (PR 2) and the area list are **one form** with one **Save** button.
- **Publish** (for drafts) is a second submit button in the same form: it saves, then publishes.
  If saving fails, nothing is published and the form keeps the input.
- Close, Cancel, Archive stay separate actions (they change status, not content) but get the
  confirmation from 5.5. If the form has unsaved changes, those buttons are disabled with the hint
  "Save your changes first".
- Leaving the page with unsaved changes asks first (`beforeunload` plus in-app link clicks).
- A visible "Saved" confirmation after saving.

### 5.4 Areas on a phone
- Replace the table with a list: one row per booking, area name and a readable time
  ("Thu 10 Dec, 19:00–20:30", via the existing `formatEventSpan`), and a clearly visible
  remove button (icon + "Remove", min 44 px touch target) on the same row.
- Adding areas stays in the same form (checkbox list of not-yet-booked areas).
- When the event's start/end change, bookings that matched the **old** event span are moved to the
  new span. Bookings with a custom span (setup days) are left alone and flagged in the list
  ("different time from the event").
- Overlap warnings keep working as today.

### 5.5 Confirm, undo and see hidden things
- Close, Cancel, Archive (event page and edit page) and wishlist "Got it" open a confirmation
  dialog that says what happens ("Archived events disappear from Events. You can restore them from
  'Archived and cancelled'.").
- Status transitions become: draft → published/archived; published → cancelled/closed;
  closed → published (reopen)/archived; cancelled → draft (restore)/archived;
  archived → draft (restore). Every change still goes through `transitionStatus` and is logged.
- `/events` gets a collapsed **"Archived and cancelled"** section listing those events the viewer
  may manage (lead or admin), each with a **Restore** button.
- **Closed stays visible.** `listPublishedEvents`, `listComingUp`, `listUpcomingAreaBookings`, the
  members feed and the month calendar include `closed` events (sign-up button hidden, "Sign-ups
  closed" shown). Close's confirmation says the event stays listed.
- **Cancel clears and notifies.** Cancelling (one transaction): every `going`/`waitlist` sign-up
  becomes `event_cancelled`, then each of those members gets an e-mail ("<title> on <date> has been
  cancelled", via `sendNoticeEmail` in `src/lib/email.ts`). The confirmation dialog says how many
  people will be told. Mail failures are logged and do not undo the cancellation.
- **Re-invite.** When a published event has `event_cancelled` sign-ups (it was cancelled, restored
  and published again), organisers see "N people were signed up before it was cancelled.
  Let them know it's back on" with a button that e-mails each once ("<title> is back on, sign up
  again: <link>") and marks them as invited (so the button cannot send twice). They are not signed up.
  Storage: nullable `event_signup.reinvited_at timestamp`. A member who signs up again simply gets
  their row back to `going`/`waitlist` through the normal sign-up path.
- Purchase items: "Got it" asks first, then the item moves to a collapsed **"Fulfilled"** section
  under the wishlist with the date it was fulfilled and an **Undo** button.

### 5.6 Add to calendar
- Per-event route becomes `/events/<slug>.ics?token=<member calendar token>` (keep
  `/events/<slug>/ics` as a redirect for logged-in members), with
  `Content-Type: text/calendar; charset=utf-8` and
  `Content-Disposition: attachment; filename="<slug>.ics"`. Same access rule as the feed: valid
  token of a member who may see events, and the event visible to them.
- **"Add to Google Calendar"** link next to the download:
  `https://calendar.google.com/calendar/render?action=TEMPLATE&text=…&dates=…/…&details=<event page URL>&location=<area names>`.
  It contains only title, time, area names and the event page link (never the online link).
- `ical.ts` folds lines at 75 octets (UTF-8 safe), escapes per RFC 5545, and adds `URL` = the event
  page, the event page link at the end of `DESCRIPTION`, and area names as `LOCATION`.
- The members feed stays a token URL but the button becomes a real subscribe link: `webcal://` on
  phones and in the desktop tooltip a "Copy link" for Google Calendar. Keep the https URL working.
  The feed includes `published` and `closed` events; a cancelled event is sent with
  `STATUS:CANCELLED` for 30 days so subscribed calendars drop it, then left out.
- Tests check headers, folding and token access; a manual check on Samsung Browser and iOS Safari
  is noted in the PR. Deeper calendar work is a later, separate piece (see non-goals).

### 5.7 After PR 1 is live (one-off, not code)
With the product owner's go-ahead (given 2026-12-07): restore "Alversjö test talk" (currently
archived) to draft, and archive the test events titled "A" and the two stuck drafts if the member
does not want them. Done by an admin through the new Restore/Archive buttons, not by SQL.

## 6. PR 2 and PR 3: features

### 6.1 PR 2: online link
- `event_details.online_url text null`. Validated as `https://` or `http://` URL, max 500 chars.
- Create and edit form: "Online link (optional)" under the areas.
- Event page: a "Join online" fact/button, shown only to logged-in members.
- Event lists and the calendar: a small "Online" badge when set.
- Calendar files, the feed and the Google link never contain the online link. If there are no
  areas, `LOCATION` is "Online (link on the event page)"; `URL` stays the event page.

### 6.2 PR 3: repeating events, data
- New table `event_series(id, rule jsonb, created_by_user_id, created_at)`; `rule` =
  `{ freq: 'weekly' | 'biweekly' | 'monthly', count?: number, until?: date }`.
- `project.series_id text null` referencing `event_series` (on delete set null), plus
  `project.series_index int null` (1-based position).

### 6.3 PR 3: repeating events, behaviour
- Create form: "Repeats" select (Does not repeat / Weekly / Every 2 weeks / Monthly) and "Ends":
  after N times or on a date. A preview line lists the dates ("8 dates: 10 Dec, 17 Dec, …").
- Creating makes every date as its own draft event in one transaction: same title, texts, capacity,
  price, notes, online link; each with its own start/end (same local wall-clock time, so a series
  crossing the summer-time change keeps 19:00) and its own area bookings for its own span.
- Slugs: `<title-slug>-<yyyy-mm-dd>` for series members.
- Publishing any date of a draft series asks "Publish all N dates in this series?" (default yes),
  with "only this date" as the alternative.
- Event page: "Part of a series: N more dates" with links to the other dates.
- Edit page of a series date: by default edits only this date. A checkbox "Also apply to the
  upcoming dates in this series" applies title, summary, body, price, notes, online link, capacity
  and area choice (not dates) to later dates that are not cancelled or archived.
- "Cancel the rest of this series" on a date's page (with confirmation) cancels this date and all
  later ones: published dates become `cancelled` (sign-ups cleared and mailed as in 5.5, one mail
  per member listing all their cancelled dates), draft dates become `archived`.
- Each date has its own sign-ups; signing up for one does not sign you up for others.
- Calendar feed and per-event ICS: one entry per date (no RRULE), so every calendar app shows them.

## 7. Approaches considered

Delivery:
- **A (chosen): one spec, one plan, three PRs** (fixes, online link, repeating). Fixes ship first
  because they lose people's work today; each PR deploys on its own.
- B: one big PR. Rejected: a large change goes live at once and the fixes wait on the riskiest part.
- C: three specs and plans. Rejected: triple overhead, and PR 1 and PR 3 both reshape the same forms.

Repeating events:
- **Separate events linked by a series (chosen)**: per-date sign-ups and capacity reuse everything
  that exists; the calendar shows real entries.
- One event with many dates: one sign-up per series. Rejected by the product owner; would change
  sign-ups, capacity and the calendar.
- RRULE in one event, expanded on display: cheapest to store but sign-ups per date become awkward.

Edit page:
- **One server-action form with an unsaved-changes guard (chosen)**: matches the rest of the app.
- Autosave per field: no lost input but much more client code and more failure modes.

## 8. Left to the builder

- Component structure, dialog component (use the existing UI kit in `src/components/ui`).
- How validation errors come back to the form (`useActionState` or equivalent).
- Exact copy beyond what is quoted here.
- Whether `/events/<slug>.ics` is a route segment or a rewrite.
- Test split between unit (services) and the existing screenshot/e2e tooling.

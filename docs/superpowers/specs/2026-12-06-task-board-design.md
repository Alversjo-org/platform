# Task board design (Trello-style)

Status: draft for approval. Builds on the existing standalone task list (`task` table, `/tasks`).

## 1. Intent

Alversjö has a long list of jobs spread over a handful of places: the Pavilion (the heated part of
the barn downstairs), HQ, the barn upstairs (caravan living room), the sauna and the machine hall.
Examples from the people who run the land:

- Pavilion: fill and sand the walls and roof, paint them to the design, find a big glass door
  frame, cut windows and find frames, find more carpets, pillows and cosy lights.
- HQ: fix the chimney, repair walls and roof (insulation, wasps), fix mouldy areas, replace the
  entrance door.
- Barn upstairs: redo the caravan electricity from a separate PDU, calculate consumption and the
  total caravan weight against the floor capacity, review fire safety.
- Sauna: fix the shade/roof.
- Machine hall: install window frames, curtains and shelves "according to the dream factory project".

Today a task is one line, one optional image, a status and an assignee. That is too thin for jobs
like "paint the walls" (several steps, a design to follow, photos, discussion) or "calculate the
caravan weight" (an attached spreadsheet and a back-and-forth). The aim is for the task list to
work "pretty much like Trello", and to be tied to the land itself through the map.

## 2. Goals, non-goals, anti-goals

Goals
- A card can hold a description, a checklist, one flat comment thread, attachments of any file
  type, labels, a due date and a place on the map.
- Three ways to look at the same tasks: Kanban, List, Map (see 4).
- Everything on a card is attributed to a person, under the platform's existing privacy rules (6).
- Existing tasks, and the existing delete/restore behaviour, keep working.

Non-goals (not in this project)
- Several boards, board templates, power-ups/automation, real-time collaborative editing.
- Notifications, e-mail digests, @mentions, due-date reminders.
- Sub-tasks of events (`task.projectId`) are untouched; the board shows standalone tasks only.
- Antivirus scanning of uploads; direct-to-storage (presigned) uploads for files above the limit.

Anti-goals (would make this a failure even if it technically works)
- A private member's name showing anywhere without their consent.
- An uploaded file able to run script in the platform's origin (see 5).
- The board getting slower or harder to scan than today's list once it holds a few hundred tasks.

## 3. What was decided, and what is my call

Decided by the product owner:
- Both groupings matter: by place ("what is going on in the Pavilion") and by status ("what is
  being worked on now"). Kanban and List are both wanted.
- A task can be pinned to a map point. The place can be an existing map building or a spot dropped
  on the map. A task without a pin is fine.
- Checklists are Trello-style (tickable items, "3/5" progress).
- One flat, unthreaded comment section per task.
- Attachments are not limited to images: PDFs and many other formats.
- All six extras from the Trello comparison: card panel, drag-and-drop, due dates, labels, filter
  bar ("only mine", "only unassigned"), activity log.
- Every action on a card carries the same consent step as today's "take a task": a private member is
  told their name will be shown and must answer Yes (becoming a public member) to proceed. No
  means they cannot do that action.

My calls (marked here, to be checked while reading): file limit and serving rules (5), label
model (anyone paying can create, global), date-only due dates, rank storage, `task_activity` as its
own table, the drag-and-drop library, how a dropped (non-feature) point is named, and keeping
`task.imageUrl` as a legacy cover image.

## 4. The board

One page, `/tasks`, three views with a switcher, sharing one filter bar and one card panel.
The chosen view and filters live in the URL so a link reproduces them.

- **Kanban**: columns Backlog / Doing / Done. Cards are compact: title, place, label chips,
  due-date chip (coloured when due soon or overdue), and small badges for checklist progress
  (3/5), comments, attachments, plus who has taken it. Drag a card between or within columns.
  The order within a column is persisted (a per-column rank on the task; the builder chooses the
  scheme, fractional or gap-based, and must make concurrent reorders safe).
- **List**: sortable, filterable table (title, status, place, labels, due, assignee). Can group by
  place or by status. This is the primary view on phones. It also gives keyboard and touch users a
  way to change status without dragging (a "Move to" control); Kanban drag-and-drop must have a
  keyboard alternative.
- **Map**: the existing map with a "Tasks" layer; each pinned task is a marker that opens the
  same card panel. Tasks without a pin do not appear. Placing a pin happens in the card panel
  (pick an existing map point-feature from a searchable list, or drop a point on a small map).
- **Card panel**: clicking a card in any view opens one panel (side sheet on desktop, full screen
  on phones) with: title and description, status, assignee ("Assign to me" / "Unassign me", never
  anyone else), place, labels, due date, checklist, attachments, comments, activity.
- **Place grouping**: a task's place is the map feature it is pinned to; "No place" for the rest.
  A dropped point that is not an existing feature carries a required short name, which is used as
  its place name for grouping (my call; two dropped points with the same name group together).
- **Filter bar**: only mine, only unassigned, by place, by label, by due (overdue / this week),
  text search over title and description. A saved shortcut for "buy/find" is just a label filter.
- **Labels**: coloured name tags, global to the board; any paying member can create, rename or
  recolour one (my call); deleting a label removes it from tasks. The list in section 1 suggests
  starting labels "Do", "Buy/find" and "Plan" (suggestion only, not seeded).
- **Due date**: a date, no time of day; treated in Europe/Stockholm. Shown as overdue (past),
  soon (within 7 days, my call), or plain.
- **Checklist**: ordered items with a done flag; one checklist per task (my call; multiple named
  checklists as in Trello are out of scope). Items can be added, renamed, reordered, ticked,
  deleted. Progress shows on the card.
- **Comments**: flat, oldest first, plain text, newest at the bottom. Authors can delete their own;
  admins can delete any. No editing in v1 (my call). Reuse the wiki comment component's shape.
- **Activity**: a read-only log in the card panel: created, moved, assigned/unassigned, label
  added/removed, due date set/cleared, place set/cleared, checklist item done/undone, comment
  added, file added/removed, deleted/restored. Each line names the person via the privacy rules.

Deleting stays a soft delete, restorable from "Deleted tasks" (latest 10, show more), exactly as
merged in PR #41. A deleted task's comments, files and checklist come back with it.

## 5. Attachments of any file type

Behaviour
- Any file type may be attached, several per task, each with its original file name, size and
  uploader. Images are still resized/normalised for display as today (WebP, max width 1600) but a
  larger copy (up to 4000 px) is kept as well (my call) so a photo of a drawing can be opened at
  full size. A photo's GPS position is kept as data (see 7b); nothing else from its metadata is.
- Limit: 25 MB per file, 20 files per task (my call). The server-action body limit is 30 MB
  (`next.config.ts`), which is why one file per request. Larger files are a non-goal.
- Storage: the existing private S3-compatible bucket (Tigris in production, local folder in
  development) under a new key prefix; never a public URL. The existing `/images` route and
  `ImageStorage` interface are image-specific and are not the right serving path for arbitrary
  files; the builder adds a dedicated, session-and-paid-member-checked route.

Security rules (anti-goal: an upload must not run in the platform's origin)
- Serve from our own route only, with `X-Content-Type-Options: nosniff`.
- Display inline only for a short allow-list of types known to be safe in the browser (raster
  images, PDF). Everything else, including HTML, SVG, XML and any unknown type, is sent with
  `Content-Disposition: attachment` so it downloads instead of rendering. The builder decides
  the exact allow-list, and must treat the client-supplied content type as untrusted (sniff on
  upload and store the decided type).
- Add `Content-Security-Policy: sandbox` (and no cookies in the file's scope) on every file response.
- File names are stored as data and sanitised on the way out in headers; the storage key is a random id.

## 6. Privacy and consent

- Every write on the board (create, edit, move, assign, tick, comment, upload, label, set a due
  date or place, delete, restore) needs a paid membership AND being a public member. A private member
  who tries is sent to the existing `/consent` page ("you are about to act in a way that makes you
  visible; do you want others to be able to see the name you have set?"). Yes makes them a public
  member and returns them to the card. No shows the existing "You are staying private" page. This
  extends today's rule, where only taking a task asks for consent, to the whole board.
  The consent reason text for the board is new copy in `src/lib/members/consent.ts`.
- The gate is per member, not per action: one Yes makes the member public (until they undo it on
  their profile) and every later write goes straight through. The redirect carries the card URL
  as `next`, so after Yes the member lands back on the card; the action they were attempting is
  not replayed, they simply do it again (as with taking a task today).
- Reading the board is open to every paying member and never needs consent.
- Names shown anywhere on a card follow `visibleName`: a private member (including old comments,
  uploads and activity from before they became public) shows as "A member" until they opt in, and
  then all their history shows by name. A public member without a set name shows as "A member",
  never an e-mail.
- The first-threshold rule applies: unpaid members cannot see the board at all (unchanged).
- File and comment routes must apply the same paid-member check as the page.

### Who may change shared content (my calls, consistent with today's open board)

- Any paying, public member may edit any task, move it, tick or edit any checklist item, add or
  remove any attachment and set labels, due dates and place. This matches today, where any
  member can edit or delete any task, and the product owner chose not to restrict deletion.
- Comments: an author can delete their own; admins can delete any. No editing in v1.
- Assignment: only self-service ("Assign to me" / "Unassign me"), never another person.
- Labels: any public member can create, rename or recolour a label. Deleting a label (which
  removes it from every task) is limited to its creator and admins, and asks for confirmation.
- Every one of these writes appears in the activity log.

## 7. Data model sketch

The builder owns the exact schema; every change is an additive migration and `drizzle-kit
generate` must produce a clean diff (see the platform design §4.3).

- `task` (extend): `dueDate` (date, nullable), `rank` (ordering within a status), `placeFeatureId`
  (nullable FK to `map_feature`, set null on delete), `placePoint` + `placeName` (nullable, for a
  dropped point), `archived`/delete columns already exist (`deletedAt`, `deletedByUserId`).
  `imageUrl` stays: the card panel shows it read-only as the first attachment, with a Remove
  action, no Replace, and no cover thumbnail on Kanban cards. New uploads use attachments (my
  call; no data migration of old images).
- `task_checklist_item`: task, text, done, position, (done-by/at optional).
- `task_comment`: task, author, body, created. Cascade with the task.
- `task_attachment`: task, storage key, original name, stored content type, size, uploader, created,
  and for photos `takenLat` / `takenLon` (nullable; set only when the photo's GPS is inside the site box).
- `task_label` (name, colour) and `task_label_assignment` (task, label).
- Existing data: the status values already are `backlog` / `doing` / `done`, which are the three
  columns. The migration gives existing tasks a `rank` in creation order within each status.
- `task_activity`: task, actor, kind, small JSON detail, created (my call: its own table rather than
  the generic decision log, so the panel can read it cheaply; the builder may reuse the decision log
  if that proves simpler).

## 7b. Lifecycle, metadata and scale (my calls)

- **Deletion:** there is no permanent delete in v1. Soft-deleted tasks keep their comments,
  checklist and files. Removing a single attachment deletes its storage object. Rows removed by a
  cascade (deleting an event project that owns sub-tasks) may leave orphaned storage objects; a
  cleanup job is a non-goal.
- **Pins:** when a task is pinned to a map feature, the feature's name is also copied into
  `placeName` at that moment. If the feature is later deleted the pin clears but the task keeps
  that text as its place for grouping, so it does not silently fall into "No place".
- **Photo location (decided by the product owner):** the place a photo was taken is kept, because
  on a large property "exactly where was this taken" is useful. On upload the server reads the GPS
  position from the original photo (JPEG and HEIC, before any decoding or re-encoding) and stores
  it as plain data on the attachment (`takenLat`, `takenLon`). All other embedded metadata is
  dropped: capture time, camera and phone model, software, owner/author, thumbnails, and the raw
  EXIF block itself. The stored image files are re-encoded without any EXIF; the location lives only
  in the database row, so it can't leak through a downloaded file and can be shown consistently.
- **Location only when it is on the land (my call, privacy):** the position is stored only if it
  falls inside the existing site box (`SITE_BBOX` in `src/lib/map/constants.ts`, the same check
  used for map shapes). A photo taken elsewhere, for example at someone's home, keeps no position, so
  uploading it can never reveal a private address to other members. The panel does not say why a
  photo has no location; it simply has none.
- **Showing it:** a photo with a position shows a small "Taken here" map with a marker in the card
  panel and a link that opens the main map centred on it. Photos are not added to the Tasks layer
  of the map in v1 (a possible later step). The position is shown to every paying member, as
  the photo itself is.
- **Other files:** non-image files are stored byte-for-byte; their embedded metadata is not
  touched and the panel says so ("Files are shared as uploaded"). File names are shown to all
  paying members as typed; who uploaded follows the privacy rules. The full-size copy kept for
  images (up to 4000 px on the long side) is also re-encoded without metadata.
- **Scale:** the board loads all non-deleted tasks in one query with comment, checklist and
  attachment counts as aggregates, and applies the filter bar server-side from the URL. The Done
  column and List show the 30 most recently changed done tasks with "Show all". The target is a few
  hundred tasks; no pagination elsewhere.

## 8. Constraints and existing code to build on

- Next.js 16 App Router, Drizzle, Postgres (PGlite in tests), vitest. Follow the `db`-first service
  style in `src/lib/tasks/service.ts` and the wiki comment service.
- No drag-and-drop library is installed. The builder picks one (my suggestion: `@dnd-kit`, which
  supports keyboard and touch) and justifies it.
- The map uses Leaflet / react-leaflet and has `map_feature` kinds (points include "Building /
  venue"); the "Tasks" layer is added to the layer switcher in `src/lib/map/feature-kinds.ts`.
  Whether the five places in section 1 already exist as map points in production is unknown; the
  design must work when they do not (drop a point and name it).
- Privacy helpers: `src/lib/members/privacy.ts` (`visibleName`), consent in `src/lib/members/consent.ts`
  and `src/app/consent`, paid gate `requirePaidMember` / `requirePublicMember` in `src/lib/session.ts`.
- Existing behaviour to preserve: self-service assignment only (no assigning others), soft delete
  and restore, project sub-tasks untouched.

## 9. Left to the builder

Table and column names, rank scheme, the drag-and-drop library, upload allow-list details, search
implementation (plain `ILIKE` is enough at this size), how the card panel is routed (query
parameter or nested route), component structure, and test strategy (service tests with PGlite;
access-control tests for the file route and consent gating; no heavy browser tests required).

## 10. Open questions

None for the product owner at this point. An independent read of this document raised eight
questions; all were settled from the conversation or as marked "my call" above (consent per
member, who may change what, the legacy image, rank and status migration, deletion and pins, image
metadata, scale).

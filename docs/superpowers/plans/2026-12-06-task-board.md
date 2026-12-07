# Task Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the standalone task list at `/tasks` into a Trello-style board: Kanban, List and Map views over one set of tasks, with a card panel holding checklist, flat comments, attachments of any file type, labels, due date, map pin and activity log.

**Architecture:** Additive Drizzle migration plus small per-concern services under `src/lib/tasks/` (each takes `db` first, throws typed errors, like `src/lib/tasks/service.ts`). One board query feeds three views; one card panel (opened with `?card=<id>`) serves all of them. Every write goes through one gate, `requireBoardWriter`, which sends private members to the existing `/consent` page. Files are served only through a dedicated route with strict headers.

**Tech Stack:** Next.js 16 App Router, Drizzle + Postgres (PGlite in tests), vitest, `sharp` (present), `@aws-sdk/client-s3` via the existing `ImageStorage` (present), new: `exifr` (reads GPS from JPEG and HEIC), `@dnd-kit/core` + `@dnd-kit/sortable` (drag-and-drop with keyboard support), Leaflet/react-leaflet (present).

**Spec:** `docs/superpowers/specs/2026-12-06-task-board-design.md` (executors read both). Section numbers below refer to it.

## Global Constraints

- Files: 25 MB per file, 20 files per task, one file per upload request (server-action body limit is 30 MB, `next.config.ts`).
- Images: display copy WebP max width 1600 (existing `prepareImageUpload`); kept larger copy up to 4000 px on the long side; both re-encoded with no metadata.
- Inline display only for raster images and PDF; every other type is `Content-Disposition: attachment`. Every file response carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`.
- Photo location kept only when inside `SITE_BBOX` (`src/lib/map/constants.ts`); stored as `takenLat`/`takenLon`; no other metadata kept.
- Due date: date only, Europe/Stockholm; "soon" = within 7 days; overdue = before today.
- Done column and List show the 30 most recently changed done tasks, with "Show all".
- One checklist per task. Comments: flat, oldest first, plain text, no editing; author deletes own, admins any. Labels: any public member creates/renames/recolours; deleting needs creator or `admin`, and a confirmation.
- Assignment is self-service only. Any public, paid member may edit, move, tick, upload to, or remove from any card. Deletion stays soft (restorable, latest 10 with "Show more").
- Reading the board needs a paid membership; **every write** needs a paid membership AND being a public member. Names go through `visibleName` (`src/lib/members/privacy.ts`): private members show as "A member", never an e-mail.
- Migrations are additive and `npx drizzle-kit generate` must report no further diff. Never write secrets into the repo.

## Review Focus

Each line below has its test in the task named.

1. A file declared `image/png` but containing HTML or SVG must download, not render (Task 7).
2. A photo with GPS outside the site box, with no GPS, with corrupt EXIF, or in HEIC must all upload without error and store the right location or none (Task 8).
3. Two cards dropped into the same slot, or a column whose gaps have collapsed, must keep a stable, unique order (Task 2).
4. A private member's write must redirect to `/consent` and write nothing, for every card action (Task 11).
5. Deleting a label removes it from every task, and a non-creator non-admin cannot (Task 5); an unpaid member requesting a file gets nothing (Task 10); a pinned map feature being deleted keeps the task's place name (Task 6).

---

## File map

- Modify `src/db/schema.ts` (+ generated `drizzle/00NN_*.sql`): task columns and six new tables.
- Create `src/lib/tasks/activity.ts`, `checklist.ts`, `comments.ts`, `labels.ts`, `place.ts`, `due.ts`, `board.ts`; modify `service.ts`.
- Create `src/lib/tasks/files/classify.ts`, `photo-location.ts`, `attachments.ts`.
- Create `src/app/tasks/files/[id]/route.ts`; modify `src/app/tasks/actions.ts`, `src/app/tasks/page.tsx`; create `src/app/tasks/card-actions.ts`.
- Create `src/components/tasks/*` (filter bar, view switcher, kanban, list, card panel, pin picker, taken-here map).
- Modify `src/lib/members/consent.ts`, `src/lib/session.ts`, `src/lib/map/feature-kinds.ts`, `src/components/map/*`.

---

### Task 1: Schema and migration

**Files:** Modify `src/db/schema.ts`; create generated migration; test `src/db/task-board-schema.test.ts`.

**Interfaces:**
- Produces (Drizzle tables, exported from `schema`):
  `task` gains `dueDate: date | null`, `rank: doublePrecision notNull default 0`, `placeFeatureId: text | null` (FK `map_feature.id`, on delete set null), `placeName: text | null`, `placeLon`/`placeLat: doublePrecision | null`.
  `taskChecklistItem(id, taskId→task cascade, text, done bool default false, position int, doneByUserId→user set null, doneAt)`.
  `taskComment(id, taskId→task cascade, authorUserId→user, body, createdAt)`.
  `taskAttachment(id, taskId→task cascade, storageKey, displayKey|null, originalName, contentType, disposition 'inline'|'attachment', size int, uploadedByUserId→user, takenLat|null, takenLon|null, createdAt)`.
  `taskLabel(id, name, color text, createdByUserId→user set null, createdAt)`; `taskLabelAssignment(taskId→task cascade, labelId→taskLabel cascade, pk both)`.
  `taskActivity(id, taskId→task cascade, actorUserId→user set null, kind text, detail jsonb, createdAt)`; index on `(taskId, createdAt)`.
  Types `TaskChecklistItem`, `TaskComment`, `TaskAttachment`, `TaskLabel`, `TaskActivity`.

- [ ] **Step 1: Failing test** `task-board-schema.test.ts`: with `createDb('pglite://memory')`, insert a user and a task, then one row into each new table and read it back; assert deleting the task cascades to checklist, comment, attachment, assignment and activity rows; assert deleting a label removes its assignments; assert deleting a `map_feature` sets `task.placeFeatureId` to null and leaves `placeName`.
- [ ] **Step 2:** Run `npx vitest run src/db/task-board-schema.test.ts`; expect FAIL (tables missing).
- [ ] **Step 3:** Add the columns and tables in `schema.ts`; run `npx drizzle-kit generate --name task_board`. In the generated SQL, append a backfill so existing tasks get a rank in creation order per status: `UPDATE task SET rank = sub.rn FROM (SELECT id, row_number() OVER (PARTITION BY status ORDER BY created_at) AS rn FROM task) sub WHERE task.id = sub.id;`.
- [ ] **Step 4:** Run the test, then `npx drizzle-kit generate` again; expect PASS and "No schema changes".
- [ ] **Step 5:** Commit `feat(tasks): board schema and migration`.

### Task 2: Activity log and ordering

**Files:** Create `src/lib/tasks/activity.ts`; modify `src/lib/tasks/service.ts`; tests `activity.test.ts`, extend `service.test.ts`.

**Interfaces:**
- Produces: `type ActivityKind = 'created'|'moved'|'assigned'|'unassigned'|'label_added'|'label_removed'|'due_set'|'due_cleared'|'place_set'|'place_cleared'|'checklist_done'|'checklist_undone'|'comment_added'|'file_added'|'file_removed'|'deleted'|'restored'`.
  `recordActivity(db: Db, i: { taskId: string; actorUserId: string; kind: ActivityKind; detail?: Record<string, unknown> }): Promise<void>`.
  `listActivity(db: Db, taskId: string, limit?: number): Promise<TaskActivity[]>` newest first, default 50.
  In `service.ts`: `moveTask(db, i: { taskId: string; status: TaskStatus; afterTaskId: string | null; actorUserId: string }): Promise<Task>` (`afterTaskId` null = top of the column). Existing `createTask`, `updateTaskStatus`, `claimTask`, `releaseTask`, `deleteTask`, `restoreTask` gain an `actorUserId` (or reuse `userId`) and record activity. `createTask` gives the new task the last rank in its column.

- [ ] **Step 1: Failing tests:** `moveTask` puts a task after a named neighbour and across columns (assert resulting `listTasks` order per status); moving twice to the same slot keeps all ranks distinct and ordered; after 60 repeated insertions between the same two neighbours the column is renormalised (ranks distinct, order unchanged); `moveTask` records one `moved` activity with `{from, to}`; each existing mutation records its kind; unknown ids throw `TaskNotFoundError`.
- [ ] **Step 2:** Run `npx vitest run src/lib/tasks`; expect FAIL.
- [ ] **Step 3:** Implement `moveTask` in one transaction: compute the new rank as the midpoint of `afterTask` and its next sibling (first position: rank above the current minimum minus 1; last: plus 1); if the gap is below `1e-6`, renormalise the whole column to `1..n` first. Lock the column rows (`FOR UPDATE`) so concurrent moves serialise.
- [ ] **Step 4:** Run tests; expect PASS.
- [ ] **Step 5:** Commit `feat(tasks): ordering and activity log`.

### Task 3: Checklist

**Files:** Create `src/lib/tasks/checklist.ts`, `checklist.test.ts`.

**Interfaces:**
- Consumes: `recordActivity`.
- Produces: `addChecklistItem(db, i: {taskId; text; actorUserId}): Promise<TaskChecklistItem>`; `setChecklistItemDone(db, i: {itemId; done: boolean; actorUserId}): Promise<TaskChecklistItem>`; `renameChecklistItem(db, i: {itemId; text}): Promise<TaskChecklistItem>`; `moveChecklistItem(db, i: {itemId; toPosition: number}): Promise<void>`; `deleteChecklistItem(db, itemId): Promise<void>`; `listChecklist(db, taskId): Promise<TaskChecklistItem[]>` ordered by position; `ChecklistItemNotFoundError`.

- [ ] **Step 1: Failing tests:** items append in order; ticking sets `done`, `doneByUserId`, `doneAt` and records `checklist_done` (unticking `checklist_undone`, clearing both fields); `moveChecklistItem` reorders without gaps or duplicate positions; empty or whitespace text is rejected; unknown id throws `ChecklistItemNotFoundError`.
- [ ] **Step 2:** Run `npx vitest run src/lib/tasks/checklist.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement the functions above (`position` is dense 0..n-1, rewritten on move and delete).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit `feat(tasks): checklist`.

### Task 4: Comments

**Files:** Create `src/lib/tasks/comments.ts`, `comments.test.ts`.

**Interfaces:**
- Consumes: `recordActivity`.
- Produces: `addTaskComment(db, i: {taskId; authorUserId; body}): Promise<TaskComment>`; `listTaskComments(db, taskId): Promise<Array<TaskComment & { authorName: string|null; authorNickname: string|null; authorEmail: string; authorIsPublic: boolean }>>` oldest first (same shape as `listComments` in `src/lib/wiki/comment-service.ts`); `deleteTaskComment(db, i: {commentId; actor: {id; roles: Role[]}}): Promise<void>`; `TaskCommentForbiddenError`, `TaskCommentNotFoundError`.

- [ ] **Step 1: Failing tests:** trims and rejects empty bodies; lists oldest first; the author can delete their own; an admin can delete anyone's; any other member gets `TaskCommentForbiddenError` and the row remains; adding records `comment_added`.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit `feat(tasks): comments`.

### Task 5: Labels

**Files:** Create `src/lib/tasks/labels.ts`, `labels.test.ts`.

**Interfaces:**
- Consumes: `recordActivity`.
- Produces: `createLabel(db, i: {name; color; createdByUserId}): Promise<TaskLabel>` (colour must match `^#[0-9a-fA-F]{6}$`, name 1–30 chars after trim, unique case-insensitively); `updateLabel(db, i: {labelId; name?; color?}): Promise<TaskLabel>`; `deleteLabel(db, i: {labelId; actor: {id; roles: Role[]}}): Promise<void>` (creator or `admin` only); `listLabels(db): Promise<TaskLabel[]>`; `addLabelToTask(db, i: {taskId; labelId; actorUserId}): Promise<void>` and `removeLabelFromTask(...)` (idempotent, record `label_added`/`label_removed`); `LabelForbiddenError`, `LabelNameTakenError`, `InvalidLabelError`.

- [ ] **Step 1: Failing tests:** creating a duplicate name (different case) throws `LabelNameTakenError`; bad colour throws `InvalidLabelError`; adding a label twice leaves one assignment; **deleting a label removes its assignments from every task**; a member who is neither creator nor admin gets `LabelForbiddenError` and nothing is removed; an admin can delete anyone's; any member can rename or recolour.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): labels`.

### Task 6: Due date and place

**Files:** Create `src/lib/tasks/due.ts`, `place.ts`, `due.test.ts`, `place.test.ts`.

**Interfaces:**
- Consumes: `recordActivity`; the site-box check from `src/lib/map/geometry.ts` (reuse it; do not copy `SITE_BBOX`).
- Produces: `dueState(dueDate: string | null, now: Date): 'none' | 'plain' | 'soon' | 'overdue'` (dates are `YYYY-MM-DD`, compared in Europe/Stockholm; today is not overdue; within 7 days inclusive is `soon`).
  `setDueDate(db, i: {taskId; date: string | null; actorUserId}): Promise<Task>` (invalid date strings throw `InvalidDueDateError`).
  `setPlaceFeature(db, i: {taskId; featureId; actorUserId}): Promise<Task>` (sets `placeFeatureId` and snapshots the feature name into `placeName`; clears the dropped point; unknown feature throws `MapFeatureNotFoundError`).
  `setPlacePoint(db, i: {taskId; name; lon; lat; actorUserId}): Promise<Task>` (name required; point must be inside the site box else `InvalidGeometryError`; clears `placeFeatureId`).
  `clearPlace(db, i: {taskId; actorUserId}): Promise<Task>`.

- [ ] **Step 1: Failing tests:** `dueState` for null, today, tomorrow, +7, +8, yesterday, and across a DST change; `setDueDate` set/clear records `due_set`/`due_cleared` and rejects `2026-13-40`; `setPlaceFeature` copies the name, and **after the feature is deleted the task keeps `placeName` and has `placeFeatureId` null**; `setPlacePoint` rejects a point outside the box and a blank name; switching from a feature to a point clears the other fields; `clearPlace` clears all four.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): due date and place`.

### Task 7: Upload classification

**Files:** Create `src/lib/tasks/files/classify.ts`, `classify.test.ts`.

**Interfaces:**
- Produces: `classifyUpload(i: { name: string; bytes: Buffer; declaredType: string }): { storedType: string; disposition: 'inline' | 'attachment'; isImage: boolean }`. Decide the type by sniffing the bytes first (magic numbers for PNG, JPEG, GIF, WebP, AVIF, HEIC, PDF), then falling back to the file extension; the declared type is never trusted. `inline` only for `image/png|jpeg|gif|webp|avif|heic` (HEIC is converted to WebP on upload, so its served type is `image/webp`) and `application/pdf`; everything else, including `text/html`, `image/svg+xml`, `application/xhtml+xml`, `text/xml` and unknown, is `attachment` with `storedType` `application/octet-stream` when unknown. `safeDownloadName(name: string): string` strips path separators, control characters and quotes and caps length at 120.

- [ ] **Step 1: Failing tests:** bytes of `<html><script>` declared `image/png` and named `a.png` → `attachment`; an SVG declared `image/png` → `attachment`; a real PNG declared `application/octet-stream` → `inline` image; a PDF with a wrong extension → `inline` `application/pdf`; `.docx`, `.zip`, `.xlsx`, `.dwg`, unknown binary → `attachment`; `safeDownloadName('../a"b\n.pdf')` has no slash, quote or newline.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): classify uploads`.

### Task 8: Photo location

**Files:** Modify `package.json` (add `exifr`); create `src/lib/tasks/files/photo-location.ts`, `photo-location.test.ts`.

**Interfaces:**
- Consumes: the site-box check from `src/lib/map/geometry.ts`; `isHeic` from `src/lib/images/open.ts`.
- Produces: `extractPhotoLocation(original: Buffer): Promise<{ lat: number; lon: number } | null>`. Reads GPS from the **original** bytes (before any decode or re-encode). Returns null when there is no GPS, the EXIF is corrupt (never throws), or the position is outside the site box.

- [ ] **Step 1: Failing tests** (build fixtures in the test with `sharp(...).withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '57/1 37/1 22/1', GPSLongitudeRef: 'E', GPSLongitude: '14/1 55/1 39/1' } })`; for HEIC reuse a fixture from `src/lib/images/fixtures` if it has GPS, else test HEIC detection only): a JPEG with GPS on the land returns approximately `{lat: 57.6228, lon: 14.9275}`; GPS elsewhere (for example Stockholm) returns null; no GPS returns null; a JPEG with truncated EXIF returns null without throwing; a non-image buffer returns null.
- [ ] **Step 2:** `npm install exifr@7.1.3`; run the test; FAIL. **Step 3:** Implement with `exifr.gps(buffer)` inside try/catch. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): read photo location`.

### Task 9: Attachment service

**Files:** Create `src/lib/tasks/files/attachments.ts`, `attachments.test.ts`.

**Interfaces:**
- Consumes: `classifyUpload`, `safeDownloadName`, `extractPhotoLocation`, `ImageStorage` (`src/lib/images/storage.ts`), `prepareImageUpload`/`openImage` (`src/lib/images/`), `recordActivity`.
- Produces: `MAX_FILE_BYTES = 25 * 1024 * 1024`, `MAX_FILES_PER_TASK = 20`.
  `addAttachment(db, storage: ImageStorage, i: { taskId; file: { name: string; bytes: Buffer; declaredType: string }; actorUserId }): Promise<TaskAttachment>`. Images: read location from the original first, then store a 1600 px display WebP (`displayKey`) and a 4000 px full WebP (`storageKey`), both without metadata; other files are stored byte-for-byte. Keys are random ids under `task-files/`. Errors: `FileTooLargeError`, `TooManyFilesError`, `EmptyFileError`, `TaskNotFoundError`.
  `removeAttachment(db, storage, i: { attachmentId; actorUserId }): Promise<void>` deletes the row and its storage objects.
  `getAttachmentForServing(db, storage, id: string, variant?: 'display' | 'full'): Promise<{ attachment: TaskAttachment; bytes: Buffer; storedType: string; disposition: 'inline' | 'attachment'; fileName: string } | null>` (`variant` applies to images only; default `full`; null when the attachment does not exist).

- [ ] **Step 1: Failing tests** (use a `LocalImageStorage` on a temp dir): a 26 MB buffer throws `FileTooLargeError` and stores nothing; the 21st file throws `TooManyFilesError`; a JPEG with on-site GPS stores `takenLat`/`takenLon` and the stored files contain no EXIF (`sharp(stored).metadata().exif` is undefined); an off-site photo stores no location; a PDF is stored byte-identical and `disposition` is `inline`; a `.zip` is `attachment`; `removeAttachment` removes the row and both objects; each add and remove records `file_added`/`file_removed`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): attachments`.

### Task 10: File route

**Files:** Create `src/app/tasks/files/[id]/route.ts`, `route.test.ts` (use the `cookieFor` pattern from `src/app/api/internal/box-session/route.test.ts`).

**Interfaces:**
- Consumes: `getAttachmentForServing`, `isPaidMember`, `getSessionUser`.
- Produces: `GET /tasks/files/<attachmentId>?variant=display|full`: 401 with no session; 403 for an unpaid member; 404 for a missing id; otherwise the bytes with `Content-Type: <storedType>`, `Content-Disposition: <inline|attachment>; filename="<safeDownloadName>"`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, `Cache-Control: private, no-store`.

- [ ] **Step 1: Failing tests:** no cookie → 401; a signed-in member with no paid membership → 403 and no body; a paid member gets an HTML upload as `attachment` with `sandbox` and `nosniff` and never `inline`; a PDF is `inline`; an unknown id → 404.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): serve attachments safely`.

### Task 11: Consent gate for every write

**Files:** Modify `src/lib/members/consent.ts`, `src/lib/session.ts`, `src/app/tasks/actions.ts`; tests `consent.test.ts`, `session.test.ts`.

**Interfaces:**
- Produces: consent reason `board` with copy `{ doing: 'change the task board', source: 'the person who made the change' }`; `requireBoardWriter(next: string): Promise<SessionUser>` = `requirePaidMember()` then `requirePublicMember(user, 'board', next)`.
- Modifies: every action in `src/app/tasks/actions.ts` (create, status move, claim, release, delete, restore) calls `requireBoardWriter('/tasks')` first. The existing `tasks` consent reason is removed.

- [ ] **Step 1: Failing tests:** `isConsentReason('board')` is true and `consentUrl('board','/tasks?card=abc')` encodes `next`; with `next/navigation`'s `redirect` mocked to throw, `requireBoardWriter` throws a redirect to `/consent?for=board&next=...` for a private paid member, passes for a public one, and redirects an unpaid member to `/?error=...`.
- [ ] **Step 2:** Run `npx vitest run src/lib/session.test.ts src/lib/members`; FAIL. **Step 3:** Implement and switch the existing actions. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): consent before any board write`.

### Task 12: Card actions

**Files:** Create `src/app/tasks/card-actions.ts`.

**Interfaces:**
- Consumes: Tasks 3–6 and 9, `requireBoardWriter`.
- Produces server actions, each taking `FormData` with `taskId` (and its own fields), each calling `requireBoardWriter(\`/tasks?card=${taskId}\`)` first, then revalidating `/tasks`: `addChecklistItemAction`, `toggleChecklistItemAction`, `renameChecklistItemAction`, `moveChecklistItemAction`, `deleteChecklistItemAction`, `addCommentAction`, `deleteCommentAction`, `createLabelAction`, `updateLabelAction`, `deleteLabelAction`, `toggleLabelOnTaskAction`, `setDueDateAction`, `setPlaceAction` (fields `mode=feature|point|clear`), `uploadAttachmentAction`, `removeAttachmentAction`, `moveTaskAction` (fields `taskId`, `status`, `afterTaskId`).
- Typed errors from services become a `?error=` redirect back to the card, never a 500.

- [ ] **Step 1:** Write one test file `card-actions.test.ts` that mocks `@/lib/session` so `requireBoardWriter` throws a sentinel for a private user, and asserts for **each action** that the sentinel propagates and the matching service was not called (this is Review Focus 4).
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement the actions as thin wrappers. **Step 4:** Run; PASS. **Step 5:** Commit `feat(tasks): card actions`.

### Task 13: Board query and filters

**Files:** Create `src/lib/tasks/board.ts`, `board.test.ts`.

**Interfaces:**
- Produces: `type BoardFilters = { mine?: boolean; unassigned?: boolean; place?: string; label?: string; due?: 'overdue' | 'week'; q?: string; view: 'kanban' | 'list' | 'map'; group: 'status' | 'place'; showAllDone?: boolean }`; `parseBoardFilters(sp: Record<string, string | string[] | undefined>): BoardFilters` (unknown values ignored; defaults `view: 'kanban'`, `group: 'status'`); `boardHref(filters: BoardFilters, card?: string): string`.
  `getBoard(db, f: BoardFilters, viewerId: string, now: Date): Promise<{ cards: BoardCard[]; doneHidden: number; places: string[]; labels: TaskLabel[] }>` where `BoardCard` has task fields plus `labels`, `checklistDone`, `checklistTotal`, `commentCount`, `attachmentCount`, `dueState`, `placeLabel` (feature name, else `placeName`, else null). Cards are ordered by `rank` within status. Filters apply in SQL; deleted tasks are excluded; Done shows the 30 most recently updated unless `showAllDone`.

- [ ] **Step 1: Failing tests:** `parseBoardFilters` ignores junk and round-trips through `boardHref`; counts match seeded checklist, comment and attachment rows; `mine` and `unassigned` filter correctly; `place` matches both a feature name and a dropped-point name; `q` matches title and description case-insensitively; `label` filter; 40 done tasks → 30 shown and `doneHidden` is 10, and `showAllDone` shows all; deleted tasks never appear; `due: 'overdue'` uses `dueState`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement with aggregate subqueries (no per-card queries). **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(tasks): board query`.

### Task 14: Page shell, filter bar and List view

**Files:** Modify `src/app/tasks/page.tsx`; create `src/components/tasks/view-switcher.tsx`, `filter-bar.tsx`, `list-view.tsx`, `badges.tsx`, `board-view-model.ts`, `board-view-model.test.ts`.

**Interfaces:**
- Consumes: `parseBoardFilters`, `getBoard`, `boardHref`, `visibleName`.
- Produces: `groupCards(cards: BoardCard[], group: 'status' | 'place'): Array<{ key: string; title: string; cards: BoardCard[] }>` (place groups alphabetical, "No place" last); `dueChipLabel(c: BoardCard): string | null`.
  The page reads `searchParams`, renders the switcher, filter bar and the chosen view; `?card=<id>` opens the panel (Task 16). The List view is a sortable table with a "Move to" select per row (the non-drag status control) and works on phones. All state is in the URL. Keep from the current page: the new-task form (with "Assign to me", gated as in Task 11) and the "Deleted tasks" section (latest 10, "Show 10 more", Restore); neither may regress.

- [ ] **Step 1: Failing tests** for `groupCards` (by place with a null-place group last, by status in column order) and `dueChipLabel`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement the view model, then the components and page. **Step 4:** Run tests; then `npx tsc --noEmit` and `npx eslint src/app/tasks src/components/tasks`; expect clean.
- [ ] **Step 5:** Manual check: `npm run dev`, open `/tasks?view=list&group=place` as a paid public member; filters change the URL and the rows; commit `feat(tasks): board shell and list view`.

### Task 15: Kanban with drag-and-drop

**Files:** Modify `package.json`; create `src/components/tasks/kanban-view.tsx`, `kanban-card.tsx`.

**Interfaces:**
- Consumes: `moveTaskAction`, `BoardCard`, `badges.tsx`.
- Produces: `KanbanView({ cards, canWrite }: { cards: BoardCard[]; canWrite: boolean })`; dragging a card calls `moveTaskAction` with the card above it as `afterTaskId`; the optimistic move reverts and shows the error if the action fails; keyboard (space to lift, arrows to move, space to drop) works through `@dnd-kit`'s keyboard sensor; the List view's "Move to" remains the non-drag path.

- [ ] **Step 1:** `npm install @dnd-kit/core@6.3.1 @dnd-kit/sortable@10.0.0`. Extract `computeDrop(cards, activeId, overId, overStatus): { status: TaskStatus; afterTaskId: string | null }` into `board-view-model.ts` and write its failing test (drop on a column, drop below a card, drop at the top, drop in the same place changes nothing); run; FAIL.
- [ ] **Step 2:** Implement `computeDrop`, then the component. **Step 3:** Run tests; PASS.
- [ ] **Step 4:** Manual check in the browser: drag between columns, reload and confirm the order persists; keyboard-move a card.
- [ ] **Step 5:** Commit `feat(tasks): kanban view`.

### Task 16: Card panel

**Files:** Create `src/components/tasks/card-panel.tsx` and its section components (`checklist-section`, `comments-section`, `attachments-section`, `labels-picker`, `due-date-field`, `activity-section`); modify `src/app/tasks/page.tsx`.

**Interfaces:**
- Consumes: Tasks 3–6 and 9 list functions, `card-actions`, `visibleName`, `listActivity`.
- Produces: `CardPanel` loaded server-side for `?card=<id>` (side sheet on desktop, full screen on phones; closing returns to the same view with filters kept). Sections: title and description (edit through a new `updateTaskTextAction` also gated by `requireBoardWriter`), status, "Assign to me / Unassign me", place, labels, due date, checklist with progress, attachments (images thumbnail via `?variant=display`, other files as a named download link with size), comments, activity. Every name shown goes through `visibleName`. The legacy `imageUrl` shows read-only as the first attachment with Remove. A line under the attachments reads "Files are shared as uploaded."
- Label delete asks for confirmation.

- [ ] **Step 1:** Add `updateTaskText` to `service.ts` with a failing test (records no activity; empty title rejected). **Step 2:** Implement; PASS.
- [ ] **Step 3:** Build the panel; run `npx tsc --noEmit` and eslint; expect clean.
- [ ] **Step 4:** Manual check as a public member: tick items, comment, upload a PDF, a photo and a `.zip`, set a label and due date; confirm the zip downloads and the PDF opens; as a private member confirm each write lands on `/consent`.
- [ ] **Step 5:** Commit `feat(tasks): card panel`.

### Task 17: Map: Tasks layer, pin picker, "Taken here"

**Files:** Modify `src/lib/map/feature-kinds.ts` (add layer `{ id: 'tasks', label: 'Tasks', defaultOn: false }`), `src/components/map/map-view.tsx`, `src/app/map/page.tsx`; create `src/lib/tasks/map-pins.ts`, `map-pins.test.ts`, `src/components/tasks/pin-picker.tsx`, `taken-here-map.tsx`.

**Interfaces:**
- Produces: `toTaskPins(cards: Array<{ id: string; title: string; status: TaskStatus; placeLon: number | null; placeLat: number | null; placeFeatureId: string | null }>, features: MapFeatureData[]): Array<{ taskId: string; title: string; status: TaskStatus; lon: number; lat: number }>` (a task pinned to a point-shaped feature uses that feature's coordinates; a dropped point uses its own; others are omitted). The map page loads open (not done, not deleted) tasks for paid members and passes the pins; clicking a pin opens `/tasks?card=<id>`. `PinPicker` offers a searchable list of point features or "drop a point" with a required name, calling `setPlaceAction`. `TakenHereMap({ lat, lon })` is a small read-only Leaflet map with a marker and a link to `/map?lat=..&lon=..` (centre the map on those query params).

- [ ] **Step 1: Failing tests** for `toTaskPins` (feature pin, dropped point, no place, feature that is a polygon is skipped) and that `MAP_LAYERS` contains `tasks`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement; wire the layer switcher count and markers. **Step 4:** Run tests, tsc, eslint; PASS.
- [ ] **Step 5:** Manual check: switch the Tasks layer on, open a pin, open a photo's "Taken here" map; commit `feat(tasks): map layer, pin picker, taken-here`.

### Task 18: Wrap-up

**Files:** Modify `docs/superpowers/specs/2026-12-06-task-board-design.md` only if behaviour differs from it.

- [ ] **Step 1:** Run the full suite `npx vitest run`, `npx tsc --noEmit`, `npx eslint src`, and `npx drizzle-kit generate`; expect all green and "No schema changes".
- [ ] **Step 2:** Walk the Review Focus list once by hand in the browser (HTML upload downloads; off-site photo has no location; private member is sent to consent; unpaid member cannot open a file URL).
- [ ] **Step 3:** Open a PR (not merged without the owner's go-ahead) summarising the migration (additive; rank backfill) and the rollout note: existing tasks keep their status, get ranks in creation order, and their single image shows read-only.

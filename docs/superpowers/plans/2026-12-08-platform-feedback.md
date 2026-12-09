# Platform Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members send feedback about the app from any page (text, optional masked screenshot, optional pin on an element); platform contributors work it on a private `/feedback` board; reporters follow it under My feedback.

**Architecture:** New `feedback_*` tables and a service layer in `src/lib/feedback/` (same shape as `src/lib/tasks/`: plain functions taking `db`, typed errors, activity rows). Server actions in `src/app/feedback/`. Client pieces (dialog, screenshot, pin mode) in `src/components/feedback/`, with the DOM logic in plain modules under `src/lib/feedback/client/` so it can be tested with happy-dom. Part 1 (Tasks 1–12) ships the form, screenshots, board, My feedback and emails; Part 2 (Tasks 13–16) adds pins.

**Tech Stack:** Next.js 16 App Router, React 19, Drizzle + Postgres (PGlite in tests), vitest, Base UI/shadcn components in `src/components/ui`, `@zumer/snapdom` (screenshots), `@medv/finder` (CSS selectors), `happy-dom` (dev, DOM tests), `sharp` (already present, re-encoding uploads).

**Spec:** `docs/superpowers/specs/2026-12-08-platform-feedback-design.md`

## Global Constraints

- Nothing from feedback is ever sent to GitHub or any third-party service. No new outbound network calls except `sendNoticeEmail` (Resend, already used).
- Nothing in this feature is called "wishlist" or "wish".
- Board access = paid member AND role in `PLATFORM_CONTRIBUTOR_ROLES` (`['admin','platform-contributor']`). Anyone else gets `notFound()` on board pages and 404 on board-only routes.
- Any signed-in member (paid or not) can send feedback and see only their own items.
- Kinds: `bug` ("Something's wrong"), `idea` ("Idea for a feature"), `other` ("Other"). Text required, 1–5000 chars after trim.
- Statuses: `new`, `planned`, `doing`, `done`, `wont_do`. Kanban columns New, Planned, Doing, Done; Won't do is a collapsed list. `wont_do` requires a reason (1–1000 chars), shown to the reporter.
- Form copy: title "Feedback on the app"; name notice "The people who look after the app will see your name."; staff-page note "Screenshots and pins are off on staff pages; describe it in words."; after send "Thanks, you can follow it under My feedback".
- Page path is stored without query string or hash.
- Screenshot: PNG or WebP, ≤ 2 MB, re-encoded server-side to WebP with `sharp` (drops metadata). Stored via `ImageStorage` under key prefix `feedback/`, never served by `/images`.
- `data-feedback-private` elements and all `input`/`textarea`/`select` values are greyed out before the screenshot image is produced; pin mode can't pick them; anchor text quotes never include their text.
- Screenshots deleted 180 days after the item is done, won't do or merged.
- Board replies carry the replier's name: board write actions call `requirePublicMember(user, 'feedback', next)`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Someone else's id in a URL** (a member opening `/feedback/screenshots/<other id>`, posting a comment with another member's feedback id): expect 404, never data. Tests in Tasks 3 and 5.
2. **Staff-only path variants** (`/members/abc`, `/expenses/review?x=1`, `/budget/`): must count as staff pages. Test in Task 2.
3. **Hostile upload** (non-image bytes named `.png`, a 20 MB file, an SVG): rejected, nothing stored. Test in Task 5.
4. **Feedback text with HTML or newlines in an email subject**: shown as plain text, subject built from the first line only and cut to 80 chars. Test in Task 4.
5. **A pinned element whose text and classes changed after a deploy**: still found (approximate) or listed as "couldn't find its place", never thrown away. Test in Task 14.

---

## Part 1: send, screenshot, board, My feedback

### Task 1: Schema and migration

**Files:**
- Modify: `src/db/schema.ts` (new section after the task board tables)
- Create: `drizzle/0029_platform_feedback.sql` (+ `drizzle/meta` snapshot) via `npm run db:generate`
- Test: `src/db/feedback-schema.test.ts`

**Interfaces:**
- Produces types: `FeedbackKind = 'bug' | 'idea' | 'other'`, `FeedbackStatus = 'new' | 'planned' | 'doing' | 'done' | 'wont_do'`, `FeedbackAnchor` (Task 13 fills it; define now as below), tables `feedback`, `feedbackComment`, `feedbackFollower`, `feedbackLabel`, `feedbackLabelAssignment`, `feedbackActivity`, `feedbackLink`, and `Feedback`, `FeedbackComment` inferred types.

```ts
export type FeedbackAnchor = {
  anchorKey: string | null;      // nearest data-feedback-anchor value
  selector: string | null;       // @medv/finder
  xpath: string | null;
  quote: { exact: string; prefix: string; suffix: string } | null;
  fingerprint: { tag: string; role: string | null; ariaLabel: string | null; index: number };
  offset: { x: number; y: number }; // click position, 0–1 of the element box
  label: string;                 // short human description, e.g. 'button "Sign up"'
};
```

Columns (`feedback`): `id` text pk; `reporterUserId` → user, `onDelete: 'cascade'`; `kind`; `body` text; `status` default `'new'`; `wontDoReason` text null; `rank` double default 0; `pagePath`, `pageTitle` text; `viewportW`, `viewportH` int; `dpr` double; `userAgent` text; `appVersion` text; `anchor` jsonb `$type<FeedbackAnchor>()` null; `mapLon`, `mapLat` double null; `mapFeatureId` → map_feature `set null`; `screenshotKey` text null; `mergedIntoId` text null (self ref, `set null`); `needsReply` boolean default false; `closedAt` timestamp null (set when status becomes done/wont_do or merged; cleared on reopen); `createdAt`, `updatedAt`. Indexes on `(reporterUserId)`, `(status, rank)`, `(pagePath)`.
`feedbackComment`: id, feedbackId (cascade), authorUserId (cascade), body, `teamOnly` boolean default false, createdAt.
`feedbackFollower`: feedbackId (cascade), userId (cascade), pk both.
`feedbackLabel`: id, name, color, createdAt. `feedbackLabelAssignment`: feedbackId, labelId (both cascade), pk both.
`feedbackActivity`: id, feedbackId (cascade), actorUserId (`set null`), kind text, detail jsonb, createdAt; index `(feedbackId, createdAt)`.
`feedbackLink`: id, feedbackId (cascade), url text, addedByUserId (`set null`), createdAt.

- [ ] **Step 1: Write the failing test** `feedback-schema.test.ts`: on `createDb('pglite://memory')`, insert a user and a feedback row with only required columns; expect `status === 'new'`, `needsReply === false`, `anchor === null`; delete the user and expect the feedback row and its comment, follower and activity rows gone.
- [ ] **Step 2: Run** `npx vitest run src/db/feedback-schema.test.ts` → FAIL (`schema.feedback` undefined).
- [ ] **Step 3: Add the tables** to `schema.ts`, run `npm run db:generate`, rename the generated file to `0029_platform_feedback.sql` only if drizzle-kit's naming allows it (otherwise keep its name).
- [ ] **Step 4: Run** the test → PASS; `npm run db:check` → exit 0.
- [ ] **Step 5: Commit** `feat(feedback): schema and migration`.

### Task 2: Access rules and the staff-page list

**Files:**
- Create: `src/lib/feedback/access.ts`, `src/lib/feedback/access.test.ts`
- Modify: `src/lib/members/consent.ts` (new reason)

**Interfaces:**
- Produces:
  - `canUseFeedbackBoard(user: SessionUser): Promise<boolean>` (paid && `hasAnyRole(user, PLATFORM_CONTRIBUTOR_ROLES)`)
  - `requireFeedbackBoard(): Promise<SessionUser>` (`requireUser`, then `notFound()` if not allowed)
  - `STAFF_ONLY_PREFIXES: readonly string[]` = `['/boxes', '/expenses/review', '/expenses/payments', '/expenses/settings', '/members', '/roles', '/budget', '/fortnox', '/project-groups', '/areas', '/feedback']` (`/feedback` itself: board screens show other members' reports)
  - `isStaffOnlyPath(path: string): boolean` (strips query/hash and trailing slash; matches a prefix exactly or followed by `/`; `/feedback/mine` is NOT staff-only)
  - `CONSENT_REASONS.feedback = { doing: 'reply to feedback on the app', source: 'the person who replied' }`

- [ ] **Step 1: Write failing tests:**
  - `isStaffOnlyPath('/members/abc')`, `('/expenses/review?x=1')`, `('/budget/')`, `('/feedback')` → true; `('/expenses')`, `('/membersx')`, `('/feedback/mine')`, `('/events/x')` → false.
  - **Guard coverage:** glob `src/app/**/page.tsx`; for every file whose source contains `requireAnyRole(`, `requireAdmin(`, `requireMemberAdmin(`, `requireMapper(`, `requireRoleAdmin(`, `requirePlatformContributor(`, `requireTreasurer(`, `requireFinanceViewer(` or `requireFeedbackBoard(`, derive its route (drop `src/app`, `/page.tsx`, route groups; `[x]` → `x`) and assert `isStaffOnlyPath(route)`. Failure message names the route.
  - `canUseFeedbackBoard` with mocked `isPaidMember`: paid contributor → true; unpaid admin → false; paid member without role → false.
- [ ] **Step 2: Run** `npx vitest run src/lib/feedback/access.test.ts` → FAIL.
- [ ] **Step 3: Implement** `access.ts` and the consent reason.
- [ ] **Step 4: Run** → PASS (if the guard test finds a route missing from the list, add it to `STAFF_ONLY_PREFIXES`).
- [ ] **Step 5: Commit** `feat(feedback): board access and staff-only pages`.

### Task 3: Core service (create, mine, comments, visibility)

**Files:**
- Create: `src/lib/feedback/errors.ts`, `src/lib/feedback/service.ts`, `src/lib/feedback/activity.ts`, `src/lib/feedback/service.test.ts`

**Interfaces:**
- Errors: `FeedbackNotFoundError`, `FeedbackInputError(message)`, `FeedbackForbiddenError`.
- `recordFeedbackActivity(db, { feedbackId, actorUserId, kind, detail? }): Promise<void>`; kinds used: `created`, `status_changed`, `commented`, `merged`, `unmerged`, `label_added`, `label_removed`, `link_added`, `withdrawn`, `screenshot_expired`.
- `type FeedbackContext = { pagePath: string; pageTitle: string; viewportW: number; viewportH: number; dpr: number; userAgent: string; appVersion: string }`
- `createFeedback(db, i: { reporterUserId: string; kind: FeedbackKind; body: string; context: FeedbackContext; screenshotKey?: string | null; anchor?: FeedbackAnchor | null; map?: { lon: number; lat: number; featureId: string | null } | null }): Promise<Feedback>` — trims body, validates kind/length, strips query/hash from `pagePath`, drops `anchor`/`map`/`screenshotKey` when `isStaffOnlyPath(pagePath)`, adds reporter as follower, rank = last in `new`, activity `created`.
- `listMyFeedback(db, userId): Promise<MyFeedbackItem[]>` — items the user follows *as reporter* (their own rows, including merged ones), newest first. `MyFeedbackItem = { id, kind, body, status, wontDoReason, pagePath, createdAt, merged: boolean, effectiveStatus: FeedbackStatus, replies: VisibleComment[], hasPin: boolean, hasScreenshot: boolean }`. For a merged item, `effectiveStatus` and `replies` come from the kept item (non-team-only board replies only; never the kept item's body, reporter or screenshot).
- `getFeedbackForBoard(db, id): Promise<BoardFeedbackDetail | null>` (everything, incl. comments with author names via `visibleName`, followers count, labels, links, activity, merged-in items).
- `addFeedbackComment(db, i: { feedbackId: string; authorUserId: string; body: string; teamOnly: boolean; asBoard: boolean }): Promise<FeedbackComment>` — if `!asBoard`, the author must be the item's reporter (else `FeedbackNotFoundError`), `teamOnly` forced false, sets `needsReply = true`. If `asBoard` and `!teamOnly`, sets `needsReply = false`.
- `withdrawFeedback(db, { feedbackId, userId }): Promise<void>` — reporter only, only while `new`; deletes the row and its screenshot key is returned for the caller to delete: signature returns `Promise<{ screenshotKey: string | null }>`.
- `canSeeFeedback(db, { feedbackId, userId, isBoard }): Promise<boolean>` — board: any; others: only own item.

- [ ] **Step 1: Write failing tests** (PGlite, users u1 reporter, u2 other member, u3 board):
  - create trims, rejects empty and 5001-char bodies and unknown kind (`FeedbackInputError`), strips `?a=1#x` from path, makes reporter a follower, records `created`.
  - create on `/members/x` with anchor, map and screenshotKey stores all three as null.
  - `listMyFeedback(u2)` doesn't include u1's item; `canSeeFeedback` u2 → false, u3 board → true.
  - reporter comment sets `needsReply`; board non-team reply clears it; board team-only reply leaves it and is absent from `listMyFeedback(u1).replies`.
  - u2 commenting on u1's item → `FeedbackNotFoundError`.
  - withdraw by reporter while `new` works and returns the screenshot key; after status `planned` → `FeedbackForbiddenError`; by u2 → `FeedbackNotFoundError`.
- [ ] **Step 2: Run** `npx vitest run src/lib/feedback/service.test.ts` → FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): core service`.

### Task 4: Board operations and notifications

**Files:**
- Create: `src/lib/feedback/board.ts`, `src/lib/feedback/board.test.ts`, `src/lib/feedback/notify.ts`, `src/lib/feedback/notify.test.ts`

**Interfaces:**
- Consumes Task 3.
- `setFeedbackStatus(db, { feedbackId, actorUserId, status, reason? }): Promise<Feedback>` — `wont_do` needs reason (`FeedbackInputError`); sets/clears `closedAt`; activity.
- `moveFeedback(db, { feedbackId, actorUserId, status, afterId: string | null }): Promise<void>` — same rank maths as `computeDrop` in `src/lib/tasks/board-view-model.ts` (reuse it if its types allow, otherwise a local copy), `wont_do` not allowed via move.
- `mergeFeedback(db, { feedbackId, intoId, actorUserId }): Promise<void>` — refuses self, already-merged targets and chains (target's `mergedIntoId` must be null); sets `mergedIntoId`, `closedAt`; copies followers into target; activity on both.
- `setFeedbackStatus` also writes the new status to every item merged into this one, so a merged item always holds the kept item's last status. If the kept item is deleted with its reporter's account, `mergedIntoId` (`onDelete: 'set null'`) frees the merged items, which reappear on the board with that status (spec 4.8).
- `addFeedbackLabel / removeFeedbackLabel / createFeedbackLabel(db, …)`, `addFeedbackLink(db, { feedbackId, url, actorUserId })` — url must be `https:` and parse with `new URL` (else `FeedbackInputError`).
- `getFeedbackBoard(db, filters: { kind?: FeedbackKind; labelId?: string; pagePath?: string; hasScreenshot?: boolean; reporterId?: string }): Promise<{ cards: FeedbackCard[]; wontDo: FeedbackCard[]; labels: FeedbackLabel[] }>` — excludes merged items.
- `countFeedbackAttention(db): Promise<number>` = items with status `new` + items with `needsReply` (not merged, not double-counted).
- `notify.ts`: `feedbackSubject(body: string, event: 'status' | 'reply'): string` and `notifyFollowers(db, { feedbackId, actorUserId, event: 'status' | 'reply', send?: typeof sendNoticeEmail }): Promise<number>` — emails every follower of the item (including followers added by merges) except the actor, returns count. Body text: for `status`, "Your feedback on the app is now <Planned|In progress|Done|Won't do>" (+ reason); for `reply`, the reply text; both end with a link `${BETTER_AUTH_URL or site URL helper already used elsewhere}/feedback/mine`. Never includes another reporter's text: for followers who aren't the item's reporter, the subject uses *their own* merged item's first line.

- [ ] **Step 1: Write failing tests:**
  - status: `wont_do` without reason throws; with reason sets `closedAt`; back to `planned` clears it.
  - merge: self → throws; into an item that is itself merged → throws; after merge, target's followers include the merged reporter; board excludes merged item; `listMyFeedback(mergedReporter)` shows `merged: true` and target's status.
  - status on the kept item propagates to merged items; deleting the kept item's reporter leaves the merged item with `mergedIntoId = null`, the last status, and back on the board.
  - `countFeedbackAttention` with one `new`, one `planned`+`needsReply`, one `new`+`needsReply` → 3.
  - link: `javascript:alert(1)` and `http://x` rejected.
  - notify: actor not emailed; merged follower gets a subject from their own item; `feedbackSubject('<b>Hi</b>\nsecond line', 'reply')` has no newline, ≤ 80 chars, contains `<b>Hi</b>` literally (plain-text email).
- [ ] **Step 2: Run** `npx vitest run src/lib/feedback/board.test.ts src/lib/feedback/notify.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): board operations and follower emails`.

### Task 5: Screenshot upload and serving

**Files:**
- Create: `src/lib/feedback/screenshots.ts`, `src/lib/feedback/screenshots.test.ts`, `src/app/feedback/screenshots/[id]/route.ts`, `src/app/feedback/screenshots/[id]/route.test.ts`

**Interfaces:**
- `storeFeedbackScreenshot(storage: ImageStorage, file: File): Promise<string>` — rejects (`FeedbackInputError`) if size > 2 MB, type not `image/png`/`image/webp`, or `sharp(buffer).metadata()` fails or reports a format other than png/webp; re-encodes to WebP (quality 80, metadata dropped); key `feedback/<uuid>.webp`; returns key. `ImageStorage.put`'s returned URL is ignored.
- `GET /feedback/screenshots/[id]` — `id` is the feedback id. 401 without session; 404 unless `canSeeFeedback` (board via `canUseFeedbackBoard`); 404 if no key. Headers: `Content-Type: image/webp`, `Cache-Control: private, max-age=3600`, `X-Content-Type-Options: nosniff`. A merged item's screenshot is served to board users only.
- `isServableImageKey` stays unchanged (`feedback` is not in `SERVABLE_PREFIXES`).

- [ ] **Step 1: Write failing tests:** a real 10×10 PNG (made with sharp) is stored as WebP under `feedback/`; a text file named `x.png` with type `image/png` rejected; 2 MB + 1 byte rejected; `image/svg+xml` rejected. Route: other member → 404, reporter → 200, board → 200, no session → 401; `isServableImageKey(['feedback','a.webp'])` → false.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): screenshot storage and private serving`.

### Task 6: Server actions

**Files:**
- Create: `src/app/feedback/actions.ts`, `src/app/feedback/actions.test.ts`

**Interfaces:**
- Consumes Tasks 2–5. Mocks follow `src/app/tasks/actions.test.ts`.
- `submitFeedbackAction(form: FormData): Promise<{ ok: true; id: string } | { ok: false; error: string }>` — `requireUser`; fields `kind`, `body`, `context` (JSON `FeedbackContext`), optional `screenshot` (File), `anchor` (JSON), `map` (JSON). Screenshot stored first; if `createFeedback` then throws, the stored key is deleted. Returns errors as values (the dialog shows them) rather than redirecting.
- Reporter actions (redirect back to `/feedback/mine`): `commentOnMyFeedbackAction`, `withdrawFeedbackAction` (also deletes the screenshot).
- Board actions (each: `requireFeedbackBoard`, then `requirePublicMember(user, 'feedback', next)`, then service, then `revalidatePath('/feedback')`; status and non-team replies call `notifyFollowers`): `moveFeedbackAction`, `setFeedbackStatusAction`, `replyToFeedbackAction`, `mergeFeedbackAction`, `addFeedbackLabelAction`, `removeFeedbackLabelAction`, `addFeedbackLinkAction`, `clearNeedsReplyAction`.
- `next` for consent = `/feedback?card=<id>`.

- [ ] **Step 1: Write failing tests:** non-board user calling each board action → `notFound` (no service call); board user who is private → consent redirect with `next=/feedback?card=f1`; `submitFeedbackAction` with a screenshot whose `createFeedback` throws deletes the stored key; status change calls `notifyFollowers`, team-only reply doesn't.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): server actions`.

### Task 7: Private markers in existing pages

**Files:**
- Modify: the components rendering bank account details/IBAN (`src/components/expenses/…`, `src/app/profile/…` bank form), receipt images/previews and payment-file links (`src/components/expenses/…`), member email/phone/address on member and profile pages, the login and passkey pages' root element (`src/app/login/…`), box token/secret displays if any (`src/app/boxes/…`).
- Create: `src/lib/feedback/private-markers.test.ts`

**Interfaces:**
- Produces the attribute `data-feedback-private` (no value) on those elements' outermost wrapper.

- [ ] **Step 1: Write the failing test:** a table `PRIVATE_MARKERS: Array<{ file: string; mustContain: RegExp }>` listing each file above and asserting its source contains `data-feedback-private` near the field (e.g. the IBAN input's wrapper). Fails until added.
- [ ] **Step 2: Run** → FAIL. **Step 3: Add the attributes.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): mark private areas`.

### Task 8: Screenshot capture, masking and markup (client modules)

**Files:**
- Modify: `package.json` (add `@zumer/snapdom`; dev `happy-dom`)
- Create: `src/lib/feedback/client/mask.ts`, `src/lib/feedback/client/mask.test.ts` (`// @vitest-environment happy-dom`), `src/lib/feedback/client/capture.ts`, `src/lib/feedback/client/markup.ts`, `src/lib/feedback/client/markup.test.ts`

**Interfaces:**
- `maskedElements(root: ParentNode): Element[]` — every `[data-feedback-private]`, `input`, `textarea`, `select`, plus the feedback UI itself (`[data-feedback-ui]`), without returning descendants of an already-returned element.
- `capturePage(opts?: { waitForTiles?: number }): Promise<Blob>` — waits for `.leaflet-tile` images to load (max `waitForTiles` ms, default 3000), calls snapdom on `document.body` with `exclude`/a filter that replaces each `maskedElements` node with a same-size grey box (`#9ca3af`), output WebP or PNG scaled to CSS-pixel viewport size (≤ 1920 wide).
- `type MarkupShape = { kind: 'highlight' | 'blackout'; x: number; y: number; w: number; h: number }` (0–1 of image size)
- `flattenMarkup(image: ImageBitmap | HTMLImageElement, shapes: MarkupShape[], pin?: { x: number; y: number } | null): Promise<Blob>` — draws on a canvas: blackout = solid `#000`, highlight = `rgba(250,204,21,0.35)` fill + 2px `#eab308` stroke, pin = 12px red dot; outputs WebP.
- `normaliseRect(a: {x,y}, b: {x,y}): {x,y,w,h}` (drag in any direction, clamped to 0–1).

- [ ] **Step 1: Write failing tests:** `maskedElements` on a fixture returns the private div once (not its inner input separately), every loose input, and the `[data-feedback-ui]` dialog; `normaliseRect` for a right-to-left drag and for points outside 0–1. (`capturePage`/`flattenMarkup` need a real browser; checked in Task 12.)
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(feedback): screenshot capture with masking and markup`.

### Task 9: The Feedback dialog and where it opens

**Files:**
- Create: `src/components/feedback/feedback-dialog.tsx`, `src/components/feedback/screenshot-editor.tsx`, `src/components/feedback/feedback-trigger.tsx`, `src/lib/feedback/client/context.ts`, `src/lib/feedback/client/context.test.ts`
- Modify: `src/components/app-shell.tsx` (trigger in desktop header + "Feedback" and "My feedback" items in the profile menu; dialog mounted once), `src/app/more/page.tsx` (rows "Feedback on the app" and "My feedback"), `Dockerfile` (`ARG GIT_SHA` → `ENV APP_VERSION=$GIT_SHA` before `npm run build`), `.github/workflows/ci.yml` (`flyctl deploy … --build-arg GIT_SHA=${{ github.sha }}`)

**Interfaces:**
- `collectContext(win: Window, appVersion: string): FeedbackContext` (path without query/hash, `document.title`, `innerWidth/innerHeight`, `devicePixelRatio`, `navigator.userAgent`).
- `shouldOpenOnKey(e: KeyboardEvent): boolean` — key `f`, no modifiers, target not an input/textarea/select/contenteditable.
- `<FeedbackTrigger variant="nav" | "menu" />` opens the dialog via a small client context `FeedbackDialogProvider` (in `feedback-dialog.tsx`) that `AppShell` wraps around its content; the server passes `appVersion={process.env.APP_VERSION ?? 'dev'}`.
- Dialog: kind radios (Global Constraints labels), textarea (max 5000, counter), Point at something (disabled until Part 2: hidden behind `const PINS_ENABLED = false` in `feedback-dialog.tsx`, Task 15 flips it), Screenshot, name notice, Send. On a staff-only path (`isStaffOnlyPath(location.pathname)`) both buttons disabled with the staff note. The dialog root has `data-feedback-ui`. Screenshot opens `ScreenshotEditor` (Highlight, Black out, Undo, Remove) and keeps the flattened blob. Send posts `FormData` to `submitFeedbackAction`; success shows the thanks line with a link to `/feedback/mine`.
- No floating button.

- [ ] **Step 1: Write failing tests** for `collectContext` (strips `?q#h`) and `shouldOpenOnKey` (true for `f` on body; false with ctrl/meta/alt, in a textarea, in `[contenteditable]`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** modules and components.
- [ ] **Step 4: Run** tests → PASS; `npm run lint` and `npx tsc --noEmit` → clean.
- [ ] **Step 5: Commit** `feat(feedback): feedback dialog in the app shell`.

### Task 10: The board at `/feedback`

**Files:**
- Create: `src/app/feedback/page.tsx`, `src/components/feedback/board/feedback-kanban.tsx`, `src/components/feedback/board/feedback-list.tsx`, `src/components/feedback/board/feedback-filters.tsx`, `src/components/feedback/board/feedback-card-panel.tsx` (+ small parts as needed)
- Modify: `src/components/app-shell.tsx` (`desktopNavItems`: `{ href: '/feedback', label: 'Feedback', count }` after Boxes for board users), `src/components/nav-links.tsx` (optional count badge), `src/app/more/page.tsx` (board row for board users), `src/lib/tasks/board-view-model.ts` only if generalising `computeDrop` stays a pure type change.

**Interfaces:**
- Consumes `requireFeedbackBoard`, `getFeedbackBoard`, `getFeedbackForBoard`, `countFeedbackAttention`, Task 6 actions.
- Page: `?view=kanban|list`, filters `kind`, `label`, `page`, `shot=1`, `reporter`; `?card=<id>` opens the panel. Kanban uses `@dnd-kit` like `src/components/tasks/kanban-view.tsx` but calls `moveFeedbackAction`; the task board's files are not changed in behaviour. Won't do as a collapsed `<details>` with Restore (status back to `new`).
- Card panel shows: kind, body (plain text, `whitespace-pre-wrap`), reporter (`visibleName`), "Open page" link to `pagePath` (Part 2 adds `?feedback=<id>` to show the pin), screenshot `<img src="/feedback/screenshots/<id>">`, device info, app version, status control (Won't do asks for a reason), labels, comment thread with "Team only" checkbox and the "Visible to N members who reported this" note when followers > 1, "Needs reply" badge + Clear, linked PRs (add URL), Merge into… (combobox of open items), activity.
- Nav count: `countFeedbackAttention` rendered as a small badge, hidden at 0.

- [ ] **Step 1: Write a failing test** `src/app/feedback/page.test.ts`: page calls `requireFeedbackBoard` before any DB access (mock it to throw `notFound` and assert `getFeedbackBoard` not called); `desktopNavItems` includes Feedback only for paid contributors (extend the existing nav test if there is one, else new test in `src/components/app-shell.test.ts`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; lint + `tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat(feedback): feedback board`.

### Task 11: My feedback page

**Files:**
- Create: `src/app/feedback/mine/page.tsx`, `src/app/feedback/mine/page.test.ts`

**Interfaces:**
- Consumes `listMyFeedback`, `commentOnMyFeedbackAction`, `withdrawFeedbackAction`.
- `requireUser` (any member). Each item: kind, first line, page, date, status pill using `effectiveStatus` (labels: Received / Planned / In progress / Done / Won't do + reason), "Merged with a similar report" when merged, thumbnail of their own screenshot, visible replies, a comment box, Withdraw while `new`. Empty state: "Nothing yet. Use Feedback in the menu to tell us what's wrong or what you'd like."

- [ ] **Step 1: Failing test:** page passes the session user's id to `listMyFeedback` and nothing else (no id from search params is used).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(feedback): my feedback page`.

### Task 12: Retention cron, Wishlist line, browser check

**Files:**
- Create: `src/lib/feedback/retention.ts`, `src/lib/feedback/retention.test.ts`, `src/app/api/cron/feedback-retention/route.ts`
- Modify: `src/app/wishlist/page.tsx` (under the heading: "Things to get for the land. For problems or ideas about this app, use Feedback in the menu."), and create `.github/workflows/feedback-retention.yml` as a copy of `.github/workflows/fortnox-sync.yml` (daily schedule, `curl --fail -X POST …/api/cron/feedback-retention` with the `CRON_SECRET` bearer). The route's response is only `{ expired: <n> }`, so no feedback data appears in Actions logs.

**Interfaces:**
- `expireFeedbackScreenshots(db, storage, now: Date): Promise<number>` — rows with `screenshotKey` and `closedAt < now − 180 days`: delete file, null the key, activity `screenshot_expired`; returns count.
- Route: `POST`, same `CRON_SECRET` bearer check as `src/app/api/cron/fortnox-sync/route.ts`.

- [ ] **Step 1: Failing tests:** 181-day-old closed item loses its screenshot and file; 179-day-old and open items keep theirs; route without the bearer → 401.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Browser check** with the local screenshot tools (outside the repo, `tools/screenshots/`, see the folder's AGENTS.md): as a paid member, open Feedback on `/events`, take a screenshot, black out an area, send; as `admin@example.org`, see it on `/feedback`, reply, set Planned; confirm the member sees the reply under `/feedback/mine`; on `/expenses` confirm the bank field is grey in the screenshot; on `/members` confirm the buttons are disabled; on a 390px viewport confirm the dialog fits. Also screenshot `/map` and confirm tiles render.
- [ ] **Step 6: Commit** `feat(feedback): screenshot retention and wishlist copy`.

---

## Part 2: pins

### Task 13: Building an anchor

**Files:**
- Modify: `package.json` (add `@medv/finder`)
- Create: `src/lib/feedback/client/anchor.ts`, `src/lib/feedback/client/anchor.test.ts` (happy-dom)
- Modify: add `data-feedback-anchor="<name>"` to: desktop nav (`nav`), tab bar (`tabbar`), page `<main>` (`main`), event cards (`event-<slug>`), task cards (`task-<id>`), wiki page header (`wiki-header`), forms with an `id`, dialogs (`dialog`), map container (`map`).

**Interfaces:**
- `buildAnchor(el: Element, click: { clientX: number; clientY: number }): FeedbackAnchor`
  - `anchorKey`: closest `[data-feedback-anchor]` value.
  - `selector`: `finder(el, { className: (c) => !/^(css-|_|[a-z]+-[0-9a-f]{5,})/.test(c) && !c.includes(':'), seedMinLength: 2 })`, null on throw.
  - `xpath`: positional `/html/body/div[2]/…`.
  - `quote`: `exact` = el's trimmed `textContent` ≤ 200 chars; `prefix`/`suffix` = up to 32 chars before/after within the parent's text; null if no text. Text inside `maskedElements` is removed first.
  - `fingerprint`: tag, `role`, `aria-label`, index among same-tag siblings.
  - `offset`: click position within `getBoundingClientRect()`, clamped 0–1.
  - `label`: e.g. `button "Sign up"`, `link "Events"`, `div` (text ≤ 40 chars).
- `isPickable(el: Element): boolean` — false inside `[data-feedback-private]`, `[data-feedback-ui]`, or for `html`/`body`.

- [ ] **Step 1: Failing tests:** anchor for a button inside `[data-feedback-anchor="event-midsummer"]` has that key, a selector that `querySelector` resolves back to the button, quote `exact: 'Sign up'`, offset in 0–1; text from a private sibling never appears in prefix/suffix; `isPickable` false inside private and for body; generated-looking classes (`css-1x2y3z`) absent from the selector.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(feedback): build element anchors`.

### Task 14: Re-finding an anchor

**Files:**
- Create: `src/lib/feedback/client/resolve.ts`, `src/lib/feedback/client/resolve.test.ts` (happy-dom)

**Interfaces:**
- `resolveAnchor(doc: Document, a: FeedbackAnchor): { el: Element; confidence: number; approximate: boolean } | null`
- Approach (weights are the builder's to tune, keep these as starting values): candidates from selector (prior 0.9), anchorKey scope + fingerprint (0.8), xpath (0.6), text-quote search inside anchorKey scope or `main` (0.7). Each candidate's score = prior × verification, where verification = 1 if `exact` matches, 0.6 if similar (normalised Levenshtein ≥ 0.8 or prefix+suffix match), 0.3 otherwise; × 0 if not visible (`getClientRects().length === 0`). Best score ≥ 0.7 → confident; 0.35–0.7 → `approximate: true`; below → null.
- `pinPosition(el: Element, offset): { x: number; y: number }` page coordinates.

- [ ] **Step 1: Failing tests:** unchanged DOM → same element, confidence ≥ 0.7; class names changed but text same → found; element moved to a different parent within the same anchor key → found (approximate allowed); text edited slightly ("Sign up" → "Sign up now") → found approximate; element removed → null; hidden element (`display:none`) → not returned.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(feedback): re-find anchored elements`.

### Task 15: Pin mode

**Files:**
- Create: `src/components/feedback/pin-mode.tsx`, `src/lib/feedback/client/map-registry.ts`, `src/lib/feedback/client/map-registry.test.ts`
- Modify: `src/components/feedback/feedback-dialog.tsx` (`PINS_ENABLED = true`; "Pointing at: <label>" + remove), the main Leaflet map component under `src/components/map/` (register/unregister its map instance)

**Interfaces:**
- `registerFeedbackMap(map: L.Map): () => void`; `mapPointAt(clientX: number, clientY: number): { lon: number; lat: number } | null` (null when the point isn't inside a registered map container).
- Pin mode: banner "Click the thing you mean · Esc to cancel" (`data-feedback-ui`), hover outline on pickable elements, click picks (`buildAnchor`), and if `mapPointAt` returns a point it is stored as `map` (feature id when the click target is a feature layer with `feature.id`). Touch: tap selects + "Use this" / "Try again". Esc or cancel returns to the dialog unchanged. Not available on staff-only paths.

- [ ] **Step 1: Failing tests:** `mapPointAt` returns null with nothing registered, a point after registering a stub map whose container contains the point, null again after unregister.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(feedback): point at something`.

### Task 16: Showing pins

**Files:**
- Create: `src/components/feedback/page-pins.tsx`, `src/app/feedback/pins/route.ts`, `src/app/feedback/pins/route.test.ts`, `src/lib/feedback/pins.ts`, `src/lib/feedback/pins.test.ts`
- Modify: `src/components/app-shell.tsx` (mount `PagePins`; profile-menu items "Hide my notes" toggle, and for board users "Show feedback on this page"), `src/app/feedback/mine/page.tsx` ("Couldn't find its place" section), board card panel "Open page" → `pagePath?feedback=<id>`

**Interfaces:**
- `listPinsForPage(db, { pagePath: string; userId: string; isBoard: boolean; all: boolean }): Promise<PagePin[]>` — `PagePin = { id, anchor, map, status, bodyPreview (≤ 140 chars), replies: number }`; own open items (not done/wont_do/merged) for members; all open items when `isBoard && all`; never anything on staff-only paths.
- `GET /feedback/pins?path=/events/x&all=1` → JSON `PagePin[]` (`all` ignored for non-board users).
- `PagePins` client component: fetches on route change, resolves anchors (`resolveAnchor`), renders numbered dots (dashed outline when approximate) at `pinPosition`, map pins as Leaflet markers via the map registry; clicking a dot opens a popover with note, status and replies (link to `/feedback/mine` or board card). Pins that can't be resolved are remembered client-side in `localStorage` key `feedback-unplaced` (ids), and My feedback lists those items under "Couldn't find its place" (no server write per page view).
- "Hide my notes": `localStorage` key `feedback-hide-pins`. `?feedback=<id>` on any page highlights that pin and scrolls to it (board users see it even when "show all" is off).

- [ ] **Step 1: Failing tests:** `listPinsForPage` — member sees own open pins only, not others', not done ones; board with `all` sees everyone's; staff-only path → `[]`. Route: `all=1` from a non-board user returns only their own.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Browser check:** pin a note on an event card, reload, dot shows; change the card's CSS class locally, dot still shows; board user opens "Open page" from the card and sees the pin; second member doesn't see it; phone viewport tap-to-pin works.
- [ ] **Step 6: Commit** `feat(feedback): show pins on the page`.

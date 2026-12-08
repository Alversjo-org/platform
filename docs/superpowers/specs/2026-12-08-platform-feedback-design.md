# Platform feedback design

Status: draft for approval. Branch `platform-feedback`.

## 1. Intent

Members use the platform for events, the map, outlays, the manual and the task board, but there is
no way to tell the people who build it what is broken, confusing or missing, other than finding them
in person or in a chat. The aim is to let members give feedback **on the app, inside the app**:
ideally by pointing at the thing they mean and leaving a note right there, with an optional
screenshot, and to give the platform contributors one place to work through it.

This is feedback about the platform only. Things to get or do for the land go on the existing
Wishlist and task board, which are not part of this feature.

## 2. Goals, non-goals, anti-goals

Goals
- A Feedback button on every page, for every signed-in member, that opens a short form.
- Three kinds of feedback: something's wrong, an idea for a feature, other.
- "Point at something": click an element on the page and leave a note pinned to it.
- An optional screenshot of the page that the member can highlight and black out before sending.
- A feedback board at `/feedback` for the people who handle it, where they reply, move items
  through statuses, label, link a PR by hand and merge duplicates.
- Members see what happened to their feedback: their own pins with status on the page, a
  "My feedback" list, and an email when the status changes or the team replies.

Non-goals (not in this version)
- Shared pins: other members never see someone else's notes (see 4.3). May come later.
- AI of any kind (summaries, labels, duplicate detection). It would send member text to an outside
  service; a separate decision if ever.
- Session replay, console or network log capture.
- Voting on ideas.
- A public roadmap or changelog.

Anti-goals (a failure even if it technically works)
- **Anything from the platform reaching GitHub.** No issues, comments, PR text, attachments or
  automation are created from feedback. The repo is public. Contributors may paste a PR link *into*
  a feedback item; data only ever flows into the platform.
- A screenshot or stored note containing bank details, receipts, login codes or member contact
  details.
- Feedback leaving the platform's own database and image storage in any other way (no third-party
  widgets, analytics or hosted services).
- A member losing a note because the page changed: a pin that can't be placed is shown elsewhere,
  never dropped.
- The Feedback button getting in the way of normal use, especially on phones and over the map.

## 3. Decided by the product owner, and my calls

Decided:
- Feedback is about the app only. Nothing in this feature is called "wishlist" or "wish".
- The Wishlist page stays as it is but says plainly that it is for the land (one line of copy).
- Feature ideas are a kind of feedback.
- The board is its own page, `/feedback`, separate from `/tasks`, visible only to people who can see
  Boxes: paid members with the `admin` or `platform-contributor` role (`PLATFORM_CONTRIBUTOR_ROLES`).
- Pins are private: only the reporter and board users see a note.
- Contributors work from the board; nothing goes to GitHub (anti-goal above).
- Build it ourselves (approach A below), no outside dependency for the widget.
- Pages that need a staff role are text only: no screenshots or pins there (4.5).

My calls (the product owner can override):
- **Who can send:** every signed-in member, paid or not, on every page that uses `AppShell`. Unpaid
  members see fewer pages but are often the ones who find things confusing.
- **Statuses:** `new` → `planned` → `doing` → `done`, plus `wont_do` (with a short reason shown to
  the reporter). The board's kanban shows New, Planned, Doing, Done; Won't do is a collapsed list
  like the task board's deleted list.
- **Names:** the reporter's name is shown to board users. The form says so ("The people who look
  after the app will see your name"). There is no anonymous option and no public-member consent
  step, because feedback is never shown to other members.
- **Emails** go to the reporter (and to reporters of merged duplicates) on a status change or a
  reply from a board user, using `sendNoticeEmail`. No email to board users on new feedback in this
  version; the nav shows a count of New items instead.
- **No AI**, as above.

## 4. How it works

### 4.1 The Feedback button and form

A small "Feedback" button in the app shell: in the desktop nav bar next to the profile menu, and on
phones under the More tab and as an item in the profile menu (not a floating button over content,
which would sit on top of the map and the event Sign up bar). Keyboard shortcut `f` opens it when no
input has focus.

```
┌ Feedback on the app ──────────────────┐
│ ( ) Something's wrong                 │
│ ( ) Idea for a feature                │
│ ( ) Other                             │
│ ┌───────────────────────────────────┐ │
│ │ What happened, or what would help?│ │
│ └───────────────────────────────────┘ │
│ [📍 Point at something]  [📷 Screenshot]│
│ The people who look after the app     │
│ will see your name.          [Send]   │
└───────────────────────────────────────┘
```

- Kind and text are required (text 1–5000 characters).
- Sent automatically with every item: page path (without query string), page title, viewport size,
  device pixel ratio, user agent, app version (git SHA of the running build), time.
- After sending: "Thanks, you can follow it under My feedback" with a link.

### 4.2 Point at something (pin mode)

- "Point at something" closes the form and enters pin mode: a thin banner "Click the thing you mean
  · Esc to cancel", elements outline on hover, a click picks one. On touch, a tap picks and the
  banner offers "Use this" / "Try again" before continuing, because taps are imprecise.
- Picking returns to the form with "Pointing at: <short description of the element>" and a remove
  link. One pin per feedback item.
- What is stored per pin (the anchor, following SitePing's documented approach):
  - `data-feedback-anchor` value of the nearest ancestor that has one (we add these to key regions:
    nav, page header, cards, forms, map, dialogs);
  - a CSS selector (via `@medv/finder`), skipping generated class names;
  - an XPath;
  - a text quote: the element's own trimmed text (≤ 200 chars) plus ~32 characters before and after
    from its parent;
  - a light fingerprint: tag, role, aria-label, position among siblings;
  - the click position as a percentage of the element's box;
  - page path, viewport size and app version.
- **On the map**, a pin stores the map coordinate (and `map_feature` id if a feature was clicked)
  instead of only DOM data, because the map's DOM moves with every pan and zoom.
- **Re-finding a pin:** try each signal, score candidates (anchor key and selector strongest, text
  quote verified, element must be visible). A confident match shows the pin; a weak match shows it
  as "approximate"; no match puts the note in a "Couldn't find its place" list instead. The note
  itself is always kept.
- Elements and regions marked `data-feedback-private` can't be picked (pin mode skips them).

### 4.3 Who sees pins

- A member sees **their own** open pins (not done or won't do) on the page they were left on: a
  small numbered dot at the anchor; clicking it shows the note, status and replies. A "Hide my
  notes" toggle in the profile menu turns the dots off.
- Board users see **all** open pins on a page when they switch on "Show feedback on this page" from
  the board or the profile menu, to see a report in context.
- Other members never see someone else's pins or feedback.

### 4.4 Screenshot

- "Screenshot" captures the current page client-side with `@zumer/snapdom` (handles Tailwind v4
  `oklch()` colours; the old `html2canvas` does not). Map tiles come out if they allow CORS (OSM and
  the drone tiles do); capture waits for tiles to load. If capture fails, the form says so and the
  member can still send.
- Every element marked `data-feedback-private` is replaced by a grey block **before** the image is
  made, so private data never exists in the screenshot, not even in the browser's memory of it.
  All `input`, `textarea` and `select` values are blanked the same way.
- The member then sees the screenshot with two tools: Highlight (yellow rectangle) and Black out
  (solid black rectangle), plus Undo and Remove screenshot. Plain SVG over the image; the final
  image is flattened on a canvas in the browser so blacked-out pixels are gone before upload.
- Stored as one PNG/WebP (max ~2 MB after downscaling to the viewport size) via the existing
  `ImageStorage` under a new `feedback` key prefix, served only to the reporter and board users
  (not through the general members `/images` route).
- If a pin was set, the pinned element is marked on the screenshot.

### 4.5 Private areas

`data-feedback-private` is added to: bank account details and IBAN fields, outlay receipts and
receipt previews, payment files, login and passkey pages, member contact details (email, phone,
address) on member and profile pages, and the box pages' secrets/tokens if any are shown. Screenshots
black them out, pin mode skips them, and the stored text quote never includes their text. A test
lists these pages and fails if a known private field loses the attribute.

**Staff-only pages are text only** (decided by the product owner). On pages that need a role beyond
paid membership (e.g. `/expenses/review`, `/expenses/payments`, `/budget`, `/fortnox`,
`/project-groups`, `/members`, `/roles`, `/areas`), the Screenshot and Point at something buttons are
disabled with a short note ("Screenshots and pins are off on staff pages; describe it in words"),
and no pins are shown there. The page path is still recorded. The list lives in one place next to
the route guards, and a test checks that every role-gated route is on it.

### 4.6 The board (`/feedback`)

- Access: `requirePaidMember` and `PLATFORM_CONTRIBUTOR_ROLES`; the nav link appears next to Boxes
  with a count of New items.
- Kanban (New, Planned, Doing, Done) and List views, filter by kind, label, page, "has screenshot",
  reporter. Drag between columns changes status. Won't do is a collapsed list with Restore.
- Card panel: kind, text, reporter, page link ("Open page" opens it with the pin shown), screenshot,
  device info, app version, status, labels, comments, linked PRs (pasted URLs, shown as links), and
  an activity log.
- **Reply** in the card's comment thread: comments by board users are visible to the reporter;
  a "Team only" checkbox keeps a comment internal. Replies carry the board user's name, so writing
  on the board uses the same public-member consent step as the task board (`requireBoardWriter` /
  `requirePublicMember`). *(My call, consistent with the task board.)*
- **Merge duplicates:** "Merge into…" picks another item; the merged item closes with a link to the
  kept one (for board users), and its screenshot and pin stay viewable on the kept item. Its reporter
  becomes a follower of the kept one. *My call, for privacy:* a follower never sees the kept item's
  text, reporter, screenshot or pin. In My feedback their own item shows "Merged with a similar
  report" and from then on mirrors the kept item's status. Replies board users write on the kept item
  go to all followers (the reply box says "Visible to N members who reported this"); team-only
  comments stay internal.
- **Needs reply:** when a reporter comments on their item, it is flagged "Needs reply" until a board
  user replies or clears the flag. The nav count is New + Needs reply. *(My call.)*
- Labels are feedback-only (not shared with the task board's labels).

### 4.7 My feedback

`/feedback/mine` (linked from the profile menu and after sending) lists the member's own items:
kind, first line, page, status, date, and the replies visible to them. The member can add a comment
to their own item (e.g. answering a question) and withdraw an item while it is New.

### 4.8 Data

New tables (names indicative):
- `feedback`: id, reporter user id, kind, text, status, won't-do reason, page path, page title,
  viewport w/h, dpr, user agent, app version, anchor (jsonb, nullable), map lon/lat and feature id
  (nullable), screenshot storage key (nullable), merged-into id (nullable), timestamps, rank (for
  kanban order).
- `feedback_comment`: id, feedback id, author id, body, team-only flag, created at.
- `feedback_follower`: feedback id, user id (reporter is a follower; merges add followers).
- `feedback_label`, `feedback_label_assignment`, `feedback_activity`, `feedback_link` (PR URLs).
- Migration in `drizzle/` like the others.

Retention and member rights: screenshots are deleted 180 days after an item is done, won't do or
merged (the text stays), by a cron route like the existing ones in `src/app/api/cron/`. A member's
feedback, comments and screenshots are deleted with their account (foreign keys cascade; screenshot
files removed). If a deleted item was a merge target, the items merged into it are un-merged and get
the kept item's last status. *(My call.)* There is no member data export feature today; building one
is out of scope.

## 5. Approaches considered

- **A. Our own feature (chosen).** Our tables, our board, small focused libraries (`@zumer/snapdom`,
  `@medv/finder`), our own SVG markup, anchoring modelled on SitePing's documented algorithm. Most
  work up front; fits the login, roles, privacy rules and "nothing leaves the platform" by
  construction.
- **B. Install SitePing and adapt it.** Fastest to a demo, but v0.x with mostly one maintainer, its
  own tables, inbox and styling, hidden in production unless forced, and GitHub-sync features we'd
  have to keep off. Rejected: too much patching inside someone else's code, and the GitHub sync sits
  too close to an anti-goal.
- **C. A hosted service (Marker.io, Userback, …).** Rejected: member text and screenshots leave the
  platform, most don't state EU hosting, $500–1,800 a year.

Background research (outside the repo): "In app feedback and annotation" report.

## 6. Left to the builder

- Whether the `/feedback` board reuses the task board components by generalising them (the kanban
  currently calls `moveTaskAction` and uses `TaskStatus` directly) or copies the parts it needs.
  Prefer generalising only where it stays simple; the task board must not change behaviour.
- Exact scoring weights and thresholds for re-finding pins.
- Where exactly `data-feedback-anchor` attributes go, beyond the regions listed.
- How the app version (git SHA) reaches the client (build-time env is fine).
- The order of work. A sensible split: (1) form, screenshot with masking, board, My feedback,
  emails; (2) pin mode, anchoring, showing pins. Part 1 is useful on its own.

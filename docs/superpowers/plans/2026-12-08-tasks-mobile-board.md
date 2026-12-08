# Tasks board on phones — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Tasks page work like Trello's mobile board: controls folded away, swipe between lists, hold a card to move it, including to the next list via the screen edge.

**Architecture:** The page header gets a New button (new-task form hidden until opened) and the filter form becomes an always-visible search row plus a collapsible panel (view switcher, filters, Show deleted). The kanban keeps dnd-kit and `computeDrop`; on phones the lists sit in a horizontal scroll-snap container, the whole card is the drag handle, a `DragOverlay` follows the finger, and a small tested "edge pager" slides the board one list over when a held card dwells at the edge.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind, dnd-kit (`@dnd-kit/core` 6, `@dnd-kit/sortable` 10), vitest, Playwright (`tools/screenshots`, outside the repo) for touch checks.

**Spec:** `docs/superpowers/specs/2026-12-08-tasks-mobile-board-design.md`

## Global Constraints

- No new dependencies. Keep dnd-kit; Atlassian Pragmatic DnD is only the fallback if this fails on a real iPhone.
- No change to `moveTaskAction`, `computeDrop`, ranking, statuses, the List view or the Map tab (other than where the switcher lives).
- Phone = below Tailwind `md`; desktop = `md` and up (lists side by side as now).
- Values from the spec: list width on phones ~85%; touch pickup hold **250 ms**, tolerance **5 px**; edge zone **40 px**; edge dwell **400 ms**, repeating while held; mouse drag starts after **6 px**.
- Copy: header button **New**; toggle **Filters**, with count **Filters (n)** when n > 0; checkbox **Show deleted**; the ⠿ grip is removed.
- Show deleted maps to the existing `?deleted=10` parameter; the Deleted tasks section itself is unchanged.
- Local browser checks follow `AGENTS.md` (run-dev.sh with `PLATFORM=<worktree>`, one dev server, fresh PGlite folder).

## Review Focus

1. **iOS long-press on the card's title link** shows the link preview / callout or selects text instead of picking the card up. Expect: pickup. (Task 4 test: computed `-webkit-touch-callout: none` and `user-select: none` on the card and its link.)
2. **A quick sideways swipe that starts on a card** starts a drag. Expect: the board scrolls to the next list and nothing is moved. (Task 5 e2e.)
3. **Lifting the finger after a drag** opens the card. Expect: no `card=` in the URL after a drop. (Task 5 e2e.)
4. **After a drop the board jumps back to Backlog** (re-render resets scroll, or snapping returns while scrolled between lists). Expect: the list the card landed in stays in view and its name is highlighted. (Task 5 e2e.)
5. **Mouse dragging on desktop stops working** once the pointer sensor is replaced by mouse + touch sensors. Expect: dragging a card with the mouse between side-by-side lists still moves it. (Task 5 e2e, desktop viewport.)

---

### Task 1: Header, New button, collapsible filters with Show deleted

**Files:**
- Modify: `src/lib/tasks/board-view-model.ts` (add `activeFilterCount`)
- Test: `src/lib/tasks/board-view-model.test.ts`
- Create: `src/components/tasks/new-task-button.tsx` (client)
- Modify: `src/components/tasks/filter-bar.tsx` (search row + collapsible panel; becomes a client component)
- Modify: `src/components/tasks/view-switcher.tsx` only if it needs to accept a class for living in the panel
- Modify: `src/app/tasks/page.tsx` (header, pass `showDeleted`, remove the Deleted tasks button)

**Interfaces:**
- Produces: `activeFilterCount(filters: BoardFilters, showDeleted: boolean): number`, which counts assignee (mine or unassigned = 1), place, label, due, list view (`view !== 'kanban'` = 1), and showDeleted. It doesn't count `q` (search is always visible) or `showAllDone`.
- Produces: `<NewTaskButton back: string />`, which renders the **New** button and, when open, today's create form (`createTaskAction`, hidden `back`, description, Assign to me, Add task). Description autofocuses on open; after a successful add the form closes on the redirect.
- Produces: `<FilterBar filters places labels showDeleted: boolean />`. One GET form to `/tasks`. Always visible: search input + **Filters** toggle (label `Filters` or `Filters (n)`). The panel, closed by default, holds `ViewSwitcher`, Assignee, Place, Label, Due, a `Show deleted` checkbox (`name="deleted" value="10"`, checked when `showDeleted`), and Filter / Clear.

- [ ] **Step 1: Write the failing test** in `board-view-model.test.ts`:

```ts
describe('activeFilterCount', () => {
  const base = { view: 'kanban', group: 'status' } as const;
  it('is 0 for the plain board, ignoring search and show-all-done', () => {
    expect(activeFilterCount({ ...base, q: 'barn', showAllDone: true }, false)).toBe(0);
  });
  it('counts each active filter once', () => {
    expect(activeFilterCount({ ...base, mine: true, place: 'The Barn', label: 'l1', due: 'week' }, false)).toBe(4);
    expect(activeFilterCount({ ...base, unassigned: true }, false)).toBe(1);
    expect(activeFilterCount({ ...base, view: 'list' }, true)).toBe(2);
  });
});
```

- [ ] **Step 2: Run it and check it fails.** `npx vitest run src/lib/tasks/board-view-model.test.ts`. Expected: FAIL, `activeFilterCount` is not exported.
- [ ] **Step 3: Implement `activeFilterCount`** in `board-view-model.ts`.
- [ ] **Step 4: Run it and check it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Build the header and panels.**
  - `page.tsx`: header row is `Tasks` + `<NewTaskButton back={closeHref} />`. The old create form and the Deleted tasks button go. `showDeleted = deletedCount > 0` is passed to `FilterBar`. The Deleted tasks section and its Hide / Show 10 more stay as they are.
  - `FilterBar`: the panel opens with local state. Opening and closing must not submit the form. Clear keeps today's target.
- [ ] **Step 6: Run type check, lint and tests.**
  - `npx tsc --noEmit -p .` → no new errors (ignore the `LayoutProps` typegen one if `.next` is missing).
  - `npm run lint` → 0 errors.
  - `npx vitest run src/lib/tasks src/app/tasks` → pass.
- [ ] **Step 7: Commit.** `git commit -m "feat(tasks): New button, search row and collapsible filters with Show deleted"`

### Task 2: Edge pager (pure logic)

**Files:**
- Create: `src/lib/tasks/edge-pager.ts`
- Test: `src/lib/tasks/edge-pager.test.ts`

**Interfaces:**
- Produces: `edgeDirection(x: number, width: number, edgePx = 40): -1 | 0 | 1`. Returns -1 within `edgePx` of the left edge, 1 within it of the right edge, else 0.
- Produces: `createEdgePager(opts: { page: (dir: -1 | 1) => void; dwellMs?: number /* 400 */; edgePx?: number /* 40 */ }): { update(x: number, width: number): void; stop(): void }`. While `update` keeps reporting the same edge, `page(dir)` fires after `dwellMs` and again every `dwellMs` after that. Leaving the edge, switching edges, or `stop()` cancels the timer.

- [ ] **Step 1: Write the failing tests** (vitest fake timers):

```ts
it('edgeDirection', () => {
  expect(edgeDirection(10, 390)).toBe(-1);
  expect(edgeDirection(380, 390)).toBe(1);
  expect(edgeDirection(195, 390)).toBe(0);
  expect(edgeDirection(40, 390)).toBe(0); // the edge zone is strictly inside 40 px
});
it('pages after 400 ms at an edge and repeats while held', () => {
  vi.useFakeTimers(); const page = vi.fn(); const p = createEdgePager({ page });
  p.update(385, 390); vi.advanceTimersByTime(399); expect(page).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1); expect(page).toHaveBeenLastCalledWith(1);
  p.update(386, 390); vi.advanceTimersByTime(400); expect(page).toHaveBeenCalledTimes(2);
});
it('leaving the edge, switching edges or stop() cancels', () => {
  vi.useFakeTimers(); const page = vi.fn(); const p = createEdgePager({ page });
  p.update(385, 390); vi.advanceTimersByTime(300); p.update(200, 390); vi.advanceTimersByTime(500);
  p.update(5, 390); vi.advanceTimersByTime(300); p.update(385, 390); vi.advanceTimersByTime(300);
  p.stop(); vi.advanceTimersByTime(1000);
  expect(page).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run src/lib/tasks/edge-pager.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `edgeDirection` and `createEdgePager` in `edge-pager.ts`. Use `setTimeout`/`setInterval` and keep no DOM access, so it stays testable.
- [ ] **Step 4: Run the tests and check they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat(tasks): edge pager for moving cards between lists"`

### Task 3: Phone layout: horizontal lists, swipe, list-name row

**Files:**
- Modify: `src/components/tasks/kanban-view.tsx`
- Create: `src/lib/tasks/list-index.ts`
- Test: `src/lib/tasks/list-index.test.ts`

**Interfaces:**
- Produces: `listIndexAt(scrollLeft: number, listWidth: number, gap: number, count: number): number`. This is the list mostly in view, clamped to `0..count-1`.
- Produces (inside `kanban-view.tsx`, used by Task 4):
  - a `boardRef` on the horizontal scroller;
  - `scrollToList(i: number, smooth = true)`;
  - an `activeList` state;
  - a `snap` state (boolean) that toggles `snap-x snap-mandatory` vs `snap-none` on the scroller.

- [ ] **Step 1: Write the failing test.** `listIndexAt`, with the phone list at 85% of 390 = 331.5 and gap 12:

```ts
expect(listIndexAt(0, 331.5, 12, 3)).toBe(0);
expect(listIndexAt(343.5, 331.5, 12, 3)).toBe(1);
expect(listIndexAt(500, 331.5, 12, 3)).toBe(1);
expect(listIndexAt(560, 331.5, 12, 3)).toBe(2);
expect(listIndexAt(5000, 331.5, 12, 3)).toBe(2);
```

- [ ] **Step 2: Run the test and check it fails.** `npx vitest run src/lib/tasks/list-index.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `listIndexAt`.**
- [ ] **Step 4: Run the test and check it passes.** Same command. Expected: PASS.
- [ ] **Step 5: Build the layout** in `kanban-view.tsx`.
  - **Below `md`:** the columns wrapper is a horizontal scroller (`overflow-x-auto`, scroll snapping when `snap` is true, `snap-start` per list, list width `w-[85%] shrink-0`). Each list scrolls vertically inside a height that fits above the bottom tab bar, e.g. `max-h-[calc(100svh-<header+tabbar>)]`; pick the offset so the last card clears the tab bar.
  - **From `md` up:** the lists stay side by side as now, with no snapping.
  - **List-name row** above the board (phone only): a button per list, `Backlog 17`. The `activeList` one is highlighted, and tapping one calls `scrollToList(i)`. `activeList` updates from scroll events via `listIndexAt`.
- [ ] **Step 6: Run type check, lint and tests.** Same as Task 1, step 6.
- [ ] **Step 7: Commit.** `git commit -m "feat(tasks): swipe between lists on phones"`

### Task 4: Hold-to-move: whole-card handle, overlay, edge paging

**Files:**
- Modify: `src/components/tasks/kanban-view.tsx`
- Modify: `src/components/tasks/kanban-card.tsx` (styles only)

**Interfaces:**
- Consumes: `createEdgePager` (Task 2); `boardRef`, `scrollToList`, `snap`, `activeList` (Task 3); unchanged `computeDrop`, `moveTaskAction`, `applyMove`.

- [ ] **Step 1: Sensors.** Replace `PointerSensor` with:
  - `MouseSensor` (`distance: 6`);
  - `TouchSensor` (`delay: 250, tolerance: 5`);
  - the existing `KeyboardSensor`.

  `PointerSensor` also handles touch with a distance constraint, which turns swipes into drags.
- [ ] **Step 2: Whole card is the handle.**
  - Spread `attributes` and `listeners` on the sortable `li` and remove the ⠿ button.
  - Card styles: `touch-action: manipulation`, `select-none`, `[-webkit-touch-callout:none]`, on both the card and its `Link` (Review Focus 1).
  - Keep the `justDragged` click guard (Review Focus 3).
- [ ] **Step 3: Overlay.**
  - Track `activeId` from `onDragStart`.
  - Render `<DragOverlay>` with the `KanbanCard` for it, slightly rotated (`rotate-2`) with a shadow.
  - The source card stays as a faded placeholder (`opacity: 0.4`).
- [ ] **Step 4: Edge paging and snapping.**
  - **`onDragStart`:** set `snap` false and create the pager with `page: (d) => scrollToList(clamp(activeList + d))`.
  - **`onDragMove`:** call `pager.update(pointerX, window.innerWidth)`, where `pointerX` is the overlay's centre: `activatorEvent` coordinates + `delta.x`.
  - **`onDragEnd` / `onDragCancel`:** call `pager.stop()`. Then go to the list the card was dropped in (or the current one on cancel) with `scrollToList(target, false)`, and set `snap` true after it.
  - **Auto-scroll:** pass `autoScroll={{ threshold: { x: 0, y: 0.15 } }}` to `DndContext`. dnd-kit then auto-scrolls lists vertically only; sideways movement is the pager's job.
  - **Desktop:** pager updates are harmless there (`scrollToList` is a no-op when the board doesn't overflow).
- [ ] **Step 5: Keep the board in view after a drop** (Review Focus 4). `activeList` and the scroll position must survive the `useOptimistic` re-render and the server refresh, so don't key the scroller on `cards`.
- [ ] **Step 6: Run type check, lint and tests.** Same as Task 1, step 6. Also `npx vitest run src/lib/tasks` → pass.
- [ ] **Step 7: Commit.** `git commit -m "feat(tasks): hold a card to move it, edge-page between lists"`

### Task 5: Browser checks (phone touch + desktop mouse), then PR

**Files (outside the repo, `tools/screenshots/`):**
- Create: `seed-tasks.mts`: 12 backlog, 3 doing, 2 done tasks (one with a place and a label), plus 1 deleted task. Add it to `run-dev.sh` after `seed-expenses.mts`.
- Create: `e2e-tasks-board.mjs`: usage `DEV_LOG=<log> node e2e-tasks-board.mjs <out dir>`. Log in as an active public member, using the same login code as `e2e-passkeys.mjs`.

**Phone run:** 390×844, `isMobile`, `hasTouch`, iPhone user agent. Drive touches with CDP `Input.dispatchTouchEvent` (start, moves, end, with real pauses) so the hold-delay sensor sees genuine touches. Check each of these, with a PASS/FAIL line each:

- [ ] **Step 1: Header and filters.**
  - Only Tasks, New, the search row and the board are visible above the cards.
  - New opens the form; adding a task puts it in Backlog.
  - Filters opens the panel. Picking a Place and filtering shows `Filters (1)`.
  - Show deleted shows the Deleted tasks section with the seeded task.
- [ ] **Step 2: Swipe.**
  - A quick horizontal swipe (no hold) starting on a card lands on Doing, the name row highlights Doing, and no move is saved. Check by reloading: counts unchanged (Review Focus 2).
  - Tapping `Done` in the name row shows Done.
- [ ] **Step 3: Hold and move across lists.**
  - Hold a Backlog card 300 ms, then move it to x = 380 and wait 500 ms: the board pages to Doing.
  - Move to the middle and release: the card is in Doing after reload.
  - The URL has no `card=` (Review Focus 3) and Doing is still in view (Review Focus 4).
- [ ] **Step 4: Within a list and tapping.**
  - Hold and drag a card down two places: the order is saved after reload.
  - Tapping a card opens it.
- [ ] **Step 5: Styles.** The card and its link have computed `webkitTouchCallout === 'none'` and `userSelect === 'none'` (Review Focus 1).
- [ ] **Step 6: Desktop run.** At 1280×900 with the mouse, drag a card from Backlog to Done: it's saved after reload (Review Focus 5). Take screenshots of both runs.
- [ ] **Step 7: Full CI locally.**
  - `npm run db:check` → OK.
  - `npm run lint` → 0 errors.
  - `npm test` → all pass.
  - `npm run build` → succeeds.
- [ ] **Step 8: Push and open the PR.** Say in the PR that the drag was checked with emulated touch only. Ask the user to try it on their iPhone home-screen app before merging; if the drag doesn't feel right there, the fallback per the spec is Atlassian Pragmatic DnD.

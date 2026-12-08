# Tasks board on phones — design

Date: 2026-12-08. Status: draft for approval.

## Why

On a phone the Tasks page opens with a wall of controls (new-task form, view switcher, four
filter dropdowns) before the first card, and the three lists are stacked vertically, so a card
can't be moved sideways: dragging by the ⠿ grip on an iPhone home-screen app only moves it up
and down. Members use this on their phones; it should work the way Trello's mobile board does.

## Goals

- The board is the first thing you see on a phone; the controls are one tap away.
- Swipe left and right between Backlog, Doing and Done, one list at a time, like Trello.
- Hold a card to pick it up and move it within a list or to another list, as smoothly as Trello.

## Non-goals

- No new statuses or lists. "Deleted" is not a list.
- No change to the List view or the Map tab, beyond where their switcher lives.
- No change to how moves are saved (`moveTaskAction`, `computeDrop`, ranking).

## Anti-goals

- A drag that fights the page scroll (swiping between lists starts a drag, or a drag scrolls
  the page instead of moving the card).
- Accidentally opening a card at the end of a drag, or picking one up while just scrolling.

## Decided with the user

- **Header:** "Deleted tasks" button is replaced by a **New** button that opens the new-task
  form (description, Assign to me, Add task), hidden otherwise.
- **Search stays visible** at all times.
- **Filters collapse** behind a toggle next to search. The panel holds: Kanban / List / Map,
  Assignee, Place, Label, Due, and a new **Show deleted** option.
- **Show deleted** is a filter option, not a list. On, it shows today's Deleted tasks section
  (with Restore and "Show 10 more"); off, it's hidden.
- **Phone board like Trello:** one list across most of the width with the next one peeking;
  swipe snaps between lists; a row of list names (with counts) above, tap to jump.
- **Hold a card to move it**; dragging it to the screen edge pages to the neighbouring list.
- **Approach:** keep dnd-kit and add our own edge paging (below). If it doesn't feel right on a
  real iPhone, the fallback is Atlassian's Pragmatic drag and drop.

## Approaches considered

1. **dnd-kit (already used) + own edge paging.** *Chosen.* Keeps `computeDrop`, the
   optimistic move and their tests; full control over timing and feel.
2. **Atlassian Pragmatic drag and drop.** Built on the browser's native drag, which is weakest on
   iOS Safari and home-screen apps; more rewrite. Kept as the fallback.
3. **Hand-written touch dragging.** Rebuilds what dnd-kit already does, including keyboard moves
   and screen-reader announcements.

## Behaviour

- **Phone (below `md`):** lists in a horizontal scroll container with CSS scroll snapping, each
  list ~85% of the width. Each list scrolls vertically on its own. The list-name row
  highlights the list in view.
- **Desktop (`md` and up):** lists side by side as now; same New button and Filters toggle.
- **Picking up:** touch: hold ~250 ms without moving more than a few px (moving earlier is a
  normal swipe/scroll). Mouse: drag the card a few px. Keyboard: focus the card, Space, arrows
  (as now). The whole card is the handle; the ⠿ grip goes. A tap opens the card as now.
- **While held:** the card lifts into an overlay that follows the finger (slightly tilted, like
  Trello); a gap shows where it will land. Scroll snapping is switched off for the drag.
- **Edge paging:** holding the card within ~40 px of the left/right edge for ~400 ms slides the
  board one list over; keep holding to continue. Near the top/bottom of a list, the list
  auto-scrolls vertically.
- **Drop:** saved as today (optimistic, reverts on error). Snapping comes back after the drop and
  the board settles on the list the card landed in. A drop never opens the card.

## Filters panel details (my calls, correct me)

- Closed by default. When any filter is active the toggle shows a count, e.g. "Filters (2)",
  so a filtered board is never mistaken for the whole board.
- Show deleted is a checkbox in the same GET form; it maps to the existing `?deleted=10`.
- The "You'll be asked to show your name…" note stays, under the header.

## Left to the builder

- Exact timings and edge width, tuned on a real phone; haptic tick on pickup where supported
  (Android; iOS Safari has no vibration API).
- How to test the touch drag (unit tests for the paging logic; a Playwright run with touch
  emulation for the flow; a manual check on an iPhone home-screen app before merging).

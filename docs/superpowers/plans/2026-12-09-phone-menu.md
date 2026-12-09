# Phone tab bar and menu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phone tabs Events · Tasks · Manual · Map · ☰ (unpaid: Manual · ☰), a Menu page with Home on top and Wishlist/Budget under You, and desktop feedback moved into the avatar menu.

**Architecture:** Tab and menu contents become pure functions (`phoneTabs`, `menuGroups`) with unit tests; the components only render them. `NavItem` gains `menu?: true` for the narrow ☰ tab.

**Tech Stack:** Next.js 16, React 19, Tailwind 4, Base UI dropdown, lucide-react, Vitest, Playwright e2e (tools/screenshots).

**Spec:** `docs/superpowers/specs/2026-12-09-phone-menu-design.md`

## Global Constraints
- `/more` keeps its URL (`src/lib/feedback/client/draft.ts` depends on it).
- Page visibility per person unchanged (same paid/role checks as today).
- Five tabs fit a 390 px wide phone without horizontal overflow.
- ☰ accessible name: `Menu`. Home row: label `Home`, hint `Start page`, href `/`.
- Desktop menu item text: `Send feedback`, first item after the name/roles block.

## Review Focus
1. Unpaid member: tabs exactly Manual + ☰; menu has no Wishlist/Budget/Outlays (test in Task 1).
2. Treasurer: Budget appears once (under Money), not under You (test in Task 1).
3. On `/` (no tab now) ☰ is the lit tab (Task 2 e2e).
4. The feedback dialog opens from the avatar menu item and `f` still works (Task 2 e2e).
5. Phone width 390: no overflow, labels readable (Task 2 e2e).

---

### Task 1: Tab and menu contents as tested functions

**Files:** Modify `src/components/app-shell.tsx`, `src/components/nav-links.tsx` (type only); Create `src/components/menu-groups.ts`; Tests `src/components/app-shell.test.ts`, `src/components/menu-groups.test.ts`.

**Interfaces — Produces:**
- `NavItem` gains `menu?: true`.
- `phoneTabs(paid: boolean): NavItem[]` in app-shell.tsx — paid: `/events Events`, `/tasks Tasks`, `/wiki Manual`, `/map Map`, `{ href: '/more', label: 'Menu', menu: true }`; unpaid: `/wiki Manual` + the menu item.
- `type MenuRow = { href: string; label: string; hint: string }`, `type MenuGroup = { title: string | null; rows: MenuRow[]; app?: true }`, `menuGroups(user: SessionUser, paid: boolean, feedbackCount: number): MenuGroup[]` in menu-groups.ts — first group `{ title: null, rows: [Home] }`, then You, Run the land, Money, The app (`app: true`, where the page adds the feedback/hide-notes rows). Empty groups are kept out unless `app`.

- [ ] Step 1: tests — paid tabs/unpaid tabs exactly as above; menu for paid plain member: Home first, You = Edit profile, Outlays, Wishlist, Budget(`Under construction`); no `/wiki` or `/tasks` row anywhere; unpaid: You = Edit profile only, no Money group; treasurer: no Budget under You, Money = Budget, Project groups, Fortnox; contributor: Boxes under You and Feedback board row with `${n} to look at`.
- [ ] Step 2: run `npx vitest run src/components/app-shell.test.ts src/components/menu-groups.test.ts` → FAIL (missing exports).
- [ ] Step 3: implement; replace `PAID_TABS`/`UNPAID_TABS` with `phoneTabs(paid)`.
- [ ] Step 4: same command → PASS. Commit `feat(nav): phone tabs and menu contents as tested functions`.

### Task 2: Render it, move desktop feedback, check in a browser

**Files:** Modify `src/components/nav-links.tsx` (TabBar renders `menu` item narrow with lucide `Menu` icon, `aria-label="Menu"`), `src/app/more/page.tsx` (render `menuGroups`), `src/components/feedback/feedback-trigger.tsx` (replace `nav` variant with `menu`: a `DropdownMenuItem` "Send feedback" calling `openFeedback(null)`), `src/components/app-shell.tsx` (drop the header button; menu item first). Create outside the repo `tools/screenshots/e2e-phone-menu.mjs`.

- [ ] Step 1: e2e first — phone 390 as a paid member: tab names Events, Tasks, Manual, Map, Menu; on `/` the Menu tab has `aria-current="page"`; on `/tasks` Tasks does; no horizontal overflow; Menu page first row Home → `/`; no Manual/Tasks rows; Wishlist and Budget under You. Desktop 1280 as admin: no "Give feedback" button in the header; avatar menu → "Send feedback" opens the feedback dialog; pressing `f` opens it too.
- [ ] Step 2: run it → FAIL.
- [ ] Step 3: implement.
- [ ] Step 4: e2e passes; `npm run lint && npx tsc --noEmit && npm test && npm run build` green. Commit `feat(nav): Events/Tasks/Manual/Map tabs with a menu button; feedback in the avatar menu`.

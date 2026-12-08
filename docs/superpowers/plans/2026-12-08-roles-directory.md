# Roles directory implementation plan

> **For agentic workers:** Use `superpowers:subagent-driven-development` or `superpowers:executing-plans` to implement the tasks below. The checkboxes track progress.

**Goal:** Make Roles quick to open, let an administrator find one person or everyone with a particular role, and keep their place when changing access.

**Architecture:** Keep `/roles` as a dynamic, authorized server page with three views driven by URL parameters. A small client component owns typing and pending search feedback. Server components render bounded results, a single member’s role editor, and pending requests using the existing database and mutation services.

**Tech stack:** Next.js App Router, React, TypeScript, Drizzle, PostgreSQL, Vitest and PGlite. Use the existing UI components and local browser harness.

**Spec:** [Find people and browse role holders](../specs/2026-12-08-roles-directory-design.md)

## Global constraints

- An empty finder makes zero **directory** queries. Authentication, shell profile and pending-request reads have separate purposes.
- Use a 250 ms typing delay, at most 25 member results per page and seven existing roles. Return every explicit holder across pages. Include members regardless of paid status.
- Render role mutation controls for exactly one selected member. Retain the server checks for `admin`, `role-admin` and the two admin-only roles. Keep audit logging and the existing `/members?edit=…` workflow.
- Use the existing schema, dependencies, labels and descriptions. Reuse the mockup’s single-column flow at phone widths. Keep all test names and addresses synthetic.

## Review focus

1. Blank, whitespace-only or cleared input produces no directory read or stale list (tasks 1 and 2).
2. Names with accents, duplicate names, and literal SQL pattern characters still find the intended people (task 1).
3. A holder beyond row 25 is reachable. Removing the last holder on page two still leaves a route back to page one (tasks 1 and 3).
4. A delayed search cannot replace the role browser or the selected person after navigation (tasks 2 and 3).
5. A role manager can edit ordinary roles without access to Members. Protected switches and direct writes respect the same permissions (task 3).

## Task 1 — Bounded reads for people and role holders

**Files and interfaces**

- Create `src/lib/roles/directory.ts` and `src/lib/roles/directory.test.ts`. Export `DirectoryMember = Pick<User, 'id' | 'name' | 'nickname' | 'email'>`, `DirectoryFilter = { q: string } | { role: Role }`, and `DirectoryPage = { members: DirectoryMember[]; hasNext: boolean }`.
- Export `listRoleDirectory(db: Db, filter: DirectoryFilter, page: number): Promise<DirectoryPage>` and `getRoleDirectoryMember(db: Db, id: string): Promise<DirectoryMember | undefined>`. Detail roles come from the existing `rolesFor(db, userId)` in `src/lib/session.ts`.

- [ ] Write the failing PGlite cases using `createDb('pglite://memory')`, as in `src/lib/roles/request-service.test.ts`. Seed 26 Mappers with duplicate display names, including a member who also holds Treasurer, and a non-Mapper. Assert page lengths `[25, 1]`, `hasNext` values `[true, false]`, and 26 distinct IDs in stable order across both reads. An unassigned role returns zero. An admin with no explicit Mapper grant is absent from the Mapper list.
- [ ] Add cases for mixed-case name, nickname and email matches, a name containing `ö`, nullable nickname, literal percent, underscore and backslash, and a missing detail ID. Assert returned object keys equal the four projected fields. With an instrumented DB, assert whitespace returns an empty page without calling `select`.
- [ ] Run `npm test -- src/lib/roles/directory.test.ts` and confirm failure for the missing reads.
- [ ] Implement the two queries. Trim search and use bound literal substring matching across all three fields. Join `user_role` on the selected role only in role mode. Order by name, then email, then ID. Apply the offset for the one-based page and SQL limit 26, returning at most 25. Select detail by primary key.
- [ ] Rerun the focused test and commit the passing read layer as `feat: add bounded role directory queries`.

## Task 2 — Build the finder and preserve list context

**Files and interfaces**

- Create `src/lib/roles/directory-url.ts` and its colocated test. Export `DirectoryState = { mode: 'person' | 'role'; q: string; role?: Role; page: number; member?: string }`, `parseDirectoryState(params: URLSearchParams): DirectoryState`, and `directoryHref(state: DirectoryState): string`.
- Replace `src/app/roles/roles-table.tsx` with `src/app/roles/role-finder.tsx` (client input and mode controls). Modify `src/app/roles/page.tsx` (authorization, data selection, result links, paging, pending requests) and add `src/app/roles/loading.tsx` (lightweight loading feedback). Remove the obsolete `rolesReturnTo` helper and only its tests in `src/lib/members/filter{,.test}.ts` once its callers are gone.
- Add `src/app/roles/page.test.ts` to exercise the page’s data selection with mocked session and DB reads. Use a plain TypeScript test, await the page function directly, and use React server rendering with a synchronous shell stub for markup assertions. Consume task 1’s queries.

- [ ] Write URL tests for `/roles`, `/roles?q=Alma`, `/roles?mode=role`, and `/roles?mode=role&role=mapper&page=2&member=u26`. Round-trip encoded spaces, ampersands and IDs. Drop a stale query in role mode, validate roles using `GRANTABLE_ROLES`, and default malformed, negative or unsafe page/offset values to page 1. Errors are display-only and do not enter navigation links.
- [ ] Add route tests asserting that unauthorized navigation stops before directory reads, the landing and empty role picker call neither directory query, a search calls only the bounded list read, and a selected member skips list and pending-request reads. Run `npm test -- src/lib/roles/directory-url.test.ts src/app/roles/page.test.ts` and confirm the new cases fail before implementation.
- [ ] Implement the URL contract. Changing search or role resets to page 1. Opening a result adds `member`; the back link removes just `member`. Explicit list navigation uses links. Search typing replaces the current list URL so Back does not step through every letter.
- [ ] Replace the grid with **Find a person** and **Browse by role**. Give typing local state, debounce route updates by 250 ms and cancel scheduled updates on clear, mode switch, navigation or unmount. Keep the latest text during transitions. Expose pending status while resolving a new query and avoid showing old rows as current. Preserve native keyboard operation and a visible focus indication.
- [ ] Guard the route with `requireRoleAdmin()` before reading data. On list views render name and email with one link per person, explicit empty states after a completed search or role selection, and Previous/Next links. Keep Previous available on an empty page greater than 1. Disable automatic prefetch on member and pagination links so viewing 25 matches does not preload 25 editors. Connect the selected branch to a single-member read and a context-preserving back link; task 3 completes its controls.
- [ ] Render pending requests below the finder, with wrapping requester identity, role, requested date, and existing Approve/Deny forms. Keep the existing request action and its return to the landing view. Use a lightweight loading view for entry navigation.
- [ ] Run the two focused suites and `npm test -- src/lib/members/filter.test.ts`. Check rapid typing followed by clear or a mode switch in the browser. Confirm the last intended state wins and focus stays usable. Commit as `feat: replace the roles grid with member search and role browsing`.

## Task 3 — Edit one member and verify the full journey

**Files and interfaces**

- Modify `src/app/roles/page.tsx` and its test; reuse `src/app/roles/actions.ts#setUserRoleAction` with the full detail URL in `returnTo`. Show a missing-member message with the same back link when the ID is unknown.
- Extract role hints from `src/app/members/member-page.tsx` into `src/lib/roles/labels.ts`. Extract the existing switch row into `src/components/role-switch-row.tsx`, with props `{ role: Role; held: boolean; locked: boolean; formId: string }`. The two pages own their forms and return URLs, so the existing Members profile form keeps valid markup and its Save behavior.

- [ ] Extend the page suite for a member with and without roles, an unknown ID, and a `role-admin` actor. Assert seven named switches for a selected member, held states from `rolesFor`, and locked Superadmin/Role-Manager switches for the role manager. Assert the form return path retains the selected ID, filter and page. Confirm the new tests fail.
- [ ] Connect each editable switch to the existing action with `userId`, `role`, explicit desired `grant` and `returnTo`. Preserve the existing permission checks and audit path. Display saved state on return and show known action errors beside the same person. Use the same switch presentation on the full Members profile, preserving its original return target. If the actor loses their own authorization, the existing page guard takes precedence.
- [ ] Run `npm test -- src/app/roles/page.test.ts src/lib/roles src/lib/members/filter.test.ts`. Confirm the existing unauthorized-write and decision-log tests also pass.
- [ ] On a fresh local database seed **1,272 fictional members**, at least 26 Mappers, a pending Manual editor request, and separate superadmin and role-manager accounts. Use the same dataset, browser settings, viewport and build mode on the baseline and changed revisions. Capture a Roles-link navigation and a search interaction on each. Record click-to-heading, click-to-usable-search, interaction latency and result/control counts. Keep timing comparisons separate from the user’s production screenshot.
- [ ] On desktop and at 390 px, confirm no horizontal scrolling is needed. Search by nickname, open a result, grant Mapper, return, then browse Mapper and find that person. With exactly 26 Mappers in the fixture, open the sole holder on page two, revoke Mapper and return to page two; Previous must still reach page one. Verify browser Back/Forward, refresh, explicit back links, rapid typing followed by opening a member, a missing member, pending approval/denial, and a role change from the full Members profile. Test once as a role manager without member-directory privileges.
- [ ] Inspect the initial page and navigation payload with the large fixture. Expect no directory member list in the initial response, zero member-role switches on list views, at most 25 visible results, and seven switches in detail. Run the CI checks `npm run db:check`, `npm run lint`, `npm test` and `npm run build`. Record the observed timings and structural checks in the implementation handoff. Commit the passing editor and verification changes as `feat: edit one member’s roles in context`.

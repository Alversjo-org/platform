# Coda-like Manual + Manual Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Manual (`/wiki`) look and behave like the old Coda land manual (icons, image viewer, foldable tree, sub-page cards, reading layout), then import the edited manual from the owner's Obsidian copy with Coda's icons, tree and image widths.

**Architecture:** Part 1 is presentation on top of BlockNote plus one `icon` column; pure helpers (tree folding, image collection, icon validation) carry the tests, components stay thin. Part 2 is a pipeline of pure functions under `src/lib/wiki/import/` (read vault → clean Markdown → rewrite links → Markdown→blocks → images) composed by `importManual()`, dry-run by default, run from a CLI. A private capture script in `tools/manual-import/` (outside this public repo) produces `coda-layout.json` (icons, tree, image widths) from the public Coda doc.

**Tech Stack:** Next.js 16 App Router, Drizzle + PGlite tests (vitest), BlockNote 0.57, `yet-another-react-lightbox` (new), `frimousse` (new, emoji picker), `@blocknote/server-util@^0.57` (new), sharp, playwright-core (private tools only).

**Spec:** `docs/superpowers/specs/2026-12-10-manual-familiar-design.md`

## Global Constraints

- Two PRs: Part 1 (Tasks 1–6) on branch `feat/manual-coda-look`, Part 2 (Tasks 7–12) on `feat/manual-import`, branched from Part 1 or from `main` after Part 1 merges. Work ends as green PRs; never merge (owner merges).
- This repo is **public**: no machine names, people's names, prod access paths, Coda capture output or vault content committed. Capture script and `coda-layout.json` live in the private `../tools/manual-import/`.
- Article column max width `46rem`; import maps image width fraction f to `previewWidth = Math.round(f * 730)`, omitted when f ≥ 0.95.
- Skipped vault files: `Stuff-Wish-List.md`, `Areas.md`, `Events.md`, `Calendar.md`, `Work-Weekends.md`, `00-Start-Here.md`, `Review-Dashboard.md`, everything under `land manual/`. `review_status` frontmatter is ignored.
- Redirects for links to skipped pages: Stuff Wish List → `/wishlist`, Areas → `/map`, Events and Calendar → `/events`, Work Weekends → `/tasks`.
- Import writes only with `--apply`; dry run writes nothing and uploads nothing.
- Every `Button render={<Link>}` gets `nativeButton={false}`.
- Tests: `npx vitest run <file>`; whole suite `npm test`; lint `npm run lint`; schema drift `npm run db:check`; types `npx tsc --noEmit`.

## Review Focus

1. An image whose URL appears twice on a page: the viewer must open at the clicked occurrence, not always the first — `collectImages` keeps duplicates and the click handler resolves by DOM order (Task 4 test).
2. A page with no children and no icon: no empty card row, no stray icon gap beside the title (Task 5 screenshot check).
3. Pasted text that is not one emoji (`"ab"`, `"🙂🙂"`, `"🙂 "`) into the icon field: rejected / trimmed, never stored (Task 2 test).
4. Re-running the import after it applied: zero new pages, one new revision per changed page, unchanged pages untouched (Task 11 test).
5. Coda page with a different image count than the vault page: full-width fallback for that page and listed in the report, not a crash or misaligned widths (Task 10 test).

---

## Part 1 — Manual looks like Coda

### Task 1: `icon` on pages and revisions

**Files:**
- Modify: `src/db/schema.ts` (`wikiPage`, `wikiPageRevision`)
- Create: `drizzle/0031_wiki_page_icon.sql` (generated) + meta
- Modify: `src/lib/wiki/page-service.ts`, `src/lib/wiki/revision-service.ts`
- Test: `src/lib/wiki/page-service.test.ts`, `src/lib/wiki/revision-service.test.ts`

**Interfaces:**
- Produces: `wikiPage.icon: string | null`, `wikiPageRevision.icon: string | null`; `createPage(db, { title, icon?: string | null, content, parentId?, createdByUserId })`; `updatePage(db, { pageId, title, icon?: string | null, content, expectedVersion, editedByUserId })` (omitted `icon` = keep current); `WikiPageTreeNode = { id, slug, title, icon: string | null, children }`.

- [ ] **Step 1: Failing tests.** In `page-service.test.ts`: `it('stores the icon and snapshots it in the revision')` — `createPage({ title: 'Big Barn', icon: '🛖', … })` → `page.icon === '🛖'`, its revision row `icon === '🛖'`; `updatePage` with `icon: '🐑'` → page and new revision both `'🐑'`; `updatePage` without `icon` keeps `'🐑'`; `getPageTree` node has `icon: '🐑'`. In `revision-service.test.ts`: `it('restoring a revision restores its icon')` — create with `'🛖'`, update to `'🐑'`, restore first revision → page icon `'🛖'`.
- [ ] **Step 2: Run** `npx vitest run src/lib/wiki/page-service.test.ts src/lib/wiki/revision-service.test.ts` → FAIL (no `icon`).
- [ ] **Step 3: Schema.** `icon: text('icon')` (nullable) on both tables; `npm run db:generate` (rename the file to `0031_wiki_page_icon.sql` only if drizzle-kit's journal allows; otherwise keep its name).
- [ ] **Step 4: Services.** Thread `icon` through `createPage`, `updatePage` (set only when `input.icon !== undefined`; revision snapshots the resulting `page.icon`), `restoreRevision` (passes `revision.icon`), `getPageTree`.
- [ ] **Step 5: Run** the two test files, then `npm run db:check` and `npx tsc --noEmit` → PASS / clean.
- [ ] **Step 6: Commit** `feat(manual): page icons in the schema and services`.

### Task 2: Icon picker on New/Edit page

**Files:**
- Create: `src/lib/wiki/icon.ts`, `src/lib/wiki/icon.test.ts`
- Create: `src/components/wiki/icon-picker.tsx` (client)
- Modify: `src/app/wiki/actions.ts` (`createPageAction`, `savePageAction`), `src/app/wiki/new/page.tsx`, `src/app/wiki/[slug]/edit/page.tsx`, `package.json` (`frimousse`)

**Interfaces:**
- Consumes: Task 1 `createPage`/`updatePage` `icon`.
- Produces: `normalizeIcon(raw: unknown): string | null` — trims; returns the string only if it is exactly one emoji grapheme (use `Intl.Segmenter` with granularity `grapheme` → exactly 1 segment, and `/\p{Extended_Pictographic}|\p{Regional_Indicator}/u` matches it); otherwise `null`. `<IconPicker name="icon" defaultValue={string | null} />` renders a button showing the emoji (or a neutral "Add icon" glyph), a popover/dialog with `frimousse`'s searchable picker, a "Remove icon" action, and a hidden `<input name="icon">`.

- [ ] **Step 1: Failing test** `icon.test.ts`: `normalizeIcon('🛖') === '🛖'`, `normalizeIcon(' 🐑 ') === '🐑'`, `normalizeIcon('🏳️‍🌈') === '🏳️‍🌈'` (ZWJ sequence), `normalizeIcon('🇸🇪') === '🇸🇪'`, and `null` for `''`, `'ab'`, `'🙂🙂'`, `'a🙂'`, `null`, `42`.
- [ ] **Step 2: Run** `npx vitest run src/lib/wiki/icon.test.ts` → FAIL.
- [ ] **Step 3: Implement** `normalizeIcon` in `src/lib/wiki/icon.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Wire up.** `npm i frimousse`; build `IconPicker` (use the existing `dialog.tsx` or add shadcn `popover`; if `npx shadcn add` rewrites `src/app/globals.css` font lines, revert that file). Put it left of the Title input on both forms; actions pass `icon: normalizeIcon(formData.get('icon'))` (on save, an empty field means "no icon" → `null`).
- [ ] **Step 6: Verify** `npx tsc --noEmit && npm run lint` clean.
- [ ] **Step 7: Commit** `feat(manual): emoji icon picker on new and edit page`.

### Task 3: Foldable sidebar tree, current page highlighted, phone "Pages" button

**Files:**
- Create: `src/lib/wiki/tree.ts`, `src/lib/wiki/tree.test.ts`
- Modify: `src/components/wiki/page-tree-nav.tsx` (becomes client), `src/app/wiki/layout.tsx`

**Interfaces:**
- Consumes: `WikiPageTreeNode` with `icon` (Task 1).
- Produces (`tree.ts`, pure): `findPath(tree, slug): WikiPageTreeNode[] | null` (root→node, inclusive); `defaultOpenIds(tree, currentSlug: string | null): Set<string>` = ids of the current page's ancestors **plus** every top-level node (so the root's children show); `findNode(tree, id): WikiPageTreeNode | null`. `[slug]/page.tsx`'s local `pathTo` is replaced by `findPath`.

- [ ] **Step 1: Failing tests** `tree.test.ts` on a fixture `Root > (A > A1 > A1a), B`: `findPath(t,'a1a')` → slugs `['root','a','a1','a1a']`; `findPath(t,'zzz')` → `null`; `defaultOpenIds(t,'a1a')` = ids of `{root,a,a1}`; `defaultOpenIds(t,'b')` = `{root}`; `defaultOpenIds(t,null)` = `{root}`; `findNode(t, idOf('a1'))?.slug === 'a1'`.
- [ ] **Step 2: Run** `npx vitest run src/lib/wiki/tree.test.ts` → FAIL.
- [ ] **Step 3: Implement** `tree.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Component.** `PageTreeNav` (`'use client'`): current slug from `usePathname()` (`/wiki/<slug>[/…]`, decode it); open state = `defaultOpenIds` ∪ ids saved in `localStorage['manual-tree-open']` (read after mount to avoid hydration mismatch; write on toggle); chevron button (`aria-expanded`, `aria-label="Show sub-pages of <title>"`) only on nodes with children; row shows `icon ?? '📄'` then title; current row gets `bg-muted font-medium` and `aria-current="page"`. Search, "+ New page", "Trash" unchanged. Below `md`: the aside renders a "Pages" button (shows current page icon+title) that opens the same nav in the existing `Dialog` (or a `<details>`); at `md`+ the nav shows as today.
- [ ] **Step 6: Verify** `npx tsc --noEmit && npm run lint`.
- [ ] **Step 7: Commit** `feat(manual): foldable page tree with current page, Pages button on phones`.

### Task 4: Full-screen image viewer

**Files:**
- Create: `src/lib/wiki/images.ts`, `src/lib/wiki/images.test.ts`
- Create: `src/components/wiki/image-viewer.tsx` (client)
- Modify: `src/components/wiki/block-note-view.tsx`, `package.json` (`yet-another-react-lightbox`)

**Interfaces:**
- Produces: `collectImages(content: unknown): { src: string; caption: string | null }[]` — depth-first over blocks and `children`, every `type === 'image'` block with a non-empty `props.url`, in document order, duplicates kept; `caption` = `props.caption` or `null` when empty. `<ImageViewer slides index onClose />`.

- [ ] **Step 1: Failing test** `images.test.ts`: content with a paragraph, an image `{url:'/images/wiki/a.webp', caption:'Painting'}`, a list item whose `children` holds image `b.webp` (no caption), then `a.webp` again, plus an image with `url: ''` → returns `[a/'Painting', b/null, a/'Painting']`; `collectImages(null)` → `[]`.
- [ ] **Step 2: Run** → FAIL. **Step 3:** implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Viewer.** `npm i yet-another-react-lightbox`; plugins Zoom, Download, Captions; `ImageViewer` wraps `Lightbox` with `controller={{ closeOnBackdropClick: true }}`. In `BlockNoteReadOnly`, wrap the view in a `div` with one `onClick` handler: if the target is an `img` inside an image block, `index` = position of that element among all image-block `img`s in the container (DOM order, which matches `collectImages` order), open the viewer; image `img`s get `cursor: zoom-in`. Editor (`block-note-editor.tsx`) unchanged.
- [ ] **Step 6: Verify** `npx tsc --noEmit && npm run lint`.
- [ ] **Step 7: Commit** `feat(manual): click an image to view it full screen with zoom`.

### Task 5: Sub-page cards and reading layout

**Files:**
- Create: `src/components/wiki/sub-page-cards.tsx`
- Modify: `src/app/wiki/[slug]/page.tsx`, `src/app/wiki/search/page.tsx`, `src/app/globals.css` (scoped `.manual-read` rules), `src/components/wiki/block-note-view.tsx` (adds `className="manual-read"`)

**Interfaces:**
- Consumes: `findPath`, `findNode` (Task 3), `icon` (Task 1).

- [ ] **Step 1: Page layout.** Article wrapper `mx-auto max-w-[46rem]`. Top line: breadcrumbs (each with icon) left, History/Edit/Ask-to-edit right. Then `h1` `text-4xl font-semibold` with `page.icon` before the title (no gap/element when null). Then `<SubPageCards children={findNode(tree, page.id)?.children ?? []} />`: renders nothing for `[]`; otherwise a wrapping row of bordered rounded cards (icon `?? '📄'` + title, `hover:bg-muted`, link to `/wiki/<slug>`).
- [ ] **Step 2: Read-view CSS** (scoped to `.manual-read`): links in `--primary` colour, `underline-offset-2`, thicker underline on hover; images `border-radius: 0.5rem`, `max-width: 100%`. Search results show the icon before the title. Decide on the white card behind the article from the Task 6 screenshots.
- [ ] **Step 3: Verify** `npx tsc --noEmit && npm run lint && npm test`.
- [ ] **Step 4: Commit** `feat(manual): sub-page cards and a Coda-like reading layout`.

### Task 6: Screenshot check against Coda, then PR

**Files (private, outside the repo):**
- Create: `../tools/screenshots/seed-wiki.mts` (pages Root › Infrastructure › (Toilets manual, Buildings › (Big Barn, Sheep Barn)), Admin; icons on most, none on Admin; Big Barn and Toilets with two images each, one with a caption and one with `previewWidth: 380`; copies the four vault images into `.data/images/wiki/`; ends with `process.exit(0)`)
- Modify: `../tools/screenshots/run-dev.sh` (run `seed-wiki.mts`)
- Create: `../tools/screenshots/e2e-manual.mjs` (one login; screenshots `/wiki/big-barn` at 1440×900 and 390×844; clicks the first article image and screenshots the open viewer; folds/unfolds a tree node; opens the phone "Pages" button)

- [ ] **Step 1:** Write the seed and script; `run-dev.sh <fresh db> <log>` with `PLATFORM=<this worktree>`; run `DEV_LOG=<log> node e2e-manual.mjs <out dir>`.
- [ ] **Step 2: Check** the PNGs with the Read tool next to the Coda screenshots (the Coda reference screenshots, kept privately): icon + big title, cards, narrow column, viewer open full screen, phone article starts within the first ~200px. Fix and re-shoot until it holds; record the card/no-card decision in the PR.
- [ ] **Step 3:** `npm test && npm run lint && npx tsc --noEmit && npm run db:check` all clean.
- [ ] **Step 4:** Push `feat/manual-coda-look`, open PR "Manual: look and feel of the old Coda manual" with desktop + phone screenshots described; wait for CI green. Stop the dev server (`pkill -f "tsx serve[r].ts"`).

---

## Part 2 — Import

### Task 7: Import provenance columns

**Files:** `src/db/schema.ts`, generated `drizzle/0032_*.sql`, `src/lib/wiki/page-service.ts`, `page-service.test.ts`

**Interfaces:**
- Produces: `wikiPage.importSourceFile: text unique null`, `wikiPage.importSourceUrl: text null`; `createPage` input gains optional `importSourceFile`, `importSourceUrl`; `getPageByImportSource(db, file): Promise<WikiPage | null>` (any status).

- [ ] **Step 1: Failing test** `it('finds a page by its import source file')`: create with `importSourceFile: 'Big-Barn.md'` → found; unknown file → `null`; a second create with the same file throws (unique).
- [ ] **Step 2:** Run → FAIL. **Step 3:** schema + `npm run db:generate` + service. **Step 4:** Run → PASS; `npm run db:check` clean. **Step 5: Commit** `feat(manual): import provenance columns`.

### Task 8: Coda capture (private tool)

**Files (private):** Create `../tools/manual-import/capture-coda.mjs`, output `../tools/manual-import/coda-layout.json`

**Interfaces:**
- Produces `coda-layout.json`:
  ```json
  { "capturedAt": "ISO", "columnPx": 730,
    "pages": [ { "url": "https://docs.superhuman.com/d/…", "title": "Big Barn", "codaIcon": "barn",
                 "parentUrl": "https://…/Buildings_…" , "position": 0,
                 "imageWidths": [1.0, 0.55] } ],
    "emoji": { "barn": "🛖", "toilet-paper": "🧻" } }
  ```
  `parentUrl` null for the root; `position` = index among siblings in Coda's sidebar; `imageWidths` = each content image's rendered width ÷ the page's text-column width, document order, rounded to 2 decimals.

- [ ] **Step 1:** Script (playwright-core + cached headless Chromium, like `tools/screenshots`): open the root page at 1440×900, expand every sidebar node, read the tree (title, link URL, icon file name from `cdn.coda.io/icons/svg/color/<name>.svg`, nesting); then visit each page, wait for idle, scroll to the end so images load, measure content images vs. the canvas text column. Never click "Accept" on the cookie banner (reject or ignore it).
- [ ] **Step 2: Run** and check: 36 pages, exactly one root, every vault page's frontmatter `source` URL present in `pages[].url`, Big Barn has 2 widths, Toilets manual's widths include values < 0.95.
- [ ] **Step 3:** Fill `emoji` for every distinct `codaIcon` (closest plain emoji; keep the list short and readable — the owner may edit it). No commit (private folder).

### Task 9: Read and clean the vault

**Files:**
- Create: `src/lib/wiki/import/vault.ts`, `vault.test.ts`, fixture `src/lib/wiki/import/__fixtures__/vault/` (`Root.md` with a leading link list to `Child.md`, `Events.md` and `Stuff-Wish-List.md`; `Child.md` with an image `Child-image-01.webp` (tiny real webp), an italic caption line, a link to `Root.md`, an `## Image sources` and `## Editorial review` section; `Events.md`; `Stuff-Wish-List.md`; `land manual/Note.md`)

**Interfaces:**
- Produces:
  - `SKIPPED_FILES: ReadonlySet<string>` and `SKIP_REDIRECTS: Record<string, string>` (Global Constraints values).
  - `readVault(dir: string): Promise<VaultPage[]>` with `VaultPage = { file: string; title: string; sourceUrl: string; body: string; images: string[] }` — top-level `*.md` only, minus `SKIPPED_FILES`; `title` from frontmatter `title`; `sourceUrl` from frontmatter `source`; `images` = local image filenames referenced in `body`, in order.
  - `cleanBody(markdown: string): string` — drops frontmatter, the first `# ` heading line, the `[Original page](…) · Saved …` line, everything from `## Image sources` or `## Editorial review` (whichever first) and a trailing `---`, and trims.
  - `MissingImageError` thrown by `readVault` when a referenced image file is absent.

- [ ] **Step 1: Failing tests:** `readVault(fixture)` returns files `['Child.md','Root.md']` (sorted), `Child.md` title/sourceUrl from frontmatter, `images` `['Child-image-01.webp']`, body without the header line, `Image sources` or `Editorial review`; deleting the image (temp copy of the fixture) → `MissingImageError` naming the file.
- [ ] **Step 2:** Run `npx vitest run src/lib/wiki/import/vault.test.ts` → FAIL. **Step 3:** implement (frontmatter: small hand parser for `key: "value"` lines, no new dependency). **Step 4:** PASS. **Step 5: Commit** `feat(manual-import): read and clean the vault`.

### Task 10: Links, leading lists, Markdown → blocks, images

**Files:**
- Create: `src/lib/wiki/import/transform.ts`, `transform.test.ts`; `package.json` (`@blocknote/server-util@^0.57`)

**Interfaces:**
- Consumes: Task 9 `VaultPage`, `SKIP_REDIRECTS`.
- Produces:
  - `dropLeadingLinkList(body: string, skippedRedirects: Record<string,string>): string` — if the body starts with a bullet list whose items are all single Markdown links, remove it, but keep (as a new list in the same place) items linking to a key of `skippedRedirects`.
  - `rewriteLinks(body: string, slugByFile: Map<string,string>, redirects: Record<string,string>): string` — `](X.md)` → `](/wiki/<slug>)` or `](<redirect>)`; any other `*.md` target throws `UnresolvedLinkError(file)`. External links untouched.
  - `markdownToBlocks(md: string): Promise<Block[]>` via `ServerBlockNoteEditor.create().tryParseMarkdownToBlocks`.
  - `placeImages(blocks, { urlByFile: Map<string,string>, widths: number[] | null }): { blocks; widthsApplied: boolean }` — for each image block in document order: `props.url` = uploaded URL for its filename; caption/alt cleared when it looks like a filename (`/\.(png|jpe?g|webp|avif|gif|heic)$/i`); if `widths` length equals the image count, set `props.previewWidth = Math.round(w*730)` for `w < 0.95`; otherwise apply none and return `widthsApplied: false`.

- [ ] **Step 1: Failing tests:** leading list `[Child](Child.md)`, `[Events](Events.md)` → only the Events item remains; a body whose first list has prose items is unchanged; `rewriteLinks` maps `Child.md`→`/wiki/child`, `Events.md`→`/events`, `Work-Weekends.md`→`/tasks`, throws `UnresolvedLinkError` for `Nope.md`, leaves `https://…` alone; `markdownToBlocks('![image.png](a.webp)\n\n*Painting by X*')` yields an image block then a paragraph with italic text; `placeImages` with widths `[1.0, 0.5]` on two images → first has no `previewWidth`, second `365`, captions `image.png` cleared, `widthsApplied: true`; with widths `[1.0]` on two images → no widths, `widthsApplied: false`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** `npm i @blocknote/server-util@^0.57` and implement. **Step 4:** PASS (if server-util needs DOM globals under vitest, set `// @vitest-environment jsdom` only in this test file and note it). **Step 5: Commit** `feat(manual-import): links, leading lists, blocks and images`.

### Task 11: `importManual` orchestrator + CLI

**Files:**
- Create: `src/lib/wiki/import/import-manual.ts`, `import-manual.test.ts`, `src/lib/wiki/import/cli.ts`; `package.json` script `"wiki:import": "tsx src/lib/wiki/import/cli.ts"`

**Interfaces:**
- Consumes: Tasks 1, 7, 9, 10; `slugify` + `slugCandidates` from `src/lib/wiki/slug.ts`; `prepareImageUpload`; `ImageStorage`.
- Produces: `importManual(db, opts: { vaultDir: string; layout: CodaLayout; storage: ImageStorage; actorUserId: string; apply: boolean }): Promise<ImportReport>`; `ImportReport = { pages: { file; title; slug; parentFile: string | null; position; icon: string | null; action: 'create' | 'update' | 'unchanged' }[]; imagesUploaded: number; widthFallbacks: string[]; treeWarnings: string[] }`. Errors: `SlugClashError(slugs)`, `UnresolvedLinkError`, `MissingImageError`, `LayoutMismatchError(files)` (vault page not in layout).

Order of work inside `importManual`:
1. `readVault`; match each page to `layout.pages` by `sourceUrl` (missing → `LayoutMismatchError`); parent = layout parent mapped back to its vault file (a parent that is a skipped page or absent → attach to the root and add a `treeWarnings` line); position from layout; icon = `layout.emoji[codaIcon] ?? null`.
2. Plan slugs: `slugify(title)` per page; duplicates among imported pages, or a slug already held by a page whose `importSourceFile` differs (any status) → `SlugClashError`.
3. Build content per page (Task 10), uploading images only when `apply` (dry run uses placeholder URLs `dry-run:<file>`); a page whose layout image count differs from the vault's goes in `widthFallbacks`.
4. If `apply`: in parent-first order, `getPageByImportSource` → `createPage` (with `importSourceFile`, `importSourceUrl`, icon) or, if content/title/icon differ, `updatePage` with the current version; always `movePage` to the planned parent/position. Assert created slug equals the planned slug.

- [ ] **Step 1: Failing tests** (PGlite, fixture vault, fake `LocalImageStorage` in a temp dir, a hand-written layout for the fixture): dry run returns 2 pages, writes 0 rows and uploads 0 files; apply creates `Root` (top-level) and `Child` under it with icon from `emoji`, Child's content links to `/wiki/root`, its image URL under `/images/wiki/`, Root keeps only the Events item; second apply → actions all `unchanged`, still 2 pages, no new revisions; edit the vault copy's Child body and apply → `update`, one new revision; a pre-existing unrelated page titled "Child" → `SlugClashError`; a layout missing Child → `LayoutMismatchError`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: CLI** `cli.ts <vaultDir> <layout.json> [--apply] [--as <email>]`: `createDb(process.env.DATABASE_URL)`, actor = user with `--as` email (default: first email in `ADMIN_EMAILS`), storage `getImageStorage()`, prints the report as an indented tree (icon, title, slug, action) then image count, width fallbacks, warnings; exits 1 on any error with its message; `process.exit(0)` at the end.
- [ ] **Step 6:** `npm test && npm run lint && npx tsc --noEmit`. **Step 7: Commit** `feat(manual-import): importManual and the wiki:import CLI`.

### Task 12: Real run locally, screenshots, PR

- [ ] **Step 1: Dry run** on the real vault: `DATABASE_URL=pglite://<fresh dir> npm run wiki:import -- <vault dir> ../tools/manual-import/coda-layout.json` (after `run-dev.sh`'s user seed into that folder, server **not** running). Expect 31 pages, one root "Alversjö Land Manual", Compost info / Toilet data / Next prototypes placed per Coda, no errors. Fix tree warnings or width fallbacks that indicate capture bugs.
- [ ] **Step 2: Apply** into the same local folder, start one dev server on it, screenshot Big Barn, Toilets manual, Infrastructure and Visiting the Land at desktop and phone width next to the Coda captures; check images, widths, icons, links (click two internal links).
- [ ] **Step 3:** Push `feat/manual-import`, open the PR (no vault content or layout JSON in it), CI green.
- [ ] **Step 4: Production run is the owner's.** The owner runs the dry run and then `--apply` against production, following the private operator notes. Do not run it against production yourself.

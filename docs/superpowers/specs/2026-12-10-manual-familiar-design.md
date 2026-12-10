# Manual: feel like the old Coda manual, then import it

Dec 10, 2026

## 1. Why

The Manual module (`/wiki`, renamed "Manual" in #46) replaces the Coda
"Alversjö Land Manual". The people who maintained the Coda manual should
feel at home in the new one: same shape of page, same way of finding their
way around, images that behave the way they're used to. Once it looks and
behaves that way, the old content is imported into it.

Compared side by side (Coda vs. a local build of `main` with two sample
pages, 2026-12-10), the Manual today is missing six things the Coda manual
has. All six are in scope (owner's decision):

1. A full-screen image viewer with zoom.
2. An icon on every page.
3. A collapsible sidebar tree that highlights the current page (and doesn't
   push the article a screen down on phones).
4. Sub-pages shown as cards under the title.
5. A reading layout: narrower text column, bigger title, styled links.
6. Images sized the way they were in Coda.

Then: **7. the import** of the cleaned-up content.

## 2. Goals, non-goals, anti-goals

Goals
- A Coda maintainer opening any imported page recognises it: icon + big
  title, sub-page cards, images at their old sizes, click an image to see it
  big.
- The whole old manual (minus what moved elsewhere) is in the Manual, with
  working links between pages, in one run of a re-runnable script.

Non-goals
- Pixel-matching Coda, or copying Coda's icon artwork (Coda's colour icons
  are a licensed set; we use emoji).
- Live Coda tables, Coda's calendar, embeds (Miro, YouTube, Sketchfab):
  these stay plain tables and links.
- Drag-and-drop reordering in the sidebar, @-mention page chips inside text,
  real-time co-editing.
- Changing who can read or edit (members read; `wiki-editor` + public
  member edits).

Anti-goals (would be a failure even if it "works")
- Imported pages whose links point to pages that don't exist, or to
  `/wiki/undefined`.
- Lost or silently skipped images.
- A phone layout where the page list hides the page.
- Re-running the import duplicating pages.

## 3. Approaches considered (owner picked A on all four)

| Decision | A (chosen) | B (rejected) |
|---|---|---|
| Image viewer | `yet-another-react-lightbox` with its Zoom plugin: full screen, pinch/wheel zoom, arrows between a page's images, download | Hand-rolled dialog; no dependency, but pinch-zoom on phones is fiddly |
| Page icons | Emoji in a new `wiki_page.icon` column, set with a picker beside the title | Emoji typed into the title; no migration, but messy titles, sorting and search |
| Sub-page cards | Rendered automatically from the page tree under the title | An editor-placed "sub-pages" block (like Coda's chips); flexible but drifts when pages move |
| Image sizes on import | Read each image's displayed width (and each page's icon) from the live Coda pages, carry them over | Guess from the image files' pixel sizes |

Also considered: rebuilding the reading view as a separate server-rendered
renderer instead of BlockNote's read-only view (faster on phones), rejected
for now because it duplicates every block type's rendering. BlockNote stays
for reading and editing; everything here is presentation plus one column.

## 4. The six changes

### 4.1 Image viewer
- Clicking an image in the read view opens a full-screen viewer at that
  image. The slide list is every image block on the page, in document
  order (taken from the page's content JSON, so it works with BlockNote's
  client-only view via one delegated click handler on the view container).
- Zoom plugin (pinch on touch, wheel/double-click on desktop), arrow keys
  and swipe between images, Escape/close button, a download button, the
  image's caption shown if it has one.
- In the editor, clicking still selects the block (no viewer while editing).
- Builder's call: wrapper component name, exact plugin set beyond Zoom +
  Download + Captions.

### 4.2 Page icons
- Schema: `wiki_page.icon text null` (one emoji, or null). Migration
  `0031_…`. Revisions also snapshot `icon` (`wiki_page_revision.icon`), so
  History restores it with the title.
- Shown in: sidebar tree, page title, breadcrumbs, sub-page cards, search
  results. No icon → a neutral page glyph in the sidebar/cards (Coda shows a
  default document icon), nothing beside the title.
- Edit page and New page: an emoji button left of the title field opens a
  picker; "Remove icon" clears it. Saved with the rest of the form (hidden
  input), so optimistic locking covers it.
- Picker library is the builder's call; it must be small, work with
  shadcn/Base UI popovers, and allow search. (Nothing emoji-related is in
  the dependency tree today.)

### 4.3 Sidebar tree
- Desktop: each page with children has a chevron to fold/unfold. On load,
  the current page's ancestors are open, everything else closed except the
  root's direct children (matches Coda's default). The current page is
  highlighted (background + medium weight). Open/closed state is kept per
  browser (localStorage) so it doesn't snap shut on every navigation.
- Phone (below `md`): the tree is hidden behind a "Pages" button above the
  breadcrumbs, opening a sheet/drawer with the same tree and the search
  box. The article starts near the top of the screen.
- Search box, "+ New page" and "Trash" stay where they are on desktop.
- The tree component becomes a client component (fold state); the data
  still comes from `getPageTree` on the server. `WikiPageTreeNode` gains
  `icon`.

### 4.4 Sub-page cards
- Under the title, before the content: one card per direct child page,
  in tree order, showing icon + title, wrapping in a row like Coda's chips
  (bordered, rounded, hover state). Pages without children show nothing.
- Shown on every page; no per-page switch (my call: simpler, and it's what
  Coda pages here effectively did). If an editor wants extra links they
  write them in the text as before.

### 4.5 Reading layout
- Article column max ~46rem (≈ Coda's ~730px text column), centred in the
  space right of the sidebar. Title ~2.25rem semibold with the icon before
  it; breadcrumbs keep icons. History/Edit buttons move to the right of the
  breadcrumb line so the title stands alone like in Coda.
- Links in the read view: theme colour, underline offset, hover underline
  thicker; no browser-default blue. External links get no special marker
  (Coda doesn't).
- Images: rounded corners like Coda, max-width 100% of the column, centred
  unless the block says otherwise. `previewWidth` (BlockNote's stored
  width) is respected, capped to the column.
- Whether the white card behind the article stays is the builder's call,
  decided with a screenshot next to the Coda one.

### 4.6 Image sizes (import) — see §5.3.

## 5. Import

### 5.1 Source
The owner's edited Obsidian copy of the manual (36 pages + ~60 images,
Markdown with YAML frontmatter, images beside the notes), not the raw Coda
export the 2026-11-02 migration plan assumed. That plan is superseded by
this section; its pipeline shape (parse → clean → tree → links → images →
blocks → write) still applies.

### 5.2 What's imported and what isn't
- **Skipped — already on the platform** (owner, 2026-12-10):
  `Stuff-Wish-List.md` (Wishlist), `Areas.md` (Map/Areas), `Events.md` and
  `Calendar.md` (Events), `Work-Weekends.md` (Tasks: it is mostly a dated
  log of done chores). The owner already moved what mattered from Events
  (who can make events, permits) into the root page. Also skipped: the
  vault's own `00-Start-Here.md`, `Review-Dashboard.md`, and the
  `land manual/` folder (Obsidian scratch notes).
- The `review_status` frontmatter is ignored (unused). The owner's content
  edits in the vault are the source of truth.
- **Removed from every page:** frontmatter, the leading `# Title` (it's the
  page title), the `[Original page](…) · Saved …` line, the
  `## Image sources` section, the `## Editorial review` section and the
  `---` before it. The Coda URL is kept as `wiki_page.import_source_url`
  (not shown).
- **Removed when it's only a repeat of the tree:** a page's leading list of
  links (the bullet list right after the header line, before any other
  content) is dropped, since §4.4's cards replace it. Exception: links in
  it to skipped pages (on the root page: Events, Work Weekends, Stuff Wish
  List, Areas)
  are kept as a short list, redirected per §5.4, so the root still points
  to those modules.

### 5.3 Coda layout capture (icons and image widths)
A one-off capture script (in the private `tools/`, not the public repo)
opens each page of the public Coda doc in headless Chromium at a fixed
viewport and records, per page: the sidebar icon name (Coda icon set file
name, e.g. `toilet-paper`) and, for each image in document order, its
displayed width as a fraction of the text column. Output:
`coda-layout.json`, kept beside the vault.

The owner (or Claude, reviewed by the owner) adds an emoji per icon name in
the same file. Image widths are matched to the vault's images by page and
order; if the counts differ on a page, that page's images fall back to full
width and the import report lists it.

On import an image block gets `previewWidth = round(fraction × 730)` (the
§4.5 column), omitted when ≥ 0.95 (full width).

### 5.4 Tree, links, images
- Tree: **Coda's sidebar decides both parent and order** (my call: it's
  the structure the maintainers know). The capture (§5.3) records each
  page's parent and position. The vault's link lists are only a
  cross-check: a disagreement is a warning in the dry-run report. A vault
  page that isn't in Coda's sidebar fails the run. This also places the
  three pages no vault page links to (Compost info, Toilet data, Next
  prototypes).
- One root, as in Coda: "Alversjö Land Manual" (with its own text:
  Membership, Events, Permits) is the single top-level imported page and
  everything else sits under it. `/wiki` lands on it if it's first.
- Internal links `(Some-Page.md)` → `/wiki/<slug>` using the final,
  deduplicated slugs. Links to skipped pages are redirected:
  Stuff Wish List → `/wishlist`, Areas → `/map`, Events/Calendar →
  `/events`, Work Weekends → `/tasks` (my call: better than dead text). Anything else unresolved
  fails the run.
- Images: every referenced image must exist on disk (missing → fail).
  Each goes through `prepareImageUpload` and `ImageStorage.put` under
  `wiki/`, so production lands in the existing Tigris bucket. AVIF input
  must work (check sharp handles it; convert first if not). Image alt text
  that is just a filename (`image.png`, `IMG_2792.jpg`) is dropped; real
  captions (the italic line right after an image, e.g. "Painting by …")
  stay as text, not moved into the caption field (my call: keeps the page
  as the maintainers wrote it).
- Markdown → blocks with `@blocknote/server-util` (new dependency).

### 5.5 Running it
- Code lives in the repo (`src/lib/wiki/import/`, CLI `npm run
  wiki:import -- <vault dir>`), tested on PGlite with a 3-page fixture vault.
- Schema: `wiki_page.import_source_file text unique null`,
  `wiki_page.import_source_url text null` (same migration as §4.2 or the
  next one).
- Idempotent: upsert by `import_source_file`. Re-running updates imported
  pages (new revision, so History shows it) and **overwrites edits made
  since** — accepted; run it once, close to switch-over.
- Dry run by default (prints the tree, link rewrites, image count, pages
  falling back to full-width images; writes nothing, uploads nothing);
  `--apply` writes. Pages are written as the admin user running it.
- In production the owner runs the CLI with the production database and bucket
  (operator steps are kept in private notes). This touches production, so the
  owner runs or approves the `--apply` step.

## 6. Delivery

Two PRs, in order:
1. **Manual looks like Coda** (§4): icon column + picker, viewer, sidebar,
   cards, layout. Checked with screenshots next to the Coda ones (desktop
   and 390px phone) using `tools/screenshots`.
2. **Import** (§5) + the capture script and `coda-layout.json` (private
   tools). Checked by a full dry run against the real vault, then an
   `--apply` into a local PGlite database and screenshots of a few pages
   (Big Barn, Toilets manual, Infrastructure, Visiting the Land) next to Coda.

Then the production import, run by or with the owner.

## 7. Left to the builder
- Emoji picker and lightbox wiring details, component names, file layout.
- Exact card, chevron and highlight styling, within "looks like Coda in our
  theme".
- How the capture script finds icons and image widths in Coda's DOM.

## 8. Decisions after the builder check
- The production Manual is empty (owner, 2026-12-10), so the import starts
  from a clean tree. As a guard, the import still refuses to write if a
  live page (published or deleted) already has a slug an imported page
  needs, and lists the clashes in the dry run.
- Coda's sidebar decides parents and order; one imported root (§5.4).
- Leading link lists are dropped except links to skipped pages (§5.2).

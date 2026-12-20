# Ledger: Explorer, Mapper and Graphs

2026-12-20 · design

## 1. Why

The Fortnox mirror (`fx_*` tables, synced nightly since PR #37) holds every voucher and row for
this year and last, but nothing on the platform lets anyone look at it. The treasurer wants to
**explore** the bookkeeping, **map** expenses and income to their own categories by hand, and
**graph** the result, before anyone builds automatic classification. Automatic classification is
wanted later, so what is stored now must be something rules can build on and learn from.

## 2. Goals, non-goals, anti-goals

Goals
- **Explorer**: every synced voucher, filterable and searchable, with a drill-down into each
  voucher's rows and its attached receipts/files from Fortnox.
- **Mapper**: a treasurer-owned category list (one list, with an optional parent) and manual
  assignment of vouchers or single rows to a category.
- **Graphs**: a few basic charts over the raw data, plus the same split by category.
- Three new tabs in the existing finance tab bar (after Budget, Project groups, Fortnox).

Non-goals (this round)
- Automatic or rule-based classification (`classification_rule`), suggestions, learning.
- Splitting one row across several categories.
- Any link to project groups, projects or the budget. Project groups stay as they are and belong
  to the budget work.
- Writing anything back to Fortnox.
- Syncing receipts in bulk during the nightly import.

Anti-goals
- Members without the treasurer/admin role seeing receipts or voucher detail (receipts carry
  names, addresses, sometimes personal numbers).
- Mapping that silently changes Fortnox-derived numbers: totals must still add up to Fortnox's.

## 3. Constraints and existing pieces

- Next.js 16 app router, Drizzle on Postgres (PGlite in dev), shadcn on Base UI, server actions.
- Finance pages use `requireFinanceViewer()`: admin/treasurer see the page (`ready`), other paid
  members see `<UnderConstruction>`. New pages follow the same pattern.
- `FinanceTabs` (`src/components/finance-tabs.tsx`) lists the finance tabs; the "Budget" nav item in
  `app-shell.tsx` has an `also` list of routes that keep it highlighted. Both get the new routes.
- Money is integer öre everywhere (`debitSek`/`creditSek` despite the names); `src/lib/money.ts`
  formats it.
- `fx_voucher_row.removed = true` rows are kept but excluded from every total.
- `fx_account` is keyed by `(year, number)`, where `year` is the Fortnox financial-year id, the same
  value as `fx_voucher.year`.
- `fx_voucher.hasAttachment` is a placeholder (never reliably set); do not rely on it.
- The Fortnox OAuth scopes already include `archive` and `connectfile`, so reading a voucher's
  files needs no reconnect. All Fortnox calls go through `FortnoxClient`
  (`src/lib/fortnox/client.ts`) with its rate limiter and the refresh-token-safe access path in
  `connection-service.ts`. `src/lib/fortnox/testing.ts` has the fake client for tests.
- Private files live in object storage behind `ImageStorage` (`src/lib/images/storage.ts`; Tigris in
  prod, a local folder in dev). Its `/images` route serves only the `wiki` and `tasks` prefixes to
  members, so a new prefix there is **not** exposed by that route.

## 4. Approaches (decided)

1. **Mapping storage.** Picked: a simple category table plus one assignment per voucher row, with
   who/when and a `source` field (`manual` now, `rule` later). Rejected for now: the October
   `classification` design (splits plus superseded chains), since nothing needs splits yet; it can
   be added later from these rows.
2. **What gets mapped.** Picked: you assign a category to a whole voucher and it lands on that
   voucher's profit-and-loss rows (accounts 3000–8999). A single row can also be set on its own in
   the voucher detail. Bank, VAT and balance-sheet rows (1000–2999) are never mapped.
3. **Charts.** Picked: Recharts via the shadcn `chart` component. Rejected: hand-drawn SVG (every
   tooltip and axis by hand).
4. **Explorer filtering.** Picked: filters in the URL query string, filtered on the server,
   paginated. Rejected: loading everything into the browser (unlike the rest of the app).
5. **Receipts (owner's call).** Fetched from Fortnox the first time someone opens a voucher, then
   **stored on the platform** so later views don't download again. Stored in object storage under a
   new `fortnox-files/` prefix, served only through a treasurer-only route.

## 5. Data model (new migration)

```ts
export const ledgerCategory = pgTable('ledger_category', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  parentId: text('parent_id').references((): AnyPgColumn => ledgerCategory.id, { onDelete: 'set null' }),
  createdByUserId: text('created_by_user_id').references(() => user.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [unique('ledger_category_parent_name_key').on(t.parentId, t.name)]);

// One category per voucher row. A missing row = unmapped.
export const ledgerAssignment = pgTable('ledger_assignment', {
  voucherRowId: text('voucher_row_id').primaryKey().references(() => fxVoucherRow.id, { onDelete: 'cascade' }),
  categoryId: text('category_id').notNull().references(() => ledgerCategory.id, { onDelete: 'restrict' }),
  source: text('source', { enum: ['manual', 'rule'] }).notNull().default('manual'),
  assignedByUserId: text('assigned_by_user_id').references(() => user.id),
  assignedAt: timestamp('assigned_at').notNull().defaultNow(),
}, (t) => [index('ledger_assignment_category_idx').on(t.categoryId)]);

// Files attached to a voucher in Fortnox, copied to object storage on first view.
export const fxVoucherFile = pgTable('fx_voucher_file', {
  id: text('id').primaryKey(),
  voucherId: text('voucher_id').notNull().references(() => fxVoucher.id, { onDelete: 'cascade' }),
  fortnoxFileId: text('fortnox_file_id').notNull(),
  fileName: text('file_name').notNull(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  fetchedAt: timestamp('fetched_at').notNull().defaultNow(),
}, (t) => [unique('fx_voucher_file_key').on(t.voucherId, t.fortnoxFileId)]);
```

Plus one nullable column `files_checked_at timestamp` on `fx_voucher`: when the platform last asked
Fortnox for that voucher's files. The sync's upsert doesn't list it, so a nightly re-sync keeps it.

**Assignment history.** Re-assigning overwrites the row. Each change (create, change, clear) also
writes a `decision_log` entry, the platform's existing audit table, so who changed what isn't lost.
`decision_log` fits: `entity = 'ledger_assignment'`, `entityId` = voucher row id, `action` =
`assign|clear`, `diff` = `{from, to}` category ids. Bulk assigns write one entry per row.

**Category delete.** Allowed only when no assignment uses the category (`restrict`). The UI says how
many rows use it and offers "move them to…" first. A child whose parent is deleted becomes top level.
Depth is not limited in the schema; the UI offers one level (parent › child), which is what the
graphs roll up.

## 6. Shared amounts and rules (one module, e.g. `src/lib/ledger/`)

- **P&L row**: account 3000–8999, not 8999 ("Årets resultat", the year-end closing transfer against
  2099, which would otherwise show a closed year's whole result as one December cost), and not
  `removed`. Numbers should match Fortnox's income statement (resultaträkning) for the year.
- **Signed amount of a row**: income accounts 3000–3999 use `credit − debit`, so income is positive.
  Cost accounts 4000–8999 use `debit − credit`, so a cost is positive. Charts show both as positive
  bars in their own series. The result is income minus costs.
- **Voucher total** (Explorer Amount column): sum of debits of non-removed rows, the amount Fortnox
  shows, always for the whole voucher.
- **Filtered totals** (Explorer summary line, graphs): sums of signed amounts of the P&L rows that
  *match* the row-level filters (account, cost centre, category). Voucher-level filters (year, month,
  series, text) pick vouchers; row-level filters pick vouchers that have a matching row *and*
  restrict the totals to those rows. So "account 5020" totals only 5020, and the Explorer summary for
  a year with no row filter equals the graphs' yearly income and cost totals.
- **"Source" of money**: Fortnox has no counterparty field in what we sync. Use the voucher
  `description` and the row `transactionInfo` (supplier names typically appear there) as the
  "source/text". The Explorer searches both. Graphs group by voucher description, normalised by
  trim and case.
- **Voucher mapping state**: *mapped* (all P&L rows assigned), *partly mapped*, *unmapped*, or *no P&L
  rows* (pure balance moves such as transfers between accounts; these are hidden from the Mapper).

## 7. Pages

Categories are one list used for both income and costs (no kind on a category).

All under `/ledger/…`, all `requireFinanceViewer()` + `UnderConstruction` when not ready. Every
write action re-checks the treasurer/admin role on the server. Same shell, backdrop and glass style
as `/budget` and `/fortnox`. The new tabs are **Explorer**, **Mapper**, **Graphs**.

### 7.1 Explorer — `/ledger/explorer`

Rough layout:

```
Explorer                                    [Year ▾ 2026]
[search text…] [Month ▾] [Account ▾] [Cost centre ▾] [Category ▾] [Series ▾] [☐ unmapped only]
Shown: 412 vouchers · income 312 400 kr · costs 287 150 kr
Date        No.    Description               Accounts          Amount     Category
2026-11-03  A 214  Vattenfall nov            5020 El            1 840 kr  Electricity
2026-11-02  B 88   Biltema                   5460, 2640         612 kr    — (unmapped)
…                                                         [‹ prev] page 2/9 [next ›]
```

- Filters and page live in the URL (`?year=&q=&month=&account=&cc=&category=&series=&unmapped=1&page=`).
  Default year: the newest synced financial year. 50 per page, newest first. Sorting by date,
  number or amount via `?sort=`.
- The summary line totals the whole filtered set, not only the page.
- Category filter options: any category (its children included), "Unmapped", "Partly mapped".
- Each row links to the voucher detail.

### 7.2 Voucher detail — `/ledger/explorer/[voucherId]`

- Header: series + number, date, description, financial year, reference type/number, comments, and
  when it was last synced.
- Rows table: index, account number + name (from `fx_account` for that year), debit, credit, cost
  centre (code + name), Fortnox project (code + name), transaction info. Removed rows are shown
  struck through. P&L rows get a category picker; others show "—".
- "Set category for whole voucher" picker: assigns every P&L row of the voucher. It overwrites rows
  that already have a different category, and the confirm text says so.
- **Files** section. If `files_checked_at` is null, the page server-side asks Fortnox for the
  voucher's file connections, downloads each new file, puts it in storage
  (`fortnox-files/<voucherId>/<fortnoxFileId>`), inserts `fx_voucher_file` and sets
  `files_checked_at`. After that it only reads the database. A "Check Fortnox again" button re-runs
  this and adds new files; already stored ones are not re-downloaded. If Fortnox isn't connected or
  the call fails, the rest of the page still renders, with a short message in the Files section and
  `files_checked_at` left unset. Images show as thumbnails that open in the existing lightbox
  (`yet-another-react-lightbox`); PDFs open in a new tab.
- Files are served by `GET /ledger/files/[id]`: admin/treasurer only (others get 404), `private,
  no-store`, `nosniff`, inline. The same pattern as `src/app/expenses/receipts/[id]/route.ts`.
- **Which files count:** files connected straight to the voucher, and, when the voucher's
  `referenceType` points to a supplier invoice (`SUPPLIERINVOICE`, `SUPPLIERPAYMENT`), that invoice's
  files as well (Fortnox often keeps the receipt on the invoice, not the voucher). Each file is
  stored once per voucher with where it came from (add `origin text` = `voucher|supplier_invoice` to
  `fx_voucher_file`). Customer invoices are out of scope this round.
- The file route takes the content type from `fx_voucher_file.contentType`, not from storage
  (`LocalImageStorage.get` always reports `image/webp`).
- Previous/next voucher links (by series and number within the year).

Builder must verify against Fortnox's API docs: the exact call that lists a voucher's file
connections (`/3/voucherfileconnections`, and whether it filters by voucher or has to be filtered by
`VoucherSeries`/`VoucherNumber`/`VoucherYear`), and how a file's bytes are downloaded (`/3/archive/{id}`
or `/3/fileattachments`), including where the file name and content type come from. Add these as
methods on `FortnoxClient` and the fake client.

### 7.3 Mapper — `/ledger/mapper`

Two parts on one page:

1. **Categories** panel: list in tree order, each with its row count and total for the selected year.
   Add (name and optional parent), rename, change parent, delete (§5 rules).
2. **To map** list: vouchers for the selected year that have unmapped P&L rows, newest first. They
   come grouped by normalised description ("Vattenfall nov", "Vattenfall okt" stay separate; grouping
   is by exact normalised text). That way a run of similar vouchers can be mapped at once. Each
   voucher (and each group) has a checkbox. A category picker plus an **Assign** button applies to
   everything ticked. Each voucher also has its own one-click picker. Assigning only fills
   *unmapped* P&L rows, so rows set by hand in the detail are left alone. Filters: year, text search,
   cost vs income, and an account. The list links to the voucher detail for mixed vouchers.

A counter at the top shows "N vouchers / X kr still unmapped this year".

Pickers use the existing `combobox` component, so you can type to find a category and type a new
name to create one on the spot (it goes in at the top level).

### 7.4 Graphs — `/ledger/graphs`

Year picker (`?year=`). Charts, each with a hover tooltip and amounts in kr:

1. **Income and costs per month**: grouped bars by month, with a line for the cumulative result.
2. **Costs by account**: horizontal bars, top 12 accounts plus "Other", labelled number + name.
3. **Income by account**: the same, for 3000–3999.
4. **Top sources**: horizontal bars, top 12 voucher descriptions by cost and by income (two small
   charts or a toggle).
5. **By category**: horizontal bars per category, costs and income as two series (or a cost/income
   toggle), rolled up to top-level categories with a
   toggle to show children, plus an "Unmapped" bar. Below it, stacked bars per month by top-level
   category.
6. **Mapping progress**: one line, "64% of this year's costs and 80% of income are mapped" (by
   amount), with a thin bar each.

All aggregation happens in SQL on the server. Chart components are client components and get plain
arrays. Use the shared amount rules in §6 so the numbers match the Explorer.

### 7.5 Corrections in Fortnox

The sync is not changed this round. When Fortnox corrects a voucher ("Ändra"), the old rows become
`removed` and keep their category but drop out of every total. The new rows arrive unmapped, so the
voucher shows as partly mapped and reappears in the Mapper's To-map list: it needs a person, and the
list says so ("changed in Fortnox" when the voucher has removed rows that were mapped). Reversal
vouchers likewise arrive unmapped. A row whose account changes in place keeps its assignment; if it
moves off the P&L range it simply stops counting. Carrying categories over automatically is left
for the rule-based classification work.

## 8. Testing

- Unit/integration tests (the existing test-pool pattern) for the ledger module: signed amounts,
  removed rows excluded, voucher mapping state, assign-whole-voucher only touching P&L rows, bulk
  assign only filling unmapped rows, category delete refused while in use, graph aggregates totalling
  to the same numbers as an Explorer filter for the year.
- Files: fake Fortnox client; first view downloads and stores, second view makes no Fortnox call,
  "check again" adds only new files, a failure leaves `files_checked_at` null, and the route returns
  404 to a non-treasurer.
- Local visual check with `tools/screenshots/` (outside the repo): add a `seed-ledger.mts` with a
  financial year, accounts, a few dozen vouchers of mixed kinds, and some categories and assignments.
  Take screenshots of all four pages at desktop and phone width.

## 9. Left to the builder

- Exact Fortnox file endpoints (§7.2) and the dev/fake behaviour when Fortnox isn't connected.
- Route and component file layout, query shapes and indexes (add an index if a query needs it, e.g.
  `fx_voucher(year, date)`).
- Chart colours: follow the app's palette tokens (`--teal`, `--sun`, forest, etc.), using the dataviz
  skill's method.
- Phone layout: the tables collapse to stacked cards like other finance pages.

## 10. Calls made without the owner

- Route prefix `/ledger/…` and the tab names Explorer / Mapper / Graphs.
- P&L range 3000–8999; 8000–8999 (financial items) use the cost sign, so e.g. interest received
  shows as a negative cost. Balance rows are never mapped.
- Treasurer/admin only for everything, receipts included (other paid members see "under
  construction", like the other finance tabs).
- Receipts stored in object storage (not as `bytea` like outlay receipts), because Fortnox files can
  be large and numerous.
- Overwrite plus `decision_log` for history, instead of versioned assignment rows.
- Grouping "similar" vouchers in the Mapper by exact normalised description.
- 8999 excluded from P&L; totals target Fortnox's resultaträkning.
- Row-level filters restrict totals to matching rows (§6).
- One category list for both income and costs; income graphed by category too.
- Receipts include the linked supplier invoice's files.
- Fortnox corrections are not auto-carried; affected vouchers resurface in the Mapper.

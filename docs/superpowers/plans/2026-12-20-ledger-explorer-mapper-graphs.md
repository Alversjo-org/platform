# Ledger: Explorer, Mapper and Graphs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three treasurer-only finance tabs (Explorer, Mapper, Graphs) over the synced Fortnox mirror, with manual category mapping and receipts copied from Fortnox on first view.

**Architecture:** Pure amount rules plus SQL fragments in `src/lib/ledger/`. Services there take a `Db` (tested with `createDb('pglite://memory')`), and server-component pages under `src/app/ledger/` call them. Writes are server actions that call `requireTreasurer()`. Receipts are fetched through new `FortnoxClient` read methods, stored via `getImageStorage()` under `fortnox-files/`, and served by a treasurer-only route handler. Charts are Recharts through shadcn's `chart` component, rendered in client components that get plain arrays.

**Tech Stack:** Next.js 16 app router, React 19, Drizzle 0.45 on Postgres/PGlite, vitest, shadcn on Base UI, Recharts.

**Spec:** `docs/superpowers/specs/2026-12-20-ledger-explorer-mapper-graphs-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Money is integer öre everywhere (`debitSek`/`creditSek` hold öre despite their names); format with the existing `src/lib/money.ts` helpers.
- P&L row: account 3000–8998 (8999 "Årets resultat" excluded) and `removed = false`. Income is 3000–3999 (`credit − debit`); cost is 4000–8998 (`debit − credit`).
- Voucher total (the Explorer Amount column): the sum of `debitSek` over non-removed rows, always for the whole voucher.
- Row-level filters (account, cost centre, category) select vouchers with a matching P&L row **and** restrict the summary totals to those rows.
- `?year=` is the Fortnox financial-year id (`fx_voucher.year`, `fx_account.year`); show it to people by the `fromDate` year.
- Every `/ledger` page uses `requireFinanceViewer()` and renders `<UnderConstruction user title>` when `!ready`. Every write action calls `requireTreasurer()`.
- Category depth is at most one level (a parent cannot itself have a parent). One list serves both income and costs.
- Assignment changes write `logDecision(db, { entity: 'ledger_assignment', entityId: <voucherRowId>, action: 'assign' | 'clear', diff: { from, to }, actorUserId })`: one entry per changed row, none for unchanged rows.
- Receipt files: storage key `fortnox-files/<voucherId>/<fortnoxFileId>`. Served only by `GET /ledger/files/[id]`, which returns 404 for non-treasurers, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, inline disposition, and the content type from `fx_voucher_file.contentType`.
- The UI follows existing finance pages (`/budget`, `/fortnox`): `AppShell`, `FinanceTabs`, glass panels; tables collapse to stacked cards on phones.
- Don't touch the nightly sync's behaviour.
- After `npx shadcn add`, check `git status`. If `src/app/globals.css` changed (`--font-sans`/`--font-mono`), revert that file.

## Review Focus

1. **A voucher with only balance-sheet rows** (a transfer between bank accounts): it is listed in the Explorer with state `none` and no category picker, never appears in the Mapper, and is ignored by graph totals. Tests: Task 2 `voucherMappingState → none`, Task 5 `listToMap excludes balance-only vouchers`.
2. **An empty year or a database that has never synced:** every page renders an empty state, and graphs return empty arrays without NaN percentages. Tests: Task 4 `listVouchers on an empty year`, Task 6 `mappingProgress with no rows gives zeros`.
3. **Search text with `%`, `_` or Swedish letters:** matching is case-insensitive (`Kök` matches `kök`), and `%` is matched literally. Test: Task 4 `search escapes LIKE wildcards and ignores case`.
4. **Garbage query params** (`?page=999`, `?year=abc`, `?account=x`, `?sort=evil`): fall back to the defaults, and a page past the end is clamped to the last page. Tests: Task 4 `parseExplorerFilters` cases and `page past the end`.
5. **The same assign twice** (a double-submit, or bulk assign over rows already mapped by hand): changes nothing the second time and writes no duplicate log entry, and a row mapped by hand stays as it is. Tests: Task 3 `assigning the same category again logs nothing` and `bulkAssign leaves hand-mapped rows`.

---

## File map

| File | Responsibility |
|---|---|
| `src/db/schema.ts` (modify) | `ledgerCategory`, `ledgerAssignment`, `fxVoucherFile`, `fxVoucher.filesCheckedAt` |
| `drizzle/0034_*.sql` (generated) | migration |
| `src/lib/ledger/amounts.ts` | pure rules: P&L range, kind, signed amount, mapping state, text normalising |
| `src/lib/ledger/sql.ts` | the same rules as Drizzle `sql` fragments |
| `src/lib/ledger/categories.ts` | category CRUD + tree with counts |
| `src/lib/ledger/assignments.ts` | assign/clear/bulk, decision log |
| `src/lib/ledger/explorer.ts` | filter parsing, voucher list + summary, voucher detail, financial years |
| `src/lib/ledger/mapper.ts` | to-map list grouped by description |
| `src/lib/ledger/graphs.ts` | chart aggregates |
| `src/lib/ledger/voucher-files.ts` | fetch-once-and-store receipts |
| `src/lib/fortnox/client.ts`, `testing.ts` (modify) | file read methods + fake stubs |
| `src/app/ledger/explorer/page.tsx`, `[voucherId]/page.tsx`, `actions.ts` | Explorer and voucher detail |
| `src/app/ledger/mapper/page.tsx`, `actions.ts` | Mapper |
| `src/app/ledger/graphs/page.tsx` | Graphs |
| `src/app/ledger/files/[id]/route.ts` | receipt download |
| `src/components/ledger/*` | category picker, filters bar, files panel, chart components |
| `src/components/finance-tabs.tsx`, `app-shell.tsx`, `menu-groups.ts`, `src/lib/feedback/staff-paths.ts` (modify) | navigation + staff-only path |
| `../tools/screenshots/seed-ledger.mts`, `run-dev.sh` (outside repo) | local seed |

---

### Task 1: Schema and migration

**Files:** Modify `src/db/schema.ts`; generated `drizzle/0034_*.sql` + `drizzle/meta/*`; Test: `src/lib/ledger/schema.test.ts`

**Interfaces — Produces:** `schema.ledgerCategory`, `schema.ledgerAssignment`, `schema.fxVoucherFile`, `schema.fxVoucher.filesCheckedAt`; types `LedgerCategory`, `LedgerAssignment`, `FxVoucherFile` (`$inferSelect`), exported like the other schema types.

- [ ] **Step 1: Write the failing test** `schema.test.ts`: insert a voucher, a row, a category and an assignment, then check that:
  - deleting the voucher cascades the assignment away;
  - deleting a category that is in use throws (restrict);
  - deleting a parent sets the child's `parentId` to null;
  - inserting two `fx_voucher_file` rows with the same `(voucherId, fortnoxFileId)` throws;
  - `filesCheckedAt` defaults to null.
- [ ] **Step 2:** `npx vitest run src/lib/ledger/schema.test.ts`. Expect FAIL (no `ledgerCategory`).
- [ ] **Step 3:** Add the three tables exactly as in spec §5. `fxVoucherFile` also gets `origin: text('origin', { enum: ['voucher', 'supplier_invoice'] }).notNull()`. Add `filesCheckedAt: timestamp('files_checked_at')` to `fxVoucher`. Add `index('fx_voucher_year_date_idx').on(t.year, t.date)` to `fxVoucher`. Then run `npm run db:generate`.
- [ ] **Step 4:** Run the test (PASS), then `npm run db:check` (exits 0).
- [ ] **Step 5:** Commit `feat(ledger): categories, assignments and voucher file tables`.

### Task 2: Amount rules

**Files:** Create `src/lib/ledger/amounts.ts`, `src/lib/ledger/sql.ts`; Test: `src/lib/ledger/amounts.test.ts`

**Interfaces — Produces:**
```ts
export type RowKind = 'income' | 'cost';
export type VoucherMappingState = 'mapped' | 'partly' | 'unmapped' | 'none';
export function rowKind(account: number): RowKind | null;           // 3000–3999 income, 4000–8998 cost, else null
export function isPnlRow(row: { account: number; removed: boolean }): boolean;
export function signedAmount(row: { account: number; debitSek: number; creditSek: number }): number; // 0 if not P&L
export function voucherMappingState(rows: { account: number; removed: boolean; assigned: boolean }[]): VoucherMappingState;
export function normaliseText(s: string | null | undefined): string; // trim, collapse whitespace, lowercase; '' for null
// sql.ts — fragments over schema.fxVoucherRow
export const pnlRow: SQL;          // account between 3000 and 8998 and not removed
export const rowKindSql: SQL;      // 'income' | 'cost'
export const signedAmountSql: SQL; // integer, same rule as signedAmount
```

- [ ] **Step 1: Write failing tests.**
  - `rowKind`: 3000 → income, 3999 → income, 4000 → cost, 8998 → cost, 8999 → null, 2640 → null, 1930 → null.
  - `signedAmount`: `{account:3010, debitSek:0, creditSek:50000}` → 50000; `{5020, 18400, 0}` → 18400; `{5020, 0, 2000}` → −2000; `{1930, 100, 0}` → 0.
  - `voucherMappingState`: all P&L rows assigned → mapped; some → partly; none → unmapped; only rows on 1930/2640 → `none`; a removed P&L row that is unassigned is ignored (→ mapped if the rest are assigned).
  - `normaliseText('  Vattenfall   NOV ')` → `'vattenfall nov'`.
  - A PGlite test that inserts rows and checks `select sum(signedAmountSql) where pnlRow` equals the JS sum over the same rows.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run them. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): shared amount rules`.

### Task 3: Categories and assignments

**Files:** Create `src/lib/ledger/categories.ts`, `src/lib/ledger/assignments.ts`; Tests: `categories.test.ts`, `assignments.test.ts`

**Interfaces — Consumes:** Task 1 tables, Task 2 `isPnlRow`, `logDecision` from `src/lib/decision-log.ts`.
**Produces:**
```ts
// categories.ts
export class CategoryNotFoundError extends Error {}
export class CategoryNameTakenError extends Error {}       // same name (case-insensitive) under the same parent
export class CategoryTooDeepError extends Error {}        // parent has a parent, or the category has children and gets a parent
export class CategoryInUseError extends Error { constructor(public readonly rowCount: number) }
export type CategoryNode = LedgerCategory & { depth: 0 | 1; rowCount: number; costOre: number; incomeOre: number };
export function listCategoryTree(db: Db, year?: number): Promise<CategoryNode[]>; // parent then its children, by name; counts/totals over P&L rows (of that year if given)
export function createCategory(db: Db, input: { name: string; parentId: string | null; actorUserId: string }): Promise<LedgerCategory>;
export function updateCategory(db: Db, input: { id: string; name: string; parentId: string | null }): Promise<LedgerCategory>;
export function deleteCategory(db: Db, input: { id: string; moveToCategoryId: string | null; actorUserId: string }): Promise<void>;
// assignments.ts
export class NotPnlRowError extends Error {}
export function assignRow(db: Db, input: { voucherRowId: string; categoryId: string | null; actorUserId: string }): Promise<boolean>; // null clears; returns changed
export function assignVoucher(db: Db, input: { voucherId: string; categoryId: string; actorUserId: string; onlyUnmapped: boolean }): Promise<number>; // rows changed
export function bulkAssign(db: Db, input: { voucherIds: string[]; categoryId: string; actorUserId: string }): Promise<number>; // onlyUnmapped = true
```

- [ ] **Step 1: Write failing tests.**
  - **Categories:**
    - create, then list in tree order;
    - creating "kök" next to "Kök" under the same parent → `CategoryNameTakenError`; the same name under a different parent is allowed;
    - a parent that has a parent → `CategoryTooDeepError`;
    - giving a parent to a category that has children → `CategoryTooDeepError`;
    - deleting a category with 3 assigned rows and `moveToCategoryId: null` → `CategoryInUseError` with `rowCount` 3;
    - deleting with `moveToCategoryId` moves the rows (with one `assign` log each), then deletes;
    - deleting a parent makes its children top level;
    - `rowCount`/`costOre` in `listCategoryTree(db, year)` count only that year's non-removed P&L rows;
    - empty or whitespace names are rejected.
  - **Assignments:**
    - `assignVoucher` sets only P&L rows (not 1930/2640) and returns their count;
    - with `onlyUnmapped: false` it overwrites a row already in another category;
    - `assignRow` on a 1930 row → `NotPnlRowError`;
    - `assignRow(null)` clears and logs `clear` with `{from, to: null}`;
    - *assigning the same category again logs nothing* (returns false/0, log count unchanged);
    - *bulkAssign leaves hand-mapped rows* (a row already in category B stays B, its unmapped sibling gets A);
    - every changed row writes exactly one `decision_log` row with `entity: 'ledger_assignment'`.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement. Write `assignedByUserId`, `assignedAt = now`, `source: 'manual'` on upsert (`onConflictDoUpdate` on `voucherRowId`). Run each service call in one `db.transaction`.
- [ ] **Step 4:** Run them. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): categories and manual assignment`.

### Task 4: Explorer queries

**Files:** Create `src/lib/ledger/explorer.ts`; Test: `explorer.test.ts`

**Interfaces — Consumes:** Task 2 `sql.ts`, Task 1 tables.
**Produces:**
```ts
export const PAGE_SIZE = 50;
export type ExplorerSort = 'date' | 'number' | 'amount';
export type ExplorerFilters = {
  year: number; q: string; month: number | null; account: number | null; costCentre: string | null;
  category: string | 'unmapped' | 'partly' | null; series: string | null; unmappedOnly: boolean;
  sort: ExplorerSort; dir: 'asc' | 'desc'; page: number;
};
export function parseExplorerFilters(sp: Record<string, string | string[] | undefined>, defaultYear: number): ExplorerFilters;
export function explorerHref(f: ExplorerFilters, patch: Partial<ExplorerFilters>): string; // '/ledger/explorer?…', omits defaults, resets page to 1 unless page is patched
export type FinancialYearOption = { fortnoxId: number; label: string; fromDate: string; toDate: string }; // label = fromDate year, or 'YYYY/YY' when the year spans two calendar years
export function listFinancialYears(db: Db): Promise<FinancialYearOption[]>; // newest first
export type ExplorerRow = {
  id: string; series: string; number: number; date: string; description: string;
  accounts: number[]; totalOre: number; state: VoucherMappingState;
  categories: { id: string; name: string }[]; changedInFortnox: boolean;
};
export function listVouchers(db: Db, f: ExplorerFilters): Promise<{ rows: ExplorerRow[]; count: number; incomeOre: number; costOre: number; page: number; pageCount: number }>;
export type VoucherDetailRow = FxVoucherRow & { accountName: string | null; costCentreName: string | null; fxProjectName: string | null; kind: RowKind | null; pnl: boolean; categoryId: string | null };
export type VoucherDetail = { voucher: FxVoucher; yearLabel: string; rows: VoucherDetailRow[]; state: VoucherMappingState; prevId: string | null; nextId: string | null };
export function getVoucherDetail(db: Db, voucherId: string): Promise<VoucherDetail | null>;
export function filterOptions(db: Db, year: number): Promise<{ accounts: { number: number; name: string }[]; costCentres: { code: string; name: string }[]; series: string[] }>; // only values used in that year
```
`changedInFortnox` = the voucher has a `removed` row that has an assignment. `month` filters on `substr(date, 6, 2)`. `q` matches `fx_voucher.description` or any row's `transactionInfo` with `ilike`; escape `%`, `_` and `\` first. Category filter: the id plus its children's ids. Prev/next are by (series, number) within the same year.

- [ ] **Step 1: Write failing tests.** Seed one year with these vouchers:
  - A1: income 3010 credit 50 000 / 1930 debit 50 000;
  - A2: cost 5020 debit 18 400 + 2640 debit 4 600 / 1930 credit 23 000;
  - A3: a 1930 → 1940 transfer;
  - B1: costs 5460 + 5020;
  - a voucher in another year.

  Assert:
  - no filters: count 4, `incomeOre` 50 000, `costOre` = the sum of the cost P&L rows, A2 `totalOre` 23 000;
  - `account=5020`: vouchers A2 and B1, `costOre` only the 5020 rows, `incomeOre` 0;
  - `category=<parent>` includes the child category's rows; `category=unmapped` totals only unassigned rows;
  - `unmappedOnly` drops fully mapped vouchers;
  - A3 has state `none`;
  - *search escapes LIKE wildcards and ignores case* (`q='%'` matches only a description containing `%`; `q='KÖK'` matches `kök`);
  - *listVouchers on an empty year* → `{rows: [], count: 0, incomeOre: 0, costOre: 0, page: 1, pageCount: 1}`;
  - *page past the end* (page 99) → the last page;
  - `parseExplorerFilters({year:'abc', page:'-3', account:'x', sort:'evil'}, 7)` → year 7, page 1, account null, sort `'date'`, dir `'desc'`;
  - `getVoucherDetail` gives account names from that year's `fx_account`, prev/next ids, and null for an unknown id;
  - `explorerHref` round-trips through `parseExplorerFilters`.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement. Do the summary in one aggregate over the matching rows, and the page in one voucher query with `count(*) over ()`. Either `json_agg` or a second `inArray` query is fine for accounts and categories per page.
- [ ] **Step 4:** Run them. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): explorer queries`.

### Task 5: Mapper query

**Files:** Create `src/lib/ledger/mapper.ts`; Test: `mapper.test.ts`

**Interfaces — Consumes:** Tasks 2 and 4 (`ExplorerFilters` is not reused).
**Produces:**
```ts
export const TO_MAP_LIMIT = 300;
export type ToMapFilters = { year: number; q: string; kind: RowKind | null; account: number | null };
export function parseToMapFilters(sp: Record<string, string | string[] | undefined>, defaultYear: number): ToMapFilters;
export type ToMapVoucher = { id: string; series: string; number: number; date: string; description: string; unmappedOre: number; kind: RowKind | 'mixed'; changedInFortnox: boolean };
export type ToMapGroup = { key: string; label: string; vouchers: ToMapVoucher[]; unmappedOre: number }; // key = normaliseText(description), label = newest voucher's description
export function listToMap(db: Db, f: ToMapFilters): Promise<{ groups: ToMapGroup[]; voucherCount: number; truncated: boolean; unmappedCostOre: number; unmappedIncomeOre: number }>;
```
`unmappedOre` sums `abs(signedAmount)` of the unassigned P&L rows. Groups are ordered by their newest voucher date, descending, and vouchers within a group too. The counters cover the whole year (ignoring `TO_MAP_LIMIT`).

- [ ] **Step 1: Write failing tests:**
  - "Vattenfall nov" and " VATTENFALL NOV" land in one group; "Vattenfall okt" is separate;
  - *listToMap excludes balance-only vouchers* and fully mapped vouchers;
  - a partly mapped voucher appears with only its unmapped amount;
  - `kind: 'income'` keeps only vouchers that have unmapped income rows;
  - a voucher with a removed row that has an assignment has `changedInFortnox` true;
  - the counters equal the explorer's `category=unmapped` totals for the same year.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): mapper to-map list`.

### Task 6: Graph aggregates

**Files:** Create `src/lib/ledger/graphs.ts`; Test: `graphs.test.ts`

**Interfaces — Produces:**
```ts
export type MonthPoint = { month: string; incomeOre: number; costOre: number; cumulativeResultOre: number }; // month 'YYYY-MM', every month of the financial year, zeros included
export function monthlyTotals(db: Db, year: number): Promise<MonthPoint[]>;
export type Ranked = { key: string; label: string; amountOre: number }; // last entry key 'other' when there are more than `limit`
export function topAccounts(db: Db, year: number, kind: RowKind, limit?: number): Promise<Ranked[]>;   // label '5020 El'; default limit 12
export function topSources(db: Db, year: number, kind: RowKind, limit?: number): Promise<Ranked[]>;    // key normaliseText(description), label newest original description
export type CategoryTotal = { categoryId: string | null; name: string; parentId: string | null; costOre: number; incomeOre: number }; // categoryId null = 'Unmapped'
export function totalsByCategory(db: Db, year: number): Promise<CategoryTotal[]>;
export function rollUpToTopLevel(rows: CategoryTotal[]): CategoryTotal[]; // pure: children folded into their parent
export type MonthCategoryPoint = { month: string } & Record<string, number | string>; // top-level category name (or 'Unmapped') -> costOre
export function monthlyCostByTopCategory(db: Db, year: number): Promise<{ points: MonthCategoryPoint[]; series: string[] }>;
export type Progress = { costOre: number; mappedCostOre: number; incomeOre: number; mappedIncomeOre: number };
export function mappingProgress(db: Db, year: number): Promise<Progress>;
```
The months come from the financial year's `fromDate`..`toDate`.

- [ ] **Step 1: Write failing tests** with the Task 4 fixtures and two categories (one with a child):
  - `monthlyTotals` has 12 points, and the sum of `costOre` equals the explorer's year `costOre` (same for income);
  - `cumulativeResultOre` of the last point = income − cost;
  - `topAccounts(…, 'cost', 1)` → `[top, {key: 'other', …}]` and the amounts sum to the year's cost;
  - `rollUpToTopLevel` folds a child into its parent and keeps Unmapped;
  - `monthlyCostByTopCategory`: the series includes `'Unmapped'`, and each point's values sum to that month's `costOre`;
  - *mappingProgress with no rows gives zeros* (all four values 0);
  - 8999 rows count nowhere.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): graph aggregates`.

### Task 7: Receipts from Fortnox

**Files:**
- Modify `src/lib/fortnox/client.ts`, `src/lib/fortnox/testing.ts`, and every fake client that spreads `unusedWrites` (find them with `grep -rln unusedWrites src`).
- Create `src/lib/ledger/voucher-files.ts`, `src/app/ledger/files/[id]/route.ts`.
- Tests: `src/lib/fortnox/client.test.ts` (add), `src/lib/ledger/voucher-files.test.ts`, `src/app/ledger/files/[id]/route.test.ts`.

**Interfaces — Produces:**
```ts
// client.ts
export type FxFileRef = { fileId: string; name: string };
// added to FortnoxClient:
listVoucherFiles(accessToken: string, voucher: FxVoucherKey): Promise<FxFileRef[]>;
listSupplierInvoiceFiles(accessToken: string, givenNumber: string): Promise<FxFileRef[]>;
getSupplierPaymentInvoiceNumber(accessToken: string, paymentNumber: string): Promise<string | null>;
downloadFile(accessToken: string, fileId: string): Promise<{ data: Buffer; contentType: string }>;
// testing.ts
export const unusedFileReads: Pick<FortnoxClient, 'listVoucherFiles' | 'listSupplierInvoiceFiles' | 'getSupplierPaymentInvoiceNumber' | 'downloadFile'>; // each throws 'not used'
// voucher-files.ts
export type VoucherFilesDeps = { client: FortnoxClient; storage: ImageStorage; accessToken: () => Promise<string> };
export function ensureVoucherFiles(db: Db, deps: VoucherFilesDeps, voucherId: string, opts?: { force?: boolean }): Promise<{ files: FxVoucherFile[]; error: string | null }>;
export function defaultVoucherFilesDeps(db: Db): VoucherFilesDeps; // createFortnoxClient(), getImageStorage(), () => getValidAccessToken(db, client)
export function getVoucherFile(db: Db, id: string): Promise<FxVoucherFile | null>;
```

Fortnox calls. The docs couldn't be read from here, so make them defensive:
- `listVoucherFiles`: `fetchAllPages('/voucherfileconnections?financialyear=<year>&voucherseries=<s>&vouchernumber=<n>')` over `VoucherFileConnections[]`. Then **filter client-side** on `VoucherSeries === series && Number(VoucherNumber) === number && (VoucherYear == null || VoucherYear === year)`, in case Fortnox ignores the filters. Map to `{ fileId: FileId, name: Name ?? FileId }`.
- `listSupplierInvoiceFiles`: `/supplierinvoicefileconnections?supplierinvoicenumber=<n>` over `SupplierInvoiceFileConnections[]`, filtered on `String(SupplierInvoiceNumber) === n`, with fields `FileId`, `Name`.
- `getSupplierPaymentInvoiceNumber`: `/supplierinvoicepayments/<n>` → `SupplierInvoicePayment.InvoiceNumber`, or null on a 404.
- `downloadFile`: a raw GET `/archive/<fileId>` through the limiter and `fetchWithRetry` (add a `fetchRaw` beside `fetchJson`). Take the content type from the response header. If it is missing or `application/octet-stream`, sniff the bytes: `%PDF-` → `application/pdf`, `FF D8 FF` → `image/jpeg`, `89 50 4E 47` → `image/png`, else `application/octet-stream`.

`ensureVoucherFiles`:
- If `filesCheckedAt` is set and `!force`, read the database only.
- Otherwise collect refs from:
  - the voucher's own connections (`origin: 'voucher'`);
  - when `referenceType === 'SUPPLIERINVOICE'`, `listSupplierInvoiceFiles(referenceNumber)`;
  - when it is `'SUPPLIERPAYMENT'`, the same via `getSupplierPaymentInvoiceNumber` (`origin: 'supplier_invoice'`).
- Download only refs whose `(voucherId, fileId)` isn't stored yet. Put each in storage at the key from Global Constraints and insert it with `onConflictDoNothing`. Then set `filesCheckedAt = now`.
- Any thrown error → `{ files: <already stored>, error: <short human message> }` with `filesCheckedAt` left unchanged. Write `NeedsReauthError` or a missing connection as "Fortnox isn't connected, so receipts can't be fetched."
- Store the file name sanitised the same way as the outlay receipt route.

- [ ] **Step 1: Write failing tests.**
  - **client** (fake fetch):
    - `listVoucherFiles` requests the expected URL and drops connections for other vouchers that the fake returns;
    - `downloadFile` returns the bytes and the header type, and sniffs a PDF when the header is octet-stream.
  - **voucher-files** (fake client + `LocalImageStorage` on a temp dir):
    - the first call downloads 2 files and sets `filesCheckedAt`;
    - the second call makes no client calls;
    - `force` with one new connection downloads only that one;
    - a SUPPLIERINVOICE voucher also stores the invoice's files with `origin: 'supplier_invoice'`;
    - the client throwing → `error` set, `filesCheckedAt` still null, earlier files still returned.
  - **route:**
    - a treasurer gets 200 with the stored content type and the `no-store` and `nosniff` headers;
    - a member without the role gets 404;
    - signed out gets 401;
    - an unknown id gets 404.

    Mock `getSessionUser` like `src/app/expenses/receipts` tests do, if they exist; otherwise use `vi.mock('@/lib/session')`.
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement. Add `...unusedFileReads` to every existing fake client so `tsc` passes.
- [ ] **Step 4:** Run `npx vitest run src/lib/fortnox src/lib/ledger src/app/ledger` and `npx tsc --noEmit`. Expect PASS.
- [ ] **Step 5:** Commit `feat(ledger): fetch voucher receipts from Fortnox once and store them`.

### Task 8: Navigation and Explorer pages

**Files:**
- Modify:
  - `src/components/finance-tabs.tsx` (add `/ledger/explorer` Explorer, `/ledger/mapper` Mapper, `/ledger/graphs` Graphs after Fortnox; widen `active`'s type);
  - `src/components/app-shell.tsx:45` (`also` += `'/ledger'`);
  - `src/components/menu-groups.ts` (the Money rows: Explorer "Browse the books", Mapper "Sort costs and income", Graphs "Where the money goes");
  - `src/lib/feedback/staff-paths.ts` (add `'/ledger'`).
- Create:
  - `src/app/ledger/page.tsx` (redirects to `/ledger/explorer`);
  - `src/app/ledger/explorer/page.tsx`;
  - `src/app/ledger/explorer/[voucherId]/page.tsx`;
  - `src/app/ledger/explorer/actions.ts`;
  - `src/components/ledger/category-picker.tsx`;
  - `src/components/ledger/explorer-filters.tsx`;
  - `src/components/ledger/voucher-files.tsx`.
- Tests: extend `src/lib/feedback/staff-paths` tests (`/ledger/explorer/x` is staff-only), plus menu tests if they exist.

**Interfaces — Consumes:** Tasks 3, 4, 7. **Produces (actions, `'use server'`, each `requireTreasurer()` then `revalidatePath('/ledger', 'layout')`):**
```ts
export async function assignVoucherAction(formData: FormData): Promise<void>; // voucherId, categoryId, overwrite ('1' → onlyUnmapped false)
export async function assignRowAction(formData: FormData): Promise<void>;     // voucherRowId, categoryId ('' clears)
export async function createCategoryAction(name: string): Promise<{ id: string; name: string }>; // top level, used by the picker's "Create …"
export async function recheckFilesAction(formData: FormData): Promise<void>;  // voucherId → ensureVoucherFiles(…, { force: true })
```
Errors redirect back with `?error=` like `src/app/budget/actions.ts`.

`CategoryPicker` (client): props `{ categories: { id: string; label: string }[]; name: string; defaultValue?: string | null; allowClear?: boolean; onCreate?: (name: string) => Promise<{ id: string; name: string }>; submitOnChange?: boolean }`. It is built on `src/components/ui/combobox.tsx` (see `src/app/boxes/[id]/member-picker.tsx` for usage). Labels are `Parent › Child`. When typed text matches nothing, it offers `Create "<text>"`.

Pages:
- **Explorer:** the layout and URL params from spec §7.1, built with `listFinancialYears`, `filterOptions`, `listVouchers` and `explorerHref`. Filters are a GET `<form>` (so they work without JS). The summary line reads `Shown: N vouchers · income X · costs Y`. Sortable column headers are links. Pagination is prev/next links.
- **Voucher detail:** spec §7.2. A "Set category for whole voucher" form (category picker plus an "Also replace rows already mapped" checkbox). A category picker per P&L row with `submitOnChange`. Removed rows are shown with `line-through opacity-60`. A `<Suspense>`-wrapped async `VoucherFiles` server component calls `ensureVoucherFiles(db, defaultVoucherFilesDeps(db), id)`: image thumbnails (`/ledger/files/<id>`) open in `yet-another-react-lightbox`, PDFs are links with `target="_blank"`, and there is a "Check Fortnox again" form. `notFound()` for an unknown id.
- Empty states: "Nothing synced from Fortnox yet. Connect and import on the Fortnox tab." (a link), and for an empty filtered result "No vouchers match these filters."

- [ ] **Step 1:** Write the failing staff-path test.
- [ ] **Step 2:** Run it. Expect FAIL.
- [ ] **Step 3:** Implement the nav changes, actions, components and pages.
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit` and `npm run lint`. Expect all green.
- [ ] **Step 5:** Commit `feat(ledger): explorer and voucher detail pages`.

### Task 9: Mapper page

**Files:** Create `src/app/ledger/mapper/page.tsx`, `src/app/ledger/mapper/actions.ts`, `src/components/ledger/to-map-list.tsx`; Test: none beyond Tasks 3/5 (UI is checked in Task 11).

**Interfaces — Consumes:** Tasks 3, 5, and `CategoryPicker` from Task 8.
**Produces:**
```ts
export async function bulkAssignAction(formData: FormData): Promise<void>;     // voucherId (repeated), categoryId
export async function saveCategoryAction(formData: FormData): Promise<void>;   // id? name parentId → create or update
export async function deleteCategoryAction(formData: FormData): Promise<void>; // id, moveToCategoryId?
```
Layout per spec §7.3:
- the counter line `N vouchers / X kr still unmapped this year` (cost and income separately);
- the Categories panel (`listCategoryTree(db, year)`), with row count and totals, inline rename and parent select (top-level categories only), and delete. When `rowCount > 0`, delete asks for "Move N rows to…";
- the To-map list (client component): one form, a checkbox per voucher, and a group checkbox that ticks its vouchers. A sticky bar holds the `CategoryPicker` plus **Assign to N selected**. Each voucher also has its own picker (`assignVoucherAction` with `onlyUnmapped`) and a link to the detail. A "changed in Fortnox" badge shows where needed. A note appears when `truncated`;
- filters as a GET form (year, q, kind, account).

- [ ] **Step 1:** Implement the page, actions and component.
- [ ] **Step 2:** Run `npx tsc --noEmit` and `npm run lint`. Expect them green.
- [ ] **Step 3:** Commit `feat(ledger): mapper page`.

### Task 10: Graphs page

**Files:** Create `src/app/ledger/graphs/page.tsx`, `src/components/ledger/charts.tsx`; adds `src/components/ui/chart.tsx` + the `recharts` dependency.

**Interfaces — Consumes:** Task 6.
- [ ] **Step 1:** `npx shadcn@latest add chart`. Then check `git status`: if `src/app/globals.css` changed, `git checkout src/app/globals.css`.
- [ ] **Step 2:** Read the dataviz skill before choosing colours. Build the client chart components from the existing palette tokens (`--teal`, `--sun`, forest; check `globals.css` for the full set): `IncomeCostChart({ points: MonthPoint[] })` (grouped bars plus a cumulative result line), `RankedBars({ rows: Ranked[]; kind: RowKind })`, `CategoryBars({ rows: CategoryTotal[] })` with a "show subcategories" toggle that uses `rollUpToTopLevel`, `MonthlyCategoryStack({ points, series })`, and `ProgressBars({ progress: Progress })`, which shows "No costs this year yet" when the total is 0. Tooltips show kr formatted with `src/lib/money.ts`. Charts get their amounts in kr (`oreToSek`), not öre.
- [ ] **Step 3:** Build the page: a year picker (GET form), then the charts in the order of spec §7.4. Top sources has a cost/income toggle via `?sources=income`. Show an empty state when the year has no P&L rows.
- [ ] **Step 4:** Run `npx tsc --noEmit`, `npm run lint` and `npm run build`. Expect them green.
- [ ] **Step 5:** Commit `feat(ledger): graphs page`.

### Task 11: Seed, visual check, PR

**Files (outside the repo):** Create `../tools/screenshots/seed-ledger.mts`; modify `../tools/screenshots/run-dev.sh` to run it after `seed-budget.mts`.

- [ ] **Step 1:** Write `seed-ledger.mts` (same style as `seed-budget.mts`). It creates:
  - financial year id 1 for 2026;
  - about 25 accounts (1930, 2640, 3010, 3890, 4010, 5020, 5410, 5460, 6250, 6570, 8310, 8999…) with Swedish names;
  - two cost centres;
  - about 60 vouchers over 2026 in series A/B, including repeats ("Vattenfall jan…dec", "Biltema"), a transfer, a voucher with a removed row, and a SUPPLIERINVOICE reference;
  - four categories (one with a child), with about half the vouchers assigned.

  Because `PLATFORM` doesn't redirect imports (AGENTS.md), copy the tools with the path rewritten to this worktree when running.
- [ ] **Step 2:** Start the dev server on its own port (`node_modules/.bin/tsx ./server.ts` on, say, 3461, with a fresh PGlite folder). Log in as `admin@example.org` and screenshot `/ledger/explorer`, a voucher detail, `/ledger/mapper` and `/ledger/graphs` at 1280 and 390 wide (`shoot-multi.mjs`). Read the PNGs and fix layout problems. In dev the Files section shows the "Fortnox isn't connected" message; that is expected.
- [ ] **Step 3:** Run the full checks: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run db:check`, `npm run build`. Expect all green.
- [ ] **Step 4:** Push the branch and open a PR. Its description lists what to check against real Fortnox after deploy: open a few vouchers that have receipts, including a supplier-invoice one, and confirm the files appear. The file endpoints in Task 7 could not be confirmed from the docs. Watch CI until it is green. Do not merge.

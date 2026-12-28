# User Story 8: Tabular View & CSV Export

## Use Case
As an applicant comparing 25 postings across four boards, I want a dense spreadsheet-style view of the same
filtered feed — one row per job, sticky headers, sortable columns — plus an `Export CSV` that writes exactly
those rows to a file Excel opens with intact columns, clickable links and correct UTF-8, so I can rank roles
offline instead of opening ten tabs.

## Stack
- `src/domain/jobTable.js` (new, pure): `TABLE_COLUMNS`, `csvCell`, `jobsToCsv`, `csvFileName`
- `src/http/routes/jobs.js`: `GET /api/jobs/export.csv`; `src/http/routes/meta.js`: `tableColumns`
- `src/http/router.js`: one added export, `sendCsv(res, body, fileName)` (the only non-JSON writer with headers)
- `public/index.html`, `public/styles.css`, `public/app.js`
- `node --test`

## What Already Exists (do not rebuild it)
- `public/` holds exactly three files and nothing else may be added to it.
- `public/app.js`: `el(tag, { className, text, attrs })` for building nodes, `state.jobs`, `state.filters`,
  `state.meta` (including `state.meta.sorts`), `loadJobs()` which owns the one query string, `filtersActive()`,
  `renderAll()`, `renderList()`, `renderRow(job)`, `selectJob(id, { focusHeading })`, `stageBadge(stage)`,
  `boardBadge(board)`, `boardOf(job)`, `relativeTime(iso)`. No `innerHTML` anywhere.
- `GET /api/jobs` returns `{ jobs: [...] }` filtered and sorted by `listJobs`; `GET /api/jobs/:id` is a
  three-segment GET route; the router matches routes **in registration order**.
- The job JSON of schema version 5 carries `title`, `company`, `url`, `stage`, `location`, `salary`, `notes`,
  `source`, `sponsorshipStatus`, `sourceBoard`, `sourceBoardUrl`, `minYearsExp`, `isContract`,
  `contractDurationMonths`, `earlyCareer`, `optCptStatus`, `sponsorEvidence`, `responsibilities`.
- `SORTS` (User Story 6) offers `title_asc`, `salary_desc`, `salary_asc`, `contract_priority` (User Story 12)
  and the rest; `listJobs` validates `sort` and the contract filters of User Story 12.

## Intended Architecture

### `src/domain/jobTable.js` — one column list, one CSV writer
Pure module: no I/O, no clock (the date arrives as an argument), no db, no `fetch`. It is the single source of
truth for the table headers and the CSV header row.

```js
export const TABLE_COLUMNS = Object.freeze([
  { id: 'title', label: 'Position' },
  { id: 'company', label: 'Company' },
  { id: 'isContract', label: 'Contract' },
  { id: 'earlyCareer', label: 'Early Career' },
  { id: 'board', label: 'Board' },
  { id: 'boardUrl', label: 'Board Link' },
  { id: 'jobUrl', label: 'Job Link' },
  { id: 'salary', label: 'Salary' },
  { id: 'location', label: 'Location' },
  { id: 'minYearsExp', label: 'Exp (yrs)' },
  { id: 'optCpt', label: 'OPT/CPT' },
  { id: 'sponsors', label: 'Sponsors' },
  { id: 'stage', label: 'Stage' },
  { id: 'responsibilities', label: 'Responsibilities' },
]);
```

- `csvCell(value)` → one RFC 4180 field: `null`/`undefined` → `''`; `\r\n` and `\r` normalised to `\n`; a value
  whose first character is `=`, `+`, `-`, `@` or a tab is prefixed with one apostrophe (formula-injection
  guard, so `=SUM(A1)` opens as text); then the field is wrapped in double quotes with internal quotes doubled
  when it contains `"`, `,` or `\n`, or starts or ends with a space. Nothing is ever removed from a value.
- `jobsToCsv(jobs)` → `'\uFEFF'` (UTF-8 BOM, once, so Excel reads `–`, `—` and accents) + the header row of
  `TABLE_COLUMNS` labels + one row per job in the order received, all joined by CRLF with a trailing CRLF.
  Cell text per column: `title`/`company`/`salary`/`location` → the raw string or `''`; `isContract` →
  `Yes (12m)` when `isContract && contractDurationMonths === 12`, `Yes` when `isContract`, else `No`;
  `earlyCareer` → `Yes` / `No` / `''` for `null`; `board` → `sourceBoard` or `''`; `boardUrl` / `jobUrl` → the
  raw URL or `''` (a real hyperlink in Excel); `minYearsExp` → the number or `''`; `optCpt` → `Yes` / `No` /
  `Unknown`; `sponsors` → `Confirmed` / `Likely` / `Unknown` / `No sponsorship`; `stage` → `Saved`, `Applied`,
  `Interviewing`, `Offer`, `Rejected`; `responsibilities` → the full stored text (inner newlines stay inside
  the quoted cell).
- `csvFileName(date)` → `job-tracker-YYYY-MM-DD.csv` from the **local** parts of the `Date` it is given
  (`getFullYear` / `getMonth` / `getDate`), never from `toISOString()`.

### `GET /api/jobs/export.csv`
- Registered in `src/http/routes/jobs.js` **before** `GET /api/jobs/:id`: both patterns have three segments and
  the router takes the first match, so the static segment wins only while it is registered first.
- The route builds its options with the **same** helper `GET /api/jobs` uses (`optionsFromQuery(url.searchParams)`
  → the `stage`, `q`, `sort`, `board` and User Story 3, 6 and 12 filter keys) and calls the same
  `listJobs(db, options)`. It does not re-implement a single filter, so the file always matches the screen.
- Responses: `200` with `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment;
  filename="job-tracker-YYYY-MM-DD.csv"` (the same name `csvFileName` returns), `Cache-Control: no-store`, body
  `jobsToCsv(jobs)`. An empty result is still a valid CSV: BOM + header row only.
- **How the bytes are written:** `src/http/router.js` gains one helper beside `sendJson` and `sendText` —
  `sendCsv(res, body, fileName)` — because today it has no non-JSON writer with headers. It is the only place
  that sets those headers:
  ```js
  export function sendCsv(res, body, fileName) {
    const buffer = Buffer.from(body, 'utf8');           // the BOM is part of `body`, not of the Buffer
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store',
    });
    res.end(buffer);
  }
  ```
  `fileName` is `csvFileName(new Date())` produced by the route, so header and body name the same day. Do not
  hand-roll `res.writeHead` inside the route, and do not send `Content-Length` as a string.
- A rejected option (bad `sort`, `sponsors` together with `sponsorship`, …) returns the ordinary JSON
  `400 VALIDATION_ERROR` — the error path is never CSV. An `AppError` thrown before `sendCsv` is written by the
  existing `sendError`, so the client sees the JSON envelope, not a broken file.
- `GET /api/meta` gains `tableColumns: TABLE_COLUMNS`; `jobTable.js` imports nothing Node-only, so `meta.js`
  may import it directly.

### UI
- **View toggle** in the toolbar, above the filter row: `#view-cards` and `#view-table`, two buttons in a
  `role="group"` labelled `View`, with `aria-pressed="true"` on the active one. Text `Cards` and `Table`.
  `state.view` is `'cards'` by default, read from `localStorage.getItem('appTracker.view')` and written back on
  every click (any value other than `'table'` means `'cards'`). **The card/detail view stays the default on a
  first load.**
- **The table** lives in a `#table-view` panel next to `#jobs-list`; whichever is not active carries `hidden`:
  `#table-wrap` (the scroll box) → `<table id="jobs-table">` → `<thead id="jobs-table-head">` and
  `<tbody id="jobs-table-body">`. `renderList()` gains one branch: when `state.view === 'table'` it renders the
  table and leaves `#jobs-list` empty, otherwise it renders the rows it renders today. `#table-empty` shows
  `emptyStateBlock(filtersActive())` when `state.jobs` is empty in table mode.
- **Headers are never hard-coded in `app.js`**: `renderTable()` iterates `state.meta.tableColumns` and writes
  each `th` text from `column.label`. Three headers are sortable, by `id`, through a small map: `title` →
  `title_asc`; `salary` → `salary_desc` / `salary_asc` (toggles); `isContract` → `contract_priority`. A
  sortable header is a `<button>` inside the `th`, with `aria-sort` set on the `th` (`ascending` /
  `descending` / `none`), and clicking it sets `state.filters.sort` and calls `loadJobs()` — the same path
  `#sort-select` takes, so the select and the arrow never disagree. Every other header is plain text.
- **Cells** are plain text built with `el()`, with the empty value shown as `—`; no anchors inside a row (the
  whole row is the control). Long values (`responsibilities`, links) are clipped by CSS with the full text in
  the `title` attribute so `Responsibilities` stays one line; a row has `tabindex="0"` and activates with
  Enter or Space as well as with a click, calling `selectJob(job.id, { focusHeading: false })` — the existing
  detail drawer opens, so nothing about editing changes.
- **`#export-csv`** is an `<a id="export-csv" class="button" href="/api/jobs/export.csv">Export CSV</a>`, not a
  button with a handler: `loadJobs()` sets its `href` to the same query string it fetches, with the path
  swapped to `/api/jobs/export.csv`, so the download always carries the active filters and sort and needs no
  JavaScript on click. `download` stays unset — the `Content-Disposition` header names the file.
- **Quick pills** in the toolbar, after the filter row: `#pill-contract-1yr` labelled `1-Yr Contract` sets
  `state.filters.isContract = true` and `state.filters.contractDuration = '12'`; `#pill-early-career` labelled
  `Early career` sets `state.filters.earlyCareer = true`. Each is a `<button aria-pressed>` that toggles its
  keys back to `false` / `''` on a second click, then calls `loadJobs()`. Both pills are hidden when
  `/api/meta.sorts` has no `contract_priority` id, like the contract filters of User Story 12.
  `state.filters` gains `contractDuration: ''` — the pill is that filter's only control — and
  `filtersActive()` counts all three keys.
- `public/styles.css` gains the table block only: `#table-wrap { overflow: auto; max-height: calc(100vh - 240px) }`,
  `#jobs-table { border-collapse: separate; border-spacing: 0; min-width: 1400px }`,
  `#jobs-table thead th { position: sticky; top: 0; z-index: 1; background: var(--panel);
  border-bottom: 1px solid var(--border) }`, the first column `position: sticky; left: 0; background: var(--panel)`,
  `#jobs-table td, #jobs-table th { font-variant-numeric: tabular-nums; text-align: left; vertical-align: top }`,
  a single-line clip on the `Responsibilities` cell, and the `tbody tr:hover` background. Colours come from the
  theme tokens only, so the table reads correctly in both themes (User Story 11).

## Intended Use Case
1. User opens `http://127.0.0.1:4317`: the card view renders, exactly as before; the toggle shows `Cards`
   pressed.
2. User clicks `Table`: 25 rows appear in one viewport, headers stay pinned while the body scrolls, and the
   `Position` column stays pinned while the table scrolls sideways.
3. User clicks the `Contract` header: rows re-sort by `contract_priority`, `#sort-select` shows
   `Contract (1-yr) first`, and the header carries `aria-sort="descending"`.
4. User clicks `1-Yr Contract`: only 12-month contracts remain in both the table and the count; clicking the
   pill again restores the feed.
5. User clicks `Export CSV`: `job-tracker-2026-12-23.csv` arrives with the same 25 rows and 14 columns, the
   `Board Link` and `Job Link` cells are clickable in Excel, and a `Responsibilities` cell containing commas,
   quotes and a line break opens intact in one cell.
6. User clicks a row: the detail drawer opens for that job; `Edit` works as it always did.

## Constraints
- Default view on load is `Cards`; the table is never the first thing a new user sees.
- Zero external dependencies, no build step, no new file in `public/`, no `innerHTML`, no inline handler.
- The CSV is generated on the server from `listJobs`, so it cannot drift from `GET /api/jobs`; the route is
  read-only and writes nothing.
- `GET /api/jobs/export.csv` must be registered before `GET /api/jobs/:id`; `tests/jobsApi.test.js` asserts
  that `GET /api/jobs/export.csv` reaches the CSV route and not the id route.
- No new environment variable, no outbound call, no AI call, no change to `public/index.html`'s existing ids
  or their labels.

## Best Case Scenario
A filtered feed (`isContract=1&contractDuration=12`, `Contract (1-yr) first`) exports to a CSV whose 14 headers
match the on-screen headers letter for letter, with a UTF-8 BOM, CRLF line endings, link cells that Excel
hyperlinks, no truncated responsibility text, and no cell that Excel evaluates as a formula.

## Suggested Tests
1. `tests/csv.test.js` (new): `csvCell` for a comma, a double quote, a newline, a CRLF pair, a leading/trailing
   space, `null`, `''`, `=SUM(A1)` → `'=SUM(A1)`, `-1+1` → `'-1+1`, `@x` → `'@x`, and a value that both needs a
   quote prefix and quoting; `jobsToCsv` header row equals `TABLE_COLUMNS` labels in order, the body starts
   with exactly one BOM, every line ends CRLF, an empty array yields BOM + header only, and the `isContract` /
   `earlyCareer` / `optCpt` / `sponsors` / `stage` cell texts follow the mapping above; `csvFileName` for
   `new Date(2026, 11, 23)` and `new Date(2026, 0, 5)` (zero padding, local parts).
2. `tests/jobsApi.test.js` (extended): `GET /api/jobs/export.csv` answers `200`, `text/csv; charset=utf-8`, a
   `Content-Disposition` naming `job-tracker-YYYY-MM-DD.csv`, a body that starts with `\uFEFF` and whose first
   line is the 14 labels; `?isContract=1&contractDuration=12` returns exactly the rows `GET /api/jobs` returns
   for the same query; `?sort=bogus` is a JSON `400` and not CSV; `/api/meta.tableColumns` has 14 entries with
   the ids and labels above.
3. `tests/uiGuards.test.js` (extended): `#view-cards`, `#view-table`, `#table-view`, `#table-wrap`,
   `#jobs-table`, `#jobs-table-head`, `#jobs-table-body`, `#table-empty`, `#export-csv`, `#pill-contract-1yr`
   and `#pill-early-career` exist in `index.html`; the two toggle buttons and the pills are static `<button>`
   markup carrying `aria-pressed`, `#export-csv` is a static `<a>` whose `href` starts `/api/jobs/export.csv`;
   the label strings `Cards`, `Table`, `Export CSV`, `1-Yr Contract` and `Early career` appear verbatim in
   `index.html`; `app.js` contains `appTracker.view`, reads the header from `state.meta.tableColumns`, and maps
   `title` / `salary` / `isContract` to the three sort ids; every new `getElementById` id exists in the page.
4. `npm test`: green. `tests/theme.test.js` is **not** edited by this story.

## Gate Impact
No schema change, no environment variable, one new source file (`src/domain/jobTable.js`), one new test file.
The suite is 21 files after this story.

# User Story 6: Board Sorting, Salary Sorting, F-1 Sponsorship Sorting & Metadata Filtering

## Use Case
As a job seeker comparing saved roles in Job Tracker, I want to sort my jobs by **board**, by **salary** and by **F-1 sponsorship likelihood**, and to narrow the feed with the structured metadata already stored on each row, so I can put sponsorship-friendly, better-paying roles at the top without scanning the list myself.

## Stack
- Node 24+ `node:sqlite`, zero npm dependencies, no build step
- Repository and route work: `src/repositories/jobsRepository.js`, `src/http/routes/jobs.js`, `src/http/routes/meta.js`, `src/server.js`
- New pure domain helper: `src/domain/salary.js` (no I/O, no clock, no db)
- UI: `public/index.html`, `public/styles.css`, `public/app.js`
- `node --test`

## What Already Exists (do not rebuild it)
- Schema **version 2** (shipped: `docs/epic/userstory 5.md`): `jobs` has 15 columns —
  `id, title, company, url, stage, location, salary, notes, source, bookmarked_at, applied_on, next_action_on, created_at, updated_at, source_board`.
- `GET /api/jobs` already accepts `stage`, `q`, `sort`, `board`; `GET /api/boards` already returns `{ boards: [{ board, count }] }`; `/api/meta.sorts` is generated from the `SORTS` array in `src/repositories/jobsRepository.js`.
- `SORTS` today: `updated_desc` (`Updated`), `created_desc` (`Newest`), `next_action_asc` (`Next action`), `title_asc` (`Title`); `SORT_SQL` is the whitelist map from sort id to `ORDER BY` text, and an unknown id raises `400 VALIDATION_ERROR` with `field: 'sort'`.
- `escapeLike(term)` (LIKE wildcards escaped with a backslash), `isValidDateOnly(value)` (`src/domain/dates.js`), `MAX_BOARD_LABEL = 80` (`src/domain/boards.js`), `AppError` + `validationError(message, field)`.
- The UI filter bar holds `#search`, `#stage-filter`, `#board-filter`, `#sort-select` (filled from `state.meta.sorts`), `state.filters = { stage, q, sort: 'updated_desc', board: '' }`, `renderFilters()` and `filtersActive()`; every control already clears the error banner and refetches `GET /api/jobs`.
- **`sponsorship_status` does not exist yet.** It arrives with User Story 3's migration `src/db/migrations/003_profile-and-job-metadata.sql` (`PRAGMA user_version` 2 → 3). Everything else this story needs is available on a version 2 database.

## Intended Architecture

### Sorting
Every new sort is one more id in `SORTS` and one more entry in the whitelist; `listJobs` still accepts nothing else, and an id outside the list is `400 VALIDATION_ERROR` (`field: 'sort'`). Missing values sort **last in both directions**; every tie-break ends `updated_at DESC, id DESC` so two requests with the same data always agree.

| id | label in `/api/meta` | ordered by |
| --- | --- | --- |
| `board_asc` | `Board (A–Z)` | SQL: `(source_board = '') ASC, source_board COLLATE NOCASE ASC, updated_at DESC, id DESC` — unattributed jobs last |
| `salary_desc` | `Salary (High–Low)` | JavaScript on `annualSalaryOf(salary)` descending, `null` last |
| `salary_asc` | `Salary (Low–High)` | JavaScript on `annualSalaryOf(salary)` ascending, `null` last |
| `sponsorship_desc` | `F-1 Sponsorship` | SQL rank `confirmed` 3, `likely` 2, `unknown` 1, `unlikely` 0, anything else last |
| `sponsorship_asc` | `F-1 Sponsorship (Least first)` | the same rank ascending, unknown/blank still last |

- `board_asc` is plain SQL and needs no schema change: `source_board` is already indexed and `''` means unattributed.
- **Salary** is free text typed by the user (`$130K–$145K`, `$45/hr`, `120000`, `DOE`, blank) and is never stored twice: `annualSalaryOf(text)` in `src/domain/salary.js` parses it, and `listJobs` orders the filtered rows in JavaScript. A derived `salary_sort_annual` column is deliberately **not** added — `salary` is editable by `PATCH /api/jobs/:id` and never touched by an import, so a stored copy would need maintenance on every write for a single user's job list, which is a few hundred rows at most. The two salary ids live in a second whitelist (`JS_SORTS`) next to `SORT_SQL`; the SQL issued for them still uses the neutral `updated_at DESC, id DESC` order, and the JavaScript sort compares `updatedAt` and `id` explicitly as its tie-break rather than relying on sort stability.
- **Sponsorship** ranking is one `CASE` expression, so it stays a SQL `ORDER BY` like every other sort: `confirmed` 3, `likely` 2, `unknown` 1, `unlikely` 0, and any other value (including `''` from a hand-written row) sorted last in both directions.

### Capability guard for the sponsorship column
`listJobs` and `/api/meta` must work unchanged on a **version 2** database that has no `sponsorship_status` column, and must never answer `500`.
- `jobColumnSet(db)` returns the `PRAGMA table_info(jobs)` column names, cached in a module-level `WeakMap` keyed by the database handle (the schema cannot change while a process is open).
- `SORTS` entries may carry `requires: 'sponsorship'`; `sortsFor(db)` filters `SORTS` down to the entries whose requirement is present, and `registerMetaRoutes` is given `{ config, db }` in `src/server.js` so `/api/meta.sorts` lists only the sorts this database can actually run. On version 2 the sponsorship ids simply do not appear, and `#sort-select` (which is filled from `/api/meta.sorts`) does not offer them.
- `listJobs` rejects an unavailable sort id with `400 VALIDATION_ERROR` (`field: 'sort'`, message listing the allowed ids) and an unavailable `sponsorship` filter with `400 VALIDATION_ERROR` (`field: 'sponsorship'`). No query is ever built from a missing column.

### Salary parsing (`src/domain/salary.js`, pure)
`annualSalaryOf(text)` returns a whole, annualised amount or `null`, and never throws. In order:
1. Not a string, or no digit in it → `null` (`DOE`, `Negotiable`, `''`, `null` → `null`).
2. Every number token `\d[\d,]*(?:\.\d+)?` optionally followed by `k`/`K` (×1 000) or `m`/`M` (×1 000 000), commas stripped.
3. The **first** number in the string is the sort key — the range's lower bound, so `$130K–$145K` → 130 000.
4. Period from the first period word at or after that number, looked for in the next 24 characters: `hr`, `hour`, `hourly`, `day`, `daily`, `wk`, `week`, `weekly`, `mo`, `month`, `monthly`, `yr`, `year`, `yearly`, `annum`, plus the `/hr`-style forms. Multipliers: hour ×2 080, day ×260, week ×52, month ×12, year/annum ×1. No period word → annual, **except** a value below 1 000, which is read as an hourly rate (×2 080) because no annual salary is under four figures; `45` and `$45/hr` therefore agree.
5. A parse of `0` → `null` (a zero salary means "not stated"); round to the nearest integer.
6. Currencies are **not** converted: `$90k`, `€90k` and `£90k` compare equal, because the symbol is ignored and the app has no exchange rates. The detail pane still shows the raw `salary` text; the parse is only a sort key.

### Metadata filtering (`GET /api/jobs`)
The existing `stage`, `q` and `board` filters stay exactly as they are. The new parameters are all optional, all whitelisted, all **AND**-ed with the rest, and an empty value means "not set" (the v1 convention). Validation stays in the repository, where `stage`, `sort` and `board` already live, and the route keeps passing trimmed strings:

| param | accepted | matches |
| --- | --- | --- |
| `sponsorship` | comma-separated `confirmed`, `likely`, `unknown`, `unlikely`, `f1_friendly` (case-insensitive, trimmed); `f1_friendly` expands to `confirmed,likely` | `sponsorship_status IN (…)` |
| `location` | any text | `lower(location) LIKE '%' || ? || '%' ESCAPE '\'` — case-insensitive substring, wildcards escaped by `escapeLike` |
| `company` | any text | the same on `company` |
| `source` | comma-separated `brave_bookmarks`, `manual` | `source IN (…)` |
| `hasSalary` | exactly `1` | `length(trim(salary)) > 0` |
| `appliedAfter` | `YYYY-MM-DD` per `isValidDateOnly` | `applied_on >= ?` (inclusive) |
| `appliedBefore` | `YYYY-MM-DD` | `applied_on <= ?` (inclusive) |

- Anything else in a whitelisted param is `400 VALIDATION_ERROR` with the matching `field` (`sponsorship`, `source`, `hasSalary`, `appliedAfter`, `appliedBefore`). Unknown query parameters stay ignored, as in v1.
- Rows whose `applied_on` is `NULL` drop out when `appliedAfter` or `appliedBefore` is used. That is ordinary SQL comparison, not a special rule, and it is what "applied since March" has to mean.
- `source` and `sponsorship` accept a comma-separated list because that is the shape `stage` takes in User Story 3; a single-value request (`?sponsorship=f1_friendly`) is just the one-token case.
- The whole feed query is still one `SELECT ${JOB_COLUMNS} FROM jobs WHERE … ORDER BY …` with `?` placeholders; no filter value is ever concatenated into SQL, and `lower()` is applied to both sides so the filters behave case-insensitively.

### UI
- `#sort-select` needs no new code: it is built from `state.meta.sorts`, so the five new options appear as soon as `/api/meta` lists them, and the sponsorship options stay hidden on a version 2 database.
- Three compact controls join the filter bar, in this order, with these exact labels: `#sponsorship-filter` — a `Sponsorship` select whose first option is `All` and whose other options are `F-1 friendly` (value `f1_friendly`), `Confirmed`, `Likely`, `Unknown`, `Unlikely`; `#source-filter` — a `Source` select with `All`, `Brave import` (value `brave_bookmarks`), `Manual` (value `manual`); `#has-salary` — a checkbox labelled `Has salary`.
- `state.filters` gains `sponsorship: ''`, `source: ''` and `hasSalary: false`; `loadJobs` sets `sponsorship`, `source` and `hasSalary=1` on the query string only when they are set; `filtersActive()` counts them so the empty state still says `No matches`; `renderFilters()` hides `#sponsorship-filter` when `/api/meta.sorts` contains no sponsorship id.
- Every new control follows the existing wiring: `change` → `clearErrorBanner()` → update `state.filters` → `loadJobs()`. Sorting is server-side only; the front end never re-sorts `state.jobs`.
- If User Story 1 has shipped first, the controls live in its filter pill bar instead of the v1 filter row; the ids, the option values and the labels above stay exactly as listed.

## Intended Use Case
1. User opens `http://127.0.0.1:4317`: the list loads with no error banner, and `Sort` offers `Updated`, `Newest`, `Next action`, `Title`, `Board (A–Z)`, `Salary (High–Low)` and `Salary (Low–High)` — plus the two sponsorship options on a version 3 database.
2. User picks `Salary (High–Low)`: `$130K–$145K` sorts above `$45/hr` (93 600), and blank or `DOE` rows stay at the bottom.
3. User picks `Board (A–Z)`: attributed jobs group by board label, unattributed ones last.
4. User sets `Sponsorship` to `F-1 friendly`: only `confirmed`/`likely` rows remain; adding `Stage = saved` and the `LinkedIn` board narrows further, and clearing the selects restores the full feed.
5. User reloads the page: the same list comes back, because every sort and filter is part of the query string the refresh re-issues, and the select still shows what was chosen.

## Constraints
- Keep `package.json` free of `dependencies` and `devDependencies`; Node built-ins only; no build step.
- `src/import/braveBookmarks.js` stays strictly read-only and is not edited by this story; imports keep their existing meaning (`found` / `inserted` / `skipped` unchanged, `updated_at` never written by an import, `sourceBoard` still importer-owned and ignored by `PATCH /api/jobs/:id`).
- All `ORDER BY` text and every column name comes from a fixed whitelist; filter values only ever travel as `?` parameters.
- Blank, unparseable or exotic `salary` text, a missing `sponsorship_status` column and unknown query parameters must never produce a `500`.
- The new sorts and filters are read-only views: no schema change, no migration, no new environment variable.
- Public copy stays within v1 copy plus the labels quoted in this story (and the ones User Story 1 quotes).

## Best Case Scenario
A mixed feed — `$130K–$145K`, `$45/hr`, `120000`, blank salary, `DOE`, `confirmed` next to `unknown` next to blank sponsorship, three boards plus unattributed rows — sorts deterministically in every direction with the gaps at the bottom, `/api/boards` answers `200`, reloading keeps the chosen sort and filters, and a version 2 database keeps working with the sponsorship options simply absent.

## Suggested Tests
1. `tests/salary.test.js` (new): `annualSalaryOf` table — `$130K–$145K` → 130000, `$45/hr` → 93600, `45` → 93600, `45000` → 45000, `$120,000 - $150,000` → 120000, `12k/mo` → 144000, `£90k` → 90000, `1.5M` → 1500000, and `DOE` / `''` / `null` / `0` / `—` → `null`.
2. `tests/jobsSort.test.js` (new): `sort=board_asc` (unattributed last, case-insensitive), `sort=salary_desc` and `sort=salary_asc` (blanks and `DOE` last in both directions, tie-break by `updated_at DESC, id DESC`), `sort=sponsorship_desc` (`confirmed` → `likely` → `unknown` → `unlikely` → blank) and `sort=sponsorship_asc`, an unknown sort id → `400` with `field: 'sort'`, and the four v1 sorts unchanged.
3. `tests/jobsFilters.test.js` (new): `sponsorship=f1_friendly` and `sponsorship=likely,confirmed` return the same rows; `location` and `company` are case-insensitive substrings and a `%` or `_` in the term matches literally; `source=brave_bookmarks`, `hasSalary=1`, `appliedAfter`/`appliedBefore` inclusive bounds and their effect on `applied_on IS NULL`; `board` + `stage` + `sponsorship` + `q` combined; each invalid value → `400` naming its `field`.
4. `tests/jobsApi.test.js` (extended): `/api/meta.sorts` lists the nine ids with their labels; every new query parameter round-trips through the route; the existing exact-shape assertions are updated.
5. `tests/persistence.test.js` (extended): on a version 2 database `/api/meta.sorts` omits the two sponsorship ids and `GET /api/jobs?sort=sponsorship_desc` and `?sponsorship=likely` answer `400` (never `500`); a version 3 database that has `sponsorship_status` offers both.
6. `tests/uiGuards.test.js` (extended): `#sponsorship-filter`, `#source-filter` and `#has-salary` exist in `index.html`, every `getElementById` id in `app.js` exists in the page, the five new sort labels and the filter option labels are present verbatim in `app.js`, and every new control calls `clearErrorBanner()` before refetching.

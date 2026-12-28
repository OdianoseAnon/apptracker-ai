# EPIC: Job Tracker Phase 2 — Tabular View, Job-Page Parser, Alert Ingestion & Office Theme

> **Status: superseded - do not implement as written.** The SQLite layer this pack builds on
> (`src/db/`, `src/repositories/`, `/api/jobs`, schema versions 3-6) was removed in the browser-storage pivot:
> all job data now lives in `localStorage` (`public/storage.js`), the server is stateless, and the API is
> `GET /api/health` + `GET /api/imports/brave` only. See `docs/PIVOT-BROWSER-STORAGE.md` and `README.md`.
> The five stories below are kept as a record of the intent; anything that touches the database, the job
> routes or `node:sqlite` no longer applies.

## Overall Goal
Add five capabilities to Job Tracker on top of the shipped v2 workspace — a spreadsheet-style table with CSV
export, an opt-in job-page parser, credential-free job-alert ingestion, a business-casual light theme, and the
metadata columns, filters and sorts the first three read — without breaking an invariant the app already keeps:
zero npm dependencies, Node 24+ built-ins only, SQLite via `node:sqlite`, a loopback-only server, no build
step, a strictly read-only Brave bookmark import, and no AI call of any kind.

## Preconditions
- The v2 pack (`docs/epic/EPIC.md`, `docs/epic/PROMPT-v2.md`) has landed: `PRAGMA user_version` is 3,
  `user_profile` exists, and `jobs` carries the eleven User Story 3 columns (`work_mode`, `employment_type`,
  `seniority`, `min_years_exp`, `applicants_label`, `company_industry`, `company_stage`, `posted_at`,
  `sponsorship_status`, `is_favorite`, `is_hidden`).
- User Story 6 (`docs/epic/userstory 6.md`) has landed: `src/domain/salary.js` (`annualSalaryOf`), the `SORTS`
  array with its `requires` capability gate, `sortsFor(db)`, `jobColumnSet(db)` and the metadata filters exist.
- User Story 7 (`docs/epic/userstory 7.md`) has landed: `PRAGMA user_version` is 4 (`004_manual-boards.sql`),
  `source_board_url` and `source_board_manual` exist, `/api/meta.boardPresets` exists.
- `npm test` is green. The suite is **19** files: the 15 of `PROMPT-v2.md` G1, plus `salary.test.js`,
  `jobsSort.test.js` and `jobsFilters.test.js` (User Story 6), plus `migrationManualBoards.test.js`
  (User Story 7).

If any precondition is false, stop: these five stories assume the columns, the sort gate and the board columns
already exist, and none of them re-creates what an earlier story shipped.

## Stories
| # | File | What it adds | Schema |
| --- | --- | --- | --- |
| US-11 | `userstory 11.md` | business-casual light palette (crisp white + slate/slate-blue); dark mode untouched | none |
| US-12 | `userstory 12.md` | OPT/CPT, sponsor evidence, responsibilities, contract and early-career columns; `contract_priority` sort; the Phase 2 filters | `005_phase2-job-metadata.sql`, version 5 |
| US-8 | `userstory 8.md` | `Cards` / `Table` view toggle, sticky-header table, `Export CSV` (`GET /api/jobs/export.csv`) | none |
| US-9 | `userstory 9.md` | opt-in `POST /api/jobs/:id/scrape` (dry run) + pure `src/domain/jobParser.js` | none |
| US-10 | `userstory 10.md` | credential-free alert ingestion: `.eml` inbox folder + pasted digest | `006_alert-ingest.sql`, version 6 |

## Execution order and why
1. **US-11** first: it is `public/styles.css` plus the light-palette assertions in `tests/theme.test.js`, and it
   touches nothing the other four read. Doing it first means the table of US-8 is styled once, on the final
   palette.
2. **US-12** second: it is the only migration before US-10, and it is what makes the `Contract`, `Early Career`,
   `OPT/CPT`, `Sponsors` and `Responsibilities` columns of US-8 hold anything. It also adds the
   `contract_priority` sort id and the filters the two quick pills of US-8 set.
3. **US-8** third: read-only UI and one read-only CSV route over fields US-12 just added. No schema change, no
   migration, no new outbound call.
4. **US-9** fourth: the parser writes the fields US-12 added, through the ordinary `PATCH /api/jobs/:id`
   surface. Nothing is written by the scrape route itself.
5. **US-10** last: it adds step 6 and a second importer, and it is the only story that reads files the user
   drops on disk.

## Schema steps
| step | file | version | story | contents |
| --- | --- | --- | --- | --- |
| 5 | `src/db/migrations/005_phase2-job-metadata.sql` | 5 | US-12 | six additive `ALTER TABLE jobs ADD COLUMN` plus two indexes |
| 6 | `src/db/migrations/006_alert-ingest.sql` | 6 | US-10 | one additive `ALTER TABLE jobs ADD COLUMN` plus one index |

Both files follow `docs/04` §5 and the shape of `002_boards.sql`: plain `ALTER TABLE jobs ADD COLUMN` and
`CREATE INDEX IF NOT EXISTS`, nothing dropped, renamed or rewritten, existing rows keep every value and read
the new columns' defaults. `PRAGMA user_version` ends at **6**. The step list in `src/db/migrate.js` stays
gapless (1, 2, 3, 4, 5, 6) and `SCHEMA_VERSION` is derived from it, so nothing in `migrate.js` changes except
two `STEPS` entries.

## Existing files the pack touches
Five new modules are listed below; these files that already exist are edited, each by the story named:
`src/http/router.js` (`sendCsv`, US-8), `src/http/routes/jobs.js` (`export.csv` US-8, `scrape` US-9, the new
fields and filters US-12), `src/http/routes/meta.js` (`tableColumns` US-8, new sorts and filter lists US-12),
`src/http/routes/imports.js` (`POST /api/imports/alerts`, US-10), `src/server.js` (the optional `fetchJobPage`
argument, US-9), `src/repositories/jobsRepository.js` (six columns, the new sort and the filters, US-12),
`src/db/migrate.js` (two `STEPS` entries, US-12 and US-10), `public/styles.css` (US-11, US-8, US-12),
`public/index.html` and `public/app.js` (US-8, US-9, US-10, US-12), and `tests/theme.test.js` (US-11 only).
`src/import/braveBookmarks.js` and `src/domain/url.js` are not edited by any of the five.

## Decided cross-story contract
These are the seams the five stories above share. Where a story's prose and this table disagree, this table
wins.

| # | Decision |
| --- | --- |
| P1 | **No new sponsorship column.** The tri-state lives in the User Story 3 column `sponsorship_status` (`confirmed` / `likely` / `unknown` / `unlikely`). The parser sets `unlikely` for an explicit refusal, `likely` for an explicit offer, `unknown` otherwise, and stores the matched sentence in the new `sponsor_evidence` TEXT column. There is no `sponsors` column and no boolean `sponsors` field on a job. |
| P2 | **`sponsors=true\|false\|unknown` is a read-only alias** over `sponsorship_status` on `GET /api/jobs` and `GET /api/jobs/export.csv`: `true` → `confirmed,likely`, `false` → `unlikely`, `unknown` → `unknown`. The `sponsorship` filter of User Story 6 keeps its own meaning, and a request that sends both `sponsors` and `sponsorship` is `400 VALIDATION_ERROR` with `field: 'sponsors'`. |
| P3 | **No stored salary columns.** User Story 6 recorded the decision that `salary` is free text typed by the user and is never stored twice; `annualSalaryOf(text)` in `src/domain/salary.js` is the one parser. The `minSalary` filter of US-12 is therefore applied in JavaScript on the rows the SQL `WHERE` already returned, exactly as the two salary sorts of User Story 6 are. |
| P4 | **Reuse, do not re-add.** `min_years_exp` (JSON `minYearsExp`, US-3) is the years-of-experience column; `employment_type` (US-3) is the employment-type enum and already contains `contract` and `temp`; `url` is the job link and `source_board_url` (US-7) is the board link; `title` is the position title; `board` and `q` already exist on `GET /api/jobs`. US-12 adds only what genuinely does not exist. |
| P5 | **The contract factor is three columns**, not a new enum: `is_contract` (`0` or `1`, NOT NULL, default 0), `contract_duration_months` (INTEGER, nullable, 1–60), `early_career` (`0` or `1`, nullable). `employment_type` stays the enum and `is_contract` is the fast flag that also carries a duration; the parser sets both when it recognises contract wording. |
| P6 | **`earlyCareer=1` matches `early_career = 1 OR seniority IN ('intern','new_grad')`** so a row whose seniority the user typed as `New Grad` counts as early career without the parser touching it; `earlyCareer=0` is the strict complement (`COALESCE(early_career, 0) = 0 AND seniority NOT IN ('intern','new_grad')`). |
| P7 | **`source` is not widened.** `jobs.source` carries `CHECK (source IN ('manual','brave_bookmarks'))` from v1 and SQLite cannot widen a `CHECK` without rebuilding the table, which `docs/04` §4 (B-7) and the gates forbid here. Alert-ingested rows store `source = 'manual'` and mark themselves with the new `ingest_origin` column (`''` or `'email_alert'`, JSON `ingestOrigin`). |
| P8 | **No IMAP, no credentials, ever.** Alert ingestion is the `.eml` inbox folder `data/alert-inbox/` (already ignored by `.gitignore`'s `data/`) plus a paste endpoint. No password, token or app password is stored, read, logged, committed or pasted into a prompt; no new environment variable is read — the inbox path is derived from `config.dbPath`. |
| P9 | **One module may call `fetch`**: `src/enrich/jobPageFetcher.js`, and only from `POST /api/jobs/:id/scrape`. The `PROMPT-v2.md` G3 line `fetch\(|http\.request|https\.request` is narrowed to "no hit outside that one file", not deleted. |
| P10 | **The scrape route is a dry run.** `POST /api/jobs/:id/scrape` returns the parsed preview and writes nothing; the user confirms by sending the fields it returned through `PATCH /api/jobs/:id`. A scrape and a confirm never touch `source_board`, `source_board_url` or `source_board_manual`. |
| P11 | **`GET /api/jobs/export.csv` is registered before `GET /api/jobs/:id`** in `src/http/routes/jobs.js`: the router matches in registration order and both patterns have three segments, so the static segment only wins while it comes first. |
| P12 | **One column list drives the table and the CSV**: `TABLE_COLUMNS` in `src/domain/jobTable.js`, exposed as `/api/meta.tableColumns`. The front end builds `<thead>` from `state.meta.tableColumns`; it never hard-codes a header label. |
| P13 | **Everything new is additive and gated.** Every column US-12 adds is read through the `jobColumnSet(db)` capability gate User Story 6 introduced: on a database below version 5 the new sort and filters are absent from `/api/meta` and answer `400 VALIDATION_ERROR`, never `500`. |
| P14 | **No `innerHTML`, no `eval`, no inline handler** in `public/app.js`: `tests/theme.test.js` asserts the string `innerHTML` never appears in the file. Parsed web text (`responsibilities`, `sponsor_evidence`, alert titles) is untrusted and is rendered with `el()` / `textContent` only. |

## Security rules that bind all five stories
- **Loopback only.** `JOBTRACKER_HOST` stays validated to `127.0.0.1` / `localhost` / `::1`; no CORS header is
  added; no asset is loaded from another origin; no cookie or session is introduced.
- **No secrets anywhere.** No password, app password, IMAP token, OAuth token or API key is written into the
  repository, `data/`, SQLite, a docs file, a prompt or a log line. Nothing in the app reads a `.env` file;
  `config.js` keeps reading only its five `JOBTRACKER_*` variables.
- **Outbound traffic is opt-in, single-page and guarded.** Only US-9 leaves the machine, only when the user
  clicks `Parse URL` on one job, and only after the URL passes the SSRF guard of `userstory 9.md`.
- **Untrusted text stays text.** HTML from a job page or an alert email is stripped to plain text in the parser;
  it is never injected as markup.
- **Read-only stays read-only.** `src/import/braveBookmarks.js` is not edited by any Phase 2 story, and the new
  alert importer obeys the same rule: it reads files and writes rows, never the other way round.
- **Manual board choice wins.** No Phase 2 path writes `source_board_manual` or `source_board_url`, and no
  path overwrites the board of a row that already exists: the alert importer (US-10) fills `source_board` on a
  **newly inserted** row only, with the column's default `source_board_manual = 0`, and the scrape route (US-9)
  never touches any of the three board columns. `source_board_manual = 1` still means "no later import touches
  this".

## What Phase 2 supersedes in the earlier gates
`PROMPT-v2.md` G1, G3 and G5 and `PROMPT-us7.md` H1 describe the pass that was current when they were written.
Once Phase 2 has landed:
- **Test inventory** is **24** files: the 19 above plus `csv.test.js`, `jobParser.test.js`, `scrapeRoute.test.js`,
  `alertIngest.test.js` and `migrationPhase2.test.js`.
- **`src/` gains five files**: `src/domain/jobTable.js`, `src/domain/jobParser.js`,
  `src/enrich/jobPageFetcher.js`, `src/import/alertDigests.js` and `src/repositories/alertsRepository.js`.
- **The G3 `fetch\(` line** no longer comes back empty: `src/enrich/jobPageFetcher.js` matches it and nothing
  else in `src/` does.
- **`PRAGMA user_version`** is 6, and `tests/persistence.test.js` names 6.
- No earlier document is edited for this: `docs/01`–`docs/05`, `EPIC.md`, `PROMPT-v2.md`, `PROMPT-us7.md` and
  `userstory 1.md`–`userstory 7.md` stay as they are.

## Non-Goals
- No IMAP, POP3 or Gmail API client, no OAuth flow, no app password, no mail library.
- No automated job submission, no login, no CAPTCHA or anti-bot circumvention, no bulk crawling, no headless
  browser, no scheduled or background fetching.
- No AI call: no DeepSeek, OpenAI or other model, no scoring, no drafting (`docs/04` §3 stays a sketch).
- No npm dependency, at runtime or in tests; no build step; no TypeScript.
- No multi-user auth, cloud sync, telemetry or analytics.
- No change to the card/detail view being the default view on load.

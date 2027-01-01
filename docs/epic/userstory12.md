# User Story 12: Phase 2 Metadata — OPT/CPT, Sponsorship Evidence, Contract Factor & Filters

## Use Case
As an applicant hunting for a one-year contract role that accepts OPT and does not rule out sponsorship, I want
every posting to carry checkable metadata — does it accept OPT/CPT, what proof do I have about sponsorship, is
it a contract, how long is the contract, is it early career, what are the responsibilities, how many years does
it ask for, what does it pay — and I want to filter and sort on those fields in both views, so no dead-end
posting survives the filter bar and no viable one is buried.

## Stack
- Node 24+ `node:sqlite`, zero npm dependencies, no build step
- Migration `src/db/migrations/005_phase2-job-metadata.sql`, step 5 in the `STEPS` list of `src/db/migrate.js`
  (`PRAGMA user_version` 4 → 5)
- `src/repositories/jobsRepository.js` (`JOB_COLUMNS`, `FIELD_COLUMNS`, `mapJob`, `normalizeFields`, `SORTS`,
  `SORT_SQL`, `listJobs`), `src/http/routes/jobs.js`, `src/http/routes/meta.js`, `src/server.js`
- `src/domain/salary.js` (User Story 6) — the only salary parser
- `public/index.html`, `public/styles.css`, `public/app.js`
- `node --test`

## What Already Exists (do not rebuild it)
- **Schema version 4** (shipped: `docs/epic/epicOverview.md`, `userstory3.md`, `userstory7.md`): `jobs` carries
  `id, title, company, url, stage, location, salary, notes, source, bookmarked_at, applied_on, next_action_on,
  created_at, updated_at, source_board, work_mode, employment_type, seniority, min_years_exp, applicants_label,
  company_industry, company_stage, posted_at, sponsorship_status, is_favorite, is_hidden, source_board_url,
  source_board_manual`; `stage_events`, `import_runs`, `board_sources` and `user_profile` exist.
- `GET /api/jobs` accepts `stage`, `q`, `sort`, `board` (v1), then `location`, `industry`, `workMode`,
  `employmentType`, `seniority`, `sponsorship` (with `f1_friendly`), `favoritesOnly`, `includeHidden`, `overdue`,
  `source`, `hasSalary`, `appliedAfter`, `appliedBefore` (User Stories 3 and 6).
- `SORTS` holds the nine ids of User Story 6 (`updated_desc`, `created_desc`, `next_action_asc`, `title_asc`,
  `board_asc`, `salary_desc`, `salary_asc`, `sponsorship_desc`, `sponsorship_asc`), each optionally carrying a
  `requires` capability key that `sortsFor(db)` checks against `jobColumnSet(db)`; `/api/meta.sorts` is
  generated from `sortsFor(db)`.
- `src/domain/salary.js` exports `annualSalaryOf(text)` → whole annual amount or `null`; `listJobs` already
  applies a JavaScript pass for the two salary sorts.
- `escapeLike(term)`, `validationError(message, field)`, `AppError`, `normalizeFields(input, partial,
  presetUrlOf)` and the "unknown keys are ignored, absent fields are left out" convention.
- **The `jobs` table has no `opt_cpt_status`, no `sponsor_evidence`, no `responsibilities`, no `is_contract`, no
  `contract_duration_months` and no `early_career` column.** That is this story's migration.

## Intended Architecture

### Migration step 5 — `src/db/migrations/005_phase2-job-metadata.sql`
Additive only, the shape of `002_boards.sql`: nothing dropped, renamed or rewritten, every existing row keeps
every value and reads the defaults.

```sql
-- Schema version 5 of Job Tracker: phase 2 job metadata.
-- Additive only: six new columns on jobs plus two indexes.

ALTER TABLE jobs ADD COLUMN opt_cpt_status TEXT NOT NULL DEFAULT 'unknown'
  CHECK (opt_cpt_status IN ('yes', 'no', 'unknown'));
ALTER TABLE jobs ADD COLUMN sponsor_evidence TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN responsibilities TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN is_contract INTEGER NOT NULL DEFAULT 0
  CHECK (is_contract IN (0, 1));
ALTER TABLE jobs ADD COLUMN contract_duration_months INTEGER
  CHECK (contract_duration_months IS NULL OR contract_duration_months BETWEEN 1 AND 60);
ALTER TABLE jobs ADD COLUMN early_career INTEGER
  CHECK (early_career IS NULL OR early_career IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_jobs_is_contract ON jobs(is_contract);
CREATE INDEX IF NOT EXISTS idx_jobs_opt_cpt_status ON jobs(opt_cpt_status);
```

`src/db/migrate.js` gains exactly one entry, after the version 4 entry:
`Object.freeze({ version: 5, file: path.join('migrations', '005_phase2-job-metadata.sql') })`.
`SCHEMA_VERSION` stays derived from `STEPS` and is now 5. No other line of `migrate.js` changes.

### What is deliberately NOT added
- **No `sponsors` column and no `sponsor_evidence` twin.** The tri-state stays in the User Story 3 column
  `sponsorship_status` (`confirmed` / `likely` / `unknown` / `unlikely`); this story adds only the proof text,
  `sponsor_evidence`. A job JSON has `sponsorshipStatus` and `sponsorEvidence`; there is no `sponsors` key.
- **No `salary_min`, `salary_max`, `salary_currency` columns.** User Story 6 recorded the decision: `salary` is
  free text typed by the user and is never stored twice, and `annualSalaryOf(text)` is the one parser. The
  `minSalary` filter below runs in JavaScript for exactly that reason.
- **No `years_exp_min`, no `job_url`, no `board_url`, no `position_title`, no second `employment_type`.** Those
  are the existing `min_years_exp`, `url`, `source_board_url`, `title` and `employment_type` columns.
- **No `parsed_at` column.** The parser is a dry run (User Story 9) and the user confirms through the ordinary
  `PATCH`; `updated_at` already records when a row last changed.

### Job JSON and writable fields
`JOB_COLUMNS` gains `opt_cpt_status, sponsor_evidence, responsibilities, is_contract,
contract_duration_months, early_career`; `mapJob` gains six keys, and the six are added to `FIELD_COLUMNS` so
`POST`/`PATCH /api/jobs` can write them.

| JSON key | column | type in JSON | SQLite | on `POST` when absent | validation (else `400 VALIDATION_ERROR`) |
| --- | --- | --- | --- | --- | --- |
| `optCptStatus` | `opt_cpt_status` | string | TEXT NOT NULL | `'unknown'` | one of `yes`, `no`, `unknown` |
| `sponsorEvidence` | `sponsor_evidence` | string | TEXT NOT NULL | `''` | text, trimmed, ≤ 240 characters |
| `responsibilities` | `responsibilities` | string | TEXT NOT NULL | `''` | text, trimmed, ≤ 1200 characters; control characters other than `\n` stripped |
| `isContract` | `is_contract` | boolean | INTEGER NOT NULL | `false` | JSON `true` or `false` only (`1`/`0` is a `400`, not a coercion) |
| `contractDurationMonths` | `contract_duration_months` | number or `null` | INTEGER | `null` | `null` or a whole number 1–60 |
| `earlyCareer` | `early_career` | boolean or `null` | INTEGER | `null` | JSON `true`, `false` or `null`; `earlyCareer: 1` is a `400` |

- `mapJob` reads the integers as booleans the way `mapJob` already reads `source_board_manual`:
  `isContract: row.is_contract === 1` and `earlyCareer: row.early_career === null ? null : row.early_career === 1`.
  The `null` case must stay `null`, never `false`: `null` means "not known", `false` means "we looked and it is
  not an early-career role".
- The repository never derives one field from another: `contractDurationMonths: 12` with `isContract: false` is
  stored as sent, and the edit form is what keeps the pair consistent (unticking `Contract` sends
  `{ isContract: false, contractDurationMonths: null }` in one `PATCH`).
- Because `updateJob` compares `fields[field] !== current[field]`, the comparison is boolean-to-boolean and
  null-to-null; a save that changes nothing still writes nothing and still leaves `updated_at` alone.
- `sponsorship_status` stays exactly as User Story 3 defined it. User Story 9's parser is what sets
  `unlikely` / `likely` / `unknown` and fills `sponsor_evidence`.

### Filters on `GET /api/jobs` (and on `GET /api/jobs/export.csv` of User Story 8)
Every new parameter is optional, whitelisted, AND-ed with the rest, and an empty value means "not set", like
every filter that already exists. Validation stays in `listJobs`, the route keeps passing trimmed strings, and
every value travels as a `?` placeholder.

| param | accepted | matches |
| --- | --- | --- |
| `isContract` | `1` or `0` | `is_contract = ?` |
| `contractDuration` | whole number 1–60 | `contract_duration_months = ?` |
| `maxDurationMonths` | whole number 1–60 | `contract_duration_months IS NOT NULL AND contract_duration_months <= ?` |
| `earlyCareer` | `1` or `0` | `1` → `(early_career = 1 OR seniority IN ('intern','new_grad'))`; `0` → `(COALESCE(early_career, 0) = 0 AND seniority NOT IN ('intern','new_grad'))` |
| `optCpt` | comma-separated `yes`, `no`, `unknown` | `opt_cpt_status IN (…)` |
| `sponsors` | comma-separated `true`, `false`, `unknown` | `true` → `confirmed,likely`, `false` → `unlikely`, `unknown` → `unknown`, then `sponsorship_status IN (…)` |
| `maxYearsExp` | whole number 0–40 | `(min_years_exp IS NULL OR min_years_exp <= ?)` — a posting that states no requirement is not excluded |
| `minSalary` | whole number ≥ 0 | JavaScript: `annualSalaryOf(salary) !== null && annualSalaryOf(salary) >= ?` |

- `board` and `q` already exist and keep working; `employmentType`, `seniority`, `sponsorship`, `location` and
  the other User Story 3 and 6 filters are untouched.
- `sponsors` is a second spelling of User Story 6's `sponsorship` filter, for scripted queries and CSV links. A
  request that carries both is `400 VALIDATION_ERROR` with `field: 'sponsors'`; a value outside
  `true|false|unknown` is the same error. **The UI has no `sponsors` control** — it keeps User Story 6's
  `#sponsorship-filter` select and never sends both.
- `minSalary` is applied to the rows the SQL `WHERE` returned, **before** any JavaScript sort of User Story 6,
  inside the same `listJobs` call. `DOE`, blank and unparseable salaries are dropped by `minSalary`, because
  `annualSalaryOf` answers `null` for them — that is the meaning of "at least this much".
- **Capability gate:** on a database below version 5 the columns do not exist, so `isContract`,
  `contractDuration`, `maxDurationMonths`, `earlyCareer` and `optCpt` each answer `400 VALIDATION_ERROR` with
  the parameter name as `field` and a message naming the schema version they need; `sponsors` needs only
  `sponsorship_status` (version 3) and obeys User Story 6's gate. No query is ever built from a missing column,
  and nothing answers `500`.

### Sort `contract_priority`
One more id in `SORTS`, one more entry in `SORT_SQL`, and the `requires` capability list User Story 6
introduced extended to the columns it reads (`sponsorship_status`, `is_contract`, `contract_duration_months`,
`early_career`, `min_years_exp`). On a database below version 5 it is absent from `/api/meta.sorts` and
`?sort=contract_priority` is `400` with `field: 'sort'`.

| id | label in `/api/meta` | `ORDER BY` |
| --- | --- | --- |
| `contract_priority` | `Contract (1-yr) first` | `(sponsorship_status = 'unlikely') ASC, (is_contract = 1) DESC, (contract_duration_months = 12) DESC, (early_career = 1) DESC, (min_years_exp IS NULL) ASC, min_years_exp ASC, updated_at DESC, id DESC` |

Read it in order: postings that refuse sponsorship go last (`unlikely` is 1, everything else 0); contract roles
come before everything else; among them a 12-month contract comes first; among those an early-career role comes
first; then the lowest stated experience requirement (a posting that states none after one that does); then the
tie-break every sort in this app ends with. A sort cannot exclude rows — "no explicit refusal" is the `sponsors`
filter, and the toolbar pill of User Story 8 is the one-click way to ask for it.

### UI
- **Filter bar** (in the filter row, or User Story 1's pill bar if that shipped first — same ids either way):
  - `#contract-only` — checkbox labelled `Contract only`, sets `isContract=1`.
  - `#early-career-only` — checkbox labelled `Early career`, sets `earlyCareer=1`.
  - `#optcpt-filter` — select labelled `OPT/CPT`, options `All` (`''`), `Accepts OPT/CPT` (`yes`),
    `No OPT/CPT` (`no`), `Unknown` (`unknown`).
  - `#max-years` — number input labelled `Max yrs exp` (`min="0"`, `max="40"`, `step="1"`), sets `maxYearsExp`.
  - `#min-salary` — number input labelled `Min salary` (`min="0"`, `step="1000"`), sets `minSalary`.
- `state.filters` gains `isContract: false`, `earlyCareer: false`, `optCpt: ''`, `maxYearsExp: ''`,
  `minSalary: ''`; `loadJobs` puts each on the query string only when it is set; `filtersActive()` counts them so
  the empty state still says `No matches`; `renderFilters()` hides `#contract-only`, `#early-career-only` and
  `#optcpt-filter` when `/api/meta.sorts` contains no `contract_priority` id (the same trick User Story 6 uses
  for `#sponsorship-filter`), so a version 4 database never offers a filter it cannot run.
- **Job form and detail pane**: the edit form gains `f-optCpt` (`OPT/CPT`), `f-isContract` (`Contract`
  checkbox), `f-contractMonths` (`Contract length (months)` number), `f-earlyCareer` (`Early career` with
  `Unknown` / `Yes` / `No`), `f-sponsorEvidence` (`Sponsor evidence`), `f-responsibilities` (`Responsibilities`
  textarea) and the payload builder sends all six; the detail pane gains `OPT/CPT`, `Sponsors` (the mapped
  `sponsorshipStatus` plus `sponsorEvidence` underneath when it is not empty), `Contract`
  (`Yes (12m)` / `Yes` / blank), `Early career` and `Responsibilities` rows, built with the existing `el()` /
  `textContent` helpers. No `innerHTML`.
- The toolbar pills are User Story 8's (`1-Yr Contract` sets `isContract=1&contractDuration=12`; `Early career`
  sets `earlyCareer=1`), and they only set the same `state.filters` keys listed above.

## Intended Use Case
1. User runs `npm start` on the version 4 database: `PRAGMA user_version` becomes 5, every existing job and
   stage event is still there, and `GET /api/jobs` returns six new keys per job (`optCptStatus: 'unknown'`,
   `sponsorEvidence: ''`, `responsibilities: ''`, `isContract: false`, `contractDurationMonths: null`,
   `earlyCareer: null`).
2. User edits a job and sets `Contract` on, `Contract length (months)` `12`, `Early career` `Yes`,
   `OPT/CPT` `Accepts OPT/CPT`, `Years of experience` `1` and sponsorship `Likely`; the row comes back with the
   values in the new shape and one stage event only if the stage changed.
3. User picks `Sort → Contract (1-yr) first`, ticks `Contract only`, sets `Max yrs exp` `2` and `OPT/CPT`
   `Accepts OPT/CPT`: the 12-month early-career contract is the first row, `unlikely` postings are at the
   bottom, and `DOE` rows survive until `Min salary` is set.
4. User reloads: the same rows come back, because every filter is on the query string the refresh re-issues.

## Constraints
- `dependencies` and `devDependencies` stay empty; Node built-ins only; no build step.
- Additive migration only: no `DROP`, no `RENAME`, no changed type, no rebuilt table; `schema.sql` is not
  edited; `PRAGMA user_version` ends at 5 for this story.
- Validation lives in `src/repositories/jobsRepository.js` next to `validationError`; the route only trims and
  passes strings; every value is a `?` placeholder and every `ORDER BY` comes from `SORT_SQL`.
- A database below version 5 must never answer `500`: the new sort is absent from `/api/meta.sorts`, the new
  filters answer `400` naming their `field`.
- `source_board`, `source_board_url`, `source_board_manual` and the field allowlist of User Story 7 are not
  touched; no new environment variable; no new outbound call; no AI call.
- Public copy stays within the labels quoted in this story and the ones earlier stories quote.

## Best Case Scenario
A mixed feed of six postings — a 12-month early-career contract that accepts OPT, a 12-month contract that says
`we do not sponsor`, a full-time new-grad role, an internship, a senior role with `8+ years`, and a `DOE`
posting — sorts with `Contract (1-yr) first`, narrows to exactly the first row under
`isContract=1&contractDuration=12&earlyCareer=1&optCpt=yes&maxYearsExp=2`, and the same query string returns
the same rows from `/api/jobs/export.csv`.

## Suggested Tests
1. `tests/migrationPhase2.test.js` (new, modelled on `tests/migrationV2.test.js`): build a version 4 database
   (`schema.sql` + `002`, `003`, `004`) with jobs, stage events, a board row and a profile row; open it with the
   migrated `openDb`; assert `PRAGMA user_version` equals `SCHEMA_VERSION` (do **not** hard-code 5 — User Story
   10 adds step 6 to the same file later), the six columns exist with the defaults above, and every row and
   child row survived. Add: a version 1 database migrates straight to `SCHEMA_VERSION`; a database at
   `SCHEMA_VERSION + 1` is refused with `DB_VERSION_UNSUPPORTED`; the index list gains `idx_jobs_is_contract`
   and `idx_jobs_opt_cpt_status`.
2. `tests/jobsApi.test.js` (extended): `POST` and `PATCH` round-trip each of the six fields, including
   `earlyCareer: null` → `null` and `earlyCareer: false` → `false`; each invalid value returns `400` with its
   `field` (`optCptStatus`, `sponsorEvidence`, `responsibilities`, `isContract`, `contractDurationMonths`,
   `earlyCareer`); the exact-shape assertions on the job JSON and on `/api/meta.sorts` (now ten ids, with
   `contract_priority` = `Contract (1-yr) first`) are updated.
3. `tests/jobsFilters.test.js` (extended): `isContract=1|0`, `contractDuration=12`, `maxDurationMonths=12`
   (nulls excluded), `earlyCareer=1` including a row whose only signal is `seniority = 'new_grad'` and
   `earlyCareer=0` as its complement, `optCpt=yes,no`, `sponsors=true|false|unknown`, `sponsors` + `sponsorship`
   together → `400` (`field: 'sponsors'`), `maxYearsExp` including rows with `min_years_exp IS NULL`, `minSalary`
   dropping `DOE` and keeping `$45/hr` at `minSalary=40000` (93 600), and each invalid value → `400` naming its
   `field`.
4. `tests/jobsSort.test.js` (extended): `sort=contract_priority` over the six-posting feed above, in both
   directions of every tie-break, ending `updated_at DESC, id DESC`.
5. `tests/persistence.test.js` (extended): `user_version` is 5 for this pass; the table and index lists gain the
   two new indexes; a version 4 database answers `400` (never `500`) for `?isContract=1` and omits
   `contract_priority` from `/api/meta.sorts`.
6. `tests/uiGuards.test.js` (extended): `#contract-only`, `#early-career-only`, `#optcpt-filter`, `#max-years`
   and `#min-salary` exist in `index.html` with the labels and option values above; `f-optCpt`, `f-isContract`,
   `f-contractMonths`, `f-earlyCareer`, `f-sponsorEvidence` and `f-responsibilities` exist in the form builder;
   `state.filters` declares the five new keys and `filtersActive()` counts them. `tests/theme.test.js` and
   `tests/readOnlyGuard.test.js` are **not** edited — if either fails, fix the code.

## Gate Impact
This story adds one step to the `STEPS` list (`SCHEMA_VERSION` 4 → 5), one migration file and one test file.
After it, `tests/persistence.test.js` names 5, the suite is 20 files, and `PRAGMA user_version` is 5 until
User Story 10 adds step 6.

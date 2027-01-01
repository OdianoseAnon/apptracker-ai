# User Story 3: Expanded Job Posting Metadata & Filtering

## Use Case
As a user comparing bookmarked and manually added job postings, I want each job to store rich structured metadata (location, work mode, employment type, seniority, salary range, years of experience, applicant bucket, company industry/stage, posted date, sponsorship status, favorite flag, and hidden flag) so I can filter and prioritize the best roles right from the feed.

## Stack
- Node 24+ `node:sqlite`
- Schema migration v2 → v3: `src/db/migrations/003_profile-and-job-metadata.sql`, applied by the step list in `src/db/migrate.js` (docs/04 §5); v1 → v2 (`002_boards.sql`, User Story 5) is already shipped
- Repository updates (`src/repositories/jobsRepository.js`)
- Route validation updates (`src/http/routes/jobs.js`)

## Intended Architecture
- **Schema Migration v1 → v2** (additive `ALTER TABLE jobs ADD COLUMN ...` only; no drops, no renames):
  - `work_mode TEXT NOT NULL DEFAULT 'unknown'` (`onsite | hybrid | remote | unknown`)
  - `employment_type TEXT NOT NULL DEFAULT 'unknown'` (`full_time | part_time | contract | temp | internship | unknown`)
  - `seniority TEXT NOT NULL DEFAULT 'unknown'` (`intern | new_grad | mid | senior | unknown`)
  - `min_years_exp INTEGER` (nullable, `>= 0`)
  - `applicants_label TEXT NOT NULL DEFAULT ''` (e.g., `< 25 applicants`)
  - `company_industry TEXT NOT NULL DEFAULT ''` (e.g., `Computer Software`)
  - `company_stage TEXT NOT NULL DEFAULT ''` (e.g., `Early Stage`, `Growth Stage`)
  - `posted_at TEXT` (ISO date/datetime string, nullable)
  - `sponsorship_status TEXT NOT NULL DEFAULT 'unknown'` (`confirmed | likely | unknown | unlikely`)
  - `is_favorite INTEGER NOT NULL DEFAULT 0` (`0 | 1`)
  - `is_hidden INTEGER NOT NULL DEFAULT 0` (`0 | 1`)
- **Reused v1 columns (already in `schema.sql` — do NOT add them again):** `location` (location text) and `salary` (compensation text, e.g. `$130K/yr - $145K/yr`). `ALTER TABLE jobs ADD COLUMN location` fails with `duplicate column name`.
- **JSON keys (camelCase, as in v1):** `workMode`, `employmentType`, `seniority`, `minYearsExp` (number or `null`), `applicantsLabel`, `companyIndustry`, `companyStage`, `postedAt`, `sponsorshipStatus`, `isFavorite` (boolean), `isHidden` (boolean); `location` and `salary` keep their v1 names.
- **API Filtering (`GET /api/jobs`):**
  - Query params: `stage`, `q`, `sort`, `location`, `industry`, `workMode`, `employmentType`, `seniority`, `sponsorship`, `favoritesOnly` (`1`), `includeHidden` (`1` / `only`), `overdue` (`1`).
  - `stage`, `workMode`, `employmentType`, `seniority` and `sponsorship` each accept one allowlisted value or a comma-separated list (`sponsorship=likely,confirmed`); any value outside the allowlist is `400 VALIDATION_ERROR`. `location` is a case-insensitive substring match on `jobs.location`; `industry` the same on `jobs.company_industry`. `overdue=1` means `next_action_on IS NOT NULL AND next_action_on < today` (server local date).
  - `sort` keeps the four v1 ids (`updated_desc`, `created_desc`, `next_action_asc`, `title_asc`) and adds `match_desc` (`Match %`) and `applied_desc` (`Applied On`): six ids in total, all listed by `GET /api/meta` (`sorts`). `match_desc` is ordered in the route layer after scoring (`scoreJobAgainstProfile`), because the score is computed in JS, not SQL; ties fall back to `updated_at DESC, id DESC`.
  - Default feed hides `is_hidden = 1` unless `includeHidden=1` (hidden included) or `includeHidden=only` (hidden only); `favoritesOnly=1` keeps `is_favorite = 1`. A request that sends none of the new params returns the same rows as v1, minus the hidden ones.
- **Backward Compatibility:**
  - All existing v1 rows migrate cleanly with defaults and zero data loss; `location` and `salary` keep the values v1 already stored.
  - Brave bookmark import still creates valid rows using defaults (`unknown` metadata, `is_favorite = 0`, `is_hidden = 0`), and re-import still skips existing urls, so it never overwrites metadata the user typed.

## Intended Use Case
1. User imports jobs from Brave (`POST /api/imports/brave`).
2. User clicks **Edit** on a card and fills in `New York, NY`, `Onsite`, `Full-time`, `New Grad`, `$130K/yr - $145K/yr`, `0` yrs exp, and sponsorship `Likely`.
3. User clicks the **Favorite** heart on promising jobs and **Hide** on irrelevant ones.
4. User filters the feed using the pill bar (`New Grad` + `H1B Sponsor Likely`) and sorts by **Match %**.

## Constraints
- Enum fields (`work_mode`, `employment_type`, `seniority`, `sponsorship_status`) validated server-side against strict allowlists.
- `min_years_exp` must be `null` or a non-negative integer.
- `is_favorite` and `is_hidden` stored as `0`/`1` integers in SQLite and serialized as booleans in JSON responses.
- Keep `stage_events` FK cascade behavior intact on delete.
- Do **not** scrape external job URLs to populate metadata automatically.

## Best Case Scenario
A user runs `npm start` on an existing v1 `data/jobs.db`, migration v1 → v2 runs once automatically on startup, all existing jobs and stage events remain intact, and the user can immediately enrich, favorite, hide, and filter every posting.

## Suggested Tests
1. `tests/migrationV2.test.js`: build a version 2 database (the shipped baseline: `schema.sql` + `migrations/002_boards.sql`) with sample jobs + stage events, open it with the v3 `openDb`, assert `PRAGMA user_version` is `3`, existing rows (including their `location`/`salary` values and their `sourceBoard`) survive, and new columns have expected defaults.
2. `tests/jobsApi.test.js` (extended): create/patch all new metadata fields, verify enum validation returns `400`, verify `isHidden` excludes from default `GET /api/jobs` and appears under `includeHidden=only`, and verify `favoritesOnly=1`, `sponsorship`, `seniority`, `workMode`, `location`, `industry`, `overdue` and `sort=match_desc` / `sort=applied_desc`. Its exact-object assertions on the job JSON and on `/api/meta.sorts` must be updated to the new shape (every job already carries `sourceBoard`, and `/api/boards` + `?board=` are already covered).
3. `tests/persistence.test.js` (extended): `PRAGMA user_version` is now `3`; a database at `user_version = 4` is still rejected with `DB_VERSION_UNSUPPORTED`; the table and index lists gain `user_profile` and the new index, if any.
4. `tests/readOnlyGuard.test.js`: confirm `braveBookmarks.js` remains strictly read-only.

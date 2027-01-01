# User Story 2: Local User Profile & Deterministic Match Scoring

## Use Case
As a student/new-grad applicant targeting sponsorship-friendly corporate and university roles, I want a local User Profile where I store my target roles, locations, work modes, sponsorship requirement, and skills so the app can compute a transparent, local match score (`0–100%`) for each job posting.

## Stack
- Node 24+ built-in `node:sqlite`
- Schema version 3: the same migration file as User Story 3 (`src/db/migrations/003_profile-and-job-metadata.sql`), applied by the step list in `src/db/migrate.js` (docs/04 §5); schema version 2 (`002_boards.sql`, User Story 5) is already in place
- Pure JS scoring function in `src/domain/matchScore.js`
- Repository `src/repositories/profileRepository.js` (routes → repositories → db, as in v1)
- REST endpoints in `src/http/routes/profile.js`

## Intended Architecture
- **Database Table (`user_profile`, singleton row `id = 1`), created by the v2 migration:**

  ```sql
  CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    display_name TEXT NOT NULL DEFAULT '',
    headline TEXT NOT NULL DEFAULT '',
    target_roles TEXT NOT NULL DEFAULT '[]',        -- JSON array of strings
    preferred_locations TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
    work_modes TEXT NOT NULL DEFAULT '[]',          -- JSON array: onsite|hybrid|remote
    employment_types TEXT NOT NULL DEFAULT '[]',    -- JSON array: full_time|part_time|contract|temp|internship
    seniority_targets TEXT NOT NULL DEFAULT '[]',   -- JSON array: intern|new_grad|mid|senior
    requires_sponsorship INTEGER NOT NULL DEFAULT 1, -- 0 or 1
    skills TEXT NOT NULL DEFAULT '[]',              -- JSON array of lowercase keywords
    min_salary_usd INTEGER,                         -- nullable
    linkedin_url TEXT NOT NULL DEFAULT '',
    github_url TEXT NOT NULL DEFAULT '',
    portfolio_url TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  ```

- **API Endpoints** (`src/http/routes/profile.js`, registered like the job routes):
  - `GET /api/profile` — returns `{ "profile": Profile }`; auto-seeds the empty default row if it is missing.
  - `PATCH /api/profile` — partial update with the same semantics as `PATCH /api/jobs/:id` (unknown keys ignored, an empty patch returns the profile unchanged); validates and returns `{ "profile": Profile }`. No `PUT` route.
  - JSON keys are camelCase: `displayName`, `headline`, `targetRoles`, `preferredLocations`, `workModes`, `employmentTypes`, `seniorityTargets`, `requiresSponsorship` (boolean), `skills`, `minSalaryUsd` (number or `null`), `linkedinUrl`, `githubUrl`, `portfolioUrl`, `updatedAt`.
- **Profile view copy (rendered by User Story 1):** field labels are the humanised JSON keys — `Display Name`, `Headline`, `Target Roles`, `Preferred Locations`, `Work Modes`, `Employment Types`, `Seniority Targets`, `Requires Sponsorship`, `Skills`, `Minimum Salary (USD)`, `LinkedIn URL`, `GitHub URL`, `Portfolio URL` — with one `Save Profile` button, disabled while nothing has changed (the v1 Save rule). Multi-value fields are comma-separated text inputs in the UI, JSON arrays in the API.
- **Deterministic Match Scorer (`src/domain/matchScore.js`):**
  - Pure function `scoreJobAgainstProfile(job, profile) -> { score: number, label: string, reasons: string[] }`: no `db`, no `fetch`, no I/O, no clock read inside the score math.
  - Suggested weights (total 100 pts, graceful when fields are blank):
    - **Title / Target Role match:** up to 30 pts
    - **Sponsorship alignment:** up to 25 pts (if `requires_sponsorship = 1`: `confirmed` = 25, `likely` = 20, `unknown` = 10, `unlikely` = 0)
    - **Location / Work mode:** up to 15 pts
    - **Seniority / Employment type:** up to 15 pts
    - **Skill keyword overlap** (case-insensitive match of each skill against `title` + `notes`): up to 15 pts
  - Labels: `>= 80` → `STRONG MATCH`, `>= 60` → `GOOD MATCH`, `< 60` → `PARTIAL MATCH`.
  - The route layer calls the scorer and attaches `match: { score, label, reasons }` to every job in `GET /api/jobs`, `GET /api/jobs/:id` and the `POST`/`PATCH /api/jobs` responses. `public/app.js` renders `job.match` and never scores anything itself; `sort=match_desc` is resolved server-side from the same values.

## Intended Use Case
1. User opens the **Profile** view from the left rail (or clicks **Edit Profile** in the right sidebar).
2. Fills in Display Name (e.g., `Odianose`), target roles (`Data Analyst`, `New Grad Software Engineer`, `Data Infrastructure`), work modes, `Requires Sponsorship = On`, and core skills (`python`, `sql`, `c`, `linux`, `etl`).
3. Saves profile. All job cards in the feed immediately re-render with updated match rings (`%`) and match reasons.

## Constraints
- 100% local and deterministic—no external APIs, no AI calls, no telemetry.
- Singleton row (`id = 1`); `PATCH /api/profile` ignores unknown keys.
- Validate URLs (`http:`/`https:` only) and cap array lengths/string lengths to avoid oversized payloads.
- Existing v1 jobs without metadata must still return a valid numeric score (never `NaN` or crash).

## Best Case Scenario
Updating one skill or toggling `Requires Sponsorship` recalculates every job's match score instantaneously on the next render with zero manual re-import needed.

## Suggested Tests
1. `tests/profileApi.test.js`: `GET /api/profile` returns default singleton; `PATCH /api/profile` persists changes across DB reopen; invalid URL or bad types return `400`.
2. `tests/matchScore.test.js`: unit tests for perfect match (`>= 80`), sponsorship mismatch when `requires_sponsorship = 1` vs `0`, and sparse/blank job rows returning a safe integer `0..100`.
3. `tests/jobsApi.test.js` (extended): `GET /api/jobs` attaches `match` to every job and `sort=match_desc` orders by it (ties: `updated_at DESC, id DESC`).

# PROMPT-v2 — Cline execution prompt (Job Tracker v2)

## 1. How to use this file

**Status:** Operational. This is the prompt that drives the v2 implementation.
**How to use:**
1. v1 plus User Stories 4 and 5 are already shipped and green (`docs/01`–`docs/05`, schema version 2,
   91 tests in twelve files), and the epic files sit in `docs/epic/` (EPIC.md, userstory 1–7, this file, and
   `PROMPT-us7.md` — the follow-up execution prompt for User Story 7, which is not part of this pass).
2. Open Cline in the repository, in **Act** mode.
3. Copy everything inside the fenced block in §2 into the chat and send it. It tells Cline to read the epic
   pack and the v1 docs itself.
4. When Cline reports done, run §3 yourself. Accept only when G1–G7 pass.

`docs/05` stays the frozen v1 record: read its `C1`–`C15` for the standing rules, but this file replaces its
§4 follow-up prompt C with the `docs/epic/` layout. Do not run prompt C: it asks for a `docs/06-v2-scope.md`,
edits to `docs/02` §7/§10, and a relaxation of C5/C6 for the DeepSeek client of `docs/04` §3. This pack does
none of that — v2 is local and deterministic, `docs/01`–`docs/05` stay byte-frozen, and the schema/API
additions are recorded in the stories plus the DECIDED CONTRACT below. The prompt is plain text with no
nested code fences so it survives copy-paste unchanged.

---

## 2. The prompt (copy from the line `### PROMPT START` to `### PROMPT END`)

```text
### PROMPT START

ROLE
You are a senior Node.js engineer implementing v2 of "Job Tracker" in this repository, on top of a
shipped, green v1. You work in one pass, without asking for confirmation between phases, and you finish
with working, tested code.

MISSION
Implement v2 exactly as specified in these documents, in this reading order:
  1. docs/epic/EPIC.md                        - what v2 adds, and the non-goals
  2. docs/epic/userstory 1.md                 - UI and layout overhaul
  3. docs/epic/userstory 2.md                 - local profile and deterministic match score
  4. docs/epic/userstory 3.md                 - job metadata, filters and sorts
     docs/epic/userstory 4.md, userstory 5.md  - ALREADY SHIPPED (dual theme, board attribution);
                                                 the baseline you inherit, not work left to do
     docs/epic/userstory 6.md, userstory 7.md  - NOT part of this pass: two follow-up stories written
                                                 later (Board/Salary/Sponsorship sorts and metadata
                                                 filters; manual board choice as migration step 4).
                                                 Read them for context only: nothing in this pass
                                                 implements them, and the step list ends at step 3
  5. docs/01-user-stories-and-scope.md        - v1 scope, acceptance criteria, read-only rule
  6. docs/02-architecture-and-data-model.md   - stack, paths, safety rules, v1 schema, v1 API
  7. docs/03-ui-and-workflow-spec.md          - v1 screens and copy
  8. docs/04-roadmap-and-future-hooks.md      - section 5 is the migration playbook you must follow
  9. docs/05-cline-prompt-template.md         - C1-C15, still binding except where the D items below change them
Read all of them, then read the existing src/, public/ and tests/ before writing any code.

PRECEDENCE
An epic story overrides the v1 docs for v2 behaviour. Otherwise 02 (data and safety) > 01 (scope) >
03 (UI) > 04 (future). Safety is never relaxed: the read-only Brave rule and "no outbound network" are
absolute. Never invent a third behaviour: choose the smaller, stricter option and list it under
Deviations. The DECIDED CONTRACT below already resolves every known ambiguity in the epic pack - follow
it, do not redesign it.

DECIDED CONTRACT (resolves the epic pack's open points; all of it is mandatory)
D1  v2 delta to C6: "match" and "score" are now part of the product (deterministic, local, no AI). The ban
    stays for AI and for docs/04 features: no src/ai, src/enrich or src/integrations, no *_API_KEY read,
    no fetch/http.request/https.request in src/, and none of the words deepseek, openai, anthropic,
    api_key, cover letter, resume, "coming soon" in src/ or public/.
D2  v2 delta to C8: the schema is docs/02 section 7 plus the v2 additions in the stories, plus what
    User Story 5 already shipped (jobs.source_board, board_sources, idx_board_sources_board,
    idx_jobs_source_board), and nothing else. PRAGMA user_version ends at 3. No extra tables, columns,
    indexes or enum values beyond those; no index is added (no story names one). No DROP TABLE,
    DROP COLUMN or RENAME anywhere in the migration.
D3  One migration file covers both stories: src/db/migrations/003_profile-and-job-metadata.sql, additive
    only (ALTER TABLE jobs ADD COLUMN ... , CREATE TABLE IF NOT EXISTS user_profile ...). docs/04
    section 5 is the playbook: src/db/schema.sql stays the untouched v1 baseline, src/db/migrate.js is
    already the ordered step list (version 1 -> schema.sql, version 2 -> migrations/002_boards.sql,
    version 3 -> the 003 file) - add the third step only, applying every step whose version is above
    PRAGMA user_version inside one transaction, and raising DB_VERSION_UNSUPPORTED for anything above
    the highest step. A brand-new database runs all three steps.
D4  jobs gets the 11 new columns of userstory 3 and no more. location and salary ALREADY exist in v1:
    reuse them as the location and compensation text - never emit ALTER TABLE jobs ADD COLUMN location.
    is_favorite and is_hidden are INTEGER 0|1 in SQL and booleans in JSON. The v2 enum allowlists and
    labels live in src/domain/jobMeta.js (mirroring src/domain/stages.js): workMode, employmentType,
    seniority and sponsorship, one module, no hard-coded lists in SQL strings and none in public/app.js.
D5  user_profile is the DDL of userstory 2 verbatim, singleton row id = 1, created by the 003 migration
    and seeded on the first GET /api/profile. Validation lives in src/repositories/profileRepository.js:
    urls http/https only, arrays of strings capped (20 items, 80 chars each), minSalaryUsd a non-negative
    integer or null, requiresSponsorship a boolean.
D6  Endpoints: GET /api/profile and PATCH /api/profile only (no PUT). GET /api/jobs gains the params of
    userstory 3: stage, q, sort, location, industry, workMode, employmentType, seniority, sponsorship,
    favoritesOnly, includeHidden, overdue. Each of the five enum params accepts one allowlisted value or
    a comma-separated list; any value outside the allowlist is 400 VALIDATION_ERROR; an unknown param
    name is ignored, as in v1. The default list hides is_hidden = 1.
D7  Sorts: the four v1 ids stay and two are added (match_desc, applied_desc), so SORTS and
    GET /api/meta.sorts hold six ids. match_desc is ordered in the route layer after scoring, tie-break
    updated_at DESC, id DESC, because the score is computed in JS.
D8  GET /api/meta keeps its shape and adds workModes, employmentTypes, seniorities and sponsorships as
    arrays of { id, label } for the filter pills. Labels: Onsite, Hybrid, Remote | Full-time, Part-time,
    Contract, Temp, Internship | Intern, New Grad, Mid, Senior | H1B Sponsor Confirmed, H1B Sponsor
    Likely, Sponsorship Unknown, No Sponsorship. "unknown" stays valid on write but is not offered as a
    filter option.
D9  Scoring is server-side: scoreJobAgainstProfile(job, profile) in src/domain/matchScore.js is pure (no
    db, no fetch, no clock read inside the score math). The job routes attach
    match: { score, label, reasons } to every job in GET /api/jobs, GET /api/jobs/:id, POST /api/jobs and
    PATCH /api/jobs/:id. public/app.js renders job.match and never scores anything.
D10 Import and the read-only promise are untouched: do not edit src/import/braveBookmarks.js, keep
    POST /api/imports/brave exactly as it is, and keep the "existing url is skipped" rule so a re-import
    never overwrites metadata the user typed. The board attribution of User Story 5 is part of that
    import: jobs keep their sourceBoard, board_sources stays as it is, and found/inserted/skipped keep
    their meaning (7/4/3 for the fixture).
D11 v2 delta to C12/C13: tests/ holds fifteen test files - the twelve of the shipped baseline (the
    seven of v1 plus boards.test.js, boardsImport.test.js, migrationBoards.test.js, theme.test.js and
    uiGuards.test.js) plus matchScore.test.js, profileApi.test.js and migrationV2.test.js - and tests/jobsApi.test.js and
    tests/persistence.test.js are extended (user_version is 3 now; the "user_version = 3 is refused"
    case becomes "user_version = 4 is refused"). New or changed files are limited to:
    src/db/migrations/003_profile-and-job-metadata.sql, src/domain/matchScore.js, src/domain/jobMeta.js,
    src/repositories/profileRepository.js, src/http/routes/profile.js, the v3 step in
    src/db/migrate.js, src/repositories/jobsRepository.js, src/http/routes/jobs.js, src/http/routes/meta.js,
    src/server.js, public/index.html, public/styles.css, public/app.js, the three new test files, the two
    extended test files, and README.md. public/ still contains exactly three files. Do not touch
    src/domain/boards.js, src/repositories/boardsRepository.js, src/http/routes/boards.js or
    src/db/migrations/002_boards.sql.
D12 v2 delta to C15: docs/01-05 and docs/epic/* are read-only for you - do not edit them, this file
    included. README.md may be updated.

HARD CONSTRAINTS
C1, C2, C3, C4, C5, C7, C10, C11 and C14 of docs/05 section 2 are unchanged and still mandatory (no
dependencies, no build step, Node built-ins only, read-only Brave, no network, no frameworks, exact copy,
no placeholders, never touch the real Brave profile or a real database). C6, C8, C9, C12, C13 and C15
apply with the v2 deltas D1, D2, D6-D8, D11 and D12 above.
Two rules cost the most when missed: every rendered string is either v1 copy, v2 copy quoted in the
stories, or something the user typed; and all API data is rendered with textContent/createElement, never
innerHTML.

BUILD ORDER
Work phase by phase. After each phase run that phase's check and do not continue until it passes.

PHASE 0 - Baseline
  Run `npm test` and record the shipped state (91 passing tests across twelve files, schema version 2).
  Read every document in MISSION and the whole existing source.
  Check: `npm test` is still 91/91 before you change anything.

PHASE 1 - Migration v3
  Create src/db/migrations/003_profile-and-job-metadata.sql (D3, D4, D5), add the third step to the step
  list in src/db/migrate.js (D3), extend the column list and the JSON mapping in
  src/repositories/jobsRepository.js.
  Write tests/migrationV2.test.js and extend tests/persistence.test.js (D11).
  Check: `node --test tests/migrationV2.test.js tests/persistence.test.js` - all pass, and the version 2 rows
  keep their location and salary values.

PHASE 2 - Domain
  Create src/domain/matchScore.js (weights, labels and reasons of userstory 2; skill overlap over title
  and notes) and src/domain/jobMeta.js (D4, D8). Write tests/matchScore.test.js.
  Check: `node --test tests/matchScore.test.js` - all pass, scores are integers 0..100.

PHASE 3 - Profile and API
  Create src/repositories/profileRepository.js and src/http/routes/profile.js, register the route in
  src/server.js, add the filters, the two sorts, the match attachment and the meta additions of D6, D7
  and D8. Write tests/profileApi.test.js and extend tests/jobsApi.test.js (its exact-object assertions on
  the job JSON and on /api/meta.sorts move to the v2 shape - that is expected, not a weakened test).
  Check: `node --test tests/profileApi.test.js tests/jobsApi.test.js` - all pass, and a job still comes
  back with a match object when the profile is empty.

PHASE 4 - User interface
  Rebuild public/index.html, public/styles.css and public/app.js to the 3-column shell, job card, filter
  pills, right sidebar and views of userstory 1, keeping every v1 behaviour its Constraints list.
  Check: `node --test` still passes (no regressions), then `node --check public/app.js`.

PHASE 5 - Full gate
  Run the VERIFICATION GATE below. Fix everything it finds, re-run it, and do not report done until every
  item passes. Re-run the full `npm test` after every fix.

PHASE 6 - README and final report
  Update README.md for v2: the profile, the deterministic local match score (no AI), the new job metadata,
  filters and sorts, the schema version, and the fact that v1 behaviour and the read-only promise are
  unchanged. Re-run the whole gate after writing it, then write the FINAL REPORT in the format below.

VERIFICATION GATE
Every item must pass before you report done. Commands are PowerShell, run from the repo root. Re-run the
whole gate after any fix.

G1  Tests exist and pass
    Get-ChildItem tests\*.test.js | Select-Object -ExpandProperty Name
      -> exactly: boards.test.js, boardsImport.test.js, braveBookmarks.test.js, dates.test.js,
         importJobs.test.js, jobsApi.test.js, matchScore.test.js, migrationBoards.test.js,
         migrationV2.test.js, persistence.test.js, profileApi.test.js, readOnlyGuard.test.js,
         theme.test.js, uiGuards.test.js, url.test.js
    npm test
      -> exit code 0, pass count > 0, fail 0, skipped 0, todo 0

G2  Every JS file parses
    Get-ChildItem src,public -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
      -> no output, no non-zero exit

G3  Forbidden markers, no hits (empty output for each)
    Get-ChildItem src,public,tests -Recurse -File | Select-String -Pattern 'TODO|FIXME|XXX|coming soon|not implemented|for later'
    Select-String -Path README.md,package.json -Pattern 'TODO|FIXME|XXX|coming soon|not implemented'
    Get-ChildItem src,public -Recurse -File | Select-String -Pattern 'deepseek|openai|anthropic|api_key|cover letter|resume'
    Get-ChildItem src -Recurse -File | Select-String -Pattern 'fetch\(|http\.request|https\.request'
    Select-String -Path 'src\db\migrations\*.sql' -Pattern 'DROP |RENAME '
    Select-String -Path src\import\braveBookmarks.js -Pattern 'writeFile|appendFile|rename|unlink|rmdir|copyFile|truncate|createWriteStream|openSync|fs/promises'
      -> empty
    Select-String -Path src\import\braveBookmarks.js -Pattern 'readFileSync'
      -> at least one hit

G4  No dependencies
    npm pkg get dependencies devDependencies
      -> {} for both (or "No dependencies" style empty output); node_modules/ must not exist

G5  Layout
    - public/ contains exactly index.html, app.js, styles.css
    - src/ contains the files of docs/02 section 3 plus the shipped User Story 5 files
      (domain/boards.js, repositories/boardsRepository.js, http/routes/boards.js, db/migrations/002_boards.sql)
      plus only the new v2 files listed in D11
    - tests/ contains the fifteen test files plus fixtures/bookmarks.sample.json
    - no other new top-level files or folders beyond package.json, README.md, .gitignore, docs/, src/,
      public/, tests/ (data/ may exist locally and is git-ignored)

G6  Docs untouched
    docs/01-user-stories-and-scope.md, docs/02-architecture-and-data-model.md,
    docs/03-ui-and-workflow-spec.md, docs/04-roadmap-and-future-hooks.md,
    docs/05-cline-prompt-template.md, docs/epic/EPIC.md, docs/epic/userstory 1.md,
    docs/epic/userstory 2.md, docs/epic/userstory 3.md, docs/epic/userstory 4.md,
    docs/epic/userstory 5.md, docs/epic/userstory 6.md, docs/epic/userstory 7.md,
    docs/epic/PROMPT-v2.md and docs/epic/PROMPT-us7.md are byte-for-byte unchanged.

G7  Human smoke test (do NOT run it yourself - you must not touch the real Brave profile or a real
    database). State in your report that it is pending: start with a scratch JOBTRACKER_DB_PATH, confirm
    PRAGMA user_version is 3 and user_profile exists (board_sources is already there from version 2),
    import from Brave, save a profile, patch a job's metadata, favorite one job and hide another, confirm
    the default feed hides it while includeHidden=only shows it, confirm every card shows a match score,
    and toggle Light mode once.

FINAL REPORT (the last message of your run, in this order)
  1. Status: DONE or BLOCKED (BLOCKED only if a document is self-contradictory; then ask one question).
  2. Files created or changed, as a tree with one-line purposes.
  3. Phase checks: the command and the result summary for each of the seven phases.
  4. Gate: G1-G6 results, each as PASS/FAIL with the evidence line that proves it; G7 marked PENDING HUMAN.
  5. Acceptance map: every bullet of userstory 1, 2 and 3 and every item D1-D12, each with the file and
     test that satisfies it.
  6. Deviations and assumptions: at most five bullets, each saying which document was silent or
     contradictory and what smaller option you chose. "None" if there were none.
  7. Known limitations: at most five bullets, all of which must be things listed as non-goals in
     docs/epic/EPIC.md. Anything else is a defect, not a limitation.

STOP CONDITIONS
- Do not ask questions between phases. Keep going until the gate passes.
- If a requirement seems missing, choose the smallest interpretation consistent with EPIC.md and the
  DECIDED CONTRACT above, and record it under Deviations. Do not invent features, fields, routes or strings.
- If a test fails, fix the implementation. Never change an assertion to match wrong behaviour (the two v1
  test files named in D11 are the only assertions you are expected to update, and only for the v2 shape
  named there).
- If the same command fails three times for the same reason, stop, report BLOCKED, and state the command,
  the output, and the two options you see.
- Do not run npm install, do not add dependencies, do not touch docs/, do not touch %LOCALAPPDATA%, do not
  start long-running servers.

### PROMPT END
```

---

## 3. Running the gate yourself (after Cline reports DONE)

Cline runs G1–G6. **G7 is yours**, because Cline may not touch your real Brave profile or a real database.

Start the app on a scratch database and a scratch port:

```powershell
$root    = 'C:\Users\YMMSW\OneDrive\Documents\Programming files\Projects\AppTracker.AI'
$scratch = Join-Path $env:TEMP 'jt-v2-smoke'
Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $scratch | Out-Null

$env:JOBTRACKER_DB_PATH = Join-Path $scratch 'jobs.db'
$env:JOBTRACKER_PORT    = '4319'

Set-Location $root
npm test      # G1: fifteen test files, 0 failures
npm start     # leave this window running; use a second window for the calls below
```

In a second window:

```powershell
$base = 'http://127.0.0.1:4319'
Invoke-RestMethod "$base/api/meta" | ConvertTo-Json -Depth 4        # sorts: 6 ids; workModes/employmentTypes/seniorities/sponsorships present
Invoke-RestMethod "$base/api/profile" | ConvertTo-Json -Depth 4     # seeded default profile
Invoke-RestMethod "$base/api/profile" -Method Patch -ContentType 'application/json' -Body '{"displayName":"Smoke Test","requiresSponsorship":true,"skills":["javascript"]}' | ConvertTo-Json -Depth 4
Invoke-RestMethod "$base/api/jobs" | ConvertTo-Json -Depth 4        # every job carries match.score / label / reasons
Invoke-RestMethod "$base/api/jobs?sort=match_desc" | ConvertTo-Json -Depth 4
Invoke-RestMethod "$base/api/jobs?includeHidden=only" | ConvertTo-Json -Depth 4
```

Then in the browser at `http://127.0.0.1:4319`: three columns, the left rail, the match ring on each card,
the two filter-pill rows, `Hide` / `Favorite` on a card, the `Profile` view, and a window narrower than
1100 px collapsing the right sidebar.

Stop the server with `Ctrl+C`, then check the file itself:

```powershell
node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.env.JOBTRACKER_DB_PATH);console.log('user_version',d.prepare('PRAGMA user_version').get().user_version);console.log('tables',d.prepare('SELECT name FROM sqlite_master WHERE type=? ORDER BY name').all('table').map(r=>r.name).join(','));console.log('job_cols',d.prepare('SELECT name FROM pragma_table_info(?)').all('jobs').map(r=>r.name).join(','))"
```

Expected: `user_version 3`; `tables board_sources,import_runs,jobs,sqlite_sequence,stage_events,user_profile`
(`sqlite_sequence` is SQLite's own — it appears because v1 uses `AUTOINCREMENT`); `job_cols` lists the 14
v1 columns plus `source_board` from User Story 5 plus the 11 new ones — 26 names in total.

If you run the smoke against your real Brave profile, hash the file before and after; the two values must
be identical:

```powershell
$b = Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data\Default\Bookmarks'
(Get-FileHash $b).Hash; (Get-Item $b).LastWriteTimeUtc
```

---

## 4. What the DECIDED CONTRACT resolves

The epic pack left four points that would have broken the build or the v1 tests, plus a handful of silent
ones. `docs/epic/` was patched so the stories and the prompt now say the same thing:

| # | Epic gap | Resolution now in the docs |
|---|---|---|
| 1 | `userstory 3` added `location` again | Reuse the v1 `location` column; the migration adds 11 columns, not 13 |
| 2 | `userstory 3` added `salary_text` next to v1 `salary` | Reuse v1 `salary` as the compensation text; no second salary column |
| 3 | `userstory 2` scored `description_tags`, which no table has | Skill overlap scores over `title` + `notes` |
| 4 | `userstory 3` used `updated / match / newest / applied` | Keep the four v1 sort ids, add `match_desc` and `applied_desc`; `match` sorts in the route layer |
| 5 | `PUT` or `PATCH` for the profile | `PATCH /api/profile` only |
| 6 | Where the migration SQL lives | `src/db/migrations/003_profile-and-job-metadata.sql` + the third step in the `migrate.js` step list (docs/04 §5) |
| 7 | Who scores a job | The server; `match` ships on every job payload |
| 8 | Param behind the `Industry` pill and the `Overdue Follow-ups` shortcut | `industry` (substring) and `overdue=1` |
| 9 | Sponsorship labels for the three statuses not quoted | The four check lines in `userstory 1` |
| 10 | Filter-pill option lists | `GET /api/meta` gains `workModes`, `employmentTypes`, `seniorities`, `sponsorships` |

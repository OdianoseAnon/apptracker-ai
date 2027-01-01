# PROMPT-us7 — Cline execution prompt (User Story 7: manual job board choice)

## 1. How to use this file

**Status:** Operational. One story, one pass, one follow-up to `promptV2.md`.
**Precondition:** the v2 pass has landed — `PRAGMA user_version` is 3, `src/db/migrations/003_profile-and-job-metadata.sql`
is the third step of the `STEPS` list in `src/db/migrate.js`, `user_profile` exists, `GET /api/meta` carries `stages`,
`sorts` and the v2 filter lists, and `npm test` is green.

**Run it after the v2 pass, not before.** `migrate()` applies every step whose `version` is greater than
`PRAGMA user_version` and never checks the list for gaps, so a step 4 on a version-2 database would open and migrate
without failing. The step list would then read 1, 2, 4 — and User Story 3, which `docs/epic/userstory3.md`,
`promptV2.md` (D3, D4, D11, G1, G7) and `promptV2.md` §3 all call `003_profile-and-job-metadata.sql` at version 3,
would have to be renumbered to `005` at version 5. That means editing documents the v2 gate freezes. Shipping v2 first
costs one pass and keeps every document true.

**How to use**
1. Check the precondition: `npm test` is green and the database you will run against reports `PRAGMA user_version` = 3.
2. Open Cline in the repository, in **Act** mode.
3. Copy everything inside the fenced block in §2 into the chat and send it.
4. When Cline reports done, run §3 yourself. Accept only when H1–H7 pass.

`docs/epic/userstory7.md` is the specification. This file adds only the execution order, the decided contract and the
scope fence.

---

## 2. The prompt (copy from the line `### PROMPT START` to `### PROMPT END`)

```text
### PROMPT START

ROLE
You are a senior Node.js engineer implementing User Story 7 of "Job Tracker": manual job-board selection (a preset
dropdown, a custom board name and link, and a manual choice that no re-import ever overrides). The app is shipped,
tested and green. You work in one pass, without asking for confirmation between phases, and you finish with working,
tested code. You implement this one story and nothing else you happen to notice.

MISSION
Implement `docs/epic/userstory7.md` exactly, in this reading order:
  1. docs/epic/userstory7.md          - the specification. Read every line: "What Already Exists (do not rebuild
                                         it)", "Intended Architecture", "Intended Use Case", "Constraints",
                                         "Suggested Tests"
  2. docs/epic/epicOverview.md                 - in-scope item 7, and the Non-Goals (they are still out of scope)
  3. docs/05ClinePromptTemplate.md  - section 2, C1-C15, still binding
  4. The code you are about to change: src/domain/boards.js, src/db/migrate.js,
     src/repositories/jobsRepository.js, src/repositories/boardsRepository.js, src/http/routes/meta.js,
     src/http/routes/jobs.js, src/import/importJobs.js, public/app.js, public/styles.css
  5. The test files named in S12 below
Read all of that before you write any code. Every helper you need already exists; reuse it instead of adding a second
one with a different name.

PRECEDENCE
`docs/epic/userstory7.md` decides the new behaviour. Where it is silent, choose the smaller, stricter option and
record it under Deviations. Safety is never relaxed: the read-only Brave promise, "no outbound network" and "no AI"
are absolute. Never invent a fourth board field, a second endpoint or a new table.

DECIDED CONTRACT (resolves what the story leaves to the implementer; every item is mandatory)

S1  Migration. New file src/db/migrations/004_manual-boards.sql holding exactly these two statements and nothing else:
      ALTER TABLE jobs ADD COLUMN source_board_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE jobs ADD COLUMN source_board_manual INTEGER NOT NULL DEFAULT 0;
    Add one fourth entry to STEPS in src/db/migrate.js, in the existing style:
      Object.freeze({ version: 4, file: path.join('migrations', '004_manual-boards.sql') })
    Nothing else in migrate.js changes. SCHEMA_VERSION follows from the list (it is 4 now), all pending steps still
    run in one transaction, and a database above version 4 is still refused with DB_VERSION_UNSUPPORTED (status 500).
    No new table, no new index, no DROP, no RENAME.
S2  Preset list in src/domain/boards.js, next to the existing helpers and still pure (no fs, no db, no clock):
      PRESET_BOARDS  - Object.freeze of seven frozen { key, label } pairs in this order: realanalystjobs, migratemate,
                       linkedin, ziprecruiter, handshake, jobright.ai, other; key === label for every pair
      CUSTOM_BOARD_KEY = 'other'
      MAX_BOARD_URL = 2000
      isPresetBoardKey(value) - true only for one of the seven keys, exact and case-sensitive ('LinkedIn' and
                       'linkedin ' are false)
      presetBoardLabel(key)   - the label for a key, '' for anything else
    Do not touch normalizeBoardLabel, buildBoardIndex, attributeBoard, registrableHost, BOARD_FOLDER_NAME,
    MAX_BOARD_LABEL or any attribution logic. The module stays pure.
S3  Writable fields. normalizeFields in src/repositories/jobsRepository.js validates three new request fields, next to
    title/url/stage, and returns only what the caller actually sent:
      sourceBoard      - a preset key or '' (S4)
      customBoardName  - read only when sourceBoard === 'other'
      customBoardUrl   - read only when sourceBoard === 'other'
    It stays db-free. Give it a third parameter carrying a lookup, defaulting to () => '' :
      normalizeFields(input, partial, presetUrlOf = () => '')
    and let createJob and updateJob pass (label) => boardUrlFor(db, label) (S6). Whenever sourceBoard was sent, the
    result carries the three stored values:
      a preset key -> sourceBoard: <preset label>, sourceBoardManual: true,
                      sourceBoardUrl: presetUrlOf(label), i.e. that board's bookmark url or ''
      'other'      -> sourceBoard: <normalizeBoardLabel(customBoardName)>, sourceBoardManual: true,
                      sourceBoardUrl: <normalizeJobUrl(customBoardUrl), or '' when none was sent>
      ''           -> sourceBoard: '', sourceBoardManual: false, sourceBoardUrl: ''
    When sourceBoard is absent the result carries none of the three, so the board is left exactly as it is - on POST
    and on PATCH alike. customBoardName or customBoardUrl without sourceBoard: 'other' are ignored, never an error,
    and a job created without sourceBoard stays source_board = '' / source_board_manual = 0.
S4  Validation errors, thrown with the existing validationError(message, field):
      sourceBoard present but not a string, or not one of the seven keys plus ''
        -> VALIDATION_ERROR (400), field 'sourceBoard', message
           sourceBoard must be one of realanalystjobs, migratemate, linkedin, ziprecruiter, handshake, jobright.ai, other, or ""
      sourceBoard === 'other' and normalizeBoardLabel(customBoardName) === ''
        -> VALIDATION_ERROR (400), field 'customBoardName', message customBoardName is required when sourceBoard is other
      customBoardUrl present and non-empty whose normalizeJobUrl result is null (javascript:, data:, file:, plain
      text, a non-string), or longer than MAX_BOARD_URL
        -> VALIDATION_ERROR (400), field 'customBoardUrl', message customBoardUrl must be a valid http or https URL
    A customBoardName longer than 80 characters is capped by normalizeBoardLabel, not refused.

S5  Stored shape and the boolean boundary. JOB_COLUMNS grows source_board_url and source_board_manual; mapJob returns
    sourceBoardUrl (string) and sourceBoardManual (boolean, read as row.source_board_manual === 1). FIELD_COLUMNS
    gains exactly three entries:
      sourceBoard: 'source_board', sourceBoardUrl: 'source_board_url', sourceBoardManual: 'source_board_manual'
    so updateJob's fields[field] !== current[field] comparison keeps working - both sides are the API shape. Convert
    the boolean to 1/0 at the SQL boundary only, through one small shared helper used by the INSERT of createJob and
    the UPDATE of updateJob. Never compare 1 with true: that would make every save look like a change and bump
    updated_at. createJob's INSERT writes the three columns (defaults '' / '' / 0 when absent). A save that repeats
    the current board value is not a change and leaves updated_at alone.
S6  Preset bookmark URL. New export boardUrlFor(db, label) in src/repositories/boardsRepository.js:
      SELECT bookmark_url FROM board_sources WHERE lower(board) = lower(?) ORDER BY id ASC LIMIT 1
    returning that url, or '' when there is no such row or its url is ''. A preset choice stores that url (or ''), so a
    job's board link is either a bookmark the user really has or nothing - never a guessed or fetched url.
    board_sources is never written by this story: no upsert of preset rows, none of custom boards.
S7  Import precedence lives in src/repositories/boardsRepository.js, not in the importer:
      backfillJobBoards    - its UPDATE gains: WHERE url = ? AND source_board = '' AND source_board_manual = 0
      replaceBoardSources  - the case-only relabel statement gains AND source_board_manual = 0
    src/import/importJobs.js must NOT be edited: applyImport's INSERT keeps writing only source_board and the two new
    columns take their defaults, so an imported job is always automatic. found/inserted/skipped keep their meaning
    (7/4/3 for the fixture), an import still never writes updated_at and never deletes a job or a board row.

S8  /api/meta gains boardPresets, placed next to stages and sorts in src/http/routes/meta.js:
      boardPresets: PRESET_BOARDS.map(({ key, label }) => ({ key, label }))
    registerMetaRoutes keeps its signature; no database access and no config change. Nothing else in the meta payload
    moves or is renamed.
S9  GET /api/jobs, GET /api/jobs?board=, POST/PATCH /api/jobs/:id (src/http/routes/jobs.js already passes the whole
    request body through, so the route file itself does not change) and GET /api/boards are NOT changed. listBoards
    already counts source_board values and appends labels with no board_sources row, which is exactly what a manual
    board needs. Do not add an endpoint, a query parameter, a sort id, a filter, a column on board_sources or a
    response field to any route.
S10 public/index.html is NOT changed: the whole form is built in public/app.js. The only CSS is one new rule in
    public/styles.css, the muted twin of the existing .field-error:
      .field-hint { margin: 0; color: var(--muted); font-size: 13px; }

S11 public/app.js, in the existing style (el(), inputField(), draftPayload(), isDirty(), updateSaveButton()).
    No new code in this file may use innerHTML - tests/theme.test.js asserts the string never appears in it.
    Four new top-level plain functions, each written so tests/uiGuards.test.js can extract it: `function name(` on
    a line of its own, and the closing `}` of the function on its own line with nothing before it and no trailing
    content after it:
      boardPresetsOf(meta)  -> meta.boardPresets when it is an array, else []
      boardUrlOf(job)       -> job.sourceBoardUrl when it is an http:/https: URL (checked in the browser too),
                               else ''
      boardChoiceFromJob(job) -> '' when job.sourceBoardManual !== true; the key of the preset whose label equals
                               job.sourceBoard case-insensitively; otherwise 'other'
      boardPayload(draft, baseline) -> {} when draft.boardChoice, draft.boardName and draft.boardUrl are identical in
                               draft and baseline; { sourceBoard: 'other', customBoardName: draft.boardName,
                               customBoardUrl: draft.boardUrl.trim() } when boardChoice is 'other'; { sourceBoard:
                               draft.boardChoice } for any other non-empty choice; { sourceBoard: '' } when the
                               draft's choice is '' and the baseline's was not
    state.draft gains boardChoice, boardName and boardUrl. emptyDraft() sets them to ''. draftFromJob(job) fills them
    from boardChoiceFromJob(job), plus boardName = job.sourceBoard and boardUrl = job.sourceBoardUrl when that
    helper returned 'other'. isDirty() needs no change: it compares whole drafts. draftPayload(draft, baseline)
    takes the baseline - the same object isDirty() already builds - and merges boardPayload(draft, baseline) into
    its result, so a notes-only save sends no board field at all and an auto-attributed board is never cleared by
    editing something else.
    Because inputField() already writes state.draft[name] on every input event, the two custom inputs need no
    handler of their own.

    renderForm appends one new group to the form grid, straight after stageField(): a div.field.field-wide holding
      - a label with text Job Board and for f-boardChoice
      - a select with id f-boardChoice whose first option is the text "— No board —" with value "", followed by one
        option per boardPresetsOf(state.meta) entry in API order, option text = the preset label and option value =
        the preset key; its selected value is state.draft.boardChoice
      - the two custom inputs, built with the existing inputField(): 'boardName' / Custom board name / text /
        maxlength 80 and 'boardUrl' / Custom board link / url / maxlength 2000, the second with the placeholder
        https://example.com/jobs
      - a p.field-hint with the text Optional. Shown as a link in the job's details.
    The two custom wrappers are hidden unless the choice is 'other'. Choosing another option writes
    state.draft.boardChoice, toggles the two wrappers and calls updateSaveButton(); it does not re-render the form,
    does not refetch, and leaves focus in the select. With an empty boardPresetsOf(state.meta) the select offers only
    its empty option and the custom inputs never appear - an older server must never break the form.
    Edit mode adds one more hint under the select when job.sourceBoardManual !== true and job.sourceBoard !== '':
      Attributed automatically: <label>. Pick a board to override it, or choose No board to clear it.
    In renderView the Board row keeps its existing board !== '' guard and shows the label; when boardUrlOf(job) is
    non-empty the label itself is the link, built as
      el('a', { className: 'external-link', text: board, attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' } })
    A value that is not an http:/https: URL is never turned into an href.
    Nothing else in app.js moves: renderBoards, renderFilters, the board filter, submitSave's loadBoards() and
    loadJobs() calls, boardOf() and the theme code stay exactly as they are.

S12 Tests. One new file, seven extended files, and two that must not be edited:
      tests/boards.test.js        - extended: PRESET_BOARDS order and content, CUSTOM_BOARD_KEY, MAX_BOARD_URL,
                                    isPresetBoardKey (seven keys true; '', 'LinkedIn', 'linkedin ', 'nope', null false),
                                    presetBoardLabel ('jobright.ai' -> 'jobright.ai', 'nope' -> ''); the existing
                                    attribution tests stay untouched
      tests/jobsApi.test.js       - extended: the POST and PATCH cases and the three 400s of S4; a preset stores its
                                    bookmark url once replaceBoardSources has seeded that board and '' without it;
                                    'other' with name and url round-trips through GET /api/jobs/:id; { sourceBoard: '' }
                                    clears all three; a notes-only PATCH leaves the board triple alone; GET /api/meta
                                    lists boardPresets in order; GET /api/boards counts a manual custom board. The two
                                    exact-shape deepEquals gain sourceBoardUrl: '' and sourceBoardManual: false, and the
                                    existing unknownFields PATCH drops sourceBoard (a separate case asserts 'LinkedIn'
                                    is now that 400 - expected, not a weakened test)
      tests/boardsImport.test.js  - extended: after a manual preset, a manual custom board and a manual clear, a
                                    re-import whose boards folder would attribute those urls changes none of the three
                                    and moves none of their updated_at; an unattributed non-manual job is still
                                    back-filled in the same run; a case-only relabel leaves a manual label as typed
      tests/migrationManualBoards.test.js - NEW, modelled on tests/migrationBoards.test.js: build a version 3 database
                                    (schema.sql + 002 + 003) with rows, open it with openDb, assert PRAGMA user_version
                                    is 4, the two columns exist, no table appears beyond the version 3 set, the old
                                    rows keep source_board and read sourceBoardUrl '' / sourceBoardManual false,
                                    reopening the file is idempotent, and a user_version = 5 database is refused with
                                    DB_VERSION_UNSUPPORTED
      tests/persistence.test.js   - extended: user_version is 4; the two columns exist; the "newer database is refused"
                                    case moves to user_version = 5
      tests/importJobs.test.js    - extended, mechanical: the four whole-object deepEquals gain sourceBoardUrl: ''
                                    and sourceBoardManual: false - an imported job is never manual
      tests/uiGuards.test.js      - extended: the three control ids f-boardChoice, f-boardName and f-boardUrl are built
                                    in public/app.js; boardPayload returns {} when the board part of the draft did not
                                    change, { sourceBoard: 'linkedin' } for a preset, { sourceBoard: 'other',
                                    customBoardName, customBoardUrl } for other, and { sourceBoard: '' } when a manual
                                    board is cleared; boardUrlOf returns '' for a javascript: url
      tests/readOnlyGuard.test.js and tests/theme.test.js are NOT edited - if either fails, fix your code.
S13 Scope. Create only src/db/migrations/004_manual-boards.sql and tests/migrationManualBoards.test.js. Change only
    src/db/migrate.js, src/domain/boards.js, src/repositories/jobsRepository.js,
    src/repositories/boardsRepository.js, src/http/routes/meta.js, public/app.js, public/styles.css, the seven test
    files named in S12, and README.md. Do not create any other file and do not add a dependency. Do not touch
    public/index.html, src/http/routes/jobs.js, src/http/routes/boards.js, src/import/*, src/db/schema.sql,
    src/db/migrations/002_boards.sql, tests/fixtures/*, package.json, or anything under docs/ - those documents are
    read-only for you, this file included.

HARD CONSTRAINTS
C1, C2, C3, C4, C5, C7, C10, C11 and C14 of docs/05 section 2 are unchanged and still mandatory (no dependencies, no
build step, Node built-ins only, read-only Brave, no network, no frameworks, exact copy, no placeholders, never touch
the real Brave profile or a real database). Two rules cost the most when missed: every rendered string is either
existing copy, copy quoted in the story, or something the user typed; and all API data is rendered with
textContent/createElement, never innerHTML.

BUILD ORDER
Work phase by phase. After each phase run that phase's check and do not continue until it passes.

PHASE 0 - Baseline
  Run `npm test` and record the state you inherit (green, schema version 3). Read the MISSION documents and the code.
  Check: `npm test` is still green before you change anything.

PHASE 1 - Migration v4
  Create src/db/migrations/004_manual-boards.sql, add the fourth step to STEPS, extend JOB_COLUMNS, mapJob and
  FIELD_COLUMNS in src/repositories/jobsRepository.js (S1, S5). Write tests/migrationManualBoards.test.js and extend
  tests/persistence.test.js (S12).
  Check: `node --test tests/migrationManualBoards.test.js tests/persistence.test.js tests/migrationBoards.test.js`
  - all pass, and a version 3 row keeps its source_board.

PHASE 2 - Domain
  Add PRESET_BOARDS, CUSTOM_BOARD_KEY, MAX_BOARD_URL, isPresetBoardKey and presetBoardLabel to src/domain/boards.js
  (S2). Extend tests/boards.test.js.
  Check: `node --test tests/boards.test.js` - all pass.

PHASE 3 - API and import precedence
  Extend normalizeFields and the INSERT/UPDATE paths of createJob and updateJob (S3, S4, S5); add boardUrlFor and the
  two AND source_board_manual = 0 clauses in src/repositories/boardsRepository.js (S6, S7); add boardPresets to
  src/http/routes/meta.js (S8). Extend tests/jobsApi.test.js, tests/boardsImport.test.js and tests/importJobs.test.js.
  Check: `node --test tests/jobsApi.test.js tests/boardsImport.test.js tests/importJobs.test.js tests/boards.test.js`
  - all pass.

PHASE 4 - User interface
  Make the changes of S10 and S11 and extend tests/uiGuards.test.js.
  Check: `npm test` all pass (tests/theme.test.js and tests/readOnlyGuard.test.js included), then
  `node --check public/app.js`.

PHASE 5 - Full gate
  Run the VERIFICATION GATE H1-H6 below. Fix everything it finds, re-run it, and do not report done until every item
  passes. Re-run the full `npm test` after every fix.

PHASE 6 - README and final report
  Add one short section to README.md: the Job Board dropdown, the seven presets, the custom name and link, and that a
  manual board is never overwritten, re-spelled or re-timestamped by a later Brave import. Re-run the gate, then write
  the FINAL REPORT.

VERIFICATION GATE
Every item must pass before you report done. Commands are PowerShell, run from the repo root. Re-run the whole gate
after any fix.

H1  Tests exist and pass
    Get-ChildItem tests\*.test.js | Select-Object -ExpandProperty Name
      -> the files you inherited plus migrationManualBoards.test.js, and nothing else: boards.test.js,
         boardsImport.test.js, braveBookmarks.test.js, dates.test.js, importJobs.test.js, jobsApi.test.js,
         matchScore.test.js, migrationBoards.test.js, migrationManualBoards.test.js, migrationV2.test.js,
         persistence.test.js, profileApi.test.js, readOnlyGuard.test.js, theme.test.js, uiGuards.test.js, url.test.js
    npm test
      -> exit code 0, fail 0, skipped 0, todo 0, and the pass count is higher than before you started
H2  Every JS file parses
    Get-ChildItem src,public -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
      -> no output, no non-zero exit
H3  Forbidden markers, no hits (empty output for each)
    Get-ChildItem src,public,tests -Recurse -File | Select-String -Pattern 'TODO|FIXME|XXX|coming soon|not implemented|for later'
    Select-String -Path 'src\db\migrations\*.sql' -Pattern 'DROP |RENAME '
    Select-String -Path src\import\braveBookmarks.js -Pattern 'writeFile|appendFile|rename|unlink|rmdir|copyFile|truncate|createWriteStream|openSync|fs/promises'
    Select-String -Path public\app.js -Pattern 'innerHTML'
      -> empty for all four (the last one is the tests/theme.test.js rule, kept as a gate)
H4  Schema
    Get-ChildItem src\db\migrations -Name
      -> exactly 002_boards.sql, 003_profile-and-job-metadata.sql, 004_manual-boards.sql
    The new migration file holds exactly the two ALTER TABLE statements of S1 and no other statement.
    src/db/migrate.js holds exactly one new step, version 4, pointing at migrations/004_manual-boards.sql, and
    SCHEMA_VERSION is 4.

H5  Scope
    - public/ still contains exactly index.html, app.js, styles.css, and index.html is byte-for-byte unchanged
    - no new file under src/ other than src/db/migrations/004_manual-boards.sql
    - tests/ gained exactly one file, migrationManualBoards.test.js
    - src/import/importJobs.js, src/http/routes/jobs.js, src/db/schema.sql, src/db/migrations/002_boards.sql and
      tests/readOnlyGuard.test.js are byte-for-byte unchanged
H6  Guards still green
    node --test tests/theme.test.js tests/readOnlyGuard.test.js tests/uiGuards.test.js
      -> all pass, and the attribution tests of tests/boards.test.js and tests/boardsImport.test.js are unchanged
H7  Human smoke test (do NOT run it yourself - you must not touch the real Brave profile or a real database).
    State in your report that it is pending: start on a scratch JOBTRACKER_DB_PATH, confirm PRAGMA user_version is 4
    and jobs carries source_board_url and source_board_manual, open a job's Edit view and confirm the Job Board select
    offers realanalystjobs, migratemate, linkedin, ziprecruiter, handshake, jobright.ai and other, pick other and
    confirm the two custom inputs appear, save one preset board and one custom board with an http link and see the
    Board row render as a link, re-import from Brave and confirm both boards and their updated_at are unchanged, then
    clear one board back to "— No board —" and confirm the job is automatic again.

FINAL REPORT (the last message of your run, in this order)
  1. Status: DONE or BLOCKED (BLOCKED only if a document is self-contradictory; then ask one question).
  2. Files created or changed, as a tree with one-line purposes.
  3. Phase checks: the command and the result summary for each of the seven phases.
  4. Gate: H1-H6 results, each as PASS/FAIL with the evidence line that proves it; H7 marked PENDING HUMAN.
  5. Acceptance map: every bullet of userstory7 ("What Already Exists", "Intended Architecture", "Constraints") and
     every item S1-S13, each with the file and the test that satisfies it.
  6. Deviations and assumptions: at most five bullets, each naming the document that was silent and the smaller
     option you chose. "None" if there were none.
  7. Known limitations: at most five bullets, all of which must be things listed as non-goals in docs/epic/epicOverview.md.

STOP CONDITIONS
- Do not ask questions between phases. Keep going until the gate passes.
- If a requirement seems missing, choose the smallest interpretation consistent with userstory7 and this contract,
  and record it under Deviations. Do not invent features, fields, routes or strings.
- If a test fails, fix the implementation. The only assertions you are expected to change are the ones named in S12,
  and only for the reason given there. Never delete a test to make the suite pass.
- If the same command fails three times for the same reason, stop, report BLOCKED, and state the command, the output
  and the two options you see.
- Do not run npm install, do not add dependencies, do not touch docs/, do not touch %LOCALAPPDATA%, do not start a
  long-running server.

### PROMPT END
```

---

## 3. Running the gate yourself (after Cline reports DONE)

Cline runs H1–H6. **H7 is yours**, because Cline may not touch your real Brave profile or a real database.

Start the app on a scratch database, a scratch port and a **copy** of the fixture (never the fixture itself):

```powershell
$root    = 'C:\Users\YMMSW\OneDrive\Documents\Programming files\Projects\AppTracker.AI'
$scratch = Join-Path $env:TEMP 'jt-us7-smoke'
Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $scratch | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'tests\fixtures\bookmarksSample.json') `
          -Destination (Join-Path $scratch 'bookmarks.json')

$env:JOBTRACKER_DB_PATH        = Join-Path $scratch 'jobs.db'
$env:JOBTRACKER_PORT           = '4321'
$env:JOBTRACKER_BOOKMARKS_PATH = Join-Path $scratch 'bookmarks.json'

Set-Location $root
npm test      # H1: one more test file than the v2 pass, 0 failures
npm start     # leave this window running; use a second window for the calls below
```

In a second window:

```powershell
$base = 'http://127.0.0.1:4321'
Invoke-RestMethod "$base/api/meta" | ConvertTo-Json -Depth 4
#   boardPresets: seven { key, label } pairs, realanalystjobs first, other last

Invoke-RestMethod "$base/api/imports/brave" -Method Post | ConvertTo-Json -Depth 4     # found 7, inserted 4, skipped 3
$id = (Invoke-RestMethod "$base/api/jobs").jobs[0].id
Invoke-RestMethod "$base/api/jobs/$id" | ConvertTo-Json -Depth 4
#   sourceBoardUrl "" and sourceBoardManual false on an imported job

Invoke-RestMethod "$base/api/jobs/$id" -Method Patch -ContentType 'application/json' `
  -Body '{"sourceBoard":"linkedin"}' | ConvertTo-Json -Depth 4
#   sourceBoard "linkedin", sourceBoardUrl "" (the fixture has no linkedin bookmark), sourceBoardManual true

Invoke-RestMethod "$base/api/jobs/$id" -Method Patch -ContentType 'application/json' `
  -Body '{"sourceBoard":"other","customBoardName":"My Board","customBoardUrl":"https://example.com/jobs"}' |
  ConvertTo-Json -Depth 4
#   sourceBoard "My Board", sourceBoardUrl "https://example.com/jobs", sourceBoardManual true

Invoke-RestMethod "$base/api/imports/brave" -Method Post | ConvertTo-Json -Depth 4     # 0 inserted, 7 skipped
Invoke-RestMethod "$base/api/jobs/$id" | ConvertTo-Json -Depth 4
#   My Board and its updatedAt are exactly what they were before the re-import

Invoke-RestMethod "$base/api/boards" | ConvertTo-Json -Depth 4
#   My Board appears with count 1 and an empty bookmarkUrl; no new board_sources row was invented

Invoke-RestMethod "$base/api/jobs/$id" -Method Patch -ContentType 'application/json' -Body '{"sourceBoard":""}' |
  ConvertTo-Json -Depth 4
#   sourceBoard "", sourceBoardUrl "", sourceBoardManual false

Invoke-RestMethod "$base/api/jobs/$id" -Method Patch -ContentType 'application/json' -Body '{"sourceBoard":"Indeed"}'
#   throws: 400 VALIDATION_ERROR, field sourceBoard - the allowlist is the seven keys plus ""
```

Then in the browser at `http://127.0.0.1:4321` — hard reload first (Ctrl+Shift+R) so a cached `app.js` cannot hide
the new control: open a job, click Edit, and check the Job Board select offers `— No board —`, then the seven presets
in order; pick `LinkedIn` and the job saves with `linkedin`; pick `Other`, confirm the two custom inputs appear and
save `My Board` with a link; confirm the Board row in the detail view is now a link; confirm a job whose board came
from the import shows the "Attributed automatically: …" hint and that saving its notes does not clear the board.

Stop the server with `Ctrl+C`, then check the file itself:

```powershell
node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.env.JOBTRACKER_DB_PATH);console.log('user_version',d.prepare('PRAGMA user_version').get().user_version);console.log('tables',d.prepare('SELECT name FROM sqlite_master WHERE type=? ORDER BY name').all('table').map(r=>r.name).join(','));console.log('job_cols',d.prepare('SELECT name FROM pragma_table_info(?)').all('jobs').map(r=>r.name).join(','))"
```

Expected: `user_version 4`; `tables board_sources,import_runs,jobs,sqlite_sequence,stage_events,user_profile` (the same
six as version 3 — this story adds no table); `job_cols` ends `…,source_board,source_board_url,source_board_manual`
and counts 28 names (the 26 of version 3 plus these two).

To watch the in-place upgrade of a database the v2 build already wrote, copy that file over `$scratch\jobs.db` before
`npm start`: the migration must upgrade it in place, and the jobs it attributed before must read `sourceBoardUrl ''`
and `sourceBoardManual false`.

---

## 4. What the DECIDED CONTRACT resolves

`docs/epic/userstory7.md` is self-consistent; it just leaves the seams to the implementer. `S1`–`S13` pin them:

| # | Seam | What the contract fixes |
|---|---|---|
| 1 | Where the migration step goes | A fourth `STEPS` entry at version 4; `migrate.js` itself untouched, no gap check added |
| 2 | The board triple in one place | `normalizeFields` validates and stays db-free; `createJob`/`updateJob` pass `(label) => boardUrlFor(db, label)` |
| 3 | The preset bookmark link | `boardUrlFor(db, label)` in `boardsRepository.js`; `board_sources` is never written by this story |
| 4 | `1` versus `true` | Boolean in the API shape (`mapJob` reads `=== 1`), `1`/`0` only at the SQL boundary, one helper |
| 5 | Where the import clauses live | Both in `boardsRepository.js` (`backfillJobBoards`, `replaceBoardSources`); `src/import/importJobs.js` untouched |
| 6 | `GET /api/boards` and `?board=` | Unchanged — `listBoards` already appends a label with no `board_sources` row |
| 7 | Request key versus response label | `sourceBoard` sends a preset key, comes back as the stored label; `custom*` are write-only |
| 8 | Which files may change | `S13`: one new SQL file, one new test file, eight edited files, `README.md`; `index.html` untouched |
| 9 | Extractable UI helpers | `boardPresetsOf`, `boardUrlOf`, `boardChoiceFromJob`, `boardPayload` written for `tests/uiGuards.test.js` `extract()` |
| 10 | Which existing assertions move | The two `jobsApi` deepEquals, its `unknownFields` PATCH, the four `importJobs` deepEquals, `persistence` user_version 4 |

Two of these were the traps that would have cost a debugging round: the `1 !== true` comparison in `updateJob` (a save
that changed nothing would have bumped `updated_at` on every job) and the `unknownFields` PATCH in
`tests/jobsApi.test.js`, which today sends `sourceBoard: 'LinkedIn'` as an unknown field and must now expect `400`.

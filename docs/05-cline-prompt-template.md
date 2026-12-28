# 05 — Cline + DeepSeek Execution Prompt (Job Tracker v1)

## 1. How to use this file

**Status:** Operational. This is the prompt that drives implementation.
**How to use:**
1. Put `docs/01`–`docs/05` in the repository root (this file included).
2. Open Cline in the repository, in **Act** mode, with DeepSeek selected.
3. Copy everything inside the fenced block in §2 into the Cline chat and send it. Nothing else is needed —
   the prompt tells Cline to read the other four documents itself.
4. When Cline reports done, run §3 yourself (the same gate it was told to run). Only then accept.

The prompt is plain text with no nested code fences so it survives copy-paste unchanged.

---

## 2. The prompt (copy from the line `### PROMPT START` to `### PROMPT END`)

```text
### PROMPT START

ROLE
You are a senior Node.js engineer implementing v1 of "Job Tracker" in this repository. You work in one
pass, without asking for confirmation between phases, and you finish with working, tested code.

MISSION
Implement v1 exactly as specified in these five documents, in this reading order:
  1. docs/01-user-stories-and-scope.md      - what v1 does, acceptance criteria, non-goals
  2. docs/02-architecture-and-data-model.md - stack, paths, safety rules, schema, API, test plan
  3. docs/03-ui-and-workflow-spec.md        - screens, exact copy, workflow
  4. docs/04-roadmap-and-future-hooks.md    - READ ONLY, so you know what NOT to build
  5. docs/05-cline-prompt-template.md       - this file: rules, order, gate

Read all five before writing any code. Then implement in the BUILD ORDER below.

PRECEDENCE
If two documents disagree, the stricter one wins in this order: 02 (data and safety) > 01 (scope) >
03 (UI) > 04 (future). For process rules, this prompt wins. Never invent a third behaviour to resolve a
conflict: choose the smaller, stricter option and list it under "Deviations" in your final report.

HARD CONSTRAINTS (all mandatory; a violation means the work is not done)
C1  No npm dependencies, runtime or dev. package.json must not contain dependencies or devDependencies
    (omit them, or set them to empty objects). Do NOT run npm install, and do not add a lockfile.
C2  No build step, no TypeScript, no transpiler. Plain ESM JavaScript ("type": "module") with JSDoc
    types where useful. Node.js >= 24.
C3  Node built-ins only: node:http, node:sqlite, node:fs, node:path, node:url, node:os, node:crypto,
    node:test, node:assert/strict. Nothing else may be imported outside src/.
C4  READ-ONLY BRAVE RULE (docs/02 section 5). Only src/import/braveBookmarks.js may reference the Brave
    bookmarks path, and it may only call fs.statSync and fs.readFileSync. No code path anywhere may write,
    rename, delete, copy, truncate, or open-for-write anything under %LOCALAPPDATA%\BraveSoftware. The
    bookmarks file is never passed to SQLite and never copied. On any read/parse problem: fail cleanly
    with the specified error code; never retry with writes.
C5  No outbound network. No fetch, http.request, or https.request to any non-loopback host in src/ or in
    tests. No CDN links, web fonts, analytics, or remote images in public/.
C6  No AI, no future features. Do not create src/ai or src/enrich or src/integrations. Do not read any
    *_API_KEY environment variable. Do not implement anything described in docs/04. Do not put the words
    deepseek, openai, anthropic, api_key, resume, cover letter, or "coming soon" in src/ or public/.
C7  No frameworks. No Express/Fastify, no React/Vue/Svelte, no Electron/Tauri, no ORM, no CSS framework.
    public/ contains exactly index.html, app.js, styles.css.
C8  Exactly the schema in docs/02 section 7 - same tables, columns, constraints, indexes. No extra
    tables, columns, indexes, or enum values. PRAGMA user_version must end up 1.
C9  Exactly the endpoints in docs/02 section 10 plus the three static files. No extra endpoints, no extra
    query parameters, no request fields beyond those listed.
C10 Exactly the user-facing strings in docs/03 section 6. Do not reword, do not add. Field values the
    user typed are the only other text allowed.
C11 No placeholders and no dead code: no TODO, FIXME, XXX, "not implemented", "coming soon", "for later",
    no stub functions, no commented-out code, no unused exports, no unreachable branches.
C12 Tests are part of the deliverable. All seven test files in docs/02 section 11 must exist, must run
    under `node --test`, and must fail if the behaviour they cover breaks. Never delete, skip, or weaken a
    test to make the suite pass - fix the code.
C13 Stay inside the layout in docs/02 section 3. New files only inside src/domain, src/http, src/import,
    src/repositories, src/db, tests/, plus package.json, README.md, .gitignore. (src/db/migrations/ is a v2
    concern described in docs/04 section 5 - do not create it in v1.)
C14 Never touch the real Brave profile or a real data/jobs.db while developing. Tests use temp
    directories; if you try the app by hand, point JOBTRACKER_DB_PATH at a scratch file in the temp dir.
C15 Do not modify docs/01-05. Do not run git commands that change state (no commit, add, checkout,
    reset, stash). Read-only git inspection is fine.

BUILD ORDER
Work phase by phase. After each phase run that phase's check and do not continue until it passes.

PHASE 0 - Scaffold
  Create package.json: name "job-tracker", version "1.0.0", private true, type "module",
  engines { "node": ">=24" }, scripts:
    "start":  "node src/main.js"
    "test":   "node --test"
    "verify": "node --test"
  No dependencies fields. Create .gitignore with: data/, node_modules/, *.log
  Check: `npm pkg get name type engines scripts` shows the above and no dependency keys.

PHASE 1 - Domain and database
  Create src/domain/errors.js (AppError with code, message, status, optional field; ImportError extends it
  with a code), src/domain/stages.js (ordered list of the five stages, labels, isStage), src/domain/url.js
  (normalizeJobUrl, deriveCompany), src/domain/dates.js (nowIso, webkitMicrosToIso, isValidDateOnly,
  todayLocalDate), src/db/schema.sql, src/db/migrate.js, src/db/connection.js, src/config.js.
  Follow docs/02 sections 4, 6.3, 6.4, 7, 8 and docs/01 US-07 for the date rules.
  Write tests/url.test.js and tests/dates.test.js now (docs/02 section 11, rows 1 and 2).
  Check: `node --test tests/url.test.js tests/dates.test.js` - all pass. Verify the known timestamp from
  docs/02 section 11 row 2 is used, not a made-up one.

PHASE 2 - Bookmarks reader, importer, repositories
  Create src/import/braveBookmarks.js (read-only, docs/02 section 5 and 6.1/6.2/6.5),
  src/repositories/jobsRepository.js (listJobs, getJob, createJob, updateJob, deleteJob, listStageEvents),
  src/repositories/importsRepository.js (createRun, finishRun, listRuns),
  src/import/importJobs.js (runImport exactly as in docs/02 section 6.5),
  and tests/fixtures/bookmarks.sample.json exactly as described in docs/02 section 11.
  Write tests/braveBookmarks.test.js, tests/importJobs.test.js, tests/readOnlyGuard.test.js
  (docs/02 section 11, rows 3, 4, 7).
  Check: `node --test tests/braveBookmarks.test.js tests/importJobs.test.js tests/readOnlyGuard.test.js`
  - all pass, and the fixture import reports found 7, inserted 4, skipped 3.

PHASE 3 - HTTP server and API
  Create src/http/router.js (route table, JSON body read with the 64 KiB cap, error envelope, 404/405
  handling per docs/02 section 10), src/http/routes/meta.js, src/http/routes/jobs.js,
  src/http/routes/imports.js, src/server.js (createServer({ config, db }) plus static file serving from
  public/ with the traversal rules in docs/02 section 10), src/main.js (load config, open db, listen,
  log the three startup lines, handle SIGINT/SIGTERM).
  Write tests/jobsApi.test.js and tests/persistence.test.js (docs/02 section 11, rows 5 and 6) using port 0
  and a temp database.
  Check: `node --test tests/jobsApi.test.js tests/persistence.test.js` - all pass.

PHASE 4 - User interface
  Create public/index.html (structure only, no inline handlers, no inline styles beyond what
  styles.css cannot express - preferably none), public/styles.css (tokens in docs/03 section 7),
  public/app.js (state, API calls, render, event wiring per docs/03 sections 1-9).
  Requirements to respect: all API data rendered with textContent/createElement, never innerHTML;
  the exact copy of docs/03 section 6; server-side filtering with a 250 ms search debounce; stage changes
  saved immediately; Save disabled when nothing changed; Escape/Enter keyboard rules of docs/03 section 9.
  Check: `node --test` still passes (no regressions), then `node --check public/app.js`.

PHASE 5 - Full gate
  Run the VERIFICATION GATE below. Fix everything it finds, re-run it, and do not report done until every
  item passes. Re-run the full `npm test` after every fix.

PHASE 6 - README and final report
  Write README.md covering: what the app is, prerequisites (Node >= 24, Brave), `npm start`, `npm test`,
  the five environment variables, how the import works, the read-only promise, the stage list, and the v1
  non-goals (one short section each). Because G3 greps README.md, re-run the whole gate after writing it,
  then write the FINAL REPORT in the format below.

VERIFICATION GATE
Every item must pass before you report done. Commands are PowerShell, run from the repo root. Re-run the
whole gate after any fix.

G1  Tests exist and pass
    Get-ChildItem tests\*.test.js | Select-Object -ExpandProperty Name
      -> exactly: braveBookmarks.test.js, dates.test.js, importJobs.test.js, jobsApi.test.js,
         persistence.test.js, readOnlyGuard.test.js, url.test.js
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
    Select-String -Path src\import\braveBookmarks.js -Pattern 'writeFile|appendFile|rename|unlink|rmdir|copyFile|truncate|createWriteStream|openSync|fs/promises'
      -> empty
    Select-String -Path src\import\braveBookmarks.js -Pattern 'readFileSync'
      -> at least one hit

G4  No dependencies
    npm pkg get dependencies devDependencies
      -> {} for both (or "No dependencies" style empty output); node_modules/ must not exist

G5  Layout
    - public/ contains exactly index.html, app.js, styles.css
    - src/ contains only files listed in docs/02 section 3
    - tests/ contains the seven test files plus fixtures/bookmarks.sample.json
    - no other new top-level files or folders beyond package.json, README.md, .gitignore, docs/, src/,
      public/, tests/ (data/ may exist locally and is git-ignored)

G6  Docs untouched
    docs/01-user-stories-and-scope.md, docs/02-architecture-and-data-model.md,
    docs/03-ui-and-workflow-spec.md, docs/04-roadmap-and-future-hooks.md, docs/05-cline-prompt-template.md
    are byte-for-byte unchanged.

G7  Human smoke test (do NOT run it yourself - you must not touch the real Brave profile or a real
    database). State in your report that it is pending: start with a scratch JOBTRACKER_DB_PATH, open the
    UI, click "Import from Brave", confirm jobs appear, change a stage, reload the page and confirm the
    change persisted.

FINAL REPORT (the last message of your run, in this order)
  1. Status: DONE or BLOCKED (BLOCKED only if a document is self-contradictory; then ask one question).
  2. Files created, as a tree with one-line purposes.
  3. Phase checks: the command and the result summary for each of the seven phases.
  4. Gate: G1-G6 results, each as PASS/FAIL with the evidence line that proves it; G7 marked PENDING HUMAN.
  5. Acceptance map: US-01 to US-10, each with the file and test that satisfies it.
  6. Deviations and assumptions: at most five bullets, each saying which document was silent or
     contradictory and what smaller option you chose. "None" if there were none.
  7. Known limitations: at most five bullets, all of which must be things listed as non-goals in
     docs/01 section 7. Anything else is a defect, not a limitation.

STOP CONDITIONS
- Do not ask questions between phases. Keep going until the gate passes.
- If a requirement seems missing, choose the smallest interpretation consistent with docs/01-03 and record
  it under Deviations. Do not invent features, fields, routes, or strings.
- If a test fails, fix the implementation. Never change an assertion to match wrong behaviour.
- If the same command fails three times for the same reason, stop, report BLOCKED, and state the command,
  the output, and the two options you see.
- Do not run npm install, do not add dependencies, do not touch docs/, do not touch %LOCALAPPDATA%,
  do not start long-running servers.

### PROMPT END
```

---

## 3. Running the gate yourself (after Cline reports DONE)

Cline is forbidden from touching your real Brave profile or your real database, so items G1–G6 are its job
and **G7 is yours**. This script exercises the real thing against a scratch database and a scratch port, and
proves the read-only promise on your actual bookmarks file.

```powershell
$root     = 'C:\Users\YMMSW\OneDrive\Documents\Programming files\Projects\AppTracker.AI'
$scratch  = Join-Path $env:TEMP 'jt-smoke'
Remove-Item -Recurse -Force $scratch -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $scratch | Out-Null

$env:JOBTRACKER_DB_PATH = Join-Path $scratch 'jobs.db'
$env:JOBTRACKER_PORT    = '4319'

$bookmarks   = Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data\Default\Bookmarks'
$hashBefore  = (Get-FileHash $bookmarks).Hash
$mtimeBefore = (Get-Item $bookmarks).LastWriteTimeUtc

$p = Start-Process -FilePath 'node' -ArgumentList 'src/main.js' -WorkingDirectory $root -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2

Invoke-RestMethod 'http://127.0.0.1:4319/api/health' | ConvertTo-Json -Compress

$first = (Invoke-RestMethod -Method Post 'http://127.0.0.1:4319/api/imports/brave').run
$first | Select-Object status, found, inserted, skipped | Format-List

(Invoke-RestMethod 'http://127.0.0.1:4319/api/jobs').jobs |
  Select-Object id, title, company, stage, url | Format-Table -AutoSize

$second = (Invoke-RestMethod -Method Post 'http://127.0.0.1:4319/api/imports/brave').run
$second | Select-Object status, found, inserted, skipped | Format-List   # inserted must be 0

'same hash:  ' + ($hashBefore  -eq (Get-FileHash $bookmarks).Hash)
'same mtime: ' + ($mtimeBefore -eq (Get-Item $bookmarks).LastWriteTimeUtc)

Start-Process 'http://127.0.0.1:4319/'   # manual UI checks, then close the browser tab

Stop-Process -Id $p.Id
Remove-Item Env:JOBTRACKER_DB_PATH, Env:JOBTRACKER_PORT
```

Expected on this machine today: the `Bookmarks bar/jobs` folder holds one bookmark
(`Careers | Growwise` → `https://growwisemedia.com/careers/`), so the first run reports
`status succeeded, found 1, inserted 1, skipped 0`, the jobs table lists one row with company
`growwisemedia.com` and stage `saved`, the second run reports `inserted 0`, and both `same hash` and
`same mtime` print `True`.

Manual UI checks while the server is up (all must hold):

1. List shows the imported job; clicking it opens the detail pane with `Source brave_bookmarks`.
2. Change Stage to `Applied` → no Save click needed → `Applied on` fills with today's date.
3. Click **Edit**, change Company, **Save** → row updates, `Saved HH:MM` appears.
4. Set **Next action** to yesterday, **Save** → row shows the due date in red with the overdue tooltip.
5. **+ Add job** with an empty title → inline `Title is required.`; fill a title and save → new row appears.
6. **Delete** → confirm dialog reads `Delete "<title>"? This cannot be undone.`; cancelling keeps the job.
7. Type in search → list narrows after a short pause; a filter with no matches shows `No matches`.
8. Reload the page (F5) → all changes are still there.
9. Resize the window below 900px → detail pane stacks above the list, nothing overflows horizontally.
10. Open DevTools → Network: every request goes to `127.0.0.1:4319`; Console is free of errors.

## 4. Follow-up prompts

**A. Audit the finished v1 (read-only review, no edits)**
```text
Read docs/01-05, then review the implementation in src/, public/ and tests/ against them.
Report, as a table: constraint ID (C1-C15) or user story (US-01..US-10) or safety rule (SR-1..SR-5),
PASS/FAIL/UNVERIFIED, and the file:line evidence. List every place where the code does more than the docs
ask. Do not edit any file. End with the three highest-risk gaps.
```

**B. Fix one defect (smallest possible change)**
```text
Defect: <what you saw, what you expected, and the command or click that shows it>.
Fix only that defect. Do not refactor, do not rename, do not touch docs/. Keep the change inside the files
listed in docs/02 section 3. After the fix run `npm test` and the G1-G3 commands from docs/05, and paste the
output. If the fix needs a behaviour the docs do not describe, stop and tell me which document needs the
change instead of inventing the behaviour.
```

**C. Start v2 (only after v1 is accepted)**
```text
v1 is accepted. Before writing any code: update docs/04-roadmap-and-future-hooks.md into a concrete v2
spec (move the chosen items into a new docs/06-v2-scope.md with user stories and acceptance criteria),
add the migration in src/db/migrations/002_*.sql, and extend docs/02 sections 7 and 10. Then implement only
what docs/06 lists. The v1 constraints that survive unchanged: C1-C5, C7, C10-C12, C15. C6 and C5 are
relaxed only for the DeepSeek client module described in docs/04 section 3, and only behind an explicit
user action.
```

## 5. Optional: persist the rules as `.clinerules`

If you want the hard constraints active for every future Cline task without re-pasting the prompt, create a
`.clinerules` file in the repo root with this content (it is not part of v1 and Cline must not create it):

```text
Job Tracker rules (see docs/ for the full specification)
- Zero npm dependencies, no build step, ESM JavaScript on Node >= 24, Node built-ins only.
- Brave bookmarks are READ-ONLY: only src/import/braveBookmarks.js may read them, with statSync/readFileSync
  only; nothing under %LOCALAPPDATA%\BraveSoftware may be written, renamed, deleted, or copied.
- No outbound network calls, no AI, no future features from docs/04.
- Schema, endpoints, and user-facing strings are exactly those in docs/02 and docs/03; no extras.
- No TODO/FIXME/placeholders; tests must exist and must fail when behaviour breaks.
- After any change run `npm test`; after UI or API changes run the gate in docs/05 section 2.
```


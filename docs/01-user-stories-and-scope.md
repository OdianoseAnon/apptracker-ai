# 01 — User Stories and Scope (Job Tracker v1)

**Status:** Source of truth for *what* v1 does.
**Rule:** If a behaviour is not written in `01`, `02`, or `03`, it is **not** in v1. Do not invent it.
**Related:** `02` (how), `03` (screens), `04` (what waits), `05` (execution prompt).

---

## 1. Product statement

**Job Tracker** is a single-user, offline, local Windows 11 tool that turns job postings bookmarked in Brave
into a trackable application pipeline.

One sentence: *"Bookmark the job in Brave, click Import, and track it from Saved to Offer."*

It runs as a local web app: one Node.js process started from the repository, serving a single page on
`http://127.0.0.1:4317` that only the machine owner can reach. All data lives in one local SQLite file,
`data/jobs.db`. The repository folder is `AppTracker.AI`; the product name shown in the UI is **Job Tracker**.

## 2. Primary user and environment

| Item | Value |
|---|---|
| User | Exactly one: the owner of the machine, currently job hunting |
| OS | Windows 11 |
| UI browser | Any installed browser (Brave expected) |
| Runtime | Node.js ≥ 24 (verified v26.15.1), **zero** runtime npm dependencies |
| Capture source | Brave bookmarks, default profile, folder `Bookmarks bar/jobs` |
| Network | Local only. No outbound requests, no telemetry, no fonts/CDNs |
| AI | **None in v1** — see `04-roadmap-and-future-hooks.md` |

## 3. Glossary

| Term | Meaning |
|---|---|
| **Job** | One tracked job opportunity (one row in `jobs`). |
| **Stage** | One of `saved`, `applied`, `interviewing`, `offer`, `rejected` (labels: Saved, Applied, Interviewing, Offer, Rejected). |
| **Import** | Reading the Brave bookmarks file and inserting unseen job URLs as new jobs. |
| **Normalized URL** | Output of `normalizeJobUrl(raw)` (`02` §6.3). Used for de-duplication. |
| **Import run** | One row in `import_runs` recording one import attempt. |
| **Stage event** | One row in `stage_events` recording a stage transition. |

## 4. In-scope user stories (v1)

Every acceptance criterion is written to be verifiable by an automated test or by the manual smoke check in
`05`. `US-01`–`US-10` are the complete v1 feature set.

### US-01 — Import new jobs from Brave bookmarks

> As the user, I click **Import from Brave** and every job bookmarked under `Bookmarks bar/jobs` appears in
> my tracker, once.

1. Given the Brave bookmarks file exists and folder `Bookmarks bar/jobs` contains URL bookmarks (including
   URLs nested in sub-folders at any depth), when the import runs, then each `http`/`https` bookmark whose
   normalized URL is not already tracked is inserted with `stage = 'saved'`, `source = 'brave_bookmarks'`,
   `title` from the bookmark name, `company` derived from the hostname, `bookmarkedAt` from the bookmark's
   `date_added`.
2. The report shows `found`, `inserted`, `skipped`, and always satisfies `found = inserted + skipped`.
3. Running the import twice with no bookmark changes inserts 0 jobs and reports every bookmark as skipped.
4. Bookmarks whose URL is not `http`/`https` (e.g. `javascript:`, `chrome:`, `file:`) or cannot be parsed
   are skipped, never inserted, never fatal.
5. Import **never modifies an existing job** — not its title, not its stage, not its `updated_at`.
6. A missing bookmarks file, malformed JSON, or a missing `jobs` folder fails the whole import: a clear
   message is shown, **zero** jobs are written, and the run is recorded as `failed`.

### US-02 — See my pipeline

> As the user, I open the app and see every job with its stage at a glance, newest activity first.

1. `GET /api/jobs` returns all jobs, default sort `updated_desc`.
2. Each list row shows title, company (or URL host when company is empty), stage badge, and the next
   action date when set.
3. With no jobs, the list shows the exact empty-state copy in `03` §6.
4. Controls: stage filter (All + the five stages) and sort (Updated, Newest, Next action, Title).

### US-03 — Filter and search

> As the user, I narrow the list by stage and by free text.

1. Choosing a stage returns only jobs in that stage; All returns everything.
2. Search filters by case-insensitive substring over `title`, `company`, `notes`.
3. `%`, `_`, and `\` in the search term are literal characters, not wildcards.
4. Stage filter and search combine (AND); filtering is server-side; typing is debounced 250 ms.
5. No matches shows the "no matches" copy (`03` §6), not the empty-state copy.

### US-04 — Create a job manually

> As the user, I add a job I found without bookmarking it.

1. `POST /api/jobs` with `{ title }` creates a job with `stage = 'saved'`, `source = 'manual'`; all other
   fields optional, defaulting to `""` (or `null` for dates/url).
2. Missing/whitespace-only `title` → `400 VALIDATION_ERROR` with `field: "title"`.
3. Un-normalizable `url` (`02` §6.3) → `400 VALIDATION_ERROR` with `field: "url"`.
4. `url` already tracked → `409 DUPLICATE_URL`.
5. Creation writes an initial `stage_events` row (`fromStage = null`, `toStage = 'saved'`).

### US-05 — Edit a job

> As the user, I fix titles, fill in company/location/salary, and keep notes.

1. `PATCH /api/jobs/:id` accepts any subset of `title`, `company`, `url`, `location`, `salary`, `notes`,
   `stage`, `appliedOn`, `nextActionOn`.
2. Unknown properties are ignored (not an error). An empty patch returns the job unchanged, including
   `updatedAt`.
3. `title` may not become empty/whitespace → `400 VALIDATION_ERROR`.
4. `appliedOn` / `nextActionOn` accept `YYYY-MM-DD` or `null`; anything else → `400 VALIDATION_ERROR`.
5. `updatedAt` is set to the current UTC time whenever at least one field actually changes.
6. Unknown job id → `404 NOT_FOUND`.

### US-06 — Change stage

> As the user, I move a job from Saved to Applied to Interviewing to Offer or Rejected.

1. Any stage may move to any other stage in v1 (no transition gating).
2. Every accepted stage change appends a `stage_events` row (`fromStage`, `toStage`, `changedAt`).
3. Moving a job to `applied` when `appliedOn` is empty sets `appliedOn` to today's local date
   (`YYYY-MM-DD`). An existing `appliedOn` is never overwritten. An explicit `appliedOn` in the same patch
   wins over the automatic value.
4. A stage not in the five allowed values → `400 VALIDATION_ERROR` with `field: "stage"`.
5. Setting a job to the stage it already has is a no-op: no event, no `updatedAt` change.

### US-07 — Track applied date and next action

> As the user, I see when I applied and what needs doing next.

1. `appliedOn` and `nextActionOn` are optional `YYYY-MM-DD` dates, displayed verbatim (never re-formatted
   through locale parsing).
2. A job is **overdue** when `nextActionOn` is set, earlier than today's local date, and `stage` is not
   `offer` or `rejected`.
3. Overdue jobs are visually marked in the list and detail pane (`03` §7.4). There are no notifications,
   reminders, or background jobs in v1.

### US-08 — Delete a job

> As the user, I remove a job I no longer care about.

1. `DELETE /api/jobs/:id` hard-deletes the job and cascades to its `stage_events`.
2. The UI confirms first via `window.confirm` with the exact copy in `03` §6.6.
3. Unknown id → `404 NOT_FOUND`; success → `204` with an empty body.

### US-09 — Data survives a restart

> As the user, I close the app and my pipeline is still there.

1. Every accepted mutation is committed to `data/jobs.db` before the HTTP response is sent.
2. Reopening the database applies no destructive migration, and `PRAGMA user_version` is `1`.
3. Schema creation/migration is idempotent: starting twice against the same file is safe.

### US-10 — Local-only operation

> As the user, nothing leaves my machine.

1. The server binds to `127.0.0.1` only, on `JOBTRACKER_PORT` (default `4317`).
2. No outbound network calls of any kind, in app code or tests. No analytics, no update checks, no remote
   assets in the UI.
3. No CORS headers are emitted; the API is same-origin only.
4. Only `public/` files are served; data, docs, and source files are never served.

## 5. Safety requirements (hard, non-negotiable)

| Id | Requirement |
|---|---|
| **SR-1** | The Brave bookmarks file is **read-only** to this application. For the file path `P`, no code path may write, rename, delete, or mutate `P` or anything under `%LOCALAPPDATA%\BraveSoftware\`. |
| **SR-2** | All bookmarks access goes through `src/import/braveBookmarks.js`, which may use only `fs.statSync` and `fs.readFileSync`. It must not import or call any write API. |
| **SR-3** | No SQLite access to any file outside the configured `dbPath`; the bookmarks file is never opened as a database. |
| **SR-4** | A failed import leaves the database exactly as it was (all-or-nothing transaction) and never retries with write operations. |
| **SR-5** | `readOnlyGuard.test.js` proves SR-1/SR-2 statically (forbidden identifiers in the importer source) and dynamically (bookmarks file hash and mtime unchanged after an import). |

## 6. Non-functional requirements

| Id | Requirement |
|---|---|
| **NFR-1** | Cold start (process start → `/api/health` returns 200) under 2 s. |
| **NFR-2** | Import of 1,000 bookmarks under 1 s. |
| **NFR-3** | Every user-visible failure shows the server's message text; no silent failures, no blank screens. |
| **NFR-4** | `npm test` passes from a clean checkout with no network access. |
| **NFR-5** | All user-supplied text is rendered as text, never as HTML (no `innerHTML` with API data). |
| **NFR-6** | Request bodies over 64 KiB are rejected with `413 PAYLOAD_TOO_LARGE`. |

## 7. Explicit non-goals for v1

Not in v1, in any form, even partially:

- AI: resume matching, cover-letter or outreach drafting, job-page summarisation, scoring, chat assistant.
- Scraping job pages or fetching any URL content; auto-detecting company/salary from a page.
- Reading email, browser history, or any other browser (Chrome, Edge, Firefox).
- Multiple Brave profiles, or a folder picker; only the default profile and one configured folder.
- Kanban/board view, drag-and-drop, bulk actions, charts, analytics screens, CSV/JSON export or import.
- Search query syntax, saved filters, tags, categories, custom stages.
- Reminders, notifications, calendar integration, scheduled/background imports.
- Editing the Brave bookmarks file (creating, moving, or deleting bookmarks).
- Accounts, login, multi-user, cloud sync, backups, encryption, attachments, file uploads.
- Mobile/responsive app, installer, tray icon, auto-start.

## 8. Backlog (deferred — *not* built now)

Rationale and hook points live in `04-roadmap-and-future-hooks.md`.

| Id | Item | Target |
|---|---|---|
| B-1 | DeepSeek draft generation (cover letter, follow-up, outreach) | v2 |
| B-2 | Resume ↔ job matching and gap hints | v2 |
| B-3 | Job-page fetch + metadata enrichment (company, location, salary) | v2 |
| B-4 | Kanban board view, drag-and-drop stage changes | v3 |
| B-5 | Reminders / notifications for `nextActionOn` | v3 |
| B-6 | Pipeline analytics from `stage_events` (time per stage, response rate) | v3 |
| B-7 | Extra stages (`withdrawn`, `ghosted`), custom stages | v3 |
| B-8 | Multi-profile / multi-folder import, other browsers | v3 |
| B-9 | Export/import JSON or CSV, backup/restore | v3 |
| B-10 | Import preview (dry run) before committing | v2 |

## 9. Definition of Done for v1

v1 is done when **all** of the following hold:

1. Every acceptance criterion in `US-01`–`US-10` is satisfied.
2. `SR-1`–`SR-5` are satisfied and proven by `tests/readOnlyGuard.test.js`.
3. `npm test` passes with every test file listed in `02` §11 present and non-trivial.
4. `npm start` serves the UI on `http://127.0.0.1:4317`, and the manual smoke check in `05` §3 passes
   against the real Brave bookmarks file (read-only) and a fresh scratch database (`JOBTRACKER_DB_PATH`).
5. `package.json` has **no** `dependencies` and **no** `devDependencies` (empty objects at most).
6. No file matches `TODO|FIXME|XXX|coming soon|not implemented`; no dead code and no stub modules for
   anything in §7 or `04`.
7. `README.md` documents: prerequisites, `npm start`, `npm test`, env vars, how the import works, the
   read-only promise, and the v1 non-goals.


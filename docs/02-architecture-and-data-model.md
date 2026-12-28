# 02 — Architecture and Data Model (Job Tracker v1)

**Status:** Source of truth for *how* v1 is built: stack, paths, safety rules, schema, API.
**Precedence in conflicts:** this file (data + safety) beats `01` and `03`; `03` beats `04`.

---

## 1. Stack decision (fixed — do not revisit)

| Concern | Decision | Why |
|---|---|---|
| Language | JavaScript, ESM (`"type": "module"`), JSDoc types only | No build step, no type-check gate to fight |
| Runtime | Node.js ≥ 24 (verified v26.15.1) | `node:sqlite` is built in and needs no native build |
| Dependencies | **None** at runtime and at dev time | No native modules, no supply chain, works offline |
| HTTP | `node:http` with a hand-written route table | ~80 lines; fully under our control |
| Persistence | `node:sqlite` `DatabaseSync` | Built in; synchronous API suits a single-user local app |
| Frontend | Plain HTML + CSS + ES modules, served as static files | No framework, no bundler |
| Tests | `node:test` + `node:assert/strict` | Built in |
| Process model | One process, one port, bound to `127.0.0.1` | Local-only by construction |

Forbidden in v1: TypeScript, any npm dependency, Express/Fastify, React/Vue/Svelte, Electron/Tauri, ORM/query
builder, CSS framework, CDN assets, dotenv, nodemon, any AI SDK.

## 2. Component architecture

```
┌──────────────────────────── Browser (http://127.0.0.1:4317) ─────────────────────────────┐
│ public/index.html  public/app.js  public/styles.css                                       │
└───────────────────────────────────────┬───────────────────────────────────────────────────┘
                                        │ fetch("/api/...")  (same-origin, JSON)
┌───────────────────────────────────────▼───────────────────────────────────────────────────┐
│ Node process (src/main.js → src/server.js)                                                │
│                                                                                           │
│  http/router.js ──▶ http/routes/jobs.js ──▶ repositories/jobsRepository.js ──┐            │
│        │        └─▶ http/routes/imports.js ─┬─▶ import/braveBookmarks.js     │            │
│        │                                    └─▶ import/importJobs.js ─────────┤            │
│        │                                                 └──▶ repositories/importsRepo.js│
│        │                                                                      ▼            │
│  static files (public/)                                            db/connection.js        │
│                                                                    db/migrate.js → schema  │
│                                                                           ▼               │
│                                                                   data/jobs.db (SQLite)   │
└───────────────────────────────────────────────────────────────────────────────────────────┘
                       │ (read-only, readFileSync only)
                       ▼
   %LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data\Default\Bookmarks
```

Rules:

- Routes never touch SQLite directly; they call repositories. Only `repositories/*` and `db/*` import
  `db/connection.js`.
- Only `import/braveBookmarks.js` may reference the Brave bookmarks path, and it may only **read** it (§5).
- `import/importJobs.js` owns the transaction, the counters, and the `import_runs` row.

## 3. Repository layout (exact)

```
package.json
README.md
.gitignore                      # data/, node_modules/, *.log
docs/01..05 *.md
src/
  main.js                       # entry: reads env, starts server, logs the URL
  server.js                     # createServer(options) → http.Server (not listening); also static file serving
  config.js                     # loadConfig(env) → {port, host, dbPath, bookmarksPath, folderPath}
  http/router.js                # method+path matching, JSON body parsing (64 KiB cap), error envelope
  http/routes/jobs.js           # /api/jobs, /api/jobs/:id
  http/routes/imports.js        # /api/imports/brave, /api/imports
  http/routes/meta.js           # /api/health, /api/meta
  db/connection.js              # openDb(dbPath): pragmas + migrate; returns DatabaseSync
  db/migrate.js                 # applies db/schema.sql, sets PRAGMA user_version
  db/schema.sql                 # DDL from §7
  domain/stages.js              # STAGES, STAGE_LABELS, isStage(), stage order
  domain/errors.js              # AppError(code, message, {status, field}) + ImportError
  domain/url.js                 # normalizeJobUrl(), deriveCompany()
  domain/dates.js               # nowIso(), webkitMicrosToIso(), isValidDateOnly(), todayLocalDate()
  repositories/jobsRepository.js    # list/get/create/update/remove + stage_events writes
  repositories/importsRepository.js # createRun/finishRun/listRuns
  import/braveBookmarks.js      # READ-ONLY file access + JSON parse + findFolder + flatten
  import/importJobs.js          # orchestration: run import in one transaction, return report
public/
  index.html
  app.js
  styles.css
tests/
  fixtures/bookmarks.sample.json   # synthetic Chromium bookmarks file (no personal data)
  url.test.js  dates.test.js  braveBookmarks.test.js  importJobs.test.js
  jobsApi.test.js  persistence.test.js  readOnlyGuard.test.js
data/                           # created at runtime; git-ignored
```

Deviations are allowed **only** inside these folders (`src/domain`, `src/http`, `src/import`,
`src/repositories`, `src/db`, `tests/`). Do not add new top-level folders, new dependencies, or a build step.

## 4. Paths and configuration

`src/config.js` exports `loadConfig(env = process.env, repoRoot)` returning a frozen object. There is no
config file and no dotenv: **environment variables only**, all optional.

| Setting | Env var | Default | Notes |
|---|---|---|---|
| Host | `JOBTRACKER_HOST` | `127.0.0.1` | Must stay a loopback address; any other value is rejected at startup with a clear error |
| Port | `JOBTRACKER_PORT` | `4317` | Tests pass `0` to get an ephemeral port |
| Database file | `JOBTRACKER_DB_PATH` | `<repoRoot>/data/jobs.db` | Parent directory is created on demand (`fs.mkdirSync(dir, { recursive: true })`); this is the only place the app writes |
| Brave bookmarks file | `JOBTRACKER_BOOKMARKS_PATH` | `%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data\Default\Bookmarks` | Read-only. Resolve `%LOCALAPPDATA%` from `env.LOCALAPPDATA` |
| Bookmarks folder path | `JOBTRACKER_BOOKMARKS_FOLDER` | `Bookmarks bar/jobs` | `/`-separated segments, resolved case-insensitively (§6.2) |

Rules:

- Default `dbPath` and `bookmarksPath` are computed from `env.LOCALAPPDATA`; if `LOCALAPPDATA` is missing
  (non-Windows dev box), `bookmarksPath` is `null` and import attempts fail with a clear message.
- The app writes **only** inside the directory of `dbPath` (plus SQLite's `-wal`/`-shm` siblings).
- Log lines on startup: `Job Tracker listening on http://127.0.0.1:4317`, `db: <path>`, `bookmarks: <path>`
  and `folder: <folderPath>`. No other output.

## 5. Read-only safety rule (hard)

The Brave `Bookmarks` file belongs to Brave. We read it, we never touch it.

1. **One module.** `src/import/braveBookmarks.js` is the only file allowed to mention the bookmarks path.
   It imports only `node:fs` and reads via `fs.statSync(path)` (existence + isFile check) and
   `fs.readFileSync(path, 'utf8')`.
2. **Forbidden everywhere in the app** (and in tests, except for temp fixtures outside
   `%LOCALAPPDATA%\BraveSoftware`): `writeFile`, `writeFileSync`, `appendFile`, `appendFileSync`, `rename`,
   `renameSync`, `unlink`, `unlinkSync`, `rm`, `rmSync`, `rmdir`, `rmdirSync`, `createWriteStream`,
   `copyFile`, `copyFileSync`, `truncate`, `fs/promises` write APIs, `open`/`openSync` with write flags —
   applied to any path under `%LOCALAPPDATA%\BraveSoftware\`. `fs.existsSync`, `fs.statSync`,
   `fs.readFileSync`, `fs.accessSync` are the only filesystem calls in the importer.
3. **Never a database.** The bookmarks file is never passed to `node:sqlite`, never copied, never cached to
   disk. Parsed data lives in memory for the duration of one import only.
4. **Brave running is normal.** Brave writes `Bookmarks` atomically, so a concurrent read yields either the
   old or the new file, or (rarely) invalid JSON. On invalid JSON we fail cleanly with
   `BOOKMARKS_UNREADABLE` — we never "repair", rewrite, or retry with writes. Reading a stale snapshot is
   acceptable; the next import picks up changes.
5. **Failures are reported, not worked around.** `ENOENT` → `BOOKMARKS_NOT_FOUND`; `EACCES`/`EPERM`/
   `EBUSY` → `BOOKMARKS_UNREADABLE` (message includes the OS error code). In all cases the response explains
   the problem and suggests checking Brave or the env var.
6. **Enforced by tests**, not just by review: `tests/readOnlyGuard.test.js` (see §11, test 7).

## 6. Brave bookmarks: format and parsing rules

### 6.1 File shape (Chromium bookmarks JSON)

```json
{
  "checksum": "…",
  "version": 1,
  "roots": {
    "bookmark_bar": { "type": "folder", "name": "Bookmarks bar", "id": "1", "guid": "…",
                      "date_added": "13442453476840876", "children": [ /* … */ ] },
    "other":  { "type": "folder", "name": "Other bookmarks", "children": [] },
    "synced": { "type": "folder", "name": "Mobile bookmarks",  "children": [] }
  }
}
```

- Node fields we use: `type` (`"url"` | `"folder"`), `name`, `url` (url nodes only), `children` (folders),
  `date_added` (string or number, **microseconds since 1601-01-01 UTC**). Everything else (`id`, `guid`,
  `checksum`, `version`, `date_modified`, `date_last_used`, `meta_info`, `power_bookmark_meta`) is ignored.
- Traversal must be pure/depth-first and must not assume field presence; missing `children` = empty;
  unknown `type` values are ignored.

### 6.2 Folder resolution (`findFolder`)

Input: the parsed document and `folderPath` split on `/` into segments (empty segments removed).
Matching is **case-insensitive** and trims surrounding whitespace on both sides.

1. First segment names a root, compared case-insensitively against this alias table:

   | Accepted first segment | Root key |
   |---|---|
   | `bookmarks bar` | `roots.bookmark_bar` |
   | `other bookmarks`, `other` | `roots.other` |
   | `mobile bookmarks`, `synced` | `roots.synced` |

   No match → `ImportError('FOLDER_NOT_FOUND')` whose message names the segment and lists the three roots.
2. Each remaining segment is matched against the **folder** children of the current node (case-insensitive
   on `name`). No match → `ImportError('FOLDER_NOT_FOUND')` naming the segment and listing that folder's
   child folder names (or `(none)`).
3. The resolved node must have `type === 'folder'`; otherwise `FOLDER_NOT_FOUND`.
4. The resolved folder itself is the traversal root; its own `name` is not imported, and a URL bookmark
   placed directly in it **is** imported.

### 6.3 `normalizeJobUrl(raw)` and `deriveCompany(url)` (`src/domain/url.js`)

`normalizeJobUrl(raw)` returns a normalized URL string, or `null` when the value is unusable:

1. Not a string → `null`. Trim it; empty → `null`.
2. `new URL(trimmed)` throws → `null`.
3. Protocol other than `http:` / `https:` → `null`.
4. Remove the fragment (`hash`), keep `pathname` and `search` exactly as parsed (no tracking-parameter
   stripping in v1).
5. Return `u.toString()` — this lowercases scheme and host, drops default ports, and turns an empty path
   into `/` (`https://Example.com` → `https://example.com/`).

`deriveCompany(url)` returns the hostname with a single leading `www.` removed
(`https://www.growwisemedia.com/careers/` → `growwisemedia.com`); returns `""` when `url` is null/unparsable.
It is a **guess only**; the user may overwrite `company` and nothing re-derives it later.

### 6.4 Dates (`src/domain/dates.js`)

- `nowIso()` → `new Date().toISOString()` (UTC, millisecond precision). Used for `created_at`,
  `updated_at`, `changed_at`, run timestamps. Resolved once per operation, not per row.
- `webkitMicrosToIso(value)` → `null` unless `Number(value)` is finite and `> 0`; then
  `ms = micros / 1000 - 11644473600000`; if `ms <= 0` or `ms > Date.now() + 86400000` → `null`; else
  `new Date(ms).toISOString()`.
- `isValidDateOnly(value)` → true only for `YYYY-MM-DD` that is a real calendar date (round-trip through
  UTC: `new Date(value + 'T00:00:00Z')` must format back to the same string).
- `todayLocalDate()` → local `YYYY-MM-DD` built from `getFullYear/getMonth/getDate` (never `toISOString()`,
  which shifts the day near midnight). Used for the `appliedOn` default and the overdue rule.

### 6.5 Import algorithm and counters (`src/import/importJobs.js`)

`runImport({ db, bookmarksPath, folderPath })` returns the import report. Steps:

1. Insert an `import_runs` row: `status='running'`, `started_at=nowIso()`, `source_path`, `folder_path`.
2. `readBookmarksFile(bookmarksPath)` → parsed document (throws `ImportError` codes from §5 item 5, plus
   `BOOKMARKS_BAD_SHAPE` when `roots` or `roots.bookmark_bar` is missing).
3. `findFolder(doc, folderPath)` (§6.2).
4. Collect URL nodes depth-first: `{ title, url, bookmarkedAt }` where `url = normalizeJobUrl(node.url)`
   (skipped when `null`) and `title = (node.name ?? '').trim() || deriveCompany(url) || 'Untitled job'`.
5. `found` = number of URL nodes seen (`type === 'url'`), including invalid ones.
6. Inside **one** `BEGIN IMMEDIATE` … `COMMIT` transaction: for each collected item, `SELECT id FROM jobs
   WHERE url = ?` → if found, `skipped++`; else `INSERT` (`stage='saved'`, `source='brave_bookmarks'`) plus
   its initial `stage_events` row, `inserted++`. Invalid-URL nodes are counted in `skipped`.
   Always `found === inserted + skipped`. On any thrown error: `ROLLBACK`, mark the run `failed`.
7. Update the run: `status='succeeded'`, `finished_at`, `found`, `inserted`, `skipped`; on failure
   `status='failed'`, `error_code`, `error_message` (and `found/inserted/skipped` stay 0).
8. Return the report (camelCase): `{ runId, status, sourcePath, folderPath, found, inserted, skipped,
   startedAt, finishedAt, errorCode, errorMessage }`.

Never: modify an existing job, update `updated_at` of existing jobs, delete anything, or write to the
bookmarks file.

## 7. SQLite schema (`src/db/schema.sql`, version 1)

Connection pragmas, applied in this order on every open: `PRAGMA journal_mode = WAL;`
`PRAGMA foreign_keys = ON;` `PRAGMA busy_timeout = 5000;` then the migration (§8).

```sql
CREATE TABLE IF NOT EXISTS jobs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  company        TEXT    NOT NULL DEFAULT '',
  url            TEXT,
  stage          TEXT    NOT NULL DEFAULT 'saved'
                   CHECK (stage IN ('saved','applied','interviewing','offer','rejected')),
  location       TEXT    NOT NULL DEFAULT '',
  salary         TEXT    NOT NULL DEFAULT '',
  notes          TEXT    NOT NULL DEFAULT '',
  source         TEXT    NOT NULL DEFAULT 'manual'
                   CHECK (source IN ('manual','brave_bookmarks')),
  bookmarked_at  TEXT,
  applied_on     TEXT,
  next_action_on TEXT,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_url_unique ON jobs(url) WHERE url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_stage ON jobs(stage);
CREATE INDEX IF NOT EXISTS idx_jobs_updated_at ON jobs(updated_at);

CREATE TABLE IF NOT EXISTS stage_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id     INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage   TEXT NOT NULL,
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stage_events_job_id ON stage_events(job_id);

CREATE TABLE IF NOT EXISTS import_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source_path   TEXT    NOT NULL,
  folder_path   TEXT    NOT NULL,
  started_at    TEXT    NOT NULL,
  finished_at   TEXT,
  status        TEXT    NOT NULL DEFAULT 'running'
                  CHECK (status IN ('running','succeeded','failed')),
  found         INTEGER NOT NULL DEFAULT 0,
  inserted      INTEGER NOT NULL DEFAULT 0,
  skipped       INTEGER NOT NULL DEFAULT 0,
  error_code    TEXT,
  error_message TEXT
);
```

Schema rules:

- Existing columns are never renamed or dropped. Additive changes only (see `04` §5).
- `url` is unique among non-null values; `''` is never stored as a URL — use `NULL`.
- Text columns store `''` (not `NULL`) when empty, except `url`, `bookmarked_at`, `applied_on`,
  `next_action_on` which use `NULL`.
- Repository SQL always lists columns explicitly — never `SELECT *` — so added columns stay invisible to v1.

## 8. Migrations (`src/db/migrate.js`)

- `migrate(db)` reads `PRAGMA user_version`. `0` → run `schema.sql` (`db.exec`) and set
  `PRAGMA user_version = 1`. `1` → no-op. Anything higher → throw `AppError('DB_VERSION_UNSUPPORTED')`.
- The DDL is written with `IF NOT EXISTS` so a partially initialised file still converges.
- `openDb(dbPath)` in `src/db/connection.js`: creates the parent directory if needed, opens
  `new DatabaseSync(dbPath)`, applies pragmas, calls `migrate`, returns the handle. `db.close()` is called on
  server shutdown.
- Every write path uses explicit `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK` around multi-statement changes
  (import, and job update when a stage event is written).

## 9. Repository conventions

- Functions are plain named exports taking `db` as the first argument:
  `listJobs(db, { stage, q, sort })`, `getJob(db, id)`, `createJob(db, data, now)`, `updateJob(db, id, patch, now)`,
  `deleteJob(db, id)`, `listStageEvents(db, jobId)`; imports: `createRun(db, data)`, `finishRun(db, id, data)`,
  `listRuns(db, limit)`.
- Rows are mapped to camelCase objects (`bookmarked_at` → `bookmarkedAt`, …); all timestamps are ISO-8601
  UTC strings. `node:sqlite` returns null-prototype rows — map them into ordinary object literals, never
  return raw rows.
- `listJobs` sorting whitelist → SQL:

  | `sort` value | `ORDER BY` |
  |---|---|
  | `updated_desc` (default) | `updated_at DESC, id DESC` |
  | `created_desc` | `created_at DESC, id DESC` |
  | `next_action_asc` | `(next_action_on IS NULL) ASC, next_action_on ASC, updated_at DESC, id DESC` |
  | `title_asc` | `title COLLATE NOCASE ASC, id ASC` |

  Any other value → `400 VALIDATION_ERROR` with `field: "sort"`.
- Search: when `q` is non-empty, `WHERE` clause appends
  `AND (lower(title) LIKE ? ESCAPE '\' OR lower(company) LIKE ? ESCAPE '\' OR lower(notes) LIKE ? ESCAPE '\')`
  with the term lowercased and `\`, `%`, `_` escaped by a leading backslash, wrapped as `%term%`.
  `stage` filter: `AND stage = ?` (validated against the five stages, else `400`).
- `updateJob` semantics: whitelist keys only; ignore unknown keys; compare against the current row; touch
  `updated_at` only if at least one value differs; when `stage` changes, insert a `stage_events` row in the
  same transaction and apply the `appliedOn` rule from `01` US-06.3.
- `createJob` inserts the job and its initial `stage_events` row in one transaction.
- `PRAGMA foreign_keys = ON` makes `deleteJob` cascade to `stage_events`.

## 10. HTTP API contract

Base URL `http://127.0.0.1:4317`. All API responses are `application/json; charset=utf-8`.
The API is not versioned in the URL; v1 is the only version.

**Job object** (canonical shape returned everywhere):

```json
{
  "id": 1, "title": "Careers | Growwise", "company": "growwisemedia.com",
  "url": "https://growwisemedia.com/careers/", "stage": "saved",
  "location": "", "salary": "", "notes": "", "source": "brave_bookmarks",
  "bookmarkedAt": "2026-12-01T10:00:00.000Z", "appliedOn": null, "nextActionOn": null,
  "createdAt": "2026-12-20T09:15:00.000Z", "updatedAt": "2026-12-20T09:15:00.000Z"
}
```

**Error envelope** (every non-2xx response, including 404/500 and static misses under `/api`):

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "title is required", "field": "title" } }
```

`field` is present only for validation errors. Codes: `VALIDATION_ERROR` (400), `INVALID_JSON` (400),
`NOT_FOUND` (404), `DUPLICATE_URL` (409), `PAYLOAD_TOO_LARGE` (413), `IMPORT_FAILED` (422),
`INTERNAL_ERROR` (500).

| Method | Path | Request | Success |
|---|---|---|---|
| GET | `/api/health` | — | `200 { "status": "ok", "version": "1.0.0" }` |
| GET | `/api/meta` | — | `200 { "app": "Job Tracker", "stages": [{ "id": "saved", "label": "Saved", "order": 1 }, …], "sorts": [{ "id", "label" }, …], "bookmarksPath": "…", "folderPath": "…", "dbPath": "…" }` |
| GET | `/api/jobs` | query `stage?` `q?` `sort?` | `200 { "jobs": [Job, …] }` |
| POST | `/api/jobs` | `{ title, company?, url?, location?, salary?, notes?, stage?, appliedOn?, nextActionOn? }` | `201 { "job": Job }` |
| GET | `/api/jobs/:id` | — | `200 { "job": Job, "events": [{ "id", "jobId", "fromStage", "toStage", "changedAt" }, …] }` (events oldest → newest) |
| PATCH | `/api/jobs/:id` | any subset of the POST fields | `200 { "job": Job }` |
| DELETE | `/api/jobs/:id` | — | `204`, empty body |
| POST | `/api/imports/brave` | no body required (body ignored) | `200 { "run": ImportReport }` |
| GET | `/api/imports` | query `limit?` (1–50, default 5) | `200 { "runs": [ImportReport, …] }` (newest first) |

**ImportReport** shape: `{ runId, status, sourcePath, folderPath, found, inserted, skipped, startedAt,
finishedAt, errorCode, errorMessage }`.

`POST /api/imports/brave` outcomes:

- Success → `200 { "run": { …status: "succeeded"… } }`.
- Bookmark problem (`BOOKMARKS_NOT_FOUND`, `BOOKMARKS_UNREADABLE`, `BOOKMARKS_BAD_SHAPE`,
  `FOLDER_NOT_FOUND`) → `422` with `{ "error": { "code": "IMPORT_FAILED", "message": "<the ImportError message>" }, "run": { …status: "failed"… } }`.
- Anything unexpected → `500 INTERNAL_ERROR`; the run row is still marked `failed` if it was created.

Other rules:

- `:id` must be a positive integer; anything else (`abc`, `0`, `1.5`, overflow) → `404 NOT_FOUND`.
- Request bodies: JSON only (missing `Content-Type` is tolerated), read as UTF-8, max 64 KiB → `413`; parse
  failure → `400 INVALID_JSON`; non-object JSON (array/string/null) → `400 VALIDATION_ERROR`.
- Static files: `GET /` → `public/index.html`; `GET /app.js`, `GET /styles.css` → the matching file with
  `text/javascript` / `text/css`. Any other path → `404` (`NOT_FOUND` JSON when it starts with `/api`,
  otherwise `text/plain` `Not found`). Paths containing `..`, `%2e`, backslashes, or a resolved location
  outside `public/` are rejected with `404`.
- Responses set `Cache-Control: no-store` for `/api/*`; static assets may use `Cache-Control: no-cache`.
- No CORS headers. `X-Content-Type-Options: nosniff` on every response.
- `createServer({ config, db })` returns an unlistened `http.Server`; `main.js` listens and handles
  `SIGINT`/`SIGTERM` by closing the server and the database.

## 11. Test plan (`npm test` → `node --test`)

All tests use `node:test`, `node:assert/strict`, and a temp DB at
`fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-'))` passed via `JOBTRACKER_DB_PATH` (or directly to
`openDb`). Tests must not read or write the real Brave profile; they use `tests/fixtures/bookmarks.sample.json`
written to the temp directory. Every test creates its own temp dir and removes it in `after()`.

| # | File | Must cover |
|---|---|---|
| 1 | `url.test.js` | `normalizeJobUrl`: valid https, uppercase host, empty path → `/`, fragment removed, query kept, `javascript:`/`file:`/`mailto:` → null, non-string/empty/garbage → null. `deriveCompany`: `www.` stripped once, host kept, null → `""`. |
| 2 | `dates.test.js` | `webkitMicrosToIso`: known value `13442465399389775` → a 2026 ISO string; `0`, negative, non-numeric, far-future → null. `isValidDateOnly`: `2026-02-30` false, `2026-02-28` true, `2026-2-8` false. `todayLocalDate` matches `/^\d{4}-\d{2}-\d{2}$/`. |
| 3 | `braveBookmarks.test.js` | `findFolder`: `Bookmarks bar/jobs` resolves; case-insensitive (`bookmarks bar/JOBS`); nested `Bookmarks bar/jobs/2026/q1`; unknown root, unknown segment, and a URL where a folder is expected each throw `FOLDER_NOT_FOUND`. `flattenFolder`: depth-first, sub-folders included, non-url types ignored, missing `children` tolerated, `date_added` converted, invalid URLs kept in `found` count but dropped from the insertable list. |
| 4 | `importJobs.test.js` | First run on the fixture inserts exactly the expected rows with `stage='saved'`, `source='brave_bookmarks'`, derived company, `bookmarked_at` set, and one `stage_events` row each; `found === inserted + skipped`. Second run: `inserted=0`, all skipped, every `updated_at` unchanged. Missing file → `BOOKMARKS_NOT_FOUND` and job count unchanged. Malformed JSON → `BOOKMARKS_UNREADABLE`, job count unchanged. Missing folder → `FOLDER_NOT_FOUND`, job count unchanged. Each failure leaves an `import_runs` row with `status='failed'` and the code. |
| 5 | `jobsApi.test.js` | Start `createServer` on port `0` and use `fetch`: health; meta; create (201) + validation 400 (missing title, bad url, bad date, bad stage); duplicate url 409; list + stage filter + search (including a term with `%` matching literally) + bad sort 400; get by id incl. events; patch (change stage writes an event; patch to `applied` sets `appliedOn`; explicit `appliedOn` wins; no-op patch does not change `updatedAt`; unknown fields ignored); delete 204 then events gone (404); 404 for bad ids; 413 for >64 KiB body; 400 for malformed JSON; `POST /api/imports/brave` against a temp bookmarks file → 200 then 422 when the fixture is removed. |
| 6 | `persistence.test.js` | Create → close DB → reopen same file → data present, `PRAGMA user_version` is `1`, `migrate` twice is a no-op, job count stable. Also assert `sqlite_master` holds exactly the tables `jobs`, `stage_events`, `import_runs` (ignoring `sqlite_%` internals). |
| 7 | `readOnlyGuard.test.js` | Static: read `src/import/braveBookmarks.js` source and assert it contains none of `writeFile`, `appendFile`, `rename`, `unlink`, `rm(`, `rmdir`, `createWriteStream`, `copyFile`, `truncate`, `openSync`, `fs/promises`; assert it does contain `readFileSync`. Dynamic: copy the fixture to a temp path, hash it (SHA-256) and stat `mtimeMs`, run an import, assert hash and `mtimeMs` are identical and no new files appeared next to it. |

Fixture contents (`tests/fixtures/bookmarks.sample.json`, synthetic — no real URLs or names): Chromium shape
with `Bookmarks bar` → folder `jobs` holding 2 direct URL bookmarks, sub-folder `archive` with 2 more,
sub-folder `empty`, a folder node with no `children` key, one duplicate URL placed **after** the original it
duplicates, one `javascript:` bookmark, and one `file:` bookmark. `roots.other` and `roots.synced` exist and
are empty. Canonical content (use this verbatim; ids/guids may be any unique values):

```json
{
  "checksum": "fixture",
  "version": 1,
  "roots": {
    "bookmark_bar": {
      "type": "folder", "name": "Bookmarks bar", "id": "1",
      "guid": "11111111-1111-4111-8111-000000000001", "date_added": "13442453476840876",
      "children": [
        { "type": "folder", "name": "jobs", "id": "6",
          "guid": "11111111-1111-4111-8111-000000000002", "date_added": "13442465399389775",
          "children": [
            { "type": "url", "name": "Careers | Northwind", "id": "7",
              "guid": "11111111-1111-4111-8111-000000000003", "date_added": "13442465399389775",
              "url": "https://www.northwind.example/careers/#open-roles" },
            { "type": "url", "name": "Backend Engineer", "id": "8",
              "guid": "11111111-1111-4111-8111-000000000004", "date_added": "13442465399389775",
              "url": "https://jobs.contoso.example/p/123" },
            { "type": "folder", "name": "archive", "id": "9",
              "guid": "11111111-1111-4111-8111-000000000005", "date_added": "13442465399389775",
              "children": [
                { "type": "url", "name": "Data Analyst", "id": "10",
                  "guid": "11111111-1111-4111-8111-000000000006", "date_added": "13442465399389775",
                  "url": "https://careers.fabrikam.example/roles?gh_jid=42" },
                { "type": "url", "name": "", "id": "11",
                  "guid": "11111111-1111-4111-8111-000000000007", "date_added": "13442465399389775",
                  "url": "https://www.litware.example/jobs/qa" }
              ] },
            { "type": "folder", "name": "empty", "id": "12",
              "guid": "11111111-1111-4111-8111-000000000008", "date_added": "13442465399389775",
              "children": [] },
            { "type": "folder", "name": "nochildren", "id": "13",
              "guid": "11111111-1111-4111-8111-000000000009", "date_added": "13442465399389775" },
            { "type": "url", "name": "Duplicate backend", "id": "14",
              "guid": "11111111-1111-4111-8111-000000000010", "date_added": "13442465399389775",
              "url": "https://jobs.contoso.example/p/123" },
            { "type": "url", "name": "Bookmarklet", "id": "15",
              "guid": "11111111-1111-4111-8111-000000000011", "date_added": "13442465399389775",
              "url": "javascript:void(0)" },
            { "type": "url", "name": "Local file", "id": "16",
              "guid": "11111111-1111-4111-8111-000000000012", "date_added": "13442465399389775",
              "url": "file:///C:/jobs/list.html" }
          ] }
      ]
    },
    "other": { "type": "folder", "name": "Other bookmarks", "id": "2",
      "guid": "11111111-1111-4111-8111-000000000013", "date_added": "13442453476840876", "children": [] },
    "synced": { "type": "folder", "name": "Mobile bookmarks", "id": "3",
      "guid": "11111111-1111-4111-8111-000000000014", "date_added": "13442453476840876", "children": [] }
  }
}
```

Expected results on this fixture: `found = 7`, `inserted = 4`, `skipped = 3`. The four inserted rows have
titles `Careers | Northwind`, `Backend Engineer`, `Data Analyst`, and `litware.example` (empty bookmark name
falls back to the hostname), companies `northwind.example`, `jobs.contoso.example`,
`careers.fabrikam.example`, `litware.example`, and URLs with the fragment removed and the query string kept.

Testing rules: no test may hit the network; no test may touch `%LOCALAPPDATA%\BraveSoftware`; assertions
compare whole objects/shapes where practical so a missing field fails loudly; a test that cannot fail (no
assert on the behaviour under test) is not acceptable.



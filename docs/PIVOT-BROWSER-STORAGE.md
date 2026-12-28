# Pivot: browser storage instead of SQLite

**Date:** 2026-12-25 · **Status:** done

## Why

Job Tracker is a disposable, single-user tool: once the job search is over, so is the app. A SQLite file,
a schema migration chain and a configurable database path (`JOBTRACKER_DB_PATH`, `data/jobs.db`) were a lot
of machinery for that, and a wrong path silently produced an empty database. The data now lives where the
app is used: inside the browser.

## What changed

| Before | After |
|---|---|
| `data/jobs.db` (schema v2, `user_version`, migrations) | one JSON document in `localStorage`, key `appTracker.data` |
| `src/db/`, `src/repositories/` | `public/storage.js` (validation, CRUD, stage events, filters, sorts, board counts, CSV, JSON) |
| `/api/jobs` (GET/POST/PATCH/DELETE), `/api/boards`, `/api/meta`, `/api/imports` | none - the page reads and writes its own storage |
| `POST /api/imports/brave` (wrote the DB) | `GET /api/imports/brave` returning a read-only snapshot; the browser merges it |
| `import_runs` table as import history | `lastImport` inside the stored document |
| `board_sources` table | boards derived from the jobs that have a `sourceBoard` |
| `JOBTRACKER_DB_PATH` env var | removed - the server writes nothing |
| no export | **Export JSON**, **Export CSV**, **Import JSON**, **Delete all data** in the header |

The server is now stateless: it serves `public/` plus the four pure rule modules from `src/domain/` at
`/src/domain/*.js`, and answers two read-only JSON endpoints (`/api/health`, `/api/imports/brave`).

## Kept as it was

- Zero npm dependencies, Node 24+ built-ins only, loopback-only bind.
- The read-only promise for Brave's bookmarks file (`src/import/braveBookmarks.js`, guarded by
  `tests/readOnlyGuard.test.js`).
- The five stages, the overdue rule, the `appliedOn` auto-fill, `sourceBoard` as import-only data, and the
  board attribution rules (`src/domain/boards.js`).
- The dark/light theme (`appTracker.theme`).
- The error envelope `{ error: { code, message, field? } }` on the two remaining endpoints.

## Carrying the data over

`public/seed.json` holds the eight jobs, their stage events and the last import record read out of the old
database (read-only, one time). When the app opens in a browser with no jobs yet, it adopts the seed once
and says so in the banner. Delete `public/seed.json` when it is no longer needed. After **Delete all data**
the seed is never loaded again.

The old database file was never modified by the export and can be deleted once the jobs are visible in the
browser.

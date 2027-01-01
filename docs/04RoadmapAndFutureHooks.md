# 04 — Roadmap and Future Hooks (Job Tracker)

**Status:** Informational. **Nothing in this file may be implemented in v1.**
**Purpose:** record what comes later and the *seams* v1 must leave open so v2–v4 are additive work, not a rewrite.

---

## 1. The rule: seams, not code

A "hook" in this document is a structural property of v1 that makes a future feature cheap. It is **never**
code, a folder, a config key, a database column, a button, or a comment saying "for later".

v1 must therefore:

- not create `src/ai/`, `src/integrations/`, or any other folder for future features;
- not read `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, or any similar variable;
- not contain `fetch`/`http.request` to any host other than the local server;
- not contain the words "AI", "DeepSeek", "resume", "match", "score", "draft", "soon", or "v2" in code or UI;
- not add database columns, tables, enums, or settings that only a future feature would read.

If a reviewer can tell a feature is planned by reading the v1 UI or code, the seam was built wrongly.

## 2. Seams v1 already provides (by construction)

| Seam | Where it lives in v1 | What it buys later |
|---|---|---|
| Stable integer job ids | `jobs.id` (`INTEGER PRIMARY KEY AUTOINCREMENT`) | Every future table references `job_id` safely |
| Stage history | `stage_events(job_id, from_stage, to_stage, changed_at)` | Time-per-stage, response rates, funnels with no backfill |
| Import provenance | `jobs.source`, `jobs.bookmarked_at`, `import_runs` | Re-import, dry-run preview, per-source reporting |
| Free-text notes | `jobs.notes` (5000 chars, plain text) | Prompt context without new fields |
| Server-only data access | routes → repositories → `db` | New features hook at the route layer, never in the UI |
| Repository column whitelists | explicit column lists in every SQL statement | Adding a column never leaks into existing code |
| Pure domain helpers | `domain/url.js`, `domain/dates.js`, `domain/stages.js` | Reused by enrichment and analytics code |
| Versioned schema | `PRAGMA user_version` + `db/schema.sql` + `db/migrate.js` | Numbered, additive migrations |
| Error envelope | `{ error: { code, message, field? } }` | New error codes need no protocol change |
| Injectable server | `createServer({ config, db })`, `loadConfig(env)` | Tests and future providers are injected, not imported |
| Route table as data | `http/router.js` registering handler entries | New `/api/*` routes are one table entry |
| Read-only bookmark module | `src/import/braveBookmarks.js` | New sources (other browsers/profiles) sit beside it |
| Local-only default | loopback bind, no CORS, no external assets | An opt-in outbound call is a visible, auditable decision |

## 3. v2 — AI assistance (DeepSeek drafting, resume matching, enrichment)

Goal: the user clicks a button on one job and gets help: a tailored cover-letter draft, a follow-up email,
or a fit assessment against their resume.

### 3.1 v2 shape (sketch only)
- New dependency-free module `src/ai/deepseekClient.js` using `fetch` (built into Node ≥ 24) with a single
  `askDeepSeek({ system, user, maxTokens })` function returning text, with a 30 s timeout and one retry.
- Configuration, opt-in and explicit: `DEEPSEEK_API_KEY` (required for the feature), `DEEPSEEK_MODEL`
  (default `deepseek-chat`), `DEEPSEEK_BASE_URL` (default `https://api.deepseek.com`). Absent key → the
  feature reports `AI_NOT_CONFIGURED`; the rest of the app is unaffected.
- New routes under `/api/jobs/:id/drafts` and `/api/jobs/:id/match`; the web UI never calls DeepSeek
  directly and never sees the key.
- Prompt templates as versioned files in `src/ai/prompts/` (`cover-letter.md`, `follow-up.md`, `match.md`)
  with explicit placeholders and a recorded prompt version on each stored draft.
- Only user-initiated: one job at a time, explicit button, visible "sending job details to DeepSeek" notice.
- Data sent: job title, company, URL, notes, and (for matching) the user's resume text. Nothing else — no
  other jobs, no stage history, no file paths.

### 3.2 What v2 will need from the schema (not in v1)
- `ai_drafts(id, job_id, kind, model, prompt_version, content, created_at)` with
  `kind IN ('cover_letter','follow_up','match')`.
- `resumes(id, label, content, created_at)` — pasted text only in v2; file parsing is out of scope.
- Optionally `jobs.ai_summary TEXT NULL` for enrichment output.
All additive: new tables plus nullable columns. No existing column changes.

### 3.3 Enrichment (B-3)
v2 may fetch the job URL server-side to extract company/location/salary. That is the first outbound,
non-AI network call: it must be a separate module (`src/enrich/`), opt-in per job, never automatic on import,
and must never touch the bookmarks file. v1 must not pre-build any of it.

Also slated for v2: **B-10 import dry run** — `POST /api/imports/brave?dryRun=1` returning the report with
`inserted`/`skipped` computed inside a transaction that is rolled back. v1's import already computes both
counters separately, so this is a one-flag change.

## 4. v3 — Workflow upgrades

| Item | Approach | Seam used |
|---|---|---|
| B-4 Kanban board | Second view over the same `GET /api/jobs` payload, grouped by `stage`; drag-and-drop fires the existing `PATCH { stage }` | Stage API already exists; list view stays |
| B-5 Reminders | A "due today / overdue" view plus optional Windows toast on app start; still no background service | `jobs.next_action_on` |
| B-6 Analytics | Read-only `/api/stats` computed from `stage_events`: median days per stage, applied → response rate, per-month counts | `stage_events`, `changed_at`, ISO timestamps |
| B-7 More stages | Add `withdrawn`, `ghosted` to `domain/stages.js` **and** the `CHECK` constraint (SQLite cannot alter a CHECK: migration rebuilds the `jobs` table) | Stage list is data in one module |
| B-9 Export/backup | `GET /api/export` JSON dump of all tables; a zip of `data/jobs.db` copied with `VACUUM INTO` | Explicit column lists make the dump stable |
| B-8 More sources | Importers alongside `braveBookmarks.js` (`chromeBookmarks.js`, multi-profile folder picker) returning the same `{title, url, bookmarkedAt}` items | `importJobs.runImport` takes a source module as a parameter once a second source exists |

Note on B-7: adding a stage is the **one** change that is not purely additive, because `jobs.stage` has a
`CHECK` constraint. The v2/v3 migration must rebuild `jobs` (create new table, copy rows, drop old, rename)
inside a transaction, then update `domain/stages.js`. That is exactly why stage values live in one module
(`domain/stages.js`) and are never hard-coded in SQL strings outside `schema.sql`.

## 5. Schema migration playbook (how v2+ changes the database)

1. `db/schema.sql` stays the *version 1 baseline* and is never edited after v1 ships.
2. Every later change is a new file `src/db/migrations/00N_short-name.sql` with `N` starting at 2, written as
   idempotent DDL (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN` guarded by a check, or a
   documented table rebuild).
3. `db/migrate.js` keeps an ordered list of steps `[{ version: 1, sql: 'schema.sql' }, …]`; it applies every
   step whose `version` is greater than `PRAGMA user_version`, each inside a transaction, and sets
   `user_version` to the highest applied version.
4. Migrations are **additive**: no dropped columns, no renamed columns, no changed types. Existing queries
   keep working because they list columns explicitly.
5. The v1 test `persistence.test.js` must be extended in the same change to open a v1 database, migrate it,
   and assert old rows survived.

## 6. v4 — Beyond one person, one machine (out of scope, recorded for direction only)

- Packaging as a single-file Windows executable or a tray app (would replace `npm start`).
- Multiple users or machines: only if the app ever leaves `127.0.0.1`; that would require auth and a real
  security review, so it is not planned.
- Resume file parsing (PDF/DOCX), calendar integration, email ingestion: each needs new dependencies and a
  privacy decision, so none is scheduled.

## 7. Anti-scope-creep checklist for the v1 reviewer

Before v1 is accepted, confirm the answer to every row is "no":

| Question | Must be |
|---|---|
| Any folder, file, or import that exists only for a future feature? | No |
| Any env var read besides the five in `02` §4? | No |
| Any outbound network call, in code or tests? | No |
| Any npm dependency (runtime or dev)? | No |
| Any table, column, index, or enum value not in `02` §7? | No |
| Any UI string not listed in `03` §6 (except field values the user typed)? | No |
| Any "AI", "resume", "match", "draft", "DeepSeek", "soon" text in code, comments, or UI? | No |
| Any file containing `TODO`, `FIXME`, `XXX`, "for later", "not implemented"? | No |

## 8. Backlog → hook map

| Id | Item | Target | Primary seam |
|---|---|---|---|
| B-1 | DeepSeek draft generation | v2 | §3.1; `jobs.notes`, repository injection |
| B-2 | Resume matching | v2 | §3.2 `resumes` + `ai_drafts(kind='match')` |
| B-3 | Job-page enrichment | v2 | §3.3 separate module, opt-in per job |
| B-4 | Kanban board | v3 | §4; `PATCH { stage }` already exists |
| B-5 | Reminders | v3 | `jobs.next_action_on` |
| B-6 | Analytics | v3 | `stage_events` |
| B-7 | Extra stages | v3 | `domain/stages.js` + table rebuild (§4, §5) |
| B-8 | Other browsers / profiles | v3 | §4; importer module boundary |
| B-9 | Export / backup | v3 | §4; explicit column lists |
| B-10 | Import dry run | v2 | §3.3 note; import counters |


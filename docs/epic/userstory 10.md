# User Story 10: Job-Alert Ingestion — Credential-Free, Read-Only, Deduplicated

> **Superseded transport (Phase 3):** after the browser-storage pivot the zero-credential paste / `.eml`
> importer and the opt-in, read-only Gmail IMAP endpoint shipped in
> `docs/epic/userstory 13-gmail-alert-ingest.md`. The SQLite migration, repository and `data/alert-inbox`
> parts below no longer apply; the privacy stance (no page scraping, paste first) still does.

## Use Case
As someone who receives daily alerts from LinkedIn, ZipRecruiter, MigrateMate and RealAnalystJobs, I want to
drop the alert emails into a folder or paste a digest and have their job links become `Saved` candidates in the
tracker — deduplicated against what I already follow, attributed to the board they came from, and clearly
marked as unverified leads — **without handing this app an email password.**

## Stack
- `src/db/migrations/006_alert-ingest.sql`, step 6 in `STEPS` (`PRAGMA user_version` 5 → 6): one column, one index
- `src/import/alertDigests.js` (new): `parseAlertDigest(input)`, `readAlertInbox(dir)` — pure parsing plus
  read-only folder reading
- `src/repositories/alertsRepository.js` (new): `insertAlertCandidates(db, candidates, options)`
- `src/http/routes/imports.js`: `POST /api/imports/alerts`; `public/index.html`, `public/app.js`
- `node --test`

## Security position (read this before writing any code)
This story exists **because** IMAP is not safe to hand to a local bookmark-style app, and it ships the
zero-credential form of the feature on purpose:

- **No IMAP, no POP3, no Gmail API, no OAuth flow, no app password, no mail library.** Node 24 has no IMAP
  client built in, and the only way to add one is a dependency plus a stored credential — both are refused by
  this project's rules (`docs/04` §6 §7, `EPIC-PHASE-2.md` P8).
- **No secret is read, written, stored, logged, rendered or asked for.** No `.env` file is read; `config.js`
  keeps reading exactly its five `JOBTRACKER_*` variables; the inbox path is derived from `config.dbPath`, so not
  even a new variable is added. Nothing in `docs/`, `public/`, `data/` or SQLite ever holds a password, token or
  `Authorization` header. No prompt for this story may contain one either.
- **The transport is two local options:** files in `data/alert-inbox/*.eml` (the folder is inside `data/`, which
  `.gitignore` already ignores) and a `text` body pasted into the app. Both are read-only in the sense that
  matters: the importer reads them, it never writes, moves, renames or deletes a file, and it never writes back
  to a mailbox.
- **No outbound request.** Nothing in this story imports `fetch`, `node:http(s)`, `node:net` or `node:tls`.
  `tests/readOnlyGuard.test.js` gains the assertion.

## What Already Exists (do not rebuild it)
- `jobs.url` is `UNIQUE`; the Brave importer (`src/import/importJobs.js`) skips a URL that already exists, never
  writes `updated_at` of an existing row, and returns `{ found, inserted, skipped }` inside its run report;
  `POST /api/imports/brave` answers `{ run }` and the header line renders `run`.
- `jobs.stage` defaults to `'saved'`; `jobs.source` carries `CHECK (source IN ('manual','brave_bookmarks'))`
  and **is not widened here** (SQLite cannot alter a `CHECK` without rebuilding the table, which `docs/04` §4
  forbids); `jobs.source_board`, `source_board_url` and `source_board_manual` exist from User Story 7.
- `normalizeJobUrl` (`src/domain/url.js`), `registrableHost`, `PRESET_BOARDS`, `presetBoardLabel`,
  `isPresetBoardKey` and `MAX_BOARD_LABEL` (`src/domain/boards.js`, User Story 7), `AppError`, `sendJson`,
  `readJsonObject` with its 64 KiB cap (`PAYLOAD_TOO_LARGE`, 413) in `src/http/router.js`, and the
  `fs.readFileSync` / `statSync`-only style of `src/import/braveBookmarks.js`.
- The UI's import plumbing: `#import-brave`, `state.busy.import`, `showBanner(...)`, `reportError(...)`,
  `loadJobs({ selectFirst: true })` and the banner wordings
  `Imported N new jobs from M bookmarks (K skipped).` / `No new jobs. M bookmarks checked, all already tracked.`

## Intended Architecture

### Migration step 6 — `src/db/migrations/006_alert-ingest.sql`
```sql
-- Schema version 6 of Job Tracker: provenance for job-alert ingestion.
-- Additive only: one column and one partial index.

ALTER TABLE jobs ADD COLUMN ingest_origin TEXT NOT NULL DEFAULT ''
  CHECK (ingest_origin IN ('', 'email_alert'));

CREATE INDEX IF NOT EXISTS idx_jobs_ingest_origin ON jobs(ingest_origin);
```
`STEPS` gains `Object.freeze({ version: 6, file: path.join('migrations', '006_alert-ingest.sql') })`;
`SCHEMA_VERSION` becomes 6; `JOB_COLUMNS` and `mapJob` gain `ingestOrigin: row.ingest_origin`; `FIELD_COLUMNS`
does **not** gain it (it is provenance written by the importer, like `source_board`). `source` stays `'manual'`
for an alert-ingested row — `ingest_origin = 'email_alert'` is what marks it, and the UI reads that.

### `src/import/alertDigests.js`
Two exports: a pure parser and a read-only folder reader.

`parseAlertDigest({ text, subject = '', from = '' })` → `{ candidates: [{ url, title, board }], skipped }`.
- `text` is the whole message body as text — for a pasted digest, the pasted text; for an `.eml` file, the part
  after the first blank line (the header block is only used for `subject` and `from`). A body declaring
  `Content-Transfer-Encoding: base64` is skipped with a counter, never decoded — tell the user to save the mail
  as plain text or `.eml` with 7bit/quoted-printable instead (documented in the panel's one-line hint).
- **Link harvesting** is an `<a href="…">…</a>` scan when the text contains HTML, and a bare-URL scan
  (`https?://[^\s<>"')]+`) otherwise. Trailing punctuation (`.`, `,`, `)`, `>`) is trimmed off a bare URL.
- **A candidate is kept only when all four hold:** the scheme is `http` or `https` (so `mailto:` unsubscribe
  links, `javascript:` and `#anchors` are dropped); `normalizeJobUrl(url)` returns a value (tracking parameters
  and fragments gone — the same URL as a Brave-saved or manually saved job therefore matches); the normalized
  **host** is on the alert allowlist; and the URL is not one of the noise paths (`unsubscribe`, `privacy`,
  `preferences`, `opt-out`, `optout`, `settings`, `help`, `legal`, `/login`, `/signup`, `/register`).
- **The alert allowlist is one constant in this module**, because `PRESET_BOARDS` (User Story 7) carries
  `{ key, label }` and no board URL, so there is nothing to derive from:
  ```js
  const ALERT_HOSTS = Object.freeze([
    Object.freeze({ host: 'linkedin.com', board: 'linkedin' }),
    Object.freeze({ host: 'ziprecruiter.com', board: 'ziprecruiter' }),
    Object.freeze({ host: 'realanalystjobs.com', board: 'realanalystjobs' }),
    Object.freeze({ host: 'migratemate.com', board: 'migratemate' }),
    Object.freeze({ host: 'joinhandshake.com', board: 'handshake' }),
    Object.freeze({ host: 'jobright.ai', board: 'jobright.ai' }),
    Object.freeze({ host: 'greenhouse.io', board: '' }),
    Object.freeze({ host: 'lever.co', board: '' }),
    Object.freeze({ host: 'myworkdayjobs.com', board: '' }),
    Object.freeze({ host: 'icims.com', board: '' }),
    Object.freeze({ host: 'smartrecruiters.com', board: '' }),
    Object.freeze({ host: 'bamboohr.com', board: '' }),
    Object.freeze({ host: 'jobvite.com', board: '' }),
  ]);
  ```
  A URL is matched by `registrableHost(url) === entry.host` — the exported helper from `src/domain/boards.js`
  (`www.linkedin.com` → `linkedin.com`, `boards.greenhouse.io` → `greenhouse.io`), so sub-domains come for free.
  Everything else is counted in `skipped`, never guessed at. Adding a board later is one entry here — never a
  second copy of the label somewhere else.
- **Board attribution:** the entry's `board` is a preset **key**, and the value written to `source_board` is
  `presetBoardLabel(key)` from `src/domain/boards.js` (User Story 7) — so the importer stores exactly what the
  dropdown, the badge, the `Board` row and `GET /api/jobs?board=` already agree on, and an unknown key would
  yield `''` rather than a stray label. `board: ''` in the list above (an ATS host) and an unmatched host fall
  back to the alert itself: `from` and `subject` are matched case-insensitively against each preset's label
  and key, the first preset that appears there wins, and its label is stored. No match → `board: ''`
  (unattributed). The stored value never exceeds `MAX_BOARD_LABEL` (80) and a hostname is never stuffed into the
  column.
- **Title:** the anchor's inner text with tags stripped, entities decoded, whitespace collapsed, trimmed, ≤ 120
  characters; when the link is bare or its text is empty or URL-like, `'Alert link'` — a placeholder that is
  honest about what was found instead of inventing a job title.
- **Deduplication inside one batch** by normalized URL, keeping the first occurrence.
- **Bounds:** at most 500 candidates per call, each title ≤ 120 characters; the parser never throws (a `null`
  or empty input returns `{ candidates: [], skipped: 0 }`).

`readAlertInbox(dir)` → `{ messages: [{ file, subject, from, text }], skipped }`.
- Synchronous and read-only, exactly like `src/import/braveBookmarks.js`: `readdirSync(dir)`, `statSync(...)`,
  `readFileSync(..., 'utf8')` from `node:fs` and nothing else from the filesystem.
- `readdirSync(dir)` returns names only — **no subdirectory is ever entered**. Keep a name that ends in `.eml`
  (case-insensitive) and satisfies `path.basename(name) === name`, sort by name for a deterministic order, take
  the first 200. A `statSync` that reports a non-file (a directory named `x.eml`, say) is skipped.
- A file over 512 KiB is skipped (`skipped += 1`); so is one whose header block declares
  `Content-Transfer-Encoding: base64`.
- `subject` and `from` are read from the header block with a case-insensitive `^Subject:` / `^From:` match, the
  first line only, folded continuation lines ignored, and are used for board attribution only — they are never
  stored, returned or logged.
- A missing directory, or one that cannot be read, is
  `AppError('VALIDATION_ERROR', 'the alert inbox folder is missing: data/alert-inbox', { status: 400,
  field: 'fromInbox' })` — the folder is created by the user, not by the app.
- The file never contains `writeFile`, `appendFile`, `rename`, `unlink`, `rm`, `rmdir`, `mkdir`, `copyFile`,
  `truncate`, `createWriteStream`, `openSync` or `fs/promises` — the same token list
  `tests/readOnlyGuard.test.js` already scans `braveBookmarks.js` for.

### `src/repositories/alertsRepository.js`
`insertAlertCandidates(db, candidates, { now })` → `{ found, inserted, skipped }`:
- One `INSERT OR IGNORE INTO jobs (title, company, url, stage, notes, source, created_at, updated_at,
  source_board, source_board_manual, ingest_origin) VALUES (?, '', ?, 'saved', '', 'manual', ?, ?, ?, 0,
  'email_alert')` per candidate, inside a single transaction (`BEGIN` … `COMMIT`, rolled back on a throw), with
  `changes` summed for `inserted`. `found` is `candidates.length`, `skipped` is the remainder.
- Duplicates are decided by the `UNIQUE` constraint on `url` alone: a URL already in the tracker — imported,
  saved by hand, or inserted by an earlier alert run — is left completely alone, `updated_at` included.
- `source_board` takes the candidate's `board` and `source_board_manual` is `0`, so a later Brave import or a
  manual pick still has the last word; a manual choice (`source_board_manual = 1`) is never touched by this
  importer.
- No `stage_events` row, no `import_runs` row (that table describes bookmark-file imports), no `user_profile`
  change. The candidate rows arrive with `opt_cpt_status = 'unknown'`, `is_contract = 0`, `early_career = NULL`,
  `sponsor_evidence = ''`, `responsibilities = ''` — User Story 9 is what later fills those in.

### `POST /api/imports/alerts`
- Registered in `src/http/routes/imports.js` next to the Brave route, with `{ db, config }` — the same
  signature it has today; the inbox folder is `path.join(path.dirname(config.dbPath), 'alert-inbox')`.
- Body: exactly one of `{ text: string }` (≤ 64 KiB, the router's existing cap; bigger is `413
  PAYLOAD_TOO_LARGE`) or `{ fromInbox: true }`. Both or neither is `400 VALIDATION_ERROR` (`field: 'fromInbox'`
  or `'text'`); `text` that is not a string is the same error; an unknown extra key is ignored like everywhere
  else.
- Flow: read (`text`, or `readAlertInbox(dir)` for the folder) → `parseAlertDigest` per message → merge, dedupe
  on normalized URL → `insertAlertCandidates`. Response `200`: `{ found, inserted, skipped }` **at the top
  level** — unlike `POST /api/imports/brave`, which wraps the same three counters in `{ run }` because it also
  writes an `import_runs` row; this importer writes no run row, so there is no report object to wrap.
- Nothing else is in the response: no file names, no headers, no `from` addresses, no raw email text.

### UI
- `#import-alerts` — an `Import alerts` button next to `Import from Brave`, posting `{ fromInbox: true }` with
  its own busy flag (`state.busy.importAlerts`, text `Importing…` while it runs, like the Brave button) and
  showing the same two banner sentences the Brave import shows, worded for alerts:
  `Imported N new jobs from M alert links (K skipped).` and
  `No new jobs. M alert links checked, all already tracked.` Failures go through `reportError(error, 'alerts')`
  so the next successful run clears them, exactly as `'imports'` does today.
- `#alert-panel` — a `<details>` block in the import area, summarised `Paste alert emails`, holding a
  `<textarea id="alert-text">` and a `#import-alert-text` button labelled `Import pasted alerts` that posts
  `{ text }`. Its one-line hint reads: `Paste job-alert emails or drop .eml files in data/alert-inbox, then
  press Import alerts.` No field here ever asks for a password or an email address.
- Rows and cards whose `ingestOrigin === 'email_alert'` carry a small `Alert` badge next to the stage badge —
  the same `el()` construction `boardBadge` uses — so an unverified lead is visibly different from a job the
  user bookmarked. Everything else about those rows is ordinary: they can be edited, staged, parsed and
  exported like any other job.
- After a successful run the list reloads through `loadJobs()`; the existing error banner shows any `AppError`
  message unchanged (for example the missing-folder message with the path the user has to create).

## Intended Use Case
1. User saves four daily alert emails as `.eml` files into `data/alert-inbox/` (the folder is git-ignored) and
   clicks `Import alerts`: the report says `found 23, added 21, skipped 2`, and 21 rows appear as `Saved` with
   an `Alert` badge and the board inferred for each.
2. User runs it again the next day after adding one more file: only the new links are added; the 21 existing
   rows are untouched, `updated_at` included.
3. User pastes a digest that contains a tracking link, an `unsubscribe` link and two real postings: only the
   two postings are added; the other two count as `skipped`.
4. No file in `data/alert-inbox/` is moved, renamed or deleted by the run; the user deletes them when they
   choose to.
5. A job whose URL was already saved by hand from LinkedIn is not duplicated by the alert — it is `skipped`.

## Constraints
- No credential, no `.env` read, no new environment variable, no IMAP/OAuth code, no npm dependency.
- `src/import/alertDigests.js` and `src/repositories/alertsRepository.js` contain no `fetch`, no `node:http(s)`,
  no `node:net`, no `node:tls`; the first contains no filesystem write API.
- `src/import/braveBookmarks.js` is not edited. `jobs.source` keeps its `CHECK`; `docs/04` §4 is not violated by
  any `DROP`/`RENAME`/rebuild.
- `source_board_manual = 1` rows are never touched; `source_board_url` is left empty by this importer.
- No raw email text, header, address or file name is stored in SQLite or returned to the client.
- The 500-candidate, 200-file and 512 KiB caps are enforced; a directory that does not exist is a `400`, never a
  crash or an auto-created folder.

## Best Case Scenario
Four boards' digests, dropped as `.eml` files and imported twice, yield 21 new rows the first time, 0 the
second, with every row attributed to its board, no duplicate of an existing URL, and a folder the user still
owns completely.

## Suggested Tests
1. `tests/alertIngest.test.js` (new, offline; any temporary folder lives under `os.tmpdir()`):
   - `parseAlertDigest` over an HTML LinkedIn-style digest (three `<a href>` job links wrapped in tracking
     parameters, one `unsubscribe` link, one `mailto:`), a plain-text ZipRecruiter-style digest with bare
     URLs, a digest with the same URL twice (one candidate), a digest with a non-allowlisted host (skipped), a
     `javascript:` link (skipped), a title-less link (`Alert link`), a 130-character title (cut to 120), a
     `Content-Transfer-Encoding: base64` body (skipped), `null` and `''` (empty result, no throw).
   - Board attribution: a `linkedin.com/jobs/view/…` URL and a `www.linkedin.com/…` URL both take the LinkedIn
     preset's board value; a `boards.greenhouse.io` URL takes the board matched from `from`/`subject`; an
     unknown sender leaves `board: ''`.
   - `readAlertInbox` over a temporary folder: two `.eml` files and one `.txt` (ignored), a subdirectory
     (not entered), a 600 KiB file (skipped), deterministic ordering by name; missing folder → the `400` above;
     the folder's entries and mtimes are unchanged after the call.
   - `insertAlertCandidates`: five candidates, two of whose URLs already exist (one manual row, one Brave row)
     → `{ found: 5, inserted: 3, skipped: 2 }`; the pre-existing rows are unchanged (`updated_at` equal);
     inserted rows have `stage = 'saved'`, `source = 'manual'`, `ingest_origin = 'email_alert'`,
     `source_board_manual = 0`, `opt_cpt_status = 'unknown'`, `early_career IS NULL`; a row with
     `source_board_manual = 1` and a manual board keeps it; a throw inside the transaction inserts nothing.
   - `POST /api/imports/alerts`: the `{ text }` and `{ fromInbox: true }` paths, both/neither → `400` with the
     right `field`, `text` over 64 KiB → `413`, response shape exactly `{ found, inserted, skipped }`.
2. `tests/migrationPhase2.test.js` (extended, from User Story 12): `user_version` is 6 after this story; the
   `ingest_origin` column exists with default `''` and the `CHECK` rejects `'imap'`; `idx_jobs_ingest_origin`
   exists; a version 5 database with jobs, stage events and a profile migrates to 6 with everything intact; a
   database at `SCHEMA_VERSION + 1` is still refused.
3. `tests/persistence.test.js` (extended): `user_version` is 6; the index list gains `idx_jobs_ingest_origin`;
   the job JSON includes `ingestOrigin` and `PATCH /api/jobs/:id` ignores it (provenance is importer-owned, an
   unknown field is dropped, not an error).
4. `tests/readOnlyGuard.test.js` (extended): `src/import/alertDigests.js` passes the same `FORBIDDEN` token scan
   `braveBookmarks.js` passes (`writeFile`, `appendFile`, `rename`, `unlink`, `rm(`, `rmdir`, `createWriteStream`,
   `copyFile`, `truncate`, `openSync`, `fs/promises`) and, like every file outside the fetcher, contains no
   `fetch`, `http.request`, `https.request`, `node:net` or `node:tls`; `src/repositories/alertsRepository.js`
   contains no filesystem and no network identifier; `src/http/routes/imports.js` gains only the alert route and
   `src/import/braveBookmarks.js` is byte-for-byte untouched.
5. `tests/uiGuards.test.js` (extended): `#import-alerts`, `#alert-panel`, `#alert-text` and `#import-alert-text`
   exist; the strings `Import alerts`, `Import pasted alerts`, `Paste alert emails` and `Alert` appear verbatim
   in the page or in `app.js`; the inbox path appears only in the `app.js` hint, and no file under `public/`
   contains `password`, `token`, `imap` or `smtp`; `app.js` still has no `innerHTML`.
6. `tests/theme.test.js` is untouched; `npm test` is green and fully offline.

## Gate Impact
Step 6 lands (`SCHEMA_VERSION` 6, `tests/persistence.test.js` names 6), one new test file
(`alertIngest.test.js`), the suite is **24** files, and `PRAGMA user_version` is 6 — the final Phase 2 state
recorded in `EPIC-PHASE-2.md`.

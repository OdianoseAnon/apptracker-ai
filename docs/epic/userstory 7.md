# User Story 7: Manual Job Board Selection, Preset Dropdown & Custom Board Entry

## Use Case
As a job seeker reviewing imported or manually added postings in Job Tracker, I want automatic board attribution to run first and to be able to override it by hand — picking a board from a fixed dropdown, or naming a custom board with a link when I pick `other` — so every position carries accurate source attribution even when my Brave `boards` folder missed it or the posting came from a company careers site.

## Stack
- Node 24+ `node:sqlite`, zero npm dependencies, no build step
- Schema migration v3 → v4: `src/db/migrations/004_manual-boards.sql`, step 4 of the ordered list in `src/db/migrate.js` (docs/04 §5)
- `src/domain/boards.js` (preset list + validators), `src/domain/url.js` (`normalizeJobUrl`, unchanged), `src/repositories/jobsRepository.js`, `src/repositories/boardsRepository.js`, `src/http/routes/jobs.js`, `src/http/routes/meta.js`, `src/db/migrate.js`
- UI: `public/app.js` (every form control is already built there, so `public/index.html` needs no new element) plus one `.field-hint` rule in `public/styles.css`
- `node --test`

## What Already Exists (do not rebuild it)
- **Schema version 3** after User Story 3 (`003_profile-and-job-metadata.sql` is step 3). This story is step **4** because the step list of `src/db/migrate.js` is ordered with no gaps: landing it after User Story 3 keeps one monotonic chain. (If it were ever implemented before User Story 3, the file is `003_manual-boards.sql` with `user_version` 2 → 3 and `PROMPT-v2.md` D3/D11/G7 plus every `user_version` in this story shift by one; the plan is User Story 3 first, this story as step 4.)
- `jobs.source_board` (v2) already holds the board label; `GET /api/jobs` already sends `sourceBoard` (`""` when unattributed) and accepts `board=<label>` as a trimmed, case-insensitive **exact** match.
- `sourceBoard` is read-only today: it is not in `FIELD_COLUMNS`, so `PATCH` ignores it like any unknown key. This story reverses that for `sourceBoard` **only**; `source`, `bookmarkedAt`, `createdAt` and `id` stay ignored.
- The import owns `source_board`: `applyImport` writes it on insert, `backfillJobBoards(db, attributions)` runs `UPDATE jobs SET source_board = ? WHERE url = ? AND source_board = ''`, and `replaceBoardSources` re-spells `jobs.source_board` when a board bookmark only changed case (`UPDATE jobs SET source_board = ? WHERE source_board = ?`).
- `listBoards(db)` already counts `source_board` values from the `jobs` table and **appends labels that have no `board_sources` row**, comparing labels lowercased. A manual preset or a custom board therefore appears in `GET /api/boards`, in the Boards panel and in `#board-filter` with no new endpoint and no `board_sources` write.
- Helpers to reuse, not reinvent: `normalizeBoardLabel` + `MAX_BOARD_LABEL = 80` (`src/domain/boards.js`), `normalizeJobUrl` (http/https only, drops the fragment, `src/domain/url.js`), `validationError(message, field)`, `JOB_COLUMNS`, `FIELD_COLUMNS`, `mapJob`, `normalizeFields` (`src/repositories/jobsRepository.js`).
- Front end: `renderForm` builds the whole form with `el()`/`inputField(name, label, type, maxlength, wide)`/`stageSelect`/`notesField`; `emptyDraft`/`draftFromJob`/`isDirty`/`draftPayload`/`submitSave` hold the draft; `renderView` draws rows with `addRow`/`addTextRow`/`externalLink`; `boardOf(job)` guards the badge and the `Board` row; `state.meta` (`stages`, `sorts`) drives `renderFilters`. `tests/theme.test.js` asserts `public/app.js` never contains `innerHTML`.

## Intended Architecture

### Preset list (`src/domain/boards.js`, pure)
One canonical constant, used for server-side validation and served to the UI, so the dropdown and the allowlist can never drift:
```js
export const PRESET_BOARDS = Object.freeze([
  Object.freeze({ key: 'realanalystjobs', label: 'realanalystjobs' }),
  Object.freeze({ key: 'migratemate', label: 'migratemate' }),
  Object.freeze({ key: 'linkedin', label: 'linkedin' }),
  Object.freeze({ key: 'ziprecruiter', label: 'ziprecruiter' }),
  Object.freeze({ key: 'handshake', label: 'handshake' }),
  Object.freeze({ key: 'jobright.ai', label: 'jobright.ai' }),
  Object.freeze({ key: 'other', label: 'other' }),
]);
export const CUSTOM_BOARD_KEY = 'other';
export const MAX_BOARD_URL = 2000;
```
- `key` is what the API accepts on the way **in**; `label` is what is **stored** in `jobs.source_board` for that preset — the value the badge, the `Board` row, `GET /api/jobs?board=` and the Boards panel all work with. Every pair is equal today, so the panel shows `linkedin`, `jobright.ai`, …; keeping the pair means a later re-wording of a display label never breaks an API caller.
- `isPresetBoardKey(value)` is an exact, case-sensitive match against the seven keys (`'other'` is a key, `'LinkedIn'` and `'linkedin '` are not). `presetBoardLabel(key)` returns the label, or `''` for anything else.
- `other` is the escape hatch and is never stored itself: the stored value is the user's custom name.
- No new module: `boards.js` stays pure (no fs, no db, no clock) so the same bookmarks file still yields the same boards on every machine.

### Schema migration v3 → v4 (`src/db/migrations/004_manual-boards.sql`)
```sql
-- Schema version 4 of Job Tracker: manual board choice.
-- Additive only: two columns on jobs. Nothing is dropped, renamed or rewritten.
ALTER TABLE jobs ADD COLUMN source_board_url TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN source_board_manual INTEGER NOT NULL DEFAULT 0;
```
- One more `Object.freeze({ version: 4, file: path.join('migrations', '004_manual-boards.sql') })` entry in `STEPS`; `PRAGMA user_version` ends at `4`; a database at `user_version = 5` is refused with `DB_VERSION_UNSUPPORTED` (status 500), as before.
- Additive only, in the existing single transaction: every existing row keeps its `source_board` and reads as `sourceBoardUrl: ""`, `sourceBoardManual: false`, i.e. exactly today's behaviour.
- No new table and no new index. Nothing filters on the flag alone, and `backfillJobBoards` walks bookmark URLs, which the unique index on `jobs.url` already covers.

### Precedence: automatic first, manual wins
1. The import keeps attributing and stays the only writer of `source_board` for non-manual rows. `backfillJobBoards` — it lives in `src/repositories/boardsRepository.js`, not in the importer — gains one clause: `UPDATE jobs SET source_board = ? WHERE url = ? AND source_board = '' AND source_board_manual = 0`. `src/import/importJobs.js` itself needs **no change**: `applyImport`'s INSERT leaves the two new columns at their defaults, and it already calls `replaceBoardSources` and `backfillJobBoards`, which is where both board clauses live.
2. `replaceBoardSources`'s case-only relabel also gains `AND source_board_manual = 0`, so a bookmark rename never re-spells a board the user chose by hand.
3. From the moment a manual choice is saved (`source_board_manual = 1`) no import touches `source_board`, `source_board_url` or `source_board_manual` — not even when the manual value is empty, which is why the flag exists rather than relying on `source_board = ''` alone.
4. `sourceBoard: ""` from the API means "no board, back to automatic": `source_board = ''`, `source_board_url = ''`, `source_board_manual = 0`. That is the only way a job returns to automatic attribution, and the next import may then fill it.
5. `applyImport`'s INSERT keeps writing only `source_board`; the two new columns take their defaults, so a freshly imported job is automatic whether or not a board was attributed to it.

### Jobs API (`POST /api/jobs`, `PATCH /api/jobs/:id`)
`sourceBoard` joins the writable fields. Validation stays in `normalizeFields`, next to `title`/`url`/`stage`, and it returns only the fields the caller actually sent:

| request field | accepted | stored |
| --- | --- | --- |
| `sourceBoard` | one of the seven preset **keys**, or `""` | preset → `source_board` = its `label`, `source_board_manual` = 1; `""` → `''`, `''`, 0 |
| `customBoardName` | text, required when `sourceBoard === 'other'` | `normalizeBoardLabel(...)` → `source_board`, `source_board_manual` = 1 |
| `customBoardUrl` | optional `http:`/`https:` URL, read only when `sourceBoard === 'other'` | `normalizeJobUrl(...)` → `source_board_url`, `''` when omitted |

- `sourceBoard` present but not a string, or not one of the seven keys plus `""` → `400 VALIDATION_ERROR`, `field: 'sourceBoard'`, message `sourceBoard must be one of realanalystjobs, migratemate, linkedin, ziprecruiter, handshake, jobright.ai, other, or ""`.
- `sourceBoard === 'other'` with a `customBoardName` that is blank after `normalizeBoardLabel` → `400 VALIDATION_ERROR`, `field: 'customBoardName'`, message `customBoardName is required when sourceBoard is other`.
- `customBoardUrl` present and non-empty must survive `normalizeJobUrl` (http/https only, fragment dropped) and be at most `MAX_BOARD_URL` (2000) characters → else `400 VALIDATION_ERROR`, `field: 'customBoardUrl'`, message `customBoardUrl must be a valid http or https URL`. `javascript:alert(1)`, `data:…`, `file://…` and plain text all fail this way.
- A preset choice stores `source_board_url` from `board_sources`: the `bookmark_url` of the row whose `board` matches the preset **label** case-insensitively (`SELECT bookmark_url FROM board_sources WHERE lower(board) = lower(?) ORDER BY id ASC LIMIT 1`, a new `boardUrlFor(db, label)` in `boardsRepository.js`), or `''` when the user has no such bookmark. The URL is either a bookmark the user really has or nothing — never a guessed or fetched one.
- `normalizeFields` stays db-free: it validates the three request fields and returns `sourceBoard` (the label to store), `sourceBoardManual` (boolean) and `sourceBoardUrl` (the normalized custom link, `''` when the caller sent none). `createJob` and `updateJob` pass it a lookup — `(label) => boardUrlFor(db, label)` — that fills `sourceBoardUrl` for a preset choice, so the one place that reads `board_sources` during a save is the repository call site and the validator itself never touches the database.
- **Response shape:** every job JSON gains `sourceBoardUrl` (string, `""` when unknown) and `sourceBoardManual` (boolean). `sourceBoard` keeps its meaning — the stored label: a preset's label, the custom name for `other`, or `""`. Nobody sends `sourceBoardManual` or `sourceBoardUrl` back: they are unknown keys on a request and stay ignored, so a board can only be set through the three fields above.
- **Not a round trip:** `sourceBoard` is the preset key on the way in and the stored label on the way out, so the front end must never echo `job.sourceBoard` back. It keeps its own draft (`boardChoice`, `boardName`, `boardUrl`) and rebuilds the choice from `sourceBoardManual`, as the UI section describes.
- Absent board fields leave the board alone, on `PATCH` and on `POST` alike: a job created without `sourceBoard` has `source_board = ''` and `source_board_manual = 0`, and `customBoardName`/`customBoardUrl` sent without `sourceBoard: 'other'` are ignored.
- **Trap to avoid:** `updateJob` decides a change with `fields[field] !== current[field]`, and `getJob` returns the API shape. `source_board_manual` is an INTEGER column while the API carries a boolean, so `normalizeFields` must produce the boolean and the repository must convert to `1`/`0` in one place where the value meets SQL (used by both the INSERT of `createJob` and the UPDATE of `updateJob`). Comparing `1` with `true` would make every save look like a change and bump `updated_at`.
- `JOB_COLUMNS` / `mapJob` / `FIELD_COLUMNS` grow the two new keys; `updated_at` and the stage-event rule stay as they are — a board change is a real change, a save that repeats the current board value is not.

### Boards API, meta and counts
- `GET /api/boards` needs **no change**: `listBoards` counts `source_board` values from `jobs` and appends labels with no `board_sources` row, so a manual preset or a custom board is counted, and shows up in the Boards panel and in `#board-filter` (both built from `state.boards`) with its count. A preset label merges case-insensitively into the user's own spelling of that board (`linkedin` counts under `LinkedIn` when their bookmark says `LinkedIn`), because `listBoards` and the `board=` filter both compare lowercased.
- Custom boards are **not** upserted into `board_sources`: that table is the record of what the Brave `boards` folder contained, `replaceBoardSources` rewrites it on every import, and a row the importer never saw would be indistinguishable from a real bookmark. The counts do not need it.
- `/api/meta` gains `boardPresets`: `PRESET_BOARDS.map(({ key, label }) => ({ key, label }))`, placed next to `stages` and `sorts` in `src/http/routes/meta.js`. It is a constant with no db access, so `registerMetaRoutes` keeps its existing signature.

### UI (`public/app.js`)
- `state.meta.boardPresets` is the only source for the dropdown, read through a small guard (`boardPresetsOf(meta)` returning `[]` when the field is missing) so an older server can never crash the form; with no presets the select offers only its empty option and the custom inputs never appear.
- `renderForm` appends one new field to `form-grid`, after `stageField()`: a `.field field-wide` wrapper holding a `Job Board` label, `<select id="f-boardChoice">` with `— No board —` (value `""`) followed by one option per preset in API order (option text = the preset `label`, option value = the preset `key`), and — inside the same wrapper — the two custom inputs built with the existing `inputField()`: `Custom board name` (`#f-boardName`, text, maxlength 80) and `Custom board link` (`#f-boardUrl`, url, maxlength 2000, placeholder `https://example.com/jobs`) plus a `.field-hint` line `Optional. Shown as a link in the job's details.`. The two custom wrappers are `hidden` unless the choice is `other`, and the `required` attribute is set on `#f-boardName` while `other` is active (the form is `novalidate`, so the server's `400` stays the authority and its message reaches the banner through `reportError`).
- Selecting an option updates `state.draft.boardChoice`, toggles `.hidden` on the two custom wrappers and calls `updateSaveButton()` — no full re-render, no refetch, focus stays in the select.
- `state.draft` gains `boardChoice`, `boardName` and `boardUrl`; `emptyDraft()` sets them to `""` and `draftFromJob(job)` fills them by the rule `boardChoiceFromJob(job)`: `job.sourceBoardManual !== true` → `""`; else a preset whose `label` equals `job.sourceBoard` (case-insensitive) → its key; else `'other'` with `boardName = job.sourceBoard` and `boardUrl = job.sourceBoardUrl`. `isDirty()` picks the new keys up for free because it compares whole drafts.
- **The board is only sent when it changed.** `draftPayload(draft, baseline)` gains the baseline (the same value `isDirty()` already builds) and merges `boardPayload(draft, baseline)`, a plain top-level function in the style `tests/uiGuards.test.js` can extract:
  - nothing about the board differs → `{}` — a notes-only save never sends a board field, so an auto-attributed board is never cleared by editing something else;
  - `boardChoice === 'other'` → `{ sourceBoard: 'other', customBoardName: draft.boardName, customBoardUrl: draft.boardUrl.trim() }`;
  - any other non-empty choice → `{ sourceBoard: draft.boardChoice }`;
  - `boardChoice === ''` on a job that had a manual board → `{ sourceBoard: '' }` (back to automatic).
- In `renderView`, the `Board` row stays inside the existing `board !== ''` guard and shows the label; when `job.sourceBoardUrl` is an `http:`/`https:` URL (checked in the browser too, through a `boardUrlOf(job)` helper that returns `''` for anything else) the label itself is the link: `el('a', { className: 'external-link', text: board, attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' } })`. A non-http(s) value is never rendered as an `href`.
- Edit mode shows one honest hint under the select when the job is currently attributed automatically (`sourceBoardManual !== true && sourceBoard !== ''`): `Attributed automatically: <label>. Pick a board to override it, or choose No board to clear it.` — otherwise the empty option would read as "this job has no board".
- No new CSS beyond `.field-hint` (`margin: 0; color: var(--muted); font-size: 13px;`, the muted twin of the existing `.field-error`), and no change to `renderBoards`, `renderFilters`, `#board-filter` or the Boards panel: `submitSave` already calls `loadBoards()` and `loadJobs()` after a save.
- All new text goes through `textContent`/`value` — `public/app.js` still contains no `innerHTML` (`tests/theme.test.js`).

## Intended Use Case
1. User imports from Brave: attribution runs exactly as in User Story 5, and a posting on a company careers site with no `boards` bookmark keeps `sourceBoard: ""`.
2. User opens *Strategy Analyst | Carvana Careers* (no board) and clicks **Edit**: `Job Board` shows `— No board —` with no automatic hint.
3. User picks `ziprecruiter` and clicks **Save**: the PATCH carries `sourceBoard: 'ziprecruiter'`; the row badge and the detail `Board` row read `ziprecruiter`, the Boards panel gains `ziprecruiter 1` and `#board-filter` offers it.
4. User edits a niche posting, picks `other`, the two inputs appear, and they fill in `Acme Jobs Board` and `https://boards.acme.example/jobs`: after **Save** the `Board` row shows `Acme Jobs Board` as a link that opens in a new tab, and `/api/boards` counts it.
5. User clicks **Import from Brave** again: both manual boards are untouched and no `updated_at` moves, while a posting that is still unattributed gets its board filled if the `boards` folder can now attribute it.
6. User reopens job 1, sets `Job Board` back to `— No board —` and saves: the board is cleared and the job is automatic again, so the next import may attribute it.

## Constraints
- Zero npm dependencies, no build step, Node built-ins only; `package.json` gains nothing and `public/` still holds exactly `index.html`, `app.js`, `styles.css`.
- `src/import/braveBookmarks.js` stays read-only and untouched: no write API, no new filesystem call, no `fs/promises` (`tests/readOnlyGuard.test.js` unchanged and green); no network call, no scraping, no AI.
- Custom board links: `http:`/`https:` only, validated on the server with `normalizeJobUrl` and re-validated in the browser before it becomes an `href`.
- The preset list is an allowlist enforced server-side: an unknown key is `400`, never stored and never matched to "the closest" board.
- Migration is additive, runs in the existing single transaction, keeps every existing row and its `source_board`, and ends at `PRAGMA user_version = 4`.
- Import invariants that must not regress: `found`/`inserted`/`skipped` keep their meaning (`7/4/3` for the fixture), an import never writes `updated_at`, never deletes a job or a board row, and never re-attributes a job that already has a board.
- `GET /api/jobs?board=` stays a trimmed, case-insensitive exact match on `source_board`; `GET /api/boards` keeps its shape and its `count` descending / label A→Z order.
- The one User Story 5 rule deliberately reversed: `PATCH /api/jobs/:id` no longer ignores `sourceBoard`. Every other ignored key (`source`, `bookmarkedAt`, `createdAt`, `id`) stays ignored.
- A board label and a custom name are user text: rendered with `textContent` only, capped by `normalizeBoardLabel` at 80 characters, and never interpolated into SQL.

## Best Case Scenario
Attribution handles standard imports silently; anything it missed is corrected in two clicks from the preset dropdown, or recorded cleanly as a custom board with a clickable link — and a re-import never overrules that choice, never re-spells it and never moves its `updated_at`, while jobs the user has not touched are still attributed automatically.

## Suggested Tests
1. `tests/boards.test.js` (extended): `PRESET_BOARDS` holds the exact seven entries in order with those keys and labels; `CUSTOM_BOARD_KEY` is `'other'` and `MAX_BOARD_URL` is 2000; `isPresetBoardKey` accepts the seven and rejects `''`, `'LinkedIn'`, `'linkedin '`, `'nope'`, `null`; `presetBoardLabel('jobright.ai')` is `'jobright.ai'` and `presetBoardLabel('nope')` is `''`; the existing attribution tests stay untouched.
2. `tests/jobsApi.test.js` (extended): `PATCH` with a preset sets `sourceBoard` to the preset label, `sourceBoardManual: true` and `sourceBoardUrl: ''` — and to the bookmark URL once `replaceBoardSources` has seeded that board; `PATCH` with `sourceBoard: 'other'` + `customBoardName` + `customBoardUrl` round-trips through `GET /api/jobs/:id` (`sourceBoard` is the custom name, `sourceBoardUrl` the normalized URL); `other` with a blank `customBoardName` is `400` with `field: 'customBoardName'`; `customBoardUrl: 'javascript:alert(1)'` is `400` with `field: 'customBoardUrl'`; an unknown key, a non-string and `'LinkedIn'` are `400` with `field: 'sourceBoard'`; `{ sourceBoard: '' }` clears all three and flips `sourceBoardManual` back to `false`; a `PATCH` that only changes `notes` leaves the board triple untouched; `POST /api/jobs` accepts the same three fields; `GET /api/meta` lists `boardPresets` in the documented order; `GET /api/boards` counts a manual custom board as `{ board: 'Acme Jobs Board', count: 1 }`. The two exact-shape `deepEqual`s gain `sourceBoardUrl: ''` and `sourceBoardManual: false`, and the existing `unknownFields` patch drops `sourceBoard` (a separate case asserts `'LinkedIn'` is now a `400`).
3. `tests/boardsImport.test.js` (extended): after a manual preset board, a manual custom board and a manual clear to `''`, a re-import whose `boards` folder would attribute those URLs changes none of the three and moves none of their `updated_at`; an unattributed, non-manual job is still back-filled in the same run; a case-only board relabel in the folder leaves a manually chosen label spelled as the user chose it.
4. `tests/migrationManualBoards.test.js` (new, modelled on `tests/migrationBoards.test.js`): build a version 2 database from `schema.sql` + `002_boards.sql` with rows, open it with `openDb`, assert `PRAGMA user_version` is `4`, no table appears beyond the version 3 set, the old rows keep `source_board` and read `sourceBoardUrl: ''` / `sourceBoardManual: false`, reopening the file is idempotent, and a `user_version = 5` database is refused with `DB_VERSION_UNSUPPORTED`.
5. `tests/persistence.test.js` (extended): `user_version` is `4`; `jobs` carries `source_board_url` and `source_board_manual`; the "newer database is refused" case moves to `user_version = 5`.
6. `tests/importJobs.test.js` (extended, mechanical): the four whole-object `deepEqual` expectations gain `sourceBoardUrl: ''` and `sourceBoardManual: false` — an imported job is never manual.
7. `tests/uiGuards.test.js` (extended): `#f-boardChoice`, `#f-boardName` and `#f-boardUrl` are built in `public/app.js`; `boardPayload(draft, baseline)` returns `{}` when the board part of the draft did not change, `{ sourceBoard: 'linkedin' }` for a preset, `{ sourceBoard: 'other', customBoardName, customBoardUrl }` for `other` and `{ sourceBoard: '' }` when a manual board is cleared; `boardUrlOf` returns `''` for a `javascript:` URL; `public/app.js` still contains no `innerHTML`.

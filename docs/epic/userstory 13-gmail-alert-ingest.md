# User Story 13: Job-Alert Ingestion (Paste / `.eml` / Optional Gmail Pull)

## Use Case
As someone who receives daily job alerts from LinkedIn, ZipRecruiter, MigrateMate and RealAnalystJobs, I
want the job links in those emails to become `Saved` rows in the tracker without copying each link by hand —
by pasting the alert text, by dropping the `.eml` files, or (optionally) by letting the local server pull the
last week of alerts from my Gmail with an app password I keep in a git-ignored `.env` — with the salary,
experience, contract length, OPT/CPT and sponsorship statements the alert states already filled in, and with
nothing I already track ever overwritten.

> This story implements the Phase 3 prompt after the browser-storage pivot. It supersedes the *transport*
> section of `docs/epic/userstory 10.md` (that story assumed SQLite, a migration step 6 and `data/alert-inbox`,
> and refused IMAP outright). Everything else in story 10 — zero credentials as the default, no page scraping —
> still holds: the paste/`.eml` path needs no credentials at all, and the Gmail path is optional and read-only.

## Stack
- `src/domain/emailMessage.js` (new, pure, shared with the browser): RFC 5322 / MIME decoding and `htmlToText`
- `src/domain/alertParser.js` (new, pure, shared with the browser): board detection, tracking-parameter
  stripping, job-link filtering, field extraction, sponsorship evidence
- `src/import/gmailImap.js` (new): hand-written read-only IMAP client on `node:tls` (no npm dependency)
- `src/config.js`: optional `.env` reading (`GMAIL_USER`, `GMAIL_APP_PASSWORD`, `JOBTRACKER_GMAIL_QUERY`)
- `src/http/routes/imports.js`: `GET /api/imports/gmail`; `src/server.js`: the two new static modules
- `public/storage.js`: `source = email_alert`, `ingestOrigin`, `alertReviewedAt`, `lastAlertImport`,
  `mergeAlerts`, `markAlertReviewed`, `isNewAlert`, the `Source` filter
- `public/index.html`, `public/app.js`, `public/styles.css`: **Import Alerts** button + dialog, Source filter,
  new-row highlight, Source label in the detail pane
- `.env.example`, `.gitignore`; tests: `tests/alertParser.test.js`, `tests/alertMerge.test.js`,
  `tests/gmailImap.test.js`, `tests/config.test.js`, plus updates to server / readOnlyGuard / theme / uiGuards /
  storage tests — `node --test` (162 tests, zero npm dependencies)

## Security position
- **Zero-credential path first.** Paste and `.eml` parsing run entirely in the browser on the same pure
  modules; no email password is needed and nothing leaves the page.
- **The Gmail path is opt-in and read-only.** `GMAIL_USER` / `GMAIL_APP_PASSWORD` live only in the real
  environment or a git-ignored `.env`; the endpoint answers `501 GMAIL_NOT_CONFIGURED` without them. The IMAP
  session opens the mailbox with `EXAMINE` (read-only), reads with `BODY.PEEK[]` (never sets `\Seen`) and only
  ever sends `LOGIN`, `EXAMINE`, `UID SEARCH`, `UID FETCH`, `LOGOUT` — `tests/readOnlyGuard.test.js` extracts
  every `session.command(...)` call and asserts that allowlist.
- **The password never travels further than `LOGIN`.** It is not logged, not returned in the snapshot, not
  written to disk, and no browser file or served module mentions the credential variable names (guarded by
  test). `tests/gmailImap.test.js` asserts a successful snapshot never contains the user or the password, and
  that a failed login message never contains the attempted password.
- **No page is fetched, no tracker is contacted.** Parsing reads the email text only; the only outbound
  connection in the whole project is the optional IMAP session to `imap.gmail.com:993`.

## What Already Exists (do not rebuild it)
- `normalizeJobUrl` and `deriveCompany` (`src/domain/url.js`), `PRESET_BOARDS` / `presetBoardLabel` /
  `registrableHost` (`src/domain/boards.js`), `annualSalaryOf` (`src/domain/salary.js`), `ImportError`
  (`src/domain/errors.js`), `sendJson` / the error envelope (`src/http/router.js`).
- The browser data layer: `makeJob`, `coerceJob`, `mergeBookmarks`, `listJobs`, `toJson` / `fromJson`, the
  CSV export, the fixed document shape in `appTracker.data`.
- The UI plumbing: `showBanner`, `reportError`, `clearErrorBanner`, `persist`, `loadBoards`, `loadJobs`,
  `selectJob`, the Cards/Table views and the slide-over inspector.

## Intended Architecture

### 1. `.eml` decoding — `src/domain/emailMessage.js`
`parseEmailMessage(raw)` returns `{ from, subject, date, text }`: unfolded headers, RFC 2047 encoded words,
quoted-printable and base64 bodies, nested multipart (preferring `text/plain`, falling back to HTML converted
by `htmlToText`), attachments ignored, 512 KiB cap. `htmlToText` renders each anchor as its label line
followed by its href line, so a digest link keeps the title the alert gave it.

### 2. Alert parsing — `src/domain/alertParser.js`
`parseAlertText(input, { from, subject, maxItems })` returns `{ board, items }`. Per accepted link:

| Field | Rule |
|---|---|
| `url` | `stripTrackingParams`: drops `utm_*`, `trk`, `trkInfo`, `refId`, `trackingId`, `eid`, `otpToken`, `imp_id`, `lipi`, `lici`, `midToken`, `midSig`, `eBP`, `currentJobId`, `lvk`, … sorts what remains, drops the fragment, normalizes; LinkedIn's `/comm/jobs/view/<id>` becomes `/jobs/view/<id>` |
| accepted links | known boards match posting paths (`/jobs/view/` on LinkedIn, `/c/`, `/job/`, `/jobs/<slug>` on ZipRecruiter, …); other hosts need a `jobs`/`careers`/`positions`/`jobId=` hint; footers, `/help`, `/unsubscribe`, `/comm/redirect`, social hosts, search pages and `/jobs/recommend` are rejected |
| repeated links | a link repeated in one message (icon, title, button, footer) is one item; the occurrence that carries a real title (not an `[image: …]` placeholder or chrome) wins |
| `sourceBoard` | sender/subject board first, else the link's host; stored as the preset label |
| `title` | `Job title:` label, else the LinkedIn `View job:` block (first non-chrome, non-place line of the block; the `Jobs similar to <Title> at <Company> <link>` intro names its link), else the nearest non-boilerplate, non-chrome line above the link |
| `company` / `location` | `Company:` / `Location:` labels, then a `Company · Location` line, then the LinkedIn block (company under the title), then the line above an `Industry · Company type` tag (Jobright), then `at <Company>` / `Remote`/`Hybrid` |
| `salaryText` | `Salary:` label, else the first money amount/range with optional `/hr`, `per year`, `annually` |
| `minYearsExp` | `3+ years`, `3-5 years`, `minimum 3 years`, `5 years of experience` |
| `isContract` / `contractDurationMonths` | contract words, or `N month(s)/year(s) contract`; `1 year` → `12` (clamped 1–60) |
| `optCptStatus` | `yes` for "Accepts OPT/CPT" / "OPT/CPT friendly" / "OPT/CPT: Yes", `no` for negations, else `unknown` |
| `sponsorshipStatus` / `sponsorEvidence` | exact phrase match; negatives (`we do not sponsor`, `no sponsorship`, `without sponsorship`, …) → `unlikely`, positives (`sponsorship available`, `visa sponsorship available`, …) → `likely`, negative wins; the matched text is stored verbatim as evidence |

### 3. Browser merge — `public/storage.js`
- `mergeAlerts(data, { items }, now)` inserts only new URLs as stage `Saved`, `source: 'email_alert'`,
  `ingestOrigin: 'email_alert'`, `alertReviewedAt: null`; counts `found / inserted / skipped`, records
  `lastAlertImport`, and never touches an existing job (its stage, notes, dates and manual board stay).
- `isNewAlert(job)` is true while `ingestOrigin === 'email_alert' && alertReviewedAt === null`;
  `markAlertReviewed(data, id, now)` sets `alertReviewedAt` without moving `updatedAt`, so inspecting a lead
  is not an edit.
- `listJobs(data, { source })` accepts `email_alert`, `brave_bookmarks`, `manual` (comma list allowed).
- `coerceJob` / `coerceData` / `toJson` carry the new fields and `lastAlertImport` through backups and old
  documents (absent → `''`, `null`).

### 4. Gmail pull — `src/import/gmailImap.js` + `GET /api/imports/gmail`
`readGmailAlerts({ gmail })` connects with `node:tls` to `imap.gmail.com:993`, greets, `LOGIN`, `EXAMINE
"INBOX"`, `UID SEARCH X-GM-RAW "<query>"` (default: the six alert senders, `newer_than:7d`), `UID FETCH
<newest ≤25> (BODY.PEEK[])`, `LOGOUT`; each literal is decoded by `parseEmailMessage` and parsed by
`parseAlertText`, items are de-duplicated across messages, and the snapshot `{ source, mailbox, query, readAt,
messageCount, messages, items }` goes back to the browser, which merges `snapshot.items`.

### 5. UI
- Header **Import Alerts** button opens `#alerts-dialog`: pasted text, multiple `.eml` files, **Pull from
  Gmail**, **Import**, **Cancel**. The banner reports `Imported N new jobs from M alert links (K skipped).` or
  `No new jobs. M alert links checked, all already tracked.`
- Filters gain **Source**; Cards rows get an `.is-new-alert` background and a `New alert` badge; Table rows get
  `.is-new-alert`; opening a row (or Inspect) clears it; the detail pane shows the Source label.

## Verification
- `tests/alertParser.test.js`: LinkedIn HTML digest, ZipRecruiter text alert, MigrateMate, RealAnalystJobs,
  tracking-parameter stripping, link filtering, dedupe, sponsorship/salary/experience/contract/OPT/CPT
  extraction, `.eml` quoted-printable and base64 fixtures, `htmlToText`.
- `tests/alertMerge.test.js`: insert/never-overwrite/re-import/empty run, `markAlertReviewed`, `isNewAlert`,
  Source filter, backup round trip, coercion of junk items.
- `tests/gmailImap.test.js`: real client against a fake IMAP server (login, EXAMINE, search, fetch with a
  literal, logout), read-only command assertions, no credentials in snapshot or errors, timeout, `maxMessages`.
- `tests/config.test.js`: `.env` parsing, env-over-file precedence, unset Gmail defaults, loopback/port guards.
- `tests/server.test.js`: new modules served, `501 GMAIL_NOT_CONFIGURED` envelope, `POST` still `404`.
- `tests/readOnlyGuard.test.js`: read-only IMAP allowlist, no credential names in browser/served files.
- `node --test` → 162 tests, 162 pass; runtime smoke against the real `app.js`/`storage.js` with a fake DOM →
  28/28 checks (paste, `.eml`, Gmail 501, highlight, review, Source filter, reload).

## Copy-Paste Cline Prompt

````markdown
Implement Phase 3 (job-alert ingestion) in AppTracker.AI, keeping zero npm dependencies, Node 24+ built-ins and localStorage as the single source of truth:

1. src/domain/emailMessage.js: pure .eml decoder (headers, encoded words, quoted-printable, base64, multipart, htmlToText) shared with the browser.
2. src/domain/alertParser.js: parseAlertText(text, {from, subject}) -> { board, items } with URL tracking-param stripping, noise-link filtering, board detection and title/company/location/salaryText/minYearsExp/isContract/contractDurationMonths/optCptStatus/sponsorshipStatus/sponsorEvidence extraction (exact evidence phrase; negative wins).
3. public/storage.js: source 'email_alert', ingestOrigin, alertReviewedAt, lastAlertImport, mergeAlerts, markAlertReviewed, isNewAlert, Source filter; never overwrite existing jobs.
4. UI: header Import Alerts button + dialog (pasted text, multiple .eml files, Pull from Gmail), Source filter, highlight new alert rows until inspected.
5. Optional GET /api/imports/gmail via src/import/gmailImap.js (node:tls only; LOGIN, EXAMINE, UID SEARCH X-GM-RAW, UID FETCH BODY.PEEK[], LOGOUT; 501 GMAIL_NOT_CONFIGURED when GMAIL_USER / GMAIL_APP_PASSWORD are unset in .env; never log or return credentials).
6. Tests: alertParser, alertMerge, gmailImap (fake IMAP server), config, server 501, readOnlyGuard IMAP allowlist; keep every existing test green.
````



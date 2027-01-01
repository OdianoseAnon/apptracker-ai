# Job Tracker

A local, single-user job application tracker. One web page with two panes: your jobs on the left and the selected job on the right. Jobs come from your Brave bookmarks folder, from job-alert emails (pasted text, `.eml` files, a JSON feed the optional Google Apps Script bridge serves from a web app URL or a synced file, or Gmail with an optional app password), or are added by hand. A bookmark in the sibling `boards` folder tells the app which board each saved job came from.

All of your data lives in your browser (`localStorage`), so there is no database file, no migration and no server-side state: the Node process only serves the page and read-only import snapshots. One click exports a JSON backup, a CSV sheet or a printable PDF table, and one click deletes everything when the job search is over. Every secondary action lives in a collapsible `Menu` drawer in the header, so the top of the page keeps to `+ Add job`, the menu button and the last-import line, and each row is tinted by its board (see "The menu, row colours and the Archive"). The page opens in a clerical light theme; **Dark mode** in the drawer switches to the optional dark theme.

## 1. Prerequisites

1. Install Node.js 24 or newer (built and tested on v26.15.1). The app uses only built-in `node:` modules, so there is nothing to install: no `npm install`, no lockfile, no dependencies.
2. Install Brave on Windows 11 if you want the bookmark import. The default profile (`%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data\Default\Bookmarks`) and the folder `Bookmarks bar/jobs` are assumed. Both are configurable.
3. Use a modern browser to open the page.

## 2. Run

1. Open a terminal in the project folder.
2. Start the server:

   ```
   npm start
   ```

3. Open <http://127.0.0.1:4317> in the browser.
4. Read the startup log if you want to confirm the settings. It prints the URL, the bookmarks path, the bookmarks folder and whether the optional Gmail import is switched on.
5. Press `Ctrl+C` to stop the server. Your jobs stay in the browser, so they are still there the next time you start the server and open the same address in the same browser.

Nothing is created on disk while the server runs.

## 3. Test

1. Run the suite:

   ```
   npm test
   ```

2. Use `npm run verify` for the same command under another name.

The suite has 28 `node:test` files and 349 tests. It never touches the network (the Gmail reader is exercised against a fake IMAP server on loopback) and never reads or writes the real Brave profile: every test that needs bookmarks works on a copy of `tests/fixtures/bookmarksSample.json` in a temp directory. The browser data layer (`public/storage.js`) is plain JavaScript that takes a Storage-like object as a parameter, so Node tests it directly: no DOM, no browser, no mocks.

## 4. Configuration

1. Copy `.env.example` to `.env` when you need any of the optional settings. `.env` is git-ignored and only ever read.
2. Set the variables you need. A real environment variable always wins over the file.
3. Restart the server. Every value is optional and is read once at startup.

| Variable | Default | Meaning |
|---|---|---|
| `JOBTRACKER_HOST` | `127.0.0.1` | Bind address. Must be a loopback address (`127.0.0.1`, `localhost`, `::1`); anything else is refused at startup. |
| `JOBTRACKER_PORT` | `4317` | Port to listen on. |
| `JOBTRACKER_BOOKMARKS_PATH` | `%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data\Default\Bookmarks` | The bookmarks file to read. |
| `JOBTRACKER_BOOKMARKS_FOLDER` | `Bookmarks bar/jobs` | Folder to import, `/`-separated, matched case-insensitively. The first segment is a root: `Bookmarks bar`, `Other bookmarks` or `Mobile bookmarks`. |
| `GMAIL_USER` | unset | The Gmail address the optional `GET /api/imports/gmail` reader logs in as. Leave it and the app password unset and the endpoint answers `501`. |
| `GMAIL_APP_PASSWORD` | unset | A Google app password (16 characters, spaces from the Google page are ignored), never the normal account password. It is used for the IMAP `LOGIN` only: it is never logged, never returned to the browser and never written anywhere. |
| `JOBTRACKER_GMAIL_QUERY` | the last 7 days of job-alert senders | Optional Gmail search string the Gmail import runs through `X-GM-RAW`. |
| `JOBTRACKER_ALERTS_URL` | unset | The Apps Script web app address (`doGet` in `docs/appsScript/Code.gs`), of the form `https://script.google.com/macros/s/.../exec`. One plain `GET` per pull, so no Drive for desktop is needed. Wins over `JOBTRACKER_ALERTS_FILE` when both are set. |
| `JOBTRACKER_ALERTS_TOKEN` | unset | Optional shared secret sent to that web app as `?token=`. It must equal `CONFIG.TOKEN` in the bridge, which then refuses requests without it. Never logged, never returned to the browser. |
| `JOBTRACKER_ALERTS_FILE` | unset | Path to a local `apptracker-alerts.json` feed the same bridge writes (`%VAR%` and a leading `~` are expanded), for a Google Drive for desktop sync. While both it and the URL are unset the feed endpoint answers `501`; the paste and `.eml` paths never need either. |
| `JOBTRACKER_EXTRACT_API_URL` | unset | Optional scoring endpoint for the posting extractor's pass 3 (one JSON `POST` of `{ terms, chunks }`, answered with `{ chunks: [index...] }`). Any failure falls back to the local BM25 score. |
| `JOBTRACKER_EXTRACT_API_KEY` | unset | Optional bearer value sent to that scoring endpoint. Never logged and never returned to the browser. |

There is no database path: the server writes nothing at all, and the `.env` file is only read.

## 5. Where your data lives

1. Open the browser developer tools when you want to inspect the document. It is one JSON document in this browser's `localStorage`, under the key `appTracker.data`:

   ```
   {
     "version": 1,
     "nextJobId": 9,
     "nextEventId": 9,
     "jobs": [ { "id": 1, "title": "...", "stage": "saved", "source": "email_alert", "ingestOrigin": "email_alert", "alertReviewedAt": null, "sourceBoard": "", ... } ],
     "events": [ { "id": 1, "jobId": 1, "fromStage": null, "toStage": "saved", "changedAt": "..." } ],
     "lastImport": { "startedAt": "...", "status": "succeeded", "found": 9, "inserted": 0, "skipped": 9, "promoted": 0, "removed": 0 },
     "lastAlertImport": { "startedAt": "...", "status": "succeeded", "found": 4, "inserted": 3, "skipped": 1, "titles": ["Role A", "Role B", "Role C"] },
     "seenAlerts": { "urls": ["https://..."], "fingerprints": ["acme corp|data analyst"], "messageIds": ["..."] }
   }
   ```

2. Read the fields as follows:
   1. `jobs` are the applications and `events` is the stage history (one row per stage change, oldest first).
   2. `lastImport` is the last Brave bookmarks run, which is what the header shows. `promoted` and `removed` count the alert rows a bookmark run promoted into `conference` and the duplicate alert rows it dropped.
   3. `lastAlertImport` is the last job-alert email run.
   4. `seenAlerts` is the ledger of postings already seen (URL, `company|title` fingerprint and feed message id, each capped at 5000 entries). It survives **Delete all data** and is only cleared by **Reset seen history**.
   5. A job's `source` is `manual`, `brave_bookmarks` or `email_alert`. Alert jobs also carry `ingestOrigin: "email_alert"` and `alertReviewedAt` (`null` until the row is inspected, which is what drives the highlight).
   6. `nextJobId` and `nextEventId` hand out ids and are never reused.

The document belongs to the origin `http://127.0.0.1:4317`, so it is only visible to the page served from that address in that browser. Clearing site data in the browser deletes it, which is why there is an export button. Nothing is stored on the server, so a different browser, a private window or a different port starts empty.

Two rules tidy the document on its own. Rows whose title is a `[image: ...]` caption, the junk an alert template left behind before the parser learned to cut captions out, are deleted on load and after every import (`purgePlaceholderJobs` in `storage.js`), with one line in the banner saying how many went. A job whose stage is `rejected` is archived: it stays in `jobs` (so a JSON backup still carries it) but the active list, the board counts and the Stage filter leave it out until it is restored.

## 6. Backup, export and wipe

1. Open the `Menu` drawer in the header. Import and Export are each a format select with one run button.
2. Pick `JSON`, `CSV` or `PDF Table` in the Export select, then press the run button.

   1. **JSON** downloads `jobtracker-YYYY-MM-DD.json`: every job, the whole stage history and the last import record. It has the same shape as the stored document, so it can be imported again or used as a seed file.
   2. **CSV** downloads `jobtracker-YYYY-MM-DD.csv`: the list exactly as filtered and sorted on screen, with a UTF-8 byte-order mark and CRLF rows so Excel opens it with the right accents and line breaks.
   3. **PDF Table** downloads `academic-roles-YYYY-MM-DD.pdf`: the list exactly as filtered and sorted on screen as one landscape US Letter table with the columns `Role`, `PI(s)`, `Department`, `University`, `Expected start`, `Duration`, `Extension`, `Status` and `Role link`, for a professor to scan or print. A page break repeats the column header, every page carries `Page X of Y`, and an empty list still produces one valid page that says nothing matched.

      1. The file is built in the browser by `src/domain/pdfReport.js` with no PDF dependency.
      2. Every cell is stripped of control characters, folded to printable ASCII, collapsed to one line and cut to a length limit, then wrapped to its column's own line cap (three lines for `Role`, `PI(s)`, `Department`, `University`, `Extension` and `Role link`, two for the rest), so a row grows taller instead of dropping a second PI. A cell that still runs long ends in an ellipsis at a word boundary.
      3. Only an `http` or `https` role link is printed, so a `javascript:` or `file:` link never reaches the file, and only an `https` link becomes a clickable annotation, so the file never carries an unencrypted URI.
      4. The link prints as its host and first path segment (`www.nber.org/job-openings/...`), broken between path segments so a domain is never split, while the annotation carries the whole URL.
3. Import a backup with the Import select set to `JSON`: it asks for a file and replaces what is in this browser with it, with a confirmation when jobs would be replaced. Rows are validated on the way in: rows with no id or no title are dropped, and so are duplicate ids and duplicate URLs.
4. Press **Delete all data** to wipe `appTracker.data` after a confirmation. The page empties and the one-time seed cannot come back. The seen-alert ledger (`seenAlerts`) stays, so a fresh start does not re-import every alert you already handled; **Reset seen history** in the manual alert import dialog clears it.

## 7. The one-time seed

`public/seed.json` holds the eight jobs (and their stage history) carried over from the old SQLite database, in the same document shape as a backup. When the page opens in a browser that has no jobs yet, it loads the seed once and says so in the banner. Delete `public/seed.json` when you no longer need it: the app then skips it. After **Delete all data** the seed is not loaded again even if the file is still there.

## 8. How the Brave import works

1. **Read** the bookmarks file as text and parse it. Nothing is written; see "The read-only promise" below.
2. **Resolve the folder**: the first path segment picks a root, every later segment must be a direct child folder (case-insensitive). A missing file, an unreadable file, an unexpected JSON shape or a missing folder each end the request with `422 IMPORT_FAILED` and a clear message, and your jobs are untouched.
3. **Walk** the folder depth-first, sub-folders included. Every `url` bookmark is normalized: the fragment is dropped, query and path are kept, and only `http` and `https` URLs are usable. A `javascript:` or `file:` bookmark is counted as skipped.
4. **Hand over** the parsed result to the browser as one JSON snapshot (`GET /api/imports/brave`). The server keeps no copy.
5. **Merge in the browser**: a URL that is already tracked is skipped; everything else is added as stage `Saved` with `source = brave_bookmarks`, the company guessed from the host (`www.` removed once), and the bookmark name as the title (falling back to the host when the bookmark has no name). When the link matches a row an alert pulled, that row is promoted into the `conference` board instead of being duplicated, and any duplicate alert row of the same link is dropped (see "The conference board").
6. **Attribute the board**: in the same parsed file the snapshot looks for a `boards` folder that sits next to the jobs folder (same parent, for example `Bookmarks bar/boards`). A missing `boards` folder is not an error. Every job URL is matched against the board bookmarks (exact URL first, then the registrable host, then the board name inside the host or path) and the winning label becomes the job's `sourceBoard`. Jobs that cannot be matched stay unattributed instead of being guessed.
7. **Academic roles**: the same parsed file is read for an `NBER` folder next to the jobs folder (same parent, for example `Bookmarks bar/NBER`). A missing folder is not an error. Every bookmark below it is merged like any other, with the folder it came from stored as `sourceFolder` and `sourceTag`, and its own title is read for the PI-facing facts a reader scans for: `pis`, `department`, `university`, `expectedStartDate`, `duration` and a possible `extensionRange` (`src/domain/academicFields.js`). A field the words do not state stays empty, and a bookmark outside the academic folder never has its title read for these facts.
8. **Report**: re-running an import never updates or deletes existing jobs. Your stages, notes and dates are never overwritten, `updatedAt` never moves, and the only fields an import may still fill in are the `sourceBoard` of a job that has none yet, an empty `sourceFolder` and an academic field the row does not state yet. The run is recorded as `lastImport`, so the header can show `found = inserted + skipped` with the time of the run.

## 9. Importing job-alert emails

1. Press **Pull Alerts** in the `Menu` drawer (the header row keeps only `+ Add job` and the menu button). One click fetches the Apps Script feed through `GET /api/imports/alerts-file` and, when no feed is configured, Gmail through `GET /api/imports/gmail`, merges every unseen posting into browser storage as a `Saved` row and reports the run in the banner. It never opens a dialog or asks for input.
2. Read the banner. It says how fresh the feed was (`Feed exported 24 min ago.`) and nudges you to re-run the Apps Script once the export is more than 12 hours old. The Pull Alerts tooltip shows the export time, so a bridge that stopped running is visible before the missing alerts are.
3. Use **Import alerts manually...** when the automatic pull cannot run. The banner offers the button, and none of the ways in needs a Gmail password:

   1. **Paste the alert** into the text box (LinkedIn, ZipRecruiter, MigrateMate, RealAnalystJobs, Handshake or Jobright HTML or plain text).
   2. **Choose one or more `.eml` files** saved from your mail client, or the `apptracker-alerts.json` feed the Apps Script bridge writes.
   3. Know that the `.eml` reader and the parser are the same pure modules the server uses (`src/domain/emailMessage.js`, `src/domain/alertParser.js`): they run in your browser, so nothing leaves the page.

What the parser does with each message:

1. **Finds job links** and drops the rest of the email. Footers, unsubscribe and preference links, social links, redirect trackers and board list pages (`linkedin.com/comm/redirect`, `/jobs/search-results/`, `/jobs/recommend`, and the like) are ignored. LinkedIn's emailed `linkedin.com/comm/jobs/view/<id>` links are postings and are stored as `linkedin.com/jobs/view/<id>`, so the same job from an email and from a paste is one URL. Links that already exist in `localStorage` are skipped, and the same posting linked twice in one alert (an icon, the title, the button and the footer) is imported once, keeping the title and company of the occurrence that names the role.
2. **Strips click-tracking parameters** (`utm_*`, `trk`, `refId`, `trackingId`, `eid`, `otpToken`, `imp_id`, `lvk`, and others) and sorts the parameters that remain, so the same job always normalizes to the same URL.
3. **Reads the fields the alert actually states**: title (the link's label), company and location (`Company / Location` lines or `Company:` and `Location:` labels), salary text (`$120,000 - $150,000`, `$45/hr`), expected years (`3+ years`, `5-7 years of experience`), contract length (`1 year contract` becomes `Yes (12m)`), `OPT/CPT: No` or `Opt/CPT friendly`, and a sponsorship statement. The exact phrase that decided the sponsorship state is stored as `sponsorEvidence`: `"we do not sponsor"`, `"no sponsorship"` and `"without sponsorship"` give `Unlikely`; `"sponsorship available"` and `"visa sponsorship available"` give `Likely`; a negative phrase always wins when an alert contains both. Two plain-text layouts are read block by block rather than line by line, LinkedIn's (`title`, company, place, a `5 company alumni` badge, then `View job: <link>`) and Jobright's (company above an `Industry / Company type` tag, match score, title, link), so badges, places and pay tags never end up as the title.
4. **Reads the dates the alert states**: `postedOn` from `Posted 2 days ago`, `Posted today`, `Posted on Dec 5, 2026`, `Date posted: 12/05/2026` (relative wording is resolved against the email's `Date` header, then today), and `applicationDeadline` from `Apply by`, `Deadline:`, `Closes on`, `Applications close in 5 days` and the like. Both are stored as `YYYY-MM-DD` or left empty; nothing is guessed from a number that is not attached to a date or to a posting or deadline phrase.
5. **Attributes the board** to the sender (or the link's host when the sender is unknown) using the same preset board labels as the Board select, and sets `source = email_alert`.
6. **Never overwrites anything you already track**: existing jobs keep their stage, notes, dates and manually chosen board; only new URLs become rows. The run is kept as `lastAlertImport` and reported in the banner as `Added "Role A", "Role B" (+N more) from alerts (K skipped).`
7. **Fills in what the alert left out from the posting page.** Once the new rows are stored, the browser sends their links to `POST /api/imports/job-pages` in batches of `JOB_PAGE_BATCH` (12) and `applyJobPageFacts` fills in a board, a short salary range or a sponsorship sentence only where the row is still empty, so nothing the email said is overwritten. The banner then reads `Added "Role A" from alerts (K skipped). Filled in N rows from the posting pages.` A page that answers 403, that runs out of time or that is not HTML contributes nothing: the row stays as the alert described it and the rest of the batch still arrives.


Three guards keep junk rows out:

1. A message whose subject (or, for a paste with no subject, its opening lines) reads like an account-security notice (`verification code`, `new device signed in`, `password changed`) is skipped whole, even when a board reused its alert template and left a job link in it. Only the subject is judged, so a real posting for a security role is never touched.
2. Every `[image: ...]` caption is cut out of the alert text before a title is read, so `[image: Jobright.ai Job Icon] Software Engineer` names the role and a line that was nothing but the caption simply disappears.
3. A listing whose title is then blank, an image stand-in or the template's own chrome is dropped rather than becoming a row, so `[image: Jobright.ai Job Icon]` can never be a job, and neither can a bare link with no role named anywhere near it. The same guard is repeated where rows are stored: `mergeAlerts` skips an item whose title is a caption, and `purgePlaceholderJobs` deletes any such row an older version already saved.

New alert rows are highlighted in both Cards and Table (a `New alert` badge in Cards) until you look at them: opening the row, or its **Inspect** action in Table mode, marks it reviewed and the highlight goes away. The filter bar has a **Source** select (`Email alerts`, `Brave bookmarks`, `Manual`) to see one provenance at a time.

### 9.1 The seen-alert ledger

Every posting an alert brings in is remembered in the document (`seenAlerts`: its normalized URL, a `company|title` fingerprint, and the Gmail message id for feed imports). A later pull (the Apps Script feed, a Gmail pull, a bookmark import or another paste) skips a link or a company and title pair it has already seen, so re-importing cleaned-up links does not create duplicates. The fingerprint is only made from a company the alert actually names; a host fallback never collapses two postings that share a title. Reviewing an alert row and deleting a job both keep the entry, so the next pull cannot bring the same alert back. The **Reset seen history** button in the manual alert import dialog clears the ledger when you do want them again (your active jobs are not touched). A JSON backup carries the ledger with the rest of the document.


### 9.2 The Apps Script feed (no Gmail password)

1. Decide whether you want to skip the Gmail app password. A small Google Apps Script (`docs/appsScript/Code.gs`) can read your alert emails in your own Google account, write one JSON file to your Google Drive, and hand that feed to the app over a web app URL or as a synced file.
2. Open <https://script.google.com>, start a new project, and paste `docs/appsScript/Code.gs` into `Code.gs`. Edit `CONFIG.QUERY` if you follow senders other than the default six.
3. Run `exportAlertsFeed` once from the editor and allow the Gmail and Drive permissions. The script asks for read-only Gmail scopes; it uses `GmailApp.search` and message getters only and never marks, labels or deletes mail. The Drive permission is there so it can save `apptracker-alerts.json`.
4. Run `installAlertFeedTrigger` once so the file is refreshed every 8 hours. `removeAlertFeedTrigger` removes it again, and a manual run of `exportAlertsFeed` refreshes it on demand.
5. Hand the feed to the server, either way round:
   1. **Web app URL (no Drive for desktop needed, recommended).** In the Apps Script editor click **Deploy**, then **New deployment**, then **Web app**. Set *Execute as* to **Me** and *Who has access* to **Anyone**, deploy, and copy the `/exec` URL. Put it in `.env` as `JOBTRACKER_ALERTS_URL=https://script.google.com/macros/s/.../exec`. The script's `doGet` answers that address with the JSON of the last export.
      1. With access set to "Anyone" the URL itself is the password, so keep it private.
      2. Or set `CONFIG.TOKEN` in `Code.gs` and the same value as `JOBTRACKER_ALERTS_TOKEN` in `.env`, and the web app then only answers requests carrying `?token=`.
      3. If access is left at "Only myself" Google answers the server with a sign-in page, and if the deployment still points at an older version it answers `Script function not found: doGet`. The app names whichever it got instead of failing silently; for the second one, paste the current `docs/appsScript/Code.gs` and redeploy with *Version: New version*.
   2. **Synced file.** Install Google Drive for desktop, let `apptracker-alerts.json` sync to your PC, and put its local path in `.env`, for example `JOBTRACKER_ALERTS_FILE=%USERPROFILE%\Google Drive\My Drive\apptracker-alerts.json`.
   3. Restart the server. The startup log shows `alerts feed: url https://script.google.com` or `alerts feed: <path>` (or `alerts feed: off (optional)`). If both are set the URL wins.
6. Let the page pull the feed. It does so on load (quietly) and whenever you press **Pull Alerts**. The feed comes first; only when none is configured does the button try Gmail. If the feed cannot be read (`422 IMPORT_FAILED`, for example a sign-in page or `Script function not found: doGet` instead of JSON) or no source is configured at all, the banner explains it and offers **Import alerts manually...** for the paste, `.eml` and `.json` paths, never a red error.

`GET /api/imports/alerts-file` is read-only either way: the file is inspected with `statSync` and read with `readFileSync`; the web app is called with one plain `GET` (no credentials, nothing posted, redirects followed the way Google's `script.googleusercontent.com` hand-off needs); nothing is written anywhere. The deployment URL and token stay on the server: the snapshot names the host only, and no error message repeats the deployment path. The browser parses the feed with `importAlertFeedJson` in `public/storage.js`, using the same `parseAlertText` as a paste and the same merge as a Gmail pull. Message ids already in `seenAlerts.messageIds` are skipped outright. The feed is capped at 8 MB, and the Apps Script caps messages and body length well below that. You can also load the same `apptracker-alerts.json` through the dialog's file picker on another machine.

### 9.3 Pulling the alerts straight from Gmail (optional)

If you put `GMAIL_USER` and a Google app password (`GMAIL_APP_PASSWORD`) into a git-ignored `.env` file (see `.env.example`) and restart the server, the drawer's **Pull Alerts** button (which tries Gmail when no feed is configured) and the **Pull from Gmail** button in the manual alert import dialog read your inbox through `GET /api/imports/gmail` in one click and merge the parsed links exactly like a paste, with the same summary banner. Without those values the endpoint answers `501 GMAIL_NOT_CONFIGURED`, the banner says so and offers the manual dialog for pasting an alert or choosing `.eml` files, and every other feature keeps working. If Google rejects the login (a wrong or revoked app password) the endpoint answers `422 GMAIL_AUTH_FAILED`; the app then tries the Apps Script feed and shows an info banner asking for a fresh app password, never a red error, so nothing else breaks.

The reader (`src/import/gmailImap.js`) is a small hand-written IMAP client on `node:tls`, with no npm package and no OAuth flow. It is read-only end to end: it opens the mailbox with `EXAMINE` (read-only), fetches bodies with `BODY.PEEK[]` (nothing is marked as read), searches the last seven days with `X-GM-RAW`, and never sends a command that changes the mailbox. The app password is used for `LOGIN` only: it is never logged, never returned in the snapshot, never written to disk and never reaches the browser. `tests/gmailImap.test.js` drives the real client against a fake IMAP server and asserts all of that, and `tests/readOnlyGuard.test.js` checks that the module can only ever send `LOGIN`, `EXAMINE`, `UID SEARCH`, `UID FETCH` and `LOGOUT`.


## 10. The read-only promise

1. Know that your Brave bookmarks file belongs to Brave. Only `src/import/braveBookmarks.js` knows where it is, and the only filesystem calls it makes are `statSync` and `readFileSync`. No code path opens it for writing, renames it, deletes it, copies it or stores it anywhere. The server writes no files and opens no database.
2. Rely on the guard, not only on the convention. `tests/readOnlyGuard.test.js` scans the importer source for write APIs, scans every file the Node process loads for file writes and SQLite, and then runs a real snapshot against a copy of the fixture, asserting that the file's SHA-256 hash, size and `mtime` are unchanged and that no new files appeared next to it.
3. The same guard covers the Gmail reader (read-only IMAP commands only, and no browser file mentions the mail credentials), the Apps Script feed reader `src/import/alertFeedFile.js` (`statSync` and `readFileSync` only, plus a single plain `GET` with no credentials when the web app URL is used, an 8 MB size cap, and tests asserting that the feed file's content and `mtime` are unchanged after a read and that neither the deployment path nor the token reaches the browser), and the bridge script itself (`docs/appsScript/Code.gs`): `GmailApp.search` and message getters only, never a label, mark-as-read, trash or send call. Its one write is the `apptracker-alerts.json` file in your own Drive, and `doGet` only reads that file back out.
4. The posting-page reader (`src/import/jobPageIngest.js`) sits in the same guard: it only ever fetches a page into memory and writes nothing, and the server still writes no file of its own.

## 11. Stages

| Order | Stage | Label | Meaning |
|---|---|---|---|
| 1 | `saved` | Saved | Bookmarked or added, not applied yet. Default for imports and new jobs. |
| 2 | `applied` | Applied | Application submitted. `appliedOn` is filled with today's date the first time. |
| 3 | `interviewing` | Interviewing | Any interview, screen or take-home in progress. |
| 4 | `offer` | Offer | Offer received. |
| 5 | `rejected` | Rejected | Rejected or declined. Archived: kept in storage, out of the active list. |

1. Move a job to any stage from the detail pane. Each real change is appended to the job's history (`events`) and shown as the job's history line.
2. Watch the overdue marker. A job is overdue when it has a next-action date earlier than today and is neither `offer` nor `rejected`; overdue rows and dates are shown in red.
3. Set a job's stage to **Rejected** to archive it: the row leaves the active list, the banner says `Moved "<title>" to the Archive` with an **Open Archive** link, and nothing is thrown away. The archive is a view, not a second store; see "The Archive" below for how to get the job back.

## 12. Boards

1. Keep one bookmark per job board you use in the `boards` folder next to your jobs folder (a bookmark named `LinkedIn` pointing at `https://www.linkedin.com/jobs/`, or a sub-folder such as `boards/LinkedIn`).
2. Run an import. It reads that folder in the same pass as the jobs folder and fills each job's `sourceBoard`.
3. Read the board on the page. The `Board` select in the filter bar lists every board that at least one job belongs to, with its count; each row shows its board as a badge and the detail pane has a `Board` line behind the Provenance disclosure.

### 12.1 The conference board

A role you saved by hand in the Brave `jobs` folder is the `conference` board, whatever site its link points at, so the vetted roles you picked on purpose are listed under one option while the raw alerts an email or a feed pulled in (LinkedIn, Jobright, ZipRecruiter and so on) keep their own board labels. `Board = conference` lists nothing but the bookmark folder.

1. A row saved in the `NBER` folder is still the `NBER` board, folder first.
2. A board you chose by hand keeps that choice (`sourceBoardManual`): the `conference` reading never overrides a preset or custom board you picked.
3. **Promotion on merge**: when a bookmark's link matches a row an alert already pulled (`normalizeJobUrl` match), that alert row is promoted into `conference` instead of being duplicated. It keeps its id, stage, notes, salary, location, academic fields and stage history, only its source becomes the bookmark, and any duplicate alert row of the same link (and its stage events) is removed. The import banner reports `promoted N bookmarked roles into conference` and `removed N duplicate alerts`.
4. The raw `sourceBoard` label is never rewritten, so search, the CSV and the JSON backup still see the bookmark's own title.

### 12.2 Manual boards

1. Open the edit form and use the **Job Board** select after the stage: `No board`, then the fixed presets `realanalystjobs`, `migratemate`, `linkedin`, `ziprecruiter`, `handshake`, `jobright.ai` and `other`.
2. Pick `other` when you need your own board. That reveals **Custom board name** (required, 80 characters at most) and **Custom board link** (optional, `http://` or `https://` only).
3. Know what is stored. A job whose board was picked by hand carries `sourceBoardManual: true` (and `sourceBoardUrl` for a custom link), the detail pane draws the board label as a link when a link is stored, and a later Brave import never overwrites, re-spells or re-timestamps that board.
4. Pick `No board` to clear the manual choice, so the job is automatic again and the next import may attribute it. A job attributed automatically shows `Attributed automatically: <label>` above the select while you edit it.
5. Preset choices store no link of their own: the browser storage has no `board_sources` table, so `sourceBoardUrl` is only filled for a custom board.


## 13. The menu, row colours and the Archive

1. Use the `Menu` drawer for everything secondary. `+ Add job` stays in the header and `Menu` opens a wrapped row under the title. `aria-expanded` tracks it, Escape or a click outside closes it, and picking an action closes it again:

   | In the drawer | What it does |
   |---|---|
   | Import (Brave / JSON) | reads the bookmarks snapshot, or a JSON backup file |
   | Export (JSON / CSV / PDF Table) | the three downloads |
   | Pull Alerts | pulls the alerts feed, then Gmail when no feed is configured, and fills in the new rows from their posting pages |
   | Archive | switches the list to the archived (Rejected) jobs and back |
   | Dark mode | the theme toggle |
   | Delete all data | the wipe, after a confirmation |

2. Read the row colours. Every card and every table row is tinted by where the job came from. A board always wins: `linkedin`, `jobright.ai`, `realanalystjobs`, `handshake`, `ziprecruiter`, `migratemate`, a `predoc` or `postdoc` board and a `university`, `college` or `school` board each get their own subtle tint, and any other board shares one. Without a board the source decides: a Brave bookmark is a plain white sheet and an alert-pull row a soft yellow. A row that arrived from an alert and has not been inspected yet is marked by a `New alert` badge and an accent edge on the row's left (in Cards and in the Position cell of the table), never by painting over the board tint; the selected card and the hovered row still read as selected and hovered. Both themes define all eleven tints as custom properties (`--tone-*` in `public/styles.css`), and a contrast test keeps each one a pale sheet in light mode, a dark surface in dark mode, and readable at 4.5:1 or better.
3. Use the Archive. A job whose stage is `rejected` keeps its place in `localStorage` and in a JSON backup, but `listJobs`, `listBoards` and the Stage filter leave it out of the active list. **Archive** in the drawer, or the **Open Archive** link in the banner that appears when a job is rejected, lists those jobs in Cards or Table mode, with a red `Archive` badge in the view bar and a **Back to active** button beside it.
   1. On an archived job the detail pane offers **Restore**. The stage it returns to is read from its own history (`restoreArchivedJob`), so a job rejected from Interviewing goes back to Interviewing and one rejected from Saved goes back to Saved.
   2. **Delete** in the archive asks "Delete ... permanently?" and removes the job and its history for good. The seen-alert ledger still remembers the link, so a later pull does not resurrect it.
   3. In `storage.js` the view is `listJobs(data, { archive: 'only' })`, and `isArchived(job)` is the one predicate behind it.
4. Delete one row without opening it. Every card carries a compact `✕` button beside it and every `Position` cell carries one next to `Inspect`. Both ask `Delete "<title>"? This cannot be undone.` (in the Archive: `Delete "<title>" permanently? This cannot be undone.`) and then remove the job and its stage events, the same path as the Delete button in the detail pane.

## 14. Academic roles (the NBER folder)

A second kind of row lives in the same tracker: an academic RA or predoctoral posting bookmarked in Brave under `NBER`, beside the jobs folder. Nothing about it is separate: the rows share the table, the cards, the filters, the sorts and the exports.

1. **Where it comes from**: the Brave import reads the `NBER` folder next to the configured jobs folder in the same pass as the `boards` folder. A user who keeps no such folder sees no change at all.
2. **What a row carries**: `sourceFolder` (`NBER`) and `sourceTag` (`nber`), the folder the bookmark was filed in, plus the PI-facing facts read off the bookmark's own title and off the posting page when a page is fetched: `pis` (a list of names, honorifics dropped, organisations and role words refused), `department`, `university`, `expectedStartDate` (`Summer 2026`, `July 2026`), `duration` (`1 year`, `12 months`) and `extensionRange` (`Renewable`, `With possibility of extension up to 1 additional year`). An extension is only read when the text affirms one: `no extension` states nothing, so the cell stays empty. A field the words do not state stays empty, so a later pass can still fill it in.
3. **Never overwritten**: a re-import fills only the fields a row is missing; a PI, a department, a start date or a folder the row already holds always wins, and `updatedAt` never moves.
4. **Reading it**: the six academic columns (`PI(s)`, `Department`, `University`, `Start`, `Duration`, `Extension`) sit after `Responsibilities` and start hidden, so tick them in **Columns**. A card prints one compact line under its title, the inspector keeps the academic rows and the parse report behind an `Academic details` disclosure that starts closed, the search box looks in every one of the fields, and the `PDF Table` export prints the landscape sheet described above.
5. **Why a field is blank**: every fetched posting records `parseStatus` (`ok`, `unmatched`, `no-text-pdf`, `fetch-failed` or `js-shell`, which covers an Interfolio `{{$ctrl}}` template, a page that asks for JavaScript and an empty PeopleSoft error page), plus `parseConfidence` and the preview of the chunk that was read. The inspector prints them in plain words (`JavaScript-only page, 0%`, `Fetch failed, 0%`), so a blank cell says what happened instead of looking like a miss.
6. **Re-parse**: the inspector's **Re-parse** button (one row) and the toolbar's re-parse button (every row on screen, up to 48 links) post the links to `POST /api/imports/job-pages` again. The server re-parses the Markdown it cached for this run before it touches the network, the answers fill only the fields a row still leaves blank, and the banner reports what was filled and how many rows answered each parse status.


## 15. Table view, filters and sorting

Two buttons above the filter bar switch the list between **Cards** (the default) and **Table**. The choice is kept in `localStorage` under `appTracker.view`.

1. **Table** draws one row per job with sticky headers and horizontal scrolling. The columns, in order, are `Position`, `Board`, `Job Link`, `Posted`, `Deadline`, `Salary`, `Location`, `Exp (yrs)`, `Contract`, `OPT/CPT`, `Sponsors`, `Stage`, `Responsibilities`, then the six academic columns `PI(s)`, `Department`, `University`, `Start`, `Duration` and `Extension`. Table mode takes the whole workspace: the list and the sheet span the full width and the detail pane is hidden, so the cells get every pixel.
   1. `Stage`, `Board` (plus a `↗` link when the job has a board link), `Posted` (`3d ago`, `Today`), `Deadline` (a date plus an `Expired`, `Due today` or `Nd left` badge), `Contract` (`No`, `Yes`, `Yes (12m)`), `OPT/CPT`, `Sponsors`, `Salary` and `Location` are edited inside the table, the two dates through a native date picker, and every change is written to browser storage straight away.
   2. The `Position`, `Board`, `Posted`, `Deadline`, `Salary` and `Sponsors` headers sort the table, and the Sort select shows the same state.
   3. Long titles stay on one line with an ellipsis and a `title` tooltip.
2. **Inspect** (the small button on every `Position` cell, or a click on the title) slides the detail pane in from the right as an inspector: Notes, History and Responsibilities, Edit and Delete are all there. `Close` or Escape dismisses it. `+ Add job` opens the same slide-over for the new-job form, and the `✕` beside it deletes that one row.
3. **Draggable columns**: every header edge is a drag handle (double-click resets that column). The widths are kept in `localStorage` under `appTracker.colWidths` and the sheet scrolls sideways when it grows wider than the screen.
4. **Columns** is a button beside the view buttons in table mode: it opens a popover with one checkbox per column and a `Show all` reset (Escape or a click outside closes it). The choice is kept in `localStorage` under `appTracker.hiddenColumns`. Until that key is first written the table leaves out `Posted`, `Deadline`, `Exp (yrs)`, `Contract`, `Responsibilities` and the six academic columns, so a new table shows the eight columns that matter at a glance and the rest stay one click away.
5. **Column conditions**: every header carries a small `▾` button beside its label that opens a condition menu for that column.
   1. Text columns (`Position`, `Board`, `Job Link`, `Location`, `Contract`, `OPT/CPT`, `Sponsors`, `Stage`, `Responsibilities`, `PI(s)`, `Department`, `University`, `Start`, `Duration`, `Extension`) offer `contains`, `equals`, `starts with`, `is empty` and `is not empty`.
   2. `Salary` and `Exp (yrs)` offer `equals`, `is greater than`, `is less than`, `is at least`, `is at most` and the two empty rules.
   3. `Posted` and `Deadline` offer `is on`, `is before`, `is after` and the two empty rules.
   4. The value box follows the column: a text box for text, a number box for money and years (`120k`, `$120,000` and `120000` are one amount) and a date picker for the two date columns.
   5. The button fills in while a condition is active and its tooltip names the condition; `Clear` or `No condition` removes it. Conditions combine with each other and with the filters in the bar, apply in Cards and Table, follow the Archive view and travel into the CSV export, which carries the list on screen.
   6. Conditions are kept in `localStorage` under `appTracker.columnFilters`. A stored condition whose column or rule is no longer known is dropped on load rather than narrowing the list unexplained. A salary cell that says `DOE` counts as filled for `is not empty` but matches no numeric comparison, `Sponsors` compares the label the cell shows (`Unlikely`), and hiding a column keeps its condition: tick the column back to see or clear it.
   7. The rules and the value each column compares live in `src/domain/columnFilters.js`, which the page and `public/storage.js` both import.
6. **Panes**: in Cards mode a vertical splitter between the list and the detail pane trades width between them (drag it, or focus it and use `←` or `→`, `Home`, `End`). The ratio is kept in `localStorage` under `appTracker.splitRatio`.
7. **Filters** work in both views and combine.
   1. One compact row holds search, `Stage`, `Board`, `Location`, `City`, `Salary`, `OPT/CPT` and the Sort select.
   2. **More filters** opens a second row with `Source` (`Email alerts`, `Brave bookmarks`, `Manual`), `Posted within` (`24h (≤1d)`, `3`, `7`, `14` or `30 days`), `Deadline` (`Upcoming only`, `Due in ≤7d`, `Has deadline`), `Sponsors` (`Confirmed / likely`, `Unknown`, `Unlikely`), `Has salary` and the `1-Yr Contract` toggle (contract roles whose length is 12 months), and shows a dot while one of them is narrowing the list.


8. **Location** is dropdown only: the **Location** select offers `Any`, `Remote`, `Unknown` and the 50 states plus DC from `src/domain/usLocations.js`, and the **City** select beside it lists the major cities of the chosen state (a `City, ST` pair) and stays disabled until a state is picked. Nothing is typed.
   1. A state choice matches every job in that state by its code or its name (`Austin, TX` and `Austin, Texas` are one place), a city narrows the state to that city, `Remote` matches `Remote` and `Work from home` wording, `Unknown` matches exactly the jobs whose location is blank, and a job with no location matches no place.
   2. The same dataset is bundled: no lookup is made anywhere, so it works offline with no external API.
   3. The Location cell of the table and the Location field of the add and edit form are the same state dropdown (`locationChoiceOf` reads a stored location back into its state, `locationValueOf` stores the state's name), so a job is set the way the filter looks for it.
9. **Salary** is a bucket select in **$10,000** steps: the filter offers `Any`, `Unknown`, then `$10k-$20k`, `$20k-$30k` up to `$190k-$200k` (19 buckets, `SALARY_RANGES` and `SALARY_FILTER_OPTIONS` in `src/domain/salary.js`); the Salary cell of the table and the Salary field of the add and edit form offer the same buckets plus `Unknown`.
   1. A bucket is half-open (`min` included, `max` excluded) and `salaryBucketOf` maps a parsed amount into exactly one of them, clamping a rate below $10k into the first bucket and an amount from $190k up into the last, so a `$250K` posting is still reachable under `$190k-$200k`.
   2. `Unknown` matches exactly the jobs whose salary text names no amount (`DOE`, blank), which no bucket can reach.
   3. Picking a bucket in a cell stores that bucket's label, which parses back into the same bucket, so existing records with a range such as `$120K-$150K` keep working and show the bucket their amount falls in ($120k-$130k).
   4. There is no `$200K+` choice; `listJobs` refuses one.
10. **Board labels** are short, single-concept names: the chip and the Board filter read `shortBoardLabel` (`src/domain/boardLabels.js`), so a raw bookmark title such as `Research Assistant Positions - not at the NBER | NBER` shows as `NBER`, `Search Jobs | U-M Careers` as `U-M Careers` and `jobright.ai` as `Jobright`.
    1. `recordBoardLabel` then resolves the board a record is filtered and counted under: `NBER` for a record of the `NBER` bookmark folder, `conference` for a role bookmarked by hand in the `jobs` folder (unless the board was picked by hand), else the short form of its own label.
    2. The raw `sourceBoard` a record stores is never rewritten (search, the CSV and the JSON backup still see the bookmark's own title), and the Board filter compares those resolved keys, so the clean name finds every job of that board. Two raw labels that shorten to one name share a single dropdown entry with their counts added up.
11. **Sorts**: `updated_desc` (Updated), `created_desc` (Newest), `next_action_asc` (Next action), `title_asc` (Title), `board_asc` (Board, A to Z), `salary_desc` (Salary, high to low), `salary_asc` (Salary, low to high), `sponsorship_desc` (F-1 Sponsorship), `sponsorship_asc` (F-1 Sponsorship, least first), `posted_desc` (Newest posted) and `deadline_asc` (Soonest deadline).
    1. Blank, `DOE` and unparseable salaries sort last in both directions. The salary parser reads ranges (`$130K-$145K` gives 130000), hourly (`$45/hr` gives 93600) and monthly (`12k/mo` gives 144000) text, and treats a bare number under four figures as an hourly rate.
    2. Jobs with no posted date or no deadline sort last in the two date sorts, and the date filters skip them.
12. **Job fields** carried per job: `postedOn` and `applicationDeadline` (`YYYY-MM-DD` or `null`), `minYearsExp`, `isContract`, `contractDurationMonths`, `optCptStatus` (`yes`, `no`, `unknown`), `sponsorshipStatus` (`confirmed`, `likely`, `unknown`, `unlikely`), `sponsorEvidence`, `responsibilities`, the academic fields `pis` (a list of names), `department`, `university`, `expectedStartDate`, `duration` and `extensionRange`, the parse report `parseStatus` (`''`, `ok`, `unmatched`, `no-text-pdf`, `fetch-failed` or `js-shell`), `parseConfidence` (0 to 1, or `null`) and `parseSnippet` (the 240-character preview of the chunk the retrieval pass leaned on), and `sourceFolder` and `sourceTag`. All of them are validated in `storage.js`, and the academic fields plus the folder are also filled in from an import or a posting page where they are still empty. `daysSince` and `daysUntil` (in `src/domain/dates.js`) are the shared day counters behind the badges, filters and sorts.

## 16. Theme

1. Know the default. The page opens in the clerical light theme: a `#f4f6f4` canvas, `#ffffff` sheets, `#111111` ink, `#c8d1cc` hairlines between the bands, the rows and the columns, black `#111111` keylines on the controls, a `#1f5e5b` teal accent and a `#b91c1c` alert red, with tabular numerals in the table.
2. Switch with the `Dark mode` button in the `Menu` drawer, which turns the night-shift dark theme on and off (`aria-pressed` tracks the state). The choice is stored in `localStorage` under `appTracker.theme` and applied by a small inline script before the stylesheet loads, so a reload never flashes the wrong theme.
3. Every colour is a CSS custom property on `:root[data-theme="dark"]` or `:root[data-theme="light"]`, including the eleven board-aware row tints (`--tone-*`). Nothing depends on the operating system setting, and no part of the theme touches the server or your jobs.
4. Both palettes are guarded by `tests/theme.test.js`: every ink and surface pair in the light theme is at least 4.5:1, the structural rules must use `--hairline` while a control keeps its `--border` keyline, and on the night shift the accent lifts to `#7ab7aa` and the red to `#e0645a` so both still read on the `#0b0e0d` sheet.


## 17. API

Six JSON endpoints on the loopback interface. Five are `GET` and read-only; the sixth is the one `POST`, which reads the postings the browser hands it and keeps nothing but their Markdown in memory.

| Endpoint | Answer |
|---|---|
| `/api/health` | `{ "status": "ok", "version": "1.0.0" }` |
| `/api/imports/brave` | `{ "snapshot": { items: [...], boards: [...] } }`, or `422` with the error envelope when the bookmarks file or folder is unusable; an item from the `NBER` folder also carries `sourceFolder`, `sourceTag` and whatever academic facts its title states |
| `/api/imports/gmail` | `{ "snapshot": { "source": "gmail", "messages": [...], "items": [...] } }` in the same item shape the alert parser produces, `501 GMAIL_NOT_CONFIGURED` while `GMAIL_USER` and `GMAIL_APP_PASSWORD` are unset, `422 GMAIL_AUTH_FAILED` (with `authRequired: true`) when Google rejects the login, or `422 IMPORT_FAILED` when the search or the connection fails |
| `/api/imports/alerts-file` | `{ "snapshot": { "source": "alerts_url", "urlHost", "exportedAt", "messageCount", "sizeBytes", "feed" } }` when the Apps Script web app URL is configured (or `"source": "alerts_file"` with `"fileName"` for a local copy; `feed` is the raw `apptracker-alerts.json` text the browser parses), `501 ALERTS_FILE_NOT_CONFIGURED` while neither `JOBTRACKER_ALERTS_URL` nor `JOBTRACKER_ALERTS_FILE` is set, or `422 IMPORT_FAILED` when the feed is missing, unreachable, too large, not JSON or has no `messages` list |
| `/api/imports/job-pages` (`POST`) | takes `{ "urls": ["https://example.com/job/1"] }`, at most `MAX_BATCH_URLS` (12) links, and answers `{ "results": [{ "url", "ok", "reason", "board", "salaryRange", "salaryMin", "salaryMax", "authorization", "academic", "parseStatus", "parseConfidence", "snippet", "source", "markdownChars", "fromCache" }] }`, one entry per link in the order it was sent. `academic` holds only the PI-facing facts the posting states, and `{}` when it states none; `source` is `html` or `pdf`; `parseStatus` is `ok`, `unmatched`, `no-text-pdf`, `fetch-failed` or `js-shell`; `fromCache` is true when the Markdown came out of the in-memory cache. `400 VALIDATION_ERROR` (with `field: "urls"`) for a malformed body or a longer list. A page that answered 403, timed out or was neither HTML nor a PDF comes back with `ok: false` and its reason, never as a failed request |
| `/api/imports/markdown-cache` | `{ "snapshot": { "size", "entries": [{ "url", "source", "chars", "fetchedAt", "parseStatus", "preview" }] } }` for the Markdown this server run has normalised, one summary per posting with the first 200 characters of its text (`?preview=<n>` up to 4000). The whole text is never handed out, so a blank field can be checked against what the parser saw |

Everything else is static: `/`, `/app.js`, `/storage.js`, `/styles.css`, `/favicon.svg`, `/seed.json`, and the twelve rule modules `/src/domain/{boards,boardLabels,url,dates,stages,salary,usLocations,alertParser,emailMessage,columnFilters,academicFields,pdfReport}.js` that the browser imports and the Node tests import from `src/domain/` directly. Any other path, and any other `POST`, `PATCH` or `DELETE`, is a `404`. The tab icon is that one SVG and nothing else: the page's `<link rel="icon" type="image/svg+xml" href="/favicon.svg">` is what stops the browser asking for a `/favicon.ico` that this server does not serve. There is no `/api/jobs`: the page reads and writes its own storage.

## 18. Layout

```
src/main.js              entry point: config, listen, shutdown (no database, no state on disk)
src/server.js            createServer({ config }) plus the fixed list of files it will serve
src/config.js            environment variables plus the optional, read-only .env file
src/http/                router, error envelope, /api/health and the /api/imports/* routes
src/domain/              stages, errors, URL, dates, salary, US locations, boards, board labels, column conditions, alert parser, .eml reader, academic fields, the three-pass academic extractor and the PDF table builder (shared with the browser)
src/import/              the read-only bookmarks reader, the read-only Gmail IMAP reader, the read-only alerts-feed reader, the posting reader, the HTML-to-Markdown reader, the PDF text reader and the in-memory Markdown cache
public/index.html        the page, its inline theme script, the header with the Menu drawer and the manual alert dialog
public/app.js            the UI: rendering, events, imports (Brave, alerts, Gmail, alerts feed), export (JSON, CSV, PDF), wipe
public/storage.js        the data layer: the document in localStorage, validation, filters, alert merge, bookmark merge, seen ledger, CSV
public/styles.css        both themes, the board tints, no framework, no build
public/favicon.svg       the tab icon: the light theme accent tile with a white table, plain SVG, no script
public/seed.json         the one-time import payload from the old database, delete when done
.env.example             the optional configuration keys, with comments (copy to .env, which is git-ignored)
deliverableFormats.json  the delivery style rules for local decision notes, stories and prompts
tests/                   28 node:test files; fixtures in tests/fixtures/ (bookmarksSample.json, bookmarksNberSample.json, nber/jiPredoc.txt, nber/kowalskiRa.txt)
docs/appsScript/         Code.gs, the optional Google Apps Script bridge that writes apptracker-alerts.json to Drive and serves it as a JSON web app
docs/                    the v1 specification (01UserStoriesAndScope.md, 02ArchitectureAndDataModel.md, 03UiAndWorkflowSpec.md, 04RoadmapAndFutureHooks.md, 05ClinePromptTemplate.md), pivotBrowserStorage.md, the superseded epic/ briefs and the Checkpoints screenshot
```


## 19. Non-goals for v1

### 19.1 AI features

No AI of any kind: no matching against your own documents, no drafting of letters or messages, no summarising of job pages, no scoring, no chat assistant. No AI provider is contacted, and no API key variable is read.

### 19.2 Scraping and enrichment beyond the posting page

Company, location and salary are whatever you typed or whatever the job-alert email itself said. The only guesses the app makes are the company name derived from a link's host and the fields an alert states in its own text. There is one exception, and only on a pull: the posting page a freshly inserted row links to is read once to fill in what the alert left empty. No board is queried, no profile is scraped, nothing is read when you edit, filter or open a row, and the server never loads a browser or a headless one.

**Posting-page reader (`src/import/jobPageIngest.js`, `POST /api/imports/job-pages`).** Pull Alerts sends the links of the rows the merge just inserted to the server in batches of at most `JOB_PAGE_BATCH` (12), the route reads at most `MAX_CONCURRENT_PAGES` (4) pages at once and answers one result per link. Text comes first and fields second, so nothing parses raw markup or raw PDF bytes. One `ingestJobPage(url)` per row:

1. Fetches the posting into memory only (`GET`, `FETCH_TIMEOUT_MS` of 15 s, `MAX_PAGE_CHARS` cut at 2,000,000 characters) and accepts an HTML page or a PDF (`application/pdf`, or a `.pdf` link), refusing anything else.
2. **Normalises to Markdown first**: an HTML page is stripped of scripts, styles, navigation, headers, footers, forms and comments and turned into Markdown-ish text by `src/import/htmlToMarkdown.js`; a PDF's Flate-compressed content streams are inflated and the text they draw is read out, line by line, by `src/import/pdfText.js` (Node's own `zlib`, no PDF dependency, no browser). The markup and the PDF bytes are dropped inside the same function: neither is written to disk, kept between pages or handed to a caller.
3. Keeps the **Markdown in an in-memory cache** (`src/import/markdownCache.js`, `MAX_CACHED_MARKDOWN` of 120 entries, oldest dropped first), so a re-parse is a read and `GET /api/imports/markdown-cache` shows the text each posting was turned into. The route reads that cache first (`preferCache`): a link this server run has already normalised is re-parsed without a network request (`fromCache: true` in the answer) and only a link nobody has read yet is fetched again.
4. Runs the **three-pass extractor** (`src/domain/academicExtract.js`) over that Markdown.
   1. Pass 1 reads the shared header and label rules (over the title, every line and the whole text, plus `PI:`, `Advisor:`, `Supervisor:`, `Contact:`, `Reports to`).
   2. Pass 2 runs an independent pattern family (plural `Professors A and B`, `between May and July 2027`, `the appointment is for one year`) and falls back to a filename hint (`Ji PreDoc Ad 2026.pdf` gives `Ji (filename)`) only when no pass found a PI.
   3. Pass 3 chunks the Markdown by heading and paragraph (a heading stays with the lines it introduces) and scores each chunk with BM25 for the words each field asks about: a rare word counts more, repetition saturates, a short focused chunk outranks a long one, and a whole-phrase hit counts most. It then re-reads the highest-scoring chunks.
   4. A configured `JOBTRACKER_EXTRACT_API_URL` swaps pass 3's ranking for an external scoring endpoint and falls back to the local score on any failure. It is unset by default, and nothing heavy runs locally.
5. Keeps the **short salary range** and nothing more verbose (`$109K/yr - $214K/yr` becomes the short range `$109K` to `$214K`, `$45/hr` stays `$45/hr`), rejecting anything outside a plausible yearly band so a `$1` or a `$9,000,000` in nav text is not a salary, plus its numeric bounds capped at `MAX_SALARY_BOUND` ($200K) so they agree with the salary filter.
6. Names the board the link's host belongs to (`detectBoardFromUrl`), and `''` when the host names none.
7. Keeps **no duties paragraph**: a job keeps its direct link (`Open ↗`) and nothing bulky.
8. Keyword-searches the text for `sponsor`, `sponsorship`, `F-1`, `OPT`, `CPT`, `visa`, `H-1B`, `authorization` and `work authorization` (whole words, so *optional* is not an OPT), and keeps only the full sentences that match, at most three, each 25 to 240 characters, with a prose check that rejects fragments, nav chrome, cookie and privacy notices and anything carrying a URL.
9. Reports a **parse status** (`ok`, `unmatched`, `no-text-pdf`, `fetch-failed`, `js-shell`), a **confidence** in 0 to 1 (agreement between the passes raises it, a filename hint lowers it) and a short **snippet**, the highest-scoring chunk of the posting, so a blank cell can be read against the text that was actually leaned on. `js-shell` is the answer for a page that answered with a template the browser was meant to fill in: an Interfolio `{{$ctrl}}` binding, a "please enable JavaScript" notice, or a PeopleSoft page whose whole text is its error line.


`applyJobPageFacts` in `public/storage.js` merges the answers: a board, a salary, a sponsorship sentence or an academic field is filled in only where the row is still empty, a board you set by hand is never touched, and the numeric bounds are not stored because the filter reads them off the salary text. The parse report (`parseStatus`, `parseConfidence`, `parseSnippet`) is recorded for every link that answered, a failed fetch included, and the inspector shows it under the academic block (the snippet in the tooltip of an empty academic cell too), so a row whose fields stayed blank says why. A page that answered 403, that timed out or that was neither HTML nor a PDF contributes nothing: the row stays as the alert described it, the merge that already happened is never undone, and the rest of the batch still arrives.

`authorizationSentences`, `shortSalaryOf`, `salaryFactsOf`, `looksLikeProse`, `parseJobPageText`, `ingestJobPage` and `ingestJobPages` are exported. `node src/import/jobPageIngest.js <url>` prints what a page would contribute and saves nothing.

### 19.3 Other browsers and profiles

Only Brave, only the default profile, only one configured folder. Chrome, Edge and Firefox are never read, and there is no folder picker.

### 19.4 Kanban views and analytics

No kanban board, drag-and-drop, bulk actions, charts or analytics screens. Board counts live in the `Board` filter select only, and the exports are the JSON backup, the CSV sheet and the `PDF Table` report described above.

### 19.5 Search syntax, tags, custom stages

Search is a plain case-insensitive substring match on title, company and notes. There are no named saved filter sets, tags, categories or custom stages; the column conditions are view state and are kept across reloads (see the table view section).

### 19.6 Reminders and background work

Nothing runs in the background: no reminders, notifications, calendar integration or scheduled imports. The Gmail pull happens only when you press **Pull from Gmail**; nothing polls your inbox. The app only works while you are looking at it.

### 19.7 Editing your bookmarks

The app never creates, moves, renames or deletes bookmarks. It only reads them.

### 19.8 Accounts, cloud, sync

Single user, no login, no cloud sync, no server-side copies. The only copy is in this browser plus whatever backup files you export; no encryption beyond what your browser and your disk provide, no attachments or file uploads.

### 19.9 Packaging and mobile

No installer, tray icon or auto-start, and no mobile app: just a local server and a page in your browser.


/**
 * AppTracker.AI — Gmail job-alert feed bridge (Google Apps Script).
 *
 * This is the ONLY place that ever talks to Gmail for AppTracker.AI, and it
 * only ever READS: GmailApp.search + message getters, never a label, a mark as
 * read or a delete. It writes one file to your own Google Drive,
 * `apptracker-alerts.json`, in exactly the shape the app's server route
 * `GET /api/imports/alerts-file` expects:
 *
 *   { "exportedAt": "...", "query": "...", "messages": [
 *       { "id": "...", "from": "...", "subject": "...", "date": "...", "body": "..." } ] }
 *
 * Setup (once):
 *   1. https://script.google.com -> New project -> paste this file into Code.gs.
 *   2. Edit CONFIG.QUERY if you follow other job-alert senders (Gmail search syntax).
 *   3. Run `exportAlertsFeed` once from the editor and allow the Gmail + Drive
 *      permissions it asks for (read-only Gmail access, plus Drive access so it
 *      can create and overwrite the single apptracker-alerts.json file).
 *   4. Run `installAlertFeedTrigger` once to refresh the file every 8 hours.
 *   5. Hand the feed to AppTracker.AI in one of two ways (README covers both):
 *        a) No Drive for desktop: Deploy -> New deployment -> Web app ->
 *           Execute as "Me" and Who has access "Anyone", then copy the /exec
 *           URL into `.env` as JOBTRACKER_ALERTS_URL. With access "Anyone" the
 *           URL itself is the password: keep it private, or set CONFIG.TOKEN
 *           below and the same value as JOBTRACKER_ALERTS_TOKEN in `.env`, and
 *           then only requests carrying ?token=... get the feed.
 *        b) Drive for desktop: let the synced apptracker-alerts.json land on the
 *           PC and put its local path into `.env` as JOBTRACKER_ALERTS_FILE.
 *      Restart the AppTracker.AI server. The page pulls the feed on load and on
 *      demand; the URL wins when both are set.
 *
 * The feed is capped (MAX_MESSAGES, MAX_BODY_CHARS) so it stays far below the
 * 8 MB the server will read. Message ids let the browser skip a message it has
 * already imported, so keeping the last few days in the file is safe.
 */

var CONFIG = {
  // Same senders as the server's DEFAULT_GMAIL_QUERY; edit freely.
  QUERY: '(from:linkedin OR from:ziprecruiter OR from:migratemate OR from:realanalystjobs OR from:handshake OR from:jobright.ai) newer_than:7d',
  MAX_THREADS: 60,
  MAX_MESSAGES: 40,
  MAX_BODY_CHARS: 60000,
  FILE_NAME: 'apptracker-alerts.json',
  // everyHours() only accepts 1, 2, 4, 8, 12 or 24; 8 keeps the file current.
  TRIGGER_HOURS: 8,
  // Empty: the /exec web app answers anyone who has the URL. Set a long random
  // string here AND as JOBTRACKER_ALERTS_TOKEN in .env to require ?token=...
  TOKEN: '',
};

/**
 * Read the matching Gmail messages and overwrite the Drive feed file.
 * Run once by hand to grant permission; the trigger calls it afterwards.
 * @returns {{ file: string, messages: number, bytes: number, exportedAt: string }}
 */
function exportAlertsFeed() {
  var messages = [];
  var seen = {};
  var threads = GmailApp.search(CONFIG.QUERY, 0, CONFIG.MAX_THREADS);

  for (var t = 0; t < threads.length && messages.length < CONFIG.MAX_MESSAGES; t++) {
    var threadMessages = threads[t].getMessages();
    for (var m = 0; m < threadMessages.length && messages.length < CONFIG.MAX_MESSAGES; m++) {
      var message = threadMessages[m];
      var id = message.getId();
      if (seen[id] === true) continue;
      seen[id] = true;
      messages.push({
        id: id,
        from: message.getFrom(),
        subject: message.getSubject(),
        date: message.getDate().toISOString(),
        body: truncateText(message.getPlainBody(), CONFIG.MAX_BODY_CHARS),
      });
    }
  }

  messages.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  var exportedAt = new Date().toISOString();
  var text = JSON.stringify({ exportedAt: exportedAt, query: CONFIG.QUERY, messages: messages });
  writeFeedFile(text);
  var summary = { file: CONFIG.FILE_NAME, messages: messages.length, bytes: text.length, exportedAt: exportedAt };
  Logger.log(JSON.stringify(summary));
  return summary;
}

/**
 * Create or overwrite `apptracker-alerts.json` in My Drive. Only this file is
 * ever touched: an existing file with the same name is updated in place, so
 * Drive for desktop keeps the same local copy.
 * @param {string} text
 * @returns {void}
 */
function writeFeedFile(text) {
  var existing = DriveApp.getFilesByName(CONFIG.FILE_NAME);
  var file = existing.hasNext() ? existing.next() : null;
  if (file === null) {
    DriveApp.createFile(CONFIG.FILE_NAME, text, MimeType.PLAIN_TEXT);
    return;
  }
  file.setContent(text);
}

/**
 * Web-app entry point: `GET /exec` returns the feed `exportAlertsFeed` last
 * wrote, as JSON, so the AppTracker.AI server can pull it with
 * JOBTRACKER_ALERTS_URL and no Drive for desktop. Read-only: it serves a Drive
 * file and never touches Gmail itself. When CONFIG.TOKEN is set, a request
 * without the matching `?token=` gets `{ "error": "forbidden" }` instead.
 * @param {{ parameter?: Record<string, string> }} event
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doGet(event) {
  var token = String(CONFIG.TOKEN || '');
  var given = event && event.parameter && event.parameter.token ? String(event.parameter.token) : '';
  if (token !== '' && given !== token) {
    return ContentService
      .createTextOutput(JSON.stringify({ error: 'forbidden' }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  var files = DriveApp.getFilesByName(CONFIG.FILE_NAME);
  var content = files.hasNext()
    ? files.next().getBlob().getDataAsString()
    : JSON.stringify({ exportedAt: '', query: CONFIG.QUERY, messages: [] });
  return ContentService.createTextOutput(content).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Guard against a giant digest blowing past the server's 8 MB read cap.
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
function truncateText(text, limit) {
  var value = text === null || text === undefined ? '' : String(text);
  if (value.length <= limit) return value;
  return value.slice(0, limit) + '\n[truncated by AppTracker feed bridge]';
}

/**
 * Refresh the feed every CONFIG.TRIGGER_HOURS hours. Safe to run again: any
 * earlier trigger for exportAlertsFeed is removed first.
 * @returns {number} the number of triggers now installed (1)
 */
function installAlertFeedTrigger() {
  removeAlertFeedTrigger();
  ScriptApp.newTrigger('exportAlertsFeed').timeBased().everyHours(CONFIG.TRIGGER_HOURS).create();
  return countAlertFeedTriggers();
}

/**
 * Remove every trigger that calls exportAlertsFeed.
 * @returns {number} the number of triggers removed
 */
function removeAlertFeedTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'exportAlertsFeed') {
      ScriptApp.deleteTrigger(triggers[i]);
      removed += 1;
    }
  }
  return removed;
}

/** @returns {number} how many exportAlertsFeed triggers are installed */
function countAlertFeedTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  var count = 0;
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'exportAlertsFeed') count += 1;
  }
  return count;
}

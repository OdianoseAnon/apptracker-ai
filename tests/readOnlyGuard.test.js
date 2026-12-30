import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBraveSnapshot } from '../src/import/braveSnapshot.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const GUARDED_SOURCE = path.join(REPO_ROOT, 'src', 'import', 'braveBookmarks.js');
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.sample.json');
const FOLDER = 'Bookmarks bar/jobs';

const FORBIDDEN = [
  'writeFile',
  'appendFile',
  'rename',
  'unlink',
  'rm(',
  'rmdir',
  'createWriteStream',
  'copyFile',
  'truncate',
  'openSync',
  'fs/promises',
];

/** Every file the Node process loads. None of them may write or open a database. */
const SERVER_FILES = [
  'src/main.js',
  'src/server.js',
  'src/config.js',
  'src/http/router.js',
  'src/http/routes/health.js',
  'src/http/routes/imports.js',
  'src/import/braveBookmarks.js',
  'src/import/braveSnapshot.js',
  'src/import/alertFeedFile.js',
  'src/import/gmailImap.js',
  'src/import/jobPageIngest.js',
  'src/import/htmlToMarkdown.js',
  'src/import/markdownCache.js',
  'src/import/pdfText.js',
  'src/domain/alertParser.js',
  'src/domain/academicExtract.js',
  'src/domain/academicFields.js',
  'src/domain/boardLabels.js',
  'src/domain/boards.js',
  'src/domain/columnFilters.js',
  'src/domain/dates.js',
  'src/domain/emailMessage.js',
  'src/domain/errors.js',
  'src/domain/stages.js',
  'src/domain/url.js',
  'src/domain/salary.js',
  'src/domain/usLocations.js',
];

const SERVER_FORBIDDEN = [
  'writeFileSync',
  'appendFileSync',
  'createWriteStream',
  'mkdirSync',
  'rmSync',
  'unlinkSync',
  'node:sqlite',
  'DatabaseSync',
  'openDb',
];

test('braveBookmarks.js contains no write API', () => {
  const source = fs.readFileSync(GUARDED_SOURCE, 'utf8');
  for (const token of FORBIDDEN) {
    assert.equal(source.includes(token), false, `braveBookmarks.js must not contain "${token}"`);
  }
});

test('braveBookmarks.js reads with readFileSync and statSync only', () => {
  const source = fs.readFileSync(GUARDED_SOURCE, 'utf8');
  assert.equal(source.includes('readFileSync'), true, 'readFileSync must be present');
  assert.equal(source.includes('statSync'), true, 'statSync must be present');
});

test('the server is stateless: no file writes and no database anywhere in src/', () => {
  for (const relative of SERVER_FILES) {
    const source = fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');
    for (const token of SERVER_FORBIDDEN) {
      assert.equal(source.includes(token), false, `${relative} must not contain "${token}"`);
    }
  }
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src', 'db')), false, 'src/db is gone');
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'src', 'repositories')), false, 'src/repositories is gone');
});

test('the alert-feed reader only reads: no write, rename or delete API in alertFeedFile.js', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'src', 'import', 'alertFeedFile.js'), 'utf8');
  for (const token of [...FORBIDDEN, ...SERVER_FORBIDDEN]) {
    assert.equal(source.includes(token), false, `alertFeedFile.js must not contain "${token}"`);
  }
  assert.equal(source.includes('readFileSync'), true, 'readFileSync must be present');
  assert.equal(source.includes('statSync'), true, 'statSync must be present');
});

test('the Gmail reader only ever sends read-only IMAP commands', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'src', 'import', 'gmailImap.js'), 'utf8');
  const calls = [...source.matchAll(/session\.command\(\s*(?:'([^']*)'|`([^`]*)`)/g)]
    .map((match) => match[1] ?? match[2] ?? '');
  assert.ok(calls.length >= 5, 'the reader sends the five commands the flow needs');
  for (const call of calls) {
    assert.match(
      call,
      /^(?:LOGIN|EXAMINE|UID SEARCH|UID FETCH|LOGOUT)\b/,
      `unexpected IMAP command: ${call}`,
    );
  }
  assert.equal(calls.some((call) => call.startsWith('EXAMINE')), true, 'the mailbox is opened read-only');
  assert.equal(calls.some((call) => call.includes('BODY.PEEK[]')), true, 'bodies are peeked, never marked as seen');
});

test('the Apps Script bridge only reads Gmail: no label, mark-read, trash or send call', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'apps-script', 'Code.gs'), 'utf8');
  const gmailCalls = [...source.matchAll(/\.(\w+)\(/g)].map((match) => match[1]);
  const forbidden = [
    'markRead', 'markUnread', 'moveToTrash', 'moveToArchive', 'moveToInbox', 'setLabel', 'addLabel',
    'removeLabel', 'deleteLabel', 'createLabel', 'star', 'unstar', 'sendEmail', 'reply', 'forward',
    'createDraft', 'deleteMessage', 'deleteThread', 'refresh',
  ];
  for (const name of forbidden) {
    assert.equal(gmailCalls.includes(name), false, `Code.gs must not call ${name}()`);
  }
  assert.equal(source.includes('GmailApp.search('), true, 'messages are found with the read-only search call');
  for (const getter of ['getId', 'getFrom', 'getSubject', 'getDate', 'getPlainBody']) {
    assert.equal(gmailCalls.includes(getter), true, `Code.gs reads ${getter}()`);
  }
  assert.equal(source.includes('installAlertFeedTrigger'), true, 'the trigger installer ships with the bridge');
  assert.equal(source.includes('function doGet('), true, 'the web app entry point ships with the bridge');
  assert.equal(gmailCalls.includes('createTextOutput'), true, 'doGet answers with ContentService, never with mail');
  assert.equal(source.includes('DriveApp.getFilesByName('), true, 'doGet serves the file exportAlertsFeed wrote');
});

test('the page-ingest stub reads a page into memory only: no file API, no scraper dependency', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'src', 'import', 'jobPageIngest.js'), 'utf8');
  for (const token of [...FORBIDDEN, ...SERVER_FORBIDDEN, 'node:fs', "from 'fs'", 'puppeteer', 'playwright', 'selenium']) {
    assert.equal(source.includes(token), false, `jobPageIngest.js must not contain "${token}"`);
  }
  assert.equal(source.includes('html = \'\''), true, 'the fetched markup is dropped inside the same function');
  assert.equal(/responsibilities/i.test(source.slice(source.indexOf('export async function ingestJobPage'))), false,
    'no responsibilities field is carried out of a page');
});

test('the alert-feed URL reader only fetches: one GET, no credentials and no token in the snapshot', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'src', 'import', 'alertFeedFile.js'), 'utf8');
  const fetchCalls = [...source.matchAll(/fetch\(/g)];
  assert.equal(fetchCalls.length, 1, 'the web app feed is read with a single fetch call');
  assert.equal(source.includes("method: 'GET'"), true, 'the feed fetch is a plain GET');
  assert.equal(source.includes('Authorization'), false, 'the feed fetch sends no credentials');
  assert.equal(source.includes('urlHost: host'), true, 'the snapshot names the host, not the deployment URL');
});

test('no browser file and no served module ever mentions the Gmail credentials', () => {
  for (const relative of [
    'public/app.js', 'public/storage.js', 'public/index.html', 'public/styles.css', 'public/favicon.svg',
    'src/domain/alertParser.js', 'src/domain/emailMessage.js',
    'src/domain/academicFields.js', 'src/domain/pdfReport.js',
  ]) {
    const source = fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');
    for (const token of ['GMAIL_USER', 'GMAIL_APP_PASSWORD', '.env']) {
      assert.equal(source.includes(token), false, `${relative} must not mention ${token}`);
    }
  }
});

test('a snapshot leaves the bookmarks file byte-identical and creates no neighbours', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-ro-'));
  const profileDir = path.join(dir, 'profile');
  fs.mkdirSync(profileDir);
  const bookmarksCopy = path.join(profileDir, 'Bookmarks');
  fs.copyFileSync(FIXTURE_PATH, bookmarksCopy);

  const before = fs.readFileSync(bookmarksCopy);
  const beforeHash = crypto.createHash('sha256').update(before).digest('hex');
  const beforeStat = fs.statSync(bookmarksCopy);
  const beforeEntries = fs.readdirSync(profileDir);

  try {
    assert.equal(fs.readFileSync(bookmarksCopy, 'utf8').includes('"name": "boards"'), true,
      'the fixture must carry a sibling boards folder for this guard to mean anything');

    const snapshot = readBraveSnapshot({ bookmarksPath: bookmarksCopy, folderPath: FOLDER });
    assert.equal(snapshot.items.length, 7, 'every url bookmark in the folder is reported');
    assert.equal(snapshot.items.filter((item) => item.url === null).length, 2, 'unusable URLs are kept as url: null');
    assert.equal(snapshot.boards.length, 3, 'the boards folder is read in the same pass');

    const after = fs.readFileSync(bookmarksCopy);
    const afterHash = crypto.createHash('sha256').update(after).digest('hex');
    const afterStat = fs.statSync(bookmarksCopy);

    assert.equal(afterHash, beforeHash, 'the bookmarks file must not change');
    assert.equal(after.length, before.length);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs, 'the bookmarks mtime must not change');
    assert.equal(afterStat.size, beforeStat.size);
    assert.deepEqual(fs.readdirSync(profileDir), beforeEntries);
    assert.deepEqual(fs.readdirSync(dir), ['profile'], 'nothing is created next to the profile folder');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

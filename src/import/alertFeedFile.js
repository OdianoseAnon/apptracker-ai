/**
 * Read the job-alert feed written by the Google Apps Script bridge
 * (`apptracker-alerts.json`) from one of two places. Both are read-only:
 *
 * - a local file (`JOBTRACKER_ALERTS_FILE`), inspected with `statSync` and read
 *   with `readFileSync` - how a Google Drive for desktop sync is picked up with
 *   no network call at all;
 * - the Apps Script web app URL (`JOBTRACKER_ALERTS_URL`), fetched with a single
 *   plain GET (`doGet` in the bridge) - no Drive for desktop needed.
 *
 * Either way the feed text is handed to the browser untouched so
 * `importAlertFeedJson` is the one place that parses it. Nothing is stored,
 * rewritten or removed here. The deployment URL can carry an id and an optional
 * token, so it is never echoed in a message or a snapshot: snapshots name the
 * host only.
 *
 * The feed shape is `{ exportedAt, messages: [{ id, from, subject, date, body }] }`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ImportError } from '../domain/errors.js';
import { nowIso } from '../domain/dates.js';

/** The file name the Apps Script bridge writes to Google Drive. */
export const ALERTS_FEED_FILE_NAME = 'apptracker-alerts.json';

/** Refuse absurdly large files instead of reading them into memory. */
export const MAX_FEED_BYTES = 8 * 1024 * 1024;

/** How long one web-app fetch may take; Apps Script can be slow to warm up. */
export const FEED_URL_TIMEOUT_MS = 20000;

/**
 * @param {unknown} feedPath
 * @returns {boolean} true when a feed path is configured
 */
export function isAlertsFeedConfigured(feedPath) {
  return typeof feedPath === 'string' && feedPath.trim() !== '';
}

/**
 * @param {unknown} feedUrl
 * @returns {boolean} true when a feed URL is configured
 */
export function isAlertsFeedUrlConfigured(feedUrl) {
  return typeof feedUrl === 'string' && feedUrl.trim() !== '';
}

/**
 * @param {string} where the file path or feed host the message names
 * @returns {ImportError}
 */
function tooLarge(where) {
  return new ImportError(
    'ALERTS_FEED_INVALID',
    `The alerts feed at ${where} is larger than ${Math.round(MAX_FEED_BYTES / (1024 * 1024))} MB. Trim the query in the Apps Script and run it again.`,
  );
}

/**
 * Validate the feed text and pull out the two fields a snapshot carries. Shared
 * by the file reader and the web-app reader so both accept the same shapes and
 * fail with the same words.
 * @param {string} text the feed JSON, byte-order mark already stripped
 * @param {string} where "at <path>" or "from <host>", used in messages
 * @returns {{ exportedAt: string, messageCount: number }}
 * @throws {ImportError} ALERTS_FEED_INVALID
 */
function inspectFeedText(text, where) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      `The alerts feed ${where} is not valid JSON. Run the Apps Script once so it writes a fresh feed.`,
    );
  }
  const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  if (isObject && !Array.isArray(parsed.messages) && typeof parsed.error === 'string' && parsed.error !== '') {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      `The alerts feed ${where} refused the request (${parsed.error}). Set the same value in the Apps Script CONFIG.TOKEN and in JOBTRACKER_ALERTS_TOKEN, or clear both.`,
    );
  }
  if (!isObject || !Array.isArray(parsed.messages)) {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      `The alerts feed ${where} has no "messages" list, so it is not an AppTracker alerts feed.`,
    );
  }
  return {
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
    messageCount: parsed.messages.length,
  };
}

/**
 * @param {unknown} err
 * @param {string} filePath
 * @returns {ImportError}
 */
function toImportError(err, filePath) {
  const code = err && typeof err === 'object' ? err.code : null;
  if (code === 'ENOENT') {
    return new ImportError(
      'ALERTS_FEED_NOT_FOUND',
      `The alerts feed was not found at ${filePath}. Run the Apps Script once so it writes ${ALERTS_FEED_FILE_NAME}, or set JOBTRACKER_ALERTS_FILE.`,
    );
  }
  const detail = code || (err instanceof Error ? err.message : 'unknown error');
  return new ImportError(
    'ALERTS_FEED_INVALID',
    `The alerts feed could not be read (${detail}). Check JOBTRACKER_ALERTS_FILE and that the file is not locked by a sync client.`,
  );
}

/**
 * Read the alert feed into the snapshot the browser merges. The raw feed text
 * travels as `feed`; the browser parses it with the same pure module the tests
 * use, so no rule is duplicated on the server.
 * @param {{ feedPath?: string | null, now?: string }} [options]
 * @returns {{
 *   source: 'alerts_file', fileName: string, readAt: string, exportedAt: string,
 *   messageCount: number, sizeBytes: number, feed: string,
 * }}
 * @throws {ImportError} ALERTS_FEED_NOT_FOUND | ALERTS_FEED_INVALID
 */
export function readAlertFeedSnapshot(options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {};
  const filePath = typeof settings.feedPath === 'string' ? settings.feedPath.trim() : '';
  if (filePath === '') {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      'No alerts feed is configured. Set JOBTRACKER_ALERTS_FILE in .env and restart the server.',
    );
  }
  const readAt = typeof settings.now === 'string' && settings.now !== '' ? settings.now : nowIso();

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    throw toImportError(err, filePath);
  }
  if (!stat.isFile()) {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      `The alerts feed path ${filePath} is not a file. Point JOBTRACKER_ALERTS_FILE at ${ALERTS_FEED_FILE_NAME}.`,
    );
  }
  if (stat.size > MAX_FEED_BYTES) {
    throw tooLarge(filePath);
  }

  let text;
  try {
    // A UTF-8 byte-order mark (some editors and sync tools add one) would make
    // JSON.parse fail; strip it here so the browser sees clean JSON.
    text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    throw toImportError(err, filePath);
  }

  const { exportedAt, messageCount } = inspectFeedText(text, `at ${filePath}`);
  return {
    source: 'alerts_file',
    fileName: path.basename(filePath),
    readAt,
    exportedAt,
    messageCount,
    sizeBytes: stat.size,
    feed: text,
  };
}

/** How much of an HTML answer is inspected to name the cause (Google's pages are 5–50 KB). */
const HTML_SNIFF_CHARS = 32 * 1024;

/**
 * @param {Response} response
 * @returns {Promise<string>} the lower-cased start of an HTML answer, or '' when it cannot be read
 */
async function htmlSnippet(response) {
  try {
    return (await response.text()).slice(0, HTML_SNIFF_CHARS).toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Turn an HTML answer from the web app into a message that names the cause.
 * Google answers a stale deployment ("Script function not found: doGet") and a
 * private one (a sign-in page) both with HTTP 200 and a page, so the body is
 * the only clue. The deployment id and token never appear here.
 * @param {string} html lower-cased page snippet
 * @param {string} host
 * @returns {string}
 */
function htmlFeedMessage(html, host) {
  if (html.includes('script function not found') || html.includes('function not found: doget')) {
    return `The alerts feed at ${host} answered "Script function not found: doGet", so the web app is deployed from an older Code.gs. In the Apps Script editor paste docs/apps-script/Code.gs, then Deploy > Manage deployments > Edit > Version: New version > Deploy.`;
  }
  if (html.includes('accounts.google.com') || html.includes('choose an account') || html.includes('sign in')) {
    return `The alerts feed at ${host} answered with a Google sign-in page instead of JSON. In Apps Script open Deploy > Manage deployments, set "Who has access" to "Anyone" (keep the address private, or set CONFIG.TOKEN and JOBTRACKER_ALERTS_TOKEN), then redeploy.`;
  }
  return `The alerts feed at ${host} answered with a web page instead of JSON. In Apps Script open Deploy > Manage deployments, check that "Who has access" is "Anyone" and that "Version" is a new version of Code.gs (one with doGet), then redeploy.`;
}

/**
 * Fetch the feed from the Apps Script web app's `doGet` with a single plain GET
 * (no credentials, nothing posted, redirects followed the way Google's
 * `script.googleusercontent.com` hand-off needs) and return the same snapshot
 * shape the file reader builds. The deployment URL can carry a secret id and
 * token, so anything that leaves this function names the host only.
 * @param {{ feedUrl?: string | null, token?: string | null, now?: string, timeoutMs?: number }} [options]
 * @returns {Promise<{
 *   source: 'alerts_url', urlHost: string, readAt: string, exportedAt: string,
 *   messageCount: number, sizeBytes: number, feed: string,
 * }>}
 * @throws {ImportError} ALERTS_FEED_URL_FAILED | ALERTS_FEED_INVALID
 */
export async function readAlertFeedUrlSnapshot(options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {};
  const rawUrl = typeof settings.feedUrl === 'string' ? settings.feedUrl.trim() : '';
  if (rawUrl === '') {
    throw new ImportError(
      'ALERTS_FEED_INVALID',
      'No alerts feed is configured. Set JOBTRACKER_ALERTS_URL or JOBTRACKER_ALERTS_FILE in .env and restart the server.',
    );
  }
  const readAt = typeof settings.now === 'string' && settings.now !== '' ? settings.now : nowIso();
  const token = typeof settings.token === 'string' ? settings.token.trim() : '';
  const timeoutMs = Number.isFinite(settings.timeoutMs) && settings.timeoutMs > 0
    ? settings.timeoutMs
    : FEED_URL_TIMEOUT_MS;

  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new ImportError(
      'ALERTS_FEED_URL_FAILED',
      'JOBTRACKER_ALERTS_URL is not a valid URL. Paste the https://script.google.com/macros/s/.../exec address of the Apps Script web app.',
    );
  }
  if (token !== '') target.searchParams.set('token', token);
  const host = target.host === '' ? 'the Apps Script web app' : target.host;

  let response;
  try {
    response = await fetch(target, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    let reason = 'unknown error';
    if (timedOut) reason = `no answer within ${Math.round(timeoutMs / 1000)} s`;
    else if (err instanceof Error) reason = err.cause instanceof Error ? err.cause.message : err.message;
    throw new ImportError(
      'ALERTS_FEED_URL_FAILED',
      `The alerts feed at ${host} could not be reached (${reason}). Check JOBTRACKER_ALERTS_URL and that this PC is online.`,
    );
  }

  if (!response.ok) {
    throw new ImportError(
      'ALERTS_FEED_URL_FAILED',
      `The alerts feed at ${host} answered HTTP ${response.status}. Open the JOBTRACKER_ALERTS_URL address in a browser and redeploy the web app if Google shows an error page.`,
    );
  }

  const contentType = String(response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new ImportError('ALERTS_FEED_URL_FAILED', htmlFeedMessage(await htmlSnippet(response), host));
  }
  const declaredLength = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FEED_BYTES) {
    throw tooLarge(host);
  }

  let text;
  try {
    text = await response.text();
  } catch {
    throw new ImportError(
      'ALERTS_FEED_URL_FAILED',
      `The alerts feed at ${host} stopped answering while it was being read. Try again in a moment.`,
    );
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) {
    throw tooLarge(host);
  }

  // A byte-order mark would make JSON.parse fail; strip it so the browser sees clean JSON.
  const clean = text.replace(/^\uFEFF/, '');
  const { exportedAt, messageCount } = inspectFeedText(clean, `from ${host}`);
  return {
    source: 'alerts_url',
    urlHost: host,
    readAt,
    exportedAt,
    messageCount,
    sizeBytes: Buffer.byteLength(clean, 'utf8'),
    feed: clean,
  };
}

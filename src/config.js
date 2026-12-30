/**
 * Configuration comes from environment variables, plus an optional `.env` file
 * in the repository root that fills in variables the environment does not set.
 * Every variable is optional and everything is read once at startup.
 *
 * `GMAIL_USER` and `GMAIL_APP_PASSWORD` are the only variables that are not
 * `JOBTRACKER_*`: they unlock the opt-in `GET /api/imports/gmail` reader. The
 * `.env` file is git-ignored, nothing writes to it, and no value from it is
 * ever sent to the browser or logged.
 *
 * The alerts feed has two sources, both optional; when both are set the URL
 * wins because it always reads the bridge's latest export:
 *
 * - `JOBTRACKER_ALERTS_URL`: the `https://script.google.com/macros/s/.../exec`
 *   address of the Apps Script web app (`doGet` in `docs/apps-script/Code.gs`).
 *   `JOBTRACKER_ALERTS_TOKEN`, when set, is sent along as `?token=` and must
 *   match `CONFIG.TOKEN` in the script.
 * - `JOBTRACKER_ALERTS_FILE`: a local path to an `apptracker-alerts.json` feed
 *   written by the same bridge and synced by Drive for desktop; `%VAR%` and a
 *   leading `~` in it are expanded.
 *
 * Leave both unset and `GET /api/imports/alerts-file` answers 501.
 *
 * `JOBTRACKER_EXTRACT_API_URL` (and the optional `JOBTRACKER_EXTRACT_API_KEY`)
 * switch the extraction pipeline's pass-3 retrieval from its bundled TF-IDF
 * score to an external scoring endpoint. Both are unset by default, so nothing
 * leaves the machine unless the user configures an endpoint; a call that fails
 * falls back to the local score.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultBookmarksPath } from './import/braveBookmarks.js';
import { DEFAULT_GMAIL_QUERY } from './import/gmailImap.js';

export { DEFAULT_GMAIL_QUERY };

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4317;
const DEFAULT_FOLDER = 'Bookmarks bar/jobs';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const LOOPBACK_IPV4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** The only keys a `.env` file may set; anything else in the file is ignored. */
const ENV_FILE_KEYS = new Set([
  'JOBTRACKER_HOST', 'JOBTRACKER_PORT', 'JOBTRACKER_BOOKMARKS_PATH', 'JOBTRACKER_BOOKMARKS_FOLDER',
  'JOBTRACKER_GMAIL_QUERY', 'GMAIL_USER', 'GMAIL_APP_PASSWORD',
  'JOBTRACKER_ALERTS_FILE', 'JOBTRACKER_ALERTS_URL', 'JOBTRACKER_ALERTS_TOKEN',
  'JOBTRACKER_EXTRACT_API_URL', 'JOBTRACKER_EXTRACT_API_KEY',
]);

/**
 * @param {unknown} text the contents of a `.env` file
 * @returns {Record<string, string>} the `KEY=value` pairs it holds
 */
export function parseEnvFile(text) {
  const values = {};
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length).trim();
    const equals = line.indexOf('=');
    if (equals <= 0) continue;
    const key = line.slice(0, equals).trim();
    if (!ENV_FILE_KEYS.has(key)) continue;
    let value = line.slice(equals + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    } else {
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    values[key] = value;
  }
  return values;
}

/**
 * @param {string} file path to the optional `.env` file
 * @returns {Record<string, string>} what it holds, or {} when there is no file
 */
function readEnvFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  return parseEnvFile(text);
}

/**
 * @param {NodeJS.ProcessEnv} env real environment variables, which win over `.env`
 * @param {string | null} envFile the optional file, or null to ignore it
 * @returns {Record<string, string>} the merged values
 */
function mergedEnv(env, envFile) {
  const merged = typeof envFile === 'string' && envFile !== '' ? readEnvFile(envFile) : {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (value === undefined || value === null) continue;
    if (String(value).trim() === '') continue;
    merged[key] = String(value);
  }
  return merged;
}

/**
 * Expand `%VAR%` (Windows style) and a leading `~` in a configured path, using
 * the merged `.env`/environment values first and the real environment second.
 * @param {string} raw the configured path
 * @param {Record<string, string>} values the merged values
 * @returns {string}
 */
function expandPath(raw, values) {
  const lookup = (name) => {
    const fromValues = values[name];
    if (typeof fromValues === 'string' && fromValues.trim() !== '') return fromValues.trim();
    const fromEnv = process.env[name];
    return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : '';
  };
  const expanded = raw.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (match, name) => {
    const value = lookup(name);
    return value === '' ? match : value;
  });
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    const home = lookup('USERPROFILE') || lookup('HOME');
    if (home !== '') return path.join(home, expanded.slice(1).replace(/^[\\/]/, ''));
  }
  return expanded;
}

/**
 * @param {string} raw
 * @returns {number}
 */
function parsePort(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_PORT;
  const text = String(raw).trim();
  if (!/^\d{1,5}$/.test(text)) {
    throw new Error(`JOBTRACKER_PORT must be an integer between 0 and 65535, got "${text}"`);
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`JOBTRACKER_PORT must be an integer between 0 and 65535, got "${text}"`);
  }
  return port;
}

/**
 * @param {unknown} raw the configured URL
 * @param {string} [name] the env var it came from, for the error message
 * @returns {string | null} the URL, or null when it is unset or blank
 * @throws {Error} when it is set but not an http(s) URL
 */
function parseFeedUrl(raw, name = 'JOBTRACKER_ALERTS_URL') {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    parsed = null;
  }
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.host === '') {
    // Never echo a query string: it could be a token.
    throw new Error(
      `${name} must be the http(s):// address of the Apps Script web app, e.g. https://script.google.com/macros/s/.../exec, got "${text.split('?')[0]}"`,
    );
  }
  return parsed.toString();
}

/**
 * @param {NodeJS.ProcessEnv} env real environment variables
 * @param {{ envFile?: string | null }} [options] `envFile` overrides the `.env` path; null skips it
 * @returns {{
 *   host: string, port: number, bookmarksPath: string | null, folderPath: string,
 *   alertsFeedPath: string | null, alertsFeedUrl: string | null, alertsFeedToken: string | null,
 *   extract: { apiUrl: string | null, apiKey: string },
 *   gmail: { user: string, appPassword: string, query: string },
 * }}
 */
export function loadConfig(env = process.env, options = {}) {
  const envFile = Object.hasOwn(options ?? {}, 'envFile') ? options.envFile : path.join(REPO_ROOT, '.env');
  const values = mergedEnv(env, envFile);

  const host = String(values.JOBTRACKER_HOST ?? DEFAULT_HOST).trim() || DEFAULT_HOST;
  if (!LOOPBACK_HOSTS.has(host) && !LOOPBACK_IPV4.test(host)) {
    throw new Error(
      `JOBTRACKER_HOST must be a loopback address (127.0.0.1, localhost or ::1), got "${host}"`,
    );
  }

  const bookmarksPath = values.JOBTRACKER_BOOKMARKS_PATH && values.JOBTRACKER_BOOKMARKS_PATH.trim() !== ''
    ? values.JOBTRACKER_BOOKMARKS_PATH.trim()
    : defaultBookmarksPath(values);

  const folderPath = values.JOBTRACKER_BOOKMARKS_FOLDER && values.JOBTRACKER_BOOKMARKS_FOLDER.trim() !== ''
    ? values.JOBTRACKER_BOOKMARKS_FOLDER.trim()
    : DEFAULT_FOLDER;

  const gmailUser = String(values.GMAIL_USER ?? '').trim();
  const gmailPassword = String(values.GMAIL_APP_PASSWORD ?? '').replace(/\s+/g, '');
  const gmailQuery = String(values.JOBTRACKER_GMAIL_QUERY ?? '').trim() || DEFAULT_GMAIL_QUERY;

  const rawAlertsFile = String(values.JOBTRACKER_ALERTS_FILE ?? '').trim();
  const alertsFeedPath = rawAlertsFile === '' ? null : expandPath(rawAlertsFile, values);
  const alertsFeedUrl = parseFeedUrl(values.JOBTRACKER_ALERTS_URL);
  const rawAlertsToken = String(values.JOBTRACKER_ALERTS_TOKEN ?? '').trim();
  const alertsFeedToken = rawAlertsToken === '' ? null : rawAlertsToken;

  // The optional pass-3 retrieval endpoint: off unless a URL is set, so the
  // extractor uses its bundled TF-IDF score by default.
  const extractApiUrl = parseFeedUrl(values.JOBTRACKER_EXTRACT_API_URL, 'JOBTRACKER_EXTRACT_API_URL');
  const extractApiKey = String(values.JOBTRACKER_EXTRACT_API_KEY ?? '').trim();

  return Object.freeze({
    host,
    port: parsePort(values.JOBTRACKER_PORT),
    bookmarksPath,
    folderPath,
    alertsFeedPath,
    alertsFeedUrl,
    alertsFeedToken,
    extract: Object.freeze({ apiUrl: extractApiUrl, apiKey: extractApiKey }),
    gmail: Object.freeze({ user: gmailUser, appPassword: gmailPassword, query: gmailQuery }),
  });
}


/**
 * Board attribution: which job board a saved job came from.
 *
 * Everything in this module is pure - no fs, no db, no clock - so the same
 * bookmarks file always produces the same boards on every machine.
 */

import { normalizeJobUrl } from './url.js';

/** Name of the folder that sits next to the jobs folder in Brave's bookmarks. */
export const BOARD_FOLDER_NAME = 'boards';

/** Longest board label stored or matched by the Board filter. */
export const MAX_BOARD_LABEL = 80;

/**
 * The fixed board presets offered by the Job Board select, in order. `key` is
 * what the job form sends; `label` is what is stored in `sourceBoard`. Every
 * pair is equal today, so the pair only matters if a label is re-worded later.
 */
export const PRESET_BOARDS = Object.freeze([
  Object.freeze({ key: 'realanalystjobs', label: 'realanalystjobs' }),
  Object.freeze({ key: 'migratemate', label: 'migratemate' }),
  Object.freeze({ key: 'linkedin', label: 'linkedin' }),
  Object.freeze({ key: 'ziprecruiter', label: 'ziprecruiter' }),
  Object.freeze({ key: 'handshake', label: 'handshake' }),
  Object.freeze({ key: 'jobright.ai', label: 'jobright.ai' }),
  Object.freeze({ key: 'other', label: 'other' }),
]);

/** The preset key that reveals the custom board name and link inputs. */
export const CUSTOM_BOARD_KEY = 'other';

/** Longest custom board link accepted or stored. */
export const MAX_BOARD_URL = 2000;

/**
 * @param {unknown} value
 * @returns {boolean} true only for one of the seven preset keys, exact and case-sensitive
 */
export function isPresetBoardKey(value) {
  return typeof value === 'string' && PRESET_BOARDS.some((preset) => preset.key === value);
}

/**
 * @param {unknown} key
 * @returns {string} the label stored for a preset key, or "" for anything else
 */
export function presetBoardLabel(key) {
  const preset = PRESET_BOARDS.find((item) => item.key === key);
  return preset === undefined ? '' : preset.label;
}

/** Second-level labels that belong to a two-part public suffix (x.co.uk). */
const SECOND_LEVEL = new Set([
  'co', 'com', 'ac', 'org', 'net', 'gov', 'edu', 'ne', 'or', 'go', 'gob', 'gouv', 'nic', 'mil', 'sch',
]);

/**
 * Shortest board label that may match a URL by name; one or two letters would
 * match almost any host and turn attribution into guesswork.
 */
const MIN_NAME_KEY = 3;

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0 or 1, case-insensitive and independent of the locale
 */
function compareText(a, b) {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Trim, collapse inner whitespace and cap a board label.
 * @param {unknown} raw
 * @returns {string} the label, or "" when nothing usable is left
 */
export function normalizeBoardLabel(raw) {
  if (typeof raw !== 'string') return '';
  const label = raw.replace(/\s+/g, ' ').trim();
  return label.length > MAX_BOARD_LABEL ? label.slice(0, MAX_BOARD_LABEL).trim() : label;
}

/**
 * The registrable host of a URL: `jobs.contoso.example` -> `contoso.example`,
 * `www.linkedin.com` -> `linkedin.com`, `x.co.uk` -> `x.co.uk`.
 * @param {unknown} url
 * @returns {string} the registrable host, or "" when the value is not a URL
 */
export function registrableHost(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed === '') return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const labels = host.split('.').filter((label) => label !== '');
  if (labels.length <= 2) return labels.join('.');
  const tld = labels[labels.length - 1];
  const second = labels[labels.length - 2];
  if (tld.length === 2 && SECOND_LEVEL.has(second)) return labels.slice(-3).join('.');
  return labels.slice(-2).join('.');
}

/**
 * @param {string} url a normalized URL
 * @returns {string[]} its non-empty path segments
 */
function pathSegmentsOf(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }
  return parsed.pathname.split('/').map((segment) => segment.trim()).filter((segment) => segment !== '');
}

/**
 * @param {string[]} prefix
 * @param {string[]} full
 * @returns {boolean} true when `prefix` is a non-empty segment prefix of `full`
 */
function isPathPrefix(prefix, full) {
  if (prefix.length === 0 || prefix.length > full.length) return false;
  return prefix.every((segment, index) => segment === full[index]);
}

/**
 * @typedef {{ board: string, url: string, folderPath?: string }} BoardEntry
 * @typedef {{ board: string, url: string, folderPath: string, host: string, path: string[], nameKey: string }} IndexedBoard
 * @typedef {{ entries: IndexedBoard[], byUrl: Map<string, string>, byHost: Map<string, IndexedBoard[]>, byLabel: IndexedBoard[] }} BoardIndex
 */

/**
 * Index the board bookmarks read from the `boards` folder. Labels that differ
 * only by case are the same board: the first entry in document order wins, so
 * no result depends on map iteration order.
 * @param {BoardEntry[]} entries
 * @returns {BoardIndex}
 */
export function buildBoardIndex(entries) {
  /** @type {IndexedBoard[]} */
  const indexed = [];
  /** @type {Map<string, string>} */
  const byUrl = new Map();
  /** @type {Map<string, IndexedBoard[]>} */
  const byHost = new Map();
  const seen = new Set();

  for (const raw of Array.isArray(entries) ? entries : []) {
    if (raw === null || typeof raw !== 'object') continue;
    const board = normalizeBoardLabel(raw.board);
    const url = normalizeJobUrl(raw.url);
    if (board === '' || url === null) continue;

    const key = board.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const entry = {
      board,
      url,
      folderPath: typeof raw.folderPath === 'string' ? raw.folderPath : '',
      host: registrableHost(url),
      path: pathSegmentsOf(url),
      nameKey: key.replace(/\s+/g, ''),
    };
    indexed.push(entry);
    if (!byUrl.has(url)) byUrl.set(url, board);
    const bucket = byHost.get(entry.host);
    if (bucket === undefined) byHost.set(entry.host, [entry]);
    else bucket.push(entry);
  }

  const byLabel = [...indexed].sort((a, b) => {
    if (a.nameKey.length !== b.nameKey.length) return b.nameKey.length - a.nameKey.length;
    return compareText(a.board, b.board);
  });

  return { entries: indexed, byUrl, byHost, byLabel };
}

/**
 * Attribute one job URL to a board. Exact URL first, then the registrable host,
 * then the board name inside the host or path; "" when nothing matches.
 * @param {unknown} jobUrl
 * @param {BoardIndex | null | undefined} index
 * @returns {string} the board label, or "" when the job is unattributed
 */
export function attributeBoard(jobUrl, index) {
  const url = normalizeJobUrl(jobUrl);
  if (url === null || index === null || index === undefined || typeof index !== 'object') return '';

  const exact = index.byUrl instanceof Map ? index.byUrl.get(url) : undefined;
  if (typeof exact === 'string' && exact !== '') return exact;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  const jobPath = pathSegmentsOf(url);

  const host = registrableHost(url);
  const candidates = index.byHost instanceof Map ? index.byHost.get(host) : undefined;
  if (Array.isArray(candidates) && candidates.length > 0) return rankHostCandidates(candidates, jobPath).board;

  const haystack = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  const labelled = Array.isArray(index.byLabel) ? index.byLabel : [];
  for (const entry of labelled) {
    if (entry.nameKey.length < MIN_NAME_KEY) continue;
    if (haystack.includes(entry.nameKey)) return entry.board;
  }
  return '';
}

/**
 * Pick one board among the bookmarks that share the job's registrable host:
 * the longest matching path prefix wins, then the longest bookmark URL, then
 * the label A to Z.
 * @param {IndexedBoard[]} candidates
 * @param {string[]} jobPath
 * @returns {IndexedBoard}
 */
function rankHostCandidates(candidates, jobPath) {
  const scoreOf = (entry) => (isPathPrefix(entry.path, jobPath) ? entry.path.length : -1);
  return [...candidates].sort((a, b) => {
    const scoreA = scoreOf(a);
    const scoreB = scoreOf(b);
    if (scoreA !== scoreB) return scoreB - scoreA;
    if (a.url.length !== b.url.length) return b.url.length - a.url.length;
    return compareText(a.board, b.board);
  })[0];
}

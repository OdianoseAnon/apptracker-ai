/**
 * Short, single-concept board labels for the chips, the board filter and the
 * board panel.
 *
 * A board label is whatever the user's `boards` bookmark folder says, so by
 * default it is the raw title of a bookmarked page: "Research Assistant
 * Positions - not at the NBER | NBER", "Search Jobs | U-M Careers". Reading
 * those in a chip is noise. `shortBoardLabel` reads the source out of such a
 * title and returns ONE clean name: "NBER", "U-M Careers".
 *
 * This is a display rule and nothing else: the raw `sourceBoard` a record keeps
 * is never rewritten, so search, sorting, the CSV and the JSON backup still see
 * the label the bookmark carried. The Board filter compares the short forms of
 * both sides, so picking "NBER" from the dropdown finds every job of that board
 * whatever long title the bookmark folder gave it.
 *
 * Pure - no I/O, no clock, no locale - and served to the browser as
 * /src/domain/boardLabels.js.
 */

import { normalizeBoardLabel } from './boards.js';
import { sourceTagOf } from './academicFields.js';

/** Longest short label a chip shows. */
export const MAX_SHORT_BOARD_CHARS = 28;

/**
 * The bookmark folder whose roles all belong to ONE board, whatever site the
 * bookmark's link points at: every role saved in the `NBER` folder is an `NBER`
 * role, whether the posting itself sits on Interfolio, Workday or Greenhouse.
 */
export const UNIFIED_BOARD_FOLDER = 'NBER';

/** The tag that folder is stored under: `NBER` -> `nber`. */
export const UNIFIED_BOARD_TAG = 'nber';

/**
 * The board every manual bookmark of the Brave `jobs` folder belongs to: the
 * vetted roles the user saved on purpose, kept apart from the raw alerts an
 * email or a feed pulled in. A role bookmarked out of an alert is promoted into
 * this board by `mergeBookmarks`, and the duplicate alert row is dropped, so
 * the board only ever lists roles the user chose.
 */
export const CONFERENCE_BOARD_LABEL = 'conference';

/** The tag the `jobs` folder's own name turns into: `jobs` -> `jobs`. */
export const JOBS_BOOKMARK_FOLDER_TAG = 'jobs';

/**
 * The sources a board label is read for, longest first so "RealAnalystJobs"
 * wins over any shorter name inside it. Each entry is one known job board or
 * institutional careers site and the spelling its chip shows.
 */
const KNOWN_SOURCES = Object.freeze([
  Object.freeze({ label: 'RealAnalystJobs', pattern: /\breal ?analyst ?jobs\b/i }),
  Object.freeze({ label: 'ZipRecruiter', pattern: /\bzip ?recruiter\b/i }),
  Object.freeze({ label: 'MigrateMate', pattern: /\bmigrate ?mate\b/i }),
  Object.freeze({ label: 'TalentAlly', pattern: /\btalent ?ally\b/i }),
  Object.freeze({ label: 'U-M Careers', pattern: /\bu-m\b|\bumich\b|\buniversity of michigan\b/i }),
  Object.freeze({ label: 'Apps Script', pattern: /\bapps script\b/i }),
  Object.freeze({ label: 'Interfolio', pattern: /\binterfolio\b/i }),
  Object.freeze({ label: 'Greenhouse', pattern: /\bgreenhouse\b/i }),
  Object.freeze({ label: 'Workday', pattern: /\bmyworkdayjobs\b|\bworkday\b/i }),
  Object.freeze({ label: 'LinkedIn', pattern: /\blinkedin\b/i }),
  Object.freeze({ label: 'Jobright', pattern: /\bjobright\b/i }),
  Object.freeze({ label: 'Handshake', pattern: /\bhandshake\b/i }),
  Object.freeze({ label: 'Wellfound', pattern: /\bwellfound\b/i }),
  Object.freeze({ label: 'Indeed', pattern: /\bindeed\b/i }),
  Object.freeze({ label: 'Avisa', pattern: /\bavisajob\b|\bavisa\b/i }),
  Object.freeze({ label: 'NBER', pattern: /\bnber\b/i }),
]);

/**
 * Words that name a section of a job site rather than the site itself. A title
 * whose first piece is one of them ("Search Jobs | ...", "Job Recommendations
 * | ...") carries the source name in a later piece.
 */
const GENERIC_PIECE = /^(?:search jobs?|jobs?|job search|job board|job recommendations?|job application|careers?|home|apply|apply now|opportunities|open positions?|dashboard|sign in|log in|overview|openings?)$/i;

/** A leading unread counter a browser tab title carries: "(24) Jordan Lee". */
const UNREAD_PREFIX = /^\(\d+\+?\)\s*/;

/** What a raw bookmark title puts between its pieces. */
const PIECE_SEPARATOR = /\s+[|–—·•]\s+|\s+-\s+|\s*[|–—·•]\s*|\s+:\s+/;

/**
 * @param {unknown} value text off a bookmark title or a board label
 * @returns {string} single-spaced text with a leading unread counter dropped
 */
function tidy(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(UNREAD_PREFIX, '');
}

/**
 * @param {string} text a short label
 * @param {number} max longest it may be
 * @returns {string} the text cut at a word boundary when it is longer than `max`
 */
function capAtWord(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(' ');
  const kept = lastSpace > 0 ? cut.slice(0, lastSpace) : text.slice(0, max);
  return kept.replace(/[\s,;:.-]+$/, '').trim();
}

/**
 * The piece of a title that names the source: the first piece that is not a
 * generic word such as "Search Jobs", else the first piece. Splitting on a
 * colon only happens when no other separator is present, so "TalentAlly:
 * Connecting Diverse Talent" keeps its first piece whole.
 */
function sourcePieceOf(text) {
  const pieces = text
    .split(PIECE_SEPARATOR)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '');
  if (pieces.length === 0) return text;
  const specific = pieces.find((piece) => !GENERIC_PIECE.test(piece));
  return specific ?? pieces[0];
}

/**
 * The one clean name a board chip shows for a raw board label. A blank label
 * stays blank; a label that names a known board or careers site becomes that
 * board's name ("jobright.ai" -> "Jobright", "Search Jobs | U-M Careers" ->
 * "U-M Careers"); any other label keeps its first meaningful piece, capped at
 * MAX_SHORT_BOARD_CHARS. The function is idempotent: feeding it its own answer
 * returns the same text.
 * @param {unknown} raw the raw board label a record stores, or a preset label
 * @returns {string} the short label, or "" for a blank label
 */
export function shortBoardLabel(raw) {
  if (typeof raw !== 'string') return '';
  const label = normalizeBoardLabel(tidy(raw));
  if (label === '') return '';
  for (const source of KNOWN_SOURCES) {
    if (source.pattern.test(label)) return source.label;
  }
  const piece = sourcePieceOf(label);
  if (piece === '') return capAtWord(label, MAX_SHORT_BOARD_CHARS);
  return capAtWord(piece, MAX_SHORT_BOARD_CHARS);
}

/**
 * The key two board labels are compared on: their short labels, case-folded.
 * The Board filter and the board counts use it, so a raw title and the short
 * name the dropdown shows are the same board.
 * @param {unknown} raw a board label, or the filter's chosen short label
 * @returns {string} the comparable key, or "" for a blank label
 */
export function boardLabelKey(raw) {
  return shortBoardLabel(raw).toLowerCase();
}

/**
 * True when a record is a manual bookmark of the Brave `jobs` folder: it came
 * in as a bookmark (`source`), it is not a raw alert the user never opened, and
 * the folder it was filed in is the plain `jobs` folder (or, for a record saved
 * before folders were stored, no folder at all). Those are the roles the user
 * vetted by hand, so they are the `conference` board. A record whose board the
 * user chose by hand keeps that choice.
 * @param {any} job a stored record, or anything shaped like one
 * @returns {boolean}
 */
export function isJobsFolderBookmark(job) {
  if (job === null || typeof job !== 'object') return false;
  if (job.source !== 'brave_bookmarks') return false;
  if (job.ingestOrigin === 'email_alert') return false;
  const folderTag = sourceTagOf(job.sourceFolder);
  return folderTag === '' || folderTag === JOBS_BOOKMARK_FOLDER_TAG;
}

/**
 * The board one record belongs to, which is what the Board filter, the board
 * counts and the board chip all read. A record saved in the `NBER` bookmark
 * folder (`sourceFolder`, or the `sourceTag` the data layer derives from it) is
 * one `NBER` board whatever its own board label says; a role bookmarked by hand
 * in the `jobs` folder is the `conference` board, unless the user picked its
 * board by hand; every other record - a raw alert, a hand-added job - keeps the
 * short form of its own board label. The stored `sourceBoard` is never
 * rewritten: this is a reading, not a migration.
 * @param {any} job a stored record, or anything shaped like one
 * @returns {string} the board label, or "" when the record names no board
 */
export function recordBoardLabel(job) {
  if (job === null || typeof job !== 'object') return '';
  const folderTag = sourceTagOf(job.sourceFolder);
  const storedTag = typeof job.sourceTag === 'string' ? job.sourceTag.trim().toLowerCase() : '';
  if (folderTag === UNIFIED_BOARD_TAG || storedTag === UNIFIED_BOARD_TAG) return UNIFIED_BOARD_FOLDER;
  if (job.sourceBoardManual !== true && isJobsFolderBookmark(job)) return CONFERENCE_BOARD_LABEL;
  return shortBoardLabel(job.sourceBoard);
}

/**
 * The key a record's board is compared on: `recordBoardLabel` case-folded, so a
 * raw board title, the short name the Board dropdown shows and the unified
 * `NBER` board of a folder record are one board.
 * @param {any} job a stored record
 * @returns {string} the comparable key, or "" when the record names no board
 */
export function recordBoardKey(job) {
  return recordBoardLabel(job).toLowerCase();
}

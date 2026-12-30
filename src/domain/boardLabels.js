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

/** Longest short label a chip shows. */
export const MAX_SHORT_BOARD_CHARS = 28;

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

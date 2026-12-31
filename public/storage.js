/**
 * The whole data layer, in the browser. There is no database and no server-side
 * state: one JSON document lives in `localStorage` under `appTracker.data`, and
 * every function below is a plain, synchronous, dependency-free operation on
 * that document. The rule modules are the same files the Node side uses
 * (`/src/domain/*.js`), so nothing is duplicated and `node --test` can import
 * this module directly by passing a Storage-like object in.
 *
 * Shape of the document:
 *   { version, nextJobId, nextEventId, jobs: [...], events: [...], lastImport, lastAlertImport, seenAlerts }
 * `lastImport` is the last Brave bookmarks run, `lastAlertImport` the last job-alert email run.
 * `seenAlerts` is the ledger that keeps alert pulls from re-surfacing a job the user has
 * already imported, looked at or deleted: `{ urls: [...], fingerprints: [...], messageIds: [...] }`.
 */

import { isPlaceholderTitle, parseAlertText } from '../src/domain/alertParser.js';

import { STAGES, STAGE_LABELS, isStage } from '../src/domain/stages.js';
import { normalizeJobUrl, deriveCompany } from '../src/domain/url.js';
import { daysSince, daysUntil, isValidDateOnly, todayLocalDate, nowIso } from '../src/domain/dates.js';
import {
  ColumnFilterError,
  OPT_CPT_LABELS,
  SPONSORSHIP_LABELS,
  contractText,
  matchesColumnFilters,
  normalizeColumnFilters,
} from '../src/domain/columnFilters.js';
import {
  CUSTOM_BOARD_KEY,
  MAX_BOARD_URL,
  PRESET_BOARDS,
  attributeBoard,
  buildBoardIndex,
  isPresetBoardKey,
  normalizeBoardLabel,
  presetBoardLabel,
} from '../src/domain/boards.js';
import { annualSalaryOf, SALARY_RANGES, salaryRangeOf, salaryRangeIncludes } from '../src/domain/salary.js';
import { boardLabelKey, recordBoardKey, recordBoardLabel } from '../src/domain/boardLabels.js';
import {
  ACADEMIC_COLUMNS,
  MAX_ACADEMIC_TEXT,
  academicValuesOf,
  emptyAcademicFields,
  normalizePiList,
  normalizeSourceFolder,
  parseAcademicFields,
  singleLine,
  sourceTagOf,
} from '../src/domain/academicFields.js';
import { matchesLocationFilter } from '../src/domain/usLocations.js';

export { OPT_CPT_LABELS, PRESET_BOARDS, SALARY_RANGES, SPONSORSHIP_LABELS, STAGES };

/** localStorage key that holds the whole document. */
export const STORAGE_KEY = 'appTracker.data';

/** Bumped only when the document shape changes in a way `coerceData` cannot absorb. */
export const DATA_VERSION = 1;

/** Sort options offered by the Sort select; the ids are the whitelist for `listJobs`. */
export const SORTS = Object.freeze([
  Object.freeze({ id: 'updated_desc', label: 'Updated' }),
  Object.freeze({ id: 'created_desc', label: 'Newest' }),
  Object.freeze({ id: 'next_action_asc', label: 'Next action' }),
  Object.freeze({ id: 'title_asc', label: 'Title' }),
  Object.freeze({ id: 'board_asc', label: 'Board (A–Z)' }),
  Object.freeze({ id: 'salary_desc', label: 'Salary (High–Low)' }),
  Object.freeze({ id: 'salary_asc', label: 'Salary (Low–High)' }),
  Object.freeze({ id: 'sponsorship_desc', label: 'F-1 Sponsorship' }),
  Object.freeze({ id: 'sponsorship_asc', label: 'F-1 Sponsorship (Least first)' }),
  Object.freeze({ id: 'posted_desc', label: 'Newest posted' }),
  Object.freeze({ id: 'deadline_asc', label: 'Soonest deadline' }),
]);

/** The columns of the table view, in order; `app.js` never hard-codes a header. */
export const TABLE_COLUMNS = Object.freeze([
  Object.freeze({ id: 'title', label: 'Position' }),
  Object.freeze({ id: 'board', label: 'Board' }),
  Object.freeze({ id: 'jobUrl', label: 'Job Link' }),
  Object.freeze({ id: 'posted', label: 'Posted' }),
  Object.freeze({ id: 'deadline', label: 'Deadline' }),
  Object.freeze({ id: 'salary', label: 'Salary' }),
  Object.freeze({ id: 'location', label: 'Location' }),
  Object.freeze({ id: 'minYearsExp', label: 'Exp (yrs)' }),
  Object.freeze({ id: 'isContract', label: 'Contract' }),
  Object.freeze({ id: 'optCpt', label: 'OPT/CPT' }),
  Object.freeze({ id: 'sponsors', label: 'Sponsors' }),
  Object.freeze({ id: 'stage', label: 'Stage' }),
  Object.freeze({ id: 'responsibilities', label: 'Responsibilities' }),
  ...ACADEMIC_COLUMNS,
]);

const SOURCES = Object.freeze(['manual', 'brave_bookmarks', 'email_alert']);

/** Display labels for the Source filter and the detail pane. */
export const SOURCE_LABELS = Object.freeze({
  manual: 'Manual',
  brave_bookmarks: 'Brave bookmarks',
  email_alert: 'Email alert',
});
const UNTITLED_JOB = 'Untitled job';
const TEXT_FIELDS = Object.freeze(['company', 'location', 'salary', 'notes']);
const DATE_FIELDS = Object.freeze(['appliedOn', 'nextActionOn', 'postedOn', 'applicationDeadline']);
/** The academic fields a record keeps as one line of text; `pis` is a list. */
const ACADEMIC_TEXT_FIELDS = Object.freeze([
  'department', 'university', 'expectedStartDate', 'duration', 'extensionRange',
]);
const JOB_FIELDS = Object.freeze([
  'title', 'company', 'url', 'stage', 'location', 'salary', 'notes', 'appliedOn', 'nextActionOn',
  'postedOn', 'applicationDeadline',
  'sourceBoard', 'sourceBoardUrl', 'sourceBoardManual',
  'minYearsExp', 'isContract', 'contractDurationMonths', 'optCptStatus', 'sponsorEvidence',
  'sponsorshipStatus', 'responsibilities',
  'sourceFolder', 'sourceTag', 'pis', 'department', 'university', 'expectedStartDate', 'duration',
  'extensionRange',
]);
const STAGE_LIST = STAGES.map((stage) => stage.id).join(', ');
const OPT_CPT_STATUSES = Object.freeze(['yes', 'no', 'unknown']);
const SPONSORSHIP_STATUSES = Object.freeze(['confirmed', 'likely', 'unknown', 'unlikely']);
const SPONSORSHIP_RANK = Object.freeze({ unlikely: 0, unknown: 1, likely: 2, confirmed: 3 });
const MAX_YEARS_EXP = 40;
/** How many entries each list of the seen-alert ledger keeps, oldest dropped first. */
const MAX_SEEN_ENTRIES = 5000;
/** How many inserted titles an import run record keeps for the banner. */
const MAX_RUN_TITLES = 20;
const MAX_CONTRACT_MONTHS = 60;
const MAX_SPONSOR_EVIDENCE = 240;
const MAX_RESPONSIBILITIES = 1200;
/** Longest salary text a posting page may write into a row. */
const MAX_SALARY_TEXT = 120;
/** Longest text preview of a posting's Markdown a row keeps. */
const MAX_PARSE_SNIPPET = 240;
/** The parse states a posting fetch may report; anything else is stored as "". */
const PARSE_STATUSES = Object.freeze(['ok', 'unmatched', 'no-text-pdf', 'fetch-failed', 'js-shell']);
/** Control characters that never belong in stored responsibilities (newline is kept). */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * The only error this module throws. `code` is a stable machine-readable string
 * and `field` names the offending input when there is one.
 */
export class StoreError extends Error {
  /**
   * @param {string} code VALIDATION_ERROR | DUPLICATE_URL | NOT_FOUND | STORAGE_FAILED | IMPORT_FAILED
   * @param {string} message human-readable message (shown to the user as-is)
   * @param {string | null} [field]
   */
  constructor(code, message, field = null) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.field = field;
  }
}

/** @returns {Record<string, any>} an empty document with every key present */
export function emptyData() {
  return {
    version: DATA_VERSION,
    nextJobId: 1,
    nextEventId: 1,
    jobs: [],
    events: [],
    lastImport: null,
    lastAlertImport: null,
    seenAlerts: emptySeenAlerts(),
  };
}

/** @returns {{ urls: string[], fingerprints: string[], messageIds: string[] }} an empty ledger */
function emptySeenAlerts() {
  return { urls: [], fingerprints: [], messageIds: [] };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0 or 1, case-insensitive and independent of the locale
 */
function compareText(a, b) {
  const left = String(a).toLowerCase();
  const right = String(b).toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** @param {string} message @param {string} field @returns {StoreError} */
function validationError(message, field) {
  return new StoreError('VALIDATION_ERROR', message, field);
}

/** @param {unknown} value @returns {boolean} true only for a non-empty string */
function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** @param {number} id @returns {StoreError} */
function notFoundError(id) {
  return new StoreError('NOT_FOUND', `job ${id} was not found`);
}

/**
 * @param {unknown} raw the custom board link sent with a manual board choice
 * @returns {string} the normalized http/https URL, or "" when none was sent
 * @throws {StoreError} VALIDATION_ERROR when the value is not a usable http/https URL
 */
function normalizeBoardUrl(raw) {
  if (raw === undefined || raw === null) return '';
  const invalid = validationError('customBoardUrl must be a valid http or https URL', 'customBoardUrl');
  if (typeof raw !== 'string') throw invalid;
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed.length > MAX_BOARD_URL) throw invalid;
  const normalized = normalizeJobUrl(trimmed);
  if (normalized === null || normalized.length > MAX_BOARD_URL) throw invalid;
  return normalized;
}

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {number | null} the value when it is a whole number inside the range, else null
 */
function wholeNumberOrNull(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** @param {unknown} value @returns {string} the value when it is a string, else "" */
function textOf(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Validate and normalize the writable job fields present in `input`. Absent
 * fields are left out of the result so `updateJob` can tell a real change from
 * a field the caller never sent.
 * @param {Record<string, any>} input
 * @param {boolean} partial true for PATCH (nothing is required)
 * @returns {Record<string, any>}
 */
function normalizeFields(input, partial) {
  const source = input !== null && typeof input === 'object' ? input : {};
  const result = {};
  const has = (key) => Object.hasOwn(source, key) && source[key] !== undefined;

  if (!partial || has('title')) {
    const title = source.title;
    if (typeof title !== 'string' || title.trim() === '') {
      throw validationError('title is required', 'title');
    }
    result.title = title.trim();
  }

  for (const field of TEXT_FIELDS) {
    if (!has(field)) {
      if (!partial) result[field] = '';
      continue;
    }
    if (typeof source[field] !== 'string') {
      throw validationError(`${field} must be text`, field);
    }
    result[field] = source[field];
  }

  if (has('url')) {
    const raw = source.url;
    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      result.url = null;
    } else {
      const normalized = normalizeJobUrl(raw);
      if (normalized === null) {
        throw validationError('url must be a valid http or https URL', 'url');
      }
      result.url = normalized;
    }
  } else if (!partial) {
    result.url = null;
  }

  if (has('stage')) {
    if (!isStage(source.stage)) {
      throw validationError(`stage must be one of ${STAGE_LIST}`, 'stage');
    }
    result.stage = source.stage;
  } else if (!partial) {
    result.stage = 'saved';
  }

  for (const field of DATE_FIELDS) {
    if (!has(field)) {
      if (!partial) result[field] = null;
      continue;
    }
    const value = source[field];
    if (value === null || value === '') {
      result[field] = null;
    } else if (isValidDateOnly(value)) {
      result[field] = value;
    } else {
      throw validationError(`${field} must be a date in YYYY-MM-DD form`, field);
    }
  }

  if (has('sourceBoard')) {
    const choice = source.sourceBoard;
    const allowed = PRESET_BOARDS.map((preset) => preset.key).join(', ');
    if (typeof choice !== 'string' || (choice !== '' && !isPresetBoardKey(choice))) {
      throw validationError(`sourceBoard must be one of ${allowed}, or ""`, 'sourceBoard');
    }
    if (choice === CUSTOM_BOARD_KEY) {
      const name = normalizeBoardLabel(source.customBoardName);
      if (name === '') {
        throw validationError('customBoardName is required when sourceBoard is other', 'customBoardName');
      }
      result.sourceBoard = name;
      result.sourceBoardUrl = normalizeBoardUrl(source.customBoardUrl);
      result.sourceBoardManual = true;
    } else if (choice === '') {
      result.sourceBoard = '';
      result.sourceBoardUrl = '';
      result.sourceBoardManual = false;
    } else {
      result.sourceBoard = presetBoardLabel(choice);
      result.sourceBoardUrl = '';
      result.sourceBoardManual = true;
    }
  }

  if (has('minYearsExp')) {
    const value = source.minYearsExp;
    if (value === null || value === '') {
      result.minYearsExp = null;
    } else if (Number.isInteger(value) && value >= 0 && value <= MAX_YEARS_EXP) {
      result.minYearsExp = value;
    } else {
      throw validationError(
        `minYearsExp must be null or a whole number between 0 and ${MAX_YEARS_EXP}`,
        'minYearsExp',
      );
    }
  } else if (!partial) {
    result.minYearsExp = null;
  }

  if (has('isContract')) {
    if (typeof source.isContract !== 'boolean') {
      throw validationError('isContract must be true or false', 'isContract');
    }
    result.isContract = source.isContract;
  } else if (!partial) {
    result.isContract = false;
  }

  if (has('contractDurationMonths')) {
    const value = source.contractDurationMonths;
    if (value === null || value === '') {
      result.contractDurationMonths = null;
    } else if (Number.isInteger(value) && value >= 1 && value <= MAX_CONTRACT_MONTHS) {
      result.contractDurationMonths = value;
    } else {
      throw validationError(
        `contractDurationMonths must be null or a whole number between 1 and ${MAX_CONTRACT_MONTHS}`,
        'contractDurationMonths',
      );
    }
  } else if (!partial) {
    result.contractDurationMonths = null;
  }

  if (has('optCptStatus')) {
    if (!OPT_CPT_STATUSES.includes(source.optCptStatus)) {
      throw validationError(`optCptStatus must be one of ${OPT_CPT_STATUSES.join(', ')}`, 'optCptStatus');
    }
    result.optCptStatus = source.optCptStatus;
  } else if (!partial) {
    result.optCptStatus = 'unknown';
  }

  if (has('sponsorshipStatus')) {
    if (!SPONSORSHIP_STATUSES.includes(source.sponsorshipStatus)) {
      throw validationError(
        `sponsorshipStatus must be one of ${SPONSORSHIP_STATUSES.join(', ')}`,
        'sponsorshipStatus',
      );
    }
    result.sponsorshipStatus = source.sponsorshipStatus;
  } else if (!partial) {
    result.sponsorshipStatus = 'unknown';
  }

  if (has('sponsorEvidence')) {
    if (typeof source.sponsorEvidence !== 'string') {
      throw validationError('sponsorEvidence must be text', 'sponsorEvidence');
    }
    const trimmed = source.sponsorEvidence.trim();
    if (trimmed.length > MAX_SPONSOR_EVIDENCE) {
      throw validationError(
        `sponsorEvidence must be at most ${MAX_SPONSOR_EVIDENCE} characters`,
        'sponsorEvidence',
      );
    }
    result.sponsorEvidence = trimmed;
  } else if (!partial) {
    result.sponsorEvidence = '';
  }

  if (has('responsibilities')) {
    if (typeof source.responsibilities !== 'string') {
      throw validationError('responsibilities must be text', 'responsibilities');
    }
    const cleaned = source.responsibilities.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '').trim();
    if (cleaned.length > MAX_RESPONSIBILITIES) {
      throw validationError(
        `responsibilities must be at most ${MAX_RESPONSIBILITIES} characters`,
        'responsibilities',
      );
    }
    result.responsibilities = cleaned;
  } else if (!partial) {
    result.responsibilities = '';
  }

  if (has('pis')) {
    const raw = source.pis;
    if (!Array.isArray(raw) && typeof raw !== 'string') {
      throw validationError('pis must be a list of names', 'pis');
    }
    result.pis = normalizePiList(raw);
  } else if (!partial) {
    result.pis = [];
  }

  for (const field of ACADEMIC_TEXT_FIELDS) {
    if (!has(field)) {
      if (!partial) result[field] = '';
      continue;
    }
    if (typeof source[field] !== 'string') {
      throw validationError(`${field} must be text`, field);
    }
    result[field] = singleLine(source[field], MAX_ACADEMIC_TEXT);
  }

  if (has('sourceFolder')) {
    if (typeof source.sourceFolder !== 'string') {
      throw validationError('sourceFolder must be text', 'sourceFolder');
    }
    const folder = normalizeSourceFolder(source.sourceFolder);
    result.sourceFolder = folder;
    result.sourceTag = sourceTagOf(folder);
  } else if (!partial) {
    result.sourceFolder = '';
    result.sourceTag = '';
  }

  return result;
}

/**
 * Build a job record with a fixed key order, so exports and backups diff cleanly.
 * @param {Record<string, any>} fields normalized writable fields
 * @param {{ id: number, source: string, bookmarkedAt: string | null, createdAt: string, updatedAt: string }} fixed
 * @returns {Record<string, any>}
 */
function makeJob(fields, fixed) {
  return {
    id: fixed.id,
    title: fields.title,
    company: fields.company,
    url: fields.url,
    stage: fields.stage,
    location: fields.location,
    salary: fields.salary,
    notes: fields.notes,
    source: fixed.source,
    ingestOrigin: fields.ingestOrigin ?? '',
    bookmarkedAt: fixed.bookmarkedAt,
    alertReviewedAt: fields.alertReviewedAt ?? null,
    appliedOn: fields.appliedOn,
    nextActionOn: fields.nextActionOn,
    postedOn: fields.postedOn ?? null,
    applicationDeadline: fields.applicationDeadline ?? null,
    createdAt: fixed.createdAt,
    updatedAt: fixed.updatedAt,
    sourceBoard: fields.sourceBoard ?? '',
    sourceBoardUrl: fields.sourceBoardUrl ?? '',
    sourceBoardManual: fields.sourceBoardManual ?? false,
    minYearsExp: fields.minYearsExp ?? null,
    isContract: fields.isContract ?? false,
    contractDurationMonths: fields.contractDurationMonths ?? null,
    optCptStatus: fields.optCptStatus ?? 'unknown',
    sponsorEvidence: fields.sponsorEvidence ?? '',
    sponsorshipStatus: fields.sponsorshipStatus ?? 'unknown',
    responsibilities: fields.responsibilities ?? '',
    sourceFolder: fields.sourceFolder ?? '',
    sourceTag: fields.sourceTag ?? '',
    pis: normalizePiList(fields.pis),
    department: fields.department ?? '',
    university: fields.university ?? '',
    expectedStartDate: fields.expectedStartDate ?? '',
    duration: fields.duration ?? '',
    extensionRange: fields.extensionRange ?? '',
    parseStatus: fields.parseStatus ?? '',
    parseConfidence: fields.parseConfidence ?? null,
    parseSnippet: fields.parseSnippet ?? '',
  };
}

/**
 * @param {unknown} raw one stored record
 * @returns {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }} the academic fields, every one present and cleaned
 */
function academicFieldsOf(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const academic = emptyAcademicFields();
  academic.pis = normalizePiList(source.pis);
  for (const field of ACADEMIC_TEXT_FIELDS) {
    academic[field] = singleLine(textOf(source[field]), MAX_ACADEMIC_TEXT);
  }
  return academic;
}

/**
 * @param {unknown} raw one job from a stored, seeded or imported document
 * @returns {Record<string, any> | null} a job with every field present, or null
 *   when the row cannot be a job at all (no usable id or no title)
 */
function coerceJob(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = Number(raw.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  if (!isText(raw.title)) return null;

  const stamp = nowIso();
  const iso = (value) => (isText(value) ? value : stamp);
  const date = (value) => (isValidDateOnly(value) ? value : null);

  return {
    id,
    title: raw.title.trim(),
    company: typeof raw.company === 'string' ? raw.company : '',
    url: normalizeJobUrl(raw.url),
    stage: isStage(raw.stage) ? raw.stage : 'saved',
    location: typeof raw.location === 'string' ? raw.location : '',
    salary: typeof raw.salary === 'string' ? raw.salary : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    source: SOURCES.includes(raw.source) ? raw.source : 'manual',
    ingestOrigin: raw.ingestOrigin === 'email_alert' ? 'email_alert' : '',
    bookmarkedAt: isText(raw.bookmarkedAt) ? raw.bookmarkedAt : null,
    alertReviewedAt: isText(raw.alertReviewedAt) ? raw.alertReviewedAt : null,
    appliedOn: date(raw.appliedOn),
    nextActionOn: date(raw.nextActionOn),
    postedOn: date(raw.postedOn),
    applicationDeadline: date(raw.applicationDeadline),
    createdAt: iso(raw.createdAt),
    updatedAt: iso(raw.updatedAt),
    sourceBoard: normalizeBoardLabel(raw.sourceBoard),
    sourceBoardUrl: normalizeJobUrl(raw.sourceBoardUrl) ?? '',
    sourceBoardManual: raw.sourceBoardManual === true,
    minYearsExp: wholeNumberOrNull(raw.minYearsExp, 0, MAX_YEARS_EXP),
    isContract: raw.isContract === true,
    contractDurationMonths: wholeNumberOrNull(raw.contractDurationMonths, 1, MAX_CONTRACT_MONTHS),
    optCptStatus: OPT_CPT_STATUSES.includes(raw.optCptStatus) ? raw.optCptStatus : 'unknown',
    sponsorEvidence: textOf(raw.sponsorEvidence).trim().slice(0, MAX_SPONSOR_EVIDENCE),
    sponsorshipStatus: SPONSORSHIP_STATUSES.includes(raw.sponsorshipStatus) ? raw.sponsorshipStatus : 'unknown',
    responsibilities: textOf(raw.responsibilities)
      .replace(/\r\n?/g, '\n')
      .replace(CONTROL_CHARS, '')
      .trim()
      .slice(0, MAX_RESPONSIBILITIES),
    sourceFolder: normalizeSourceFolder(raw.sourceFolder),
    sourceTag: sourceTagOf(raw.sourceFolder),
    ...academicFieldsOf(raw),
    parseStatus: PARSE_STATUSES.includes(raw.parseStatus) ? raw.parseStatus : '',
    parseConfidence: parseConfidenceOf(raw.parseConfidence),
    parseSnippet: singleLine(raw.parseSnippet, MAX_PARSE_SNIPPET),
  };
}

/**
 * The confidence a stored record carries: a number between 0 and 1, or null
 * when the record was never parsed.
 * @param {unknown} value
 * @returns {number | null}
 */
function parseConfidenceOf(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

/**
 * @param {unknown} raw
 * @returns {Record<string, any> | null} the last-import record, or null when there is none
 */
function coerceLastImport(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!isText(raw.startedAt)) return null;
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  return {
    startedAt: raw.startedAt,
    status: raw.status === 'failed' ? 'failed' : 'succeeded',
    found: count(raw.found),
    inserted: count(raw.inserted),
    skipped: count(raw.skipped),
    attributed: count(raw.attributed),
    promoted: count(raw.promoted),
    removed: count(raw.removed),
  };
}

/**
 * @param {unknown} raw
 * @returns {Record<string, any> | null} the last job-alert import record, or null when there is none
 */
function coerceAlertImport(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!isText(raw.startedAt)) return null;
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const titles = (Array.isArray(raw.titles) ? raw.titles : [])
    .filter((title) => isText(title))
    .map((title) => title.trim().slice(0, 200))
    .slice(0, MAX_RUN_TITLES);
  return {
    startedAt: raw.startedAt,
    status: raw.status === 'failed' ? 'failed' : 'succeeded',
    found: count(raw.found),
    inserted: count(raw.inserted),
    skipped: count(raw.skipped),
    titles,
  };
}

/**
 * The key that recognises the same posting behind a rotated link: company and
 * title, lower-cased, accents dropped and every run of punctuation collapsed to
 * one space. Both parts are required — a posting with no named company is only
 * ever matched by URL.
 * @param {unknown} company
 * @param {unknown} title
 * @returns {string} `"company|title"`, or "" when either part is empty
 */
export function alertFingerprint(company, title) {
  const clean = (value) => String(typeof value === 'string' ? value : '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const left = clean(company);
  const right = clean(title);
  if (left === '' || right === '') return '';
  return `${left}|${right}`;
}

/**
 * @param {unknown} raw one list of the ledger
 * @param {(value: unknown) => string} sanitize turns a stored entry into its canonical form, or ""
 * @returns {string[]} unique, canonical, capped
 */
function seenListOf(raw, sanitize) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const value = sanitize(entry);
    if (value === '' || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= MAX_SEEN_ENTRIES) break;
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {{ urls: string[], fingerprints: string[], messageIds: string[] }} a ledger
 *   with every key present, canonical entries only and junk dropped
 */
function coerceSeenAlerts(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    urls: seenListOf(source.urls, (value) => (typeof value === 'string' ? normalizeJobUrl(value) : null) ?? ''),
    fingerprints: seenListOf(source.fingerprints, (value) => {
      const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
      return text.includes('|') ? text.slice(0, 300) : '';
    }),
    messageIds: seenListOf(source.messageIds, (value) => (isText(value) ? value.trim().slice(0, 200) : '')),
  };
}

/**
 * The ledger of a document, created and repaired in place so callers can rely
 * on it even for a document that was built before the ledger existed.
 * @param {Record<string, any>} data
 * @returns {{ urls: string[], fingerprints: string[], messageIds: string[] }}
 */
function ledgerOf(data) {
  data.seenAlerts = coerceSeenAlerts(data.seenAlerts);
  return data.seenAlerts;
}

/**
 * Remember one posting so no later alert pull, bookmark import or feed entry
 * can bring it back: its normalized URL and, when a company is named, its
 * company + title fingerprint.
 * @param {Record<string, any>} data
 * @param {{ url?: string | null, company?: string, title?: string }} entry
 * @returns {void}
 */
function rememberAlert(data, entry) {
  const ledger = ledgerOf(data);
  const url = normalizeJobUrl(entry?.url ?? null);
  if (url !== null && !ledger.urls.includes(url) && ledger.urls.length < MAX_SEEN_ENTRIES) {
    ledger.urls.push(url);
  }
  const fingerprint = alertFingerprint(entry?.company, entry?.title);
  if (fingerprint !== '' && !ledger.fingerprints.includes(fingerprint) && ledger.fingerprints.length < MAX_SEEN_ENTRIES) {
    ledger.fingerprints.push(fingerprint);
  }
}

/**
 * The identity of a stored job for the ledger. A company that is only the
 * URL's host (the fallback `deriveCompany` gives) is not a real name, so it
 * never becomes a fingerprint.
 * @param {Record<string, any>} job
 * @returns {{ url: string | null, company: string, title: string }}
 */
function alertIdentityOf(job) {
  const url = normalizeJobUrl(job?.url ?? null);
  const host = url === null ? '' : deriveCompany(url);
  const raw = typeof job?.company === 'string' ? job.company.trim() : '';
  return {
    url,
    company: raw !== '' && raw !== host ? raw : '',
    title: typeof job?.title === 'string' ? job.title : '',
  };
}

/**
 * Forget every seen alert link, fingerprint and message id, so alerts that were
 * imported, reviewed or deleted can be pulled again. Active jobs are untouched.
 * @param {Record<string, any>} data the document, mutated in place
 * @returns {{ urls: string[], fingerprints: string[], messageIds: string[] }} the empty ledger
 */
export function resetSeenAlerts(data) {
  data.seenAlerts = emptySeenAlerts();
  return data.seenAlerts;
}

/**
 * Turn any parsed JSON into a document this module can work with: rows that
 * cannot be jobs are dropped, duplicates (same id, or the same url twice) are
 * dropped, and both counters are repaired to be at least one past the highest
 * id in use.
 * @param {unknown} raw
 * @returns {Record<string, any>}
 * @throws {StoreError} IMPORT_FAILED when the value is not a job document at all
 */
export function coerceData(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StoreError('IMPORT_FAILED', 'that file is not a Job Tracker backup');
  }
  if (!Array.isArray(raw.jobs)) {
    throw new StoreError('IMPORT_FAILED', 'that file has no "jobs" list, so it is not a Job Tracker backup');
  }

  const jobs = [];
  const ids = new Set();
  const urls = new Set();
  for (const row of raw.jobs) {
    const job = coerceJob(row);
    if (job === null || ids.has(job.id)) continue;
    if (job.url !== null) {
      if (urls.has(job.url)) continue;
      urls.add(job.url);
    }
    ids.add(job.id);
    jobs.push(job);
  }

  const events = [];
  const eventIds = new Set();
  for (const row of Array.isArray(raw.events) ? raw.events : []) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue;
    const id = Number(row.id);
    const jobId = Number(row.jobId);
    if (!Number.isSafeInteger(id) || id <= 0 || eventIds.has(id)) continue;
    if (!ids.has(jobId) || !isStage(row.toStage)) continue;
    eventIds.add(id);
    events.push({
      id,
      jobId,
      fromStage: isStage(row.fromStage) ? row.fromStage : null,
      toStage: row.toStage,
      changedAt: isText(row.changedAt) ? row.changedAt : nowIso(),
    });
  }

  const maxOf = (list, key) => list.reduce((max, item) => Math.max(max, item[key]), 0);
  const nextJobId = Math.max(Number.isSafeInteger(raw.nextJobId) ? raw.nextJobId : 0, maxOf(jobs, 'id') + 1);
  const nextEventId = Math.max(Number.isSafeInteger(raw.nextEventId) ? raw.nextEventId : 0, maxOf(events, 'id') + 1);

  return {
    version: DATA_VERSION,
    nextJobId,
    nextEventId,
    jobs,
    events,
    lastImport: coerceLastImport(raw.lastImport),
    lastAlertImport: coerceAlertImport(raw.lastAlertImport),
    seenAlerts: coerceSeenAlerts(raw.seenAlerts),
  };
}

/**
 * Read the document out of browser storage. A missing key is an empty document;
 * a corrupt or foreign value is reported in `error` and left where it is, so a
 * bad read never destroys anything.
 * @param {{ getItem: (key: string) => string | null }} storage
 * @returns {{ data: Record<string, any>, error: string | null }}
 */
export function loadData(storage) {
  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { data: emptyData(), error: 'This browser is blocking local storage, so nothing can be saved.' };
  }
  if (raw === null || raw === '') return { data: emptyData(), error: null };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      data: emptyData(),
      error: 'The data saved in this browser is not valid JSON, so it was ignored. Import a JSON backup to restore it.',
    };
  }
  try {
    return { data: coerceData(parsed), error: null };
  } catch (err) {
    return {
      data: emptyData(),
      error: `The data saved in this browser was ignored: ${err instanceof Error ? err.message : String(err)}.`,
    };
  }
}

/**
 * Write the document to browser storage.
 * @param {{ setItem: (key: string, value: string) => void }} storage
 * @param {Record<string, any>} data
 * @returns {void}
 * @throws {StoreError} STORAGE_FAILED when the browser refuses the write
 */
export function saveData(storage, data) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new StoreError(
      'STORAGE_FAILED',
      `The browser refused to save your data (${detail}). Export a JSON backup before closing this tab.`,
    );
  }
}

/**
 * Remove the document from browser storage.
 * @param {{ removeItem: (key: string) => void }} storage
 * @returns {boolean} true when the remove call did not throw
 */
export function clearData(storage) {
  try {
    storage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** @param {Record<string, any>} data @param {number} id @returns {Record<string, any> | null} */
function findJob(data, id) {
  return data.jobs.find((job) => job.id === id) ?? null;
}

/**
 * @param {Record<string, any>} data
 * @param {number} jobId
 * @param {string | null} fromStage null for the first event of a job
 * @param {string} toStage
 * @param {string} changedAt ISO timestamp
 * @returns {void}
 */
function addEvent(data, jobId, fromStage, toStage, changedAt) {
  data.events.push({ id: data.nextEventId, jobId, fromStage, toStage, changedAt });
  data.nextEventId += 1;
}

/**
 * @param {Record<string, any>} data
 * @param {string | null} url
 * @param {number | null} ignoreId job allowed to keep this url (the one being updated)
 * @returns {void}
 * @throws {StoreError} DUPLICATE_URL when another job already uses the url
 */
function assertUrlIsFree(data, url, ignoreId) {
  if (url === null) return;
  const clash = data.jobs.find((job) => job.url === url && job.id !== ignoreId);
  if (clash !== undefined) {
    throw new StoreError('DUPLICATE_URL', 'another job already uses this url');
  }
}

/**
 * Add a manually created job plus its first stage event.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {Record<string, any>} input unvalidated fields
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {Record<string, any>} the created job
 */
export function createJob(data, input, now = nowIso()) {
  const fields = normalizeFields(input, false);
  if (fields.stage === 'applied' && fields.appliedOn === null) fields.appliedOn = todayLocalDate();
  assertUrlIsFree(data, fields.url, null);

  const job = makeJob(fields, {
    id: data.nextJobId,
    source: 'manual',
    bookmarkedAt: null,
    createdAt: now,
    updatedAt: now,
  });
  data.nextJobId += 1;
  data.jobs.push(job);
  addEvent(data, job.id, null, job.stage, now);
  return job;
}

/**
 * Apply a partial update. Unknown keys are ignored; `updatedAt` and the stage
 * event only move when a value really changed.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {number} id
 * @param {Record<string, any>} patch
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {Record<string, any>} the job after the update
 * @throws {StoreError} NOT_FOUND | VALIDATION_ERROR | DUPLICATE_URL
 */
export function updateJob(data, id, patch, now = nowIso()) {
  const job = findJob(data, id);
  if (job === null) throw notFoundError(id);

  const fields = normalizeFields(patch, true);
  /** @type {Record<string, any>} field → new value, only the fields that change */
  const changes = {};
  for (const field of JOB_FIELDS) {
    if (!Object.hasOwn(fields, field)) continue;
    if (fields[field] !== job[field]) changes[field] = fields[field];
  }

  const previousStage = job.stage;
  const nextStage = Object.hasOwn(changes, 'stage') ? changes.stage : previousStage;
  const nextAppliedOn = Object.hasOwn(changes, 'appliedOn') ? changes.appliedOn : job.appliedOn;
  if (nextStage !== previousStage && nextStage === 'applied' && nextAppliedOn === null) {
    changes.appliedOn = todayLocalDate();
  }

  if (Object.keys(changes).length === 0) return job;
  if (Object.hasOwn(changes, 'url')) assertUrlIsFree(data, changes.url, id);

  Object.assign(job, changes);
  job.updatedAt = now;
  if (nextStage !== previousStage) addEvent(data, id, previousStage, nextStage, now);
  return job;
}

/**
 * Delete a job and every stage event that belongs to it. The job's URL and
 * company + title fingerprint stay in the seen-alert ledger, so a later alert
 * pull or bookmark import does not bring the same posting back.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {number} id
 * @returns {void}
 * @throws {StoreError} NOT_FOUND
 */
export function deleteJob(data, id) {
  const index = data.jobs.findIndex((job) => job.id === id);
  if (index < 0) throw notFoundError(id);
  rememberAlert(data, alertIdentityOf(data.jobs[index]));
  data.jobs.splice(index, 1);
  data.events = data.events.filter((event) => event.jobId !== id);
}

/**
 * @param {Record<string, any>} data
 * @param {number} id
 * @returns {{ job: Record<string, any>, events: Record<string, any>[] } | null} the job
 *   and its stage events oldest first, or null when no job has that id
 */
export function getJob(data, id) {
  const job = findJob(data, id);
  if (job === null) return null;
  return { job, events: data.events.filter((event) => event.jobId === id) };
}

/**
 * An archived job sits out of the active list: its stage is Rejected. The row
 * keeps its place in storage (and in exports) so the Archive view can show it
 * and a Restore can bring it back; nothing else about it changes.
 * @param {Record<string, any>} job
 * @returns {boolean}
 */
export function isArchived(job) {
  return job !== null && typeof job === 'object' && job.stage === 'rejected';
}

/**
 * Bring an archived (Rejected) job back into the active list, at the stage it
 * held before it was rejected - read from its own history, so a job rejected
 * from Interviewing returns to Interviewing. A job with no such history goes
 * back to Saved. Restoring a job that is not archived is a no-op.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {number} id
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {Record<string, any>} the job after the restore
 * @throws {StoreError} NOT_FOUND
 */
export function restoreArchivedJob(data, id, now = nowIso()) {
  const job = findJob(data, id);
  if (job === null) throw notFoundError(id);
  if (!isArchived(job)) return job;
  const rejections = data.events.filter((event) => event.jobId === id && event.toStage === 'rejected');
  const last = rejections[rejections.length - 1];
  const before = last !== undefined && isStage(last.fromStage) && last.fromStage !== 'rejected'
    ? last.fromStage
    : 'saved';
  return updateJob(data, id, { stage: before }, now);
}

/**
 * Delete every stored row whose title is an `[image: …]` caption - the junk an
 * alert template left behind before the parser cut captions out. The rows and
 * their stage events go; the seen-alert ledger is untouched, so a caption row
 * that is deleted is never pulled back in.
 * @param {Record<string, any>} data the document, mutated in place
 * @returns {number} how many rows were removed
 */
export function purgePlaceholderJobs(data) {
  const gone = new Set(data.jobs.filter((job) => isPlaceholderTitle(job.title)).map((job) => job.id));
  if (gone.size === 0) return 0;
  data.jobs = data.jobs.filter((job) => !gone.has(job.id));
  data.events = data.events.filter((event) => !gone.has(event.jobId));
  return gone.size;
}

/**
 * Tie-break every sort ends with: the most recently updated job first, then the
 * highest id, so two runs over the same data always agree.
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 * @returns {number}
 */
function updatedTieBreak(a, b) {
  return compareText(b.updatedAt, a.updatedAt) || b.id - a.id;
}

/**
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 * @param {'asc' | 'desc'} direction
 * @returns {number} salary order with blank, DOE and unparseable rows last either way
 */
function compareSalary(a, b, direction) {
  const left = annualSalaryOf(a.salary);
  const right = annualSalaryOf(b.salary);
  if (left === null && right === null) return updatedTieBreak(a, b);
  if (left === null) return 1;
  if (right === null) return -1;
  if (left !== right) return direction === 'desc' ? right - left : left - right;
  return updatedTieBreak(a, b);
}

/**
 * @param {Record<string, any>} job
 * @returns {number | null} 0..3 for the four sponsorship states
 */
function sponsorshipRankOf(job) {
  const rank = SPONSORSHIP_RANK[job.sponsorshipStatus];
  return typeof rank === 'number' ? rank : null;
}

/**
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 * @param {'asc' | 'desc'} direction
 * @returns {number}
 */
function compareSponsorship(a, b, direction) {
  const left = sponsorshipRankOf(a);
  const right = sponsorshipRankOf(b);
  if (left === null && right === null) return updatedTieBreak(a, b);
  if (left === null) return 1;
  if (right === null) return -1;
  if (left !== right) return direction === 'desc' ? right - left : left - right;
  return updatedTieBreak(a, b);
}

/**
 * @param {Record<string, any>} a
 * @param {Record<string, any>} b
 * @param {'postedOn' | 'applicationDeadline'} field the date field to order by
 * @param {'asc' | 'desc'} direction
 * @returns {number} date order with jobs that carry no date last either way
 */
function compareDateField(a, b, field, direction) {
  const left = isValidDateOnly(a[field]) ? a[field] : null;
  const right = isValidDateOnly(b[field]) ? b[field] : null;
  if (left === null && right === null) return updatedTieBreak(a, b);
  if (left === null) return 1;
  if (right === null) return -1;
  if (left !== right) return direction === 'desc' ? compareText(right, left) : compareText(left, right);
  return updatedTieBreak(a, b);
}

const SORT_COMPARATORS = Object.freeze({
  updated_desc: (a, b) => compareText(b.updatedAt, a.updatedAt) || b.id - a.id,
  created_desc: (a, b) => compareText(b.createdAt, a.createdAt) || b.id - a.id,
  next_action_asc: (a, b) => {
    if ((a.nextActionOn === null) !== (b.nextActionOn === null)) return a.nextActionOn === null ? 1 : -1;
    if (a.nextActionOn !== b.nextActionOn) return compareText(a.nextActionOn, b.nextActionOn);
    return updatedTieBreak(a, b);
  },
  title_asc: (a, b) => compareText(a.title, b.title) || a.id - b.id,
  board_asc: (a, b) => {
    const aEmpty = a.sourceBoard === '';
    const bEmpty = b.sourceBoard === '';
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    return compareText(a.sourceBoard, b.sourceBoard) || updatedTieBreak(a, b);
  },
  salary_desc: (a, b) => compareSalary(a, b, 'desc'),
  salary_asc: (a, b) => compareSalary(a, b, 'asc'),
  sponsorship_desc: (a, b) => compareSponsorship(a, b, 'desc'),
  sponsorship_asc: (a, b) => compareSponsorship(a, b, 'asc'),
  posted_desc: (a, b) => compareDateField(a, b, 'postedOn', 'desc'),
  deadline_asc: (a, b) => compareDateField(a, b, 'applicationDeadline', 'asc'),
});

/**
 * @param {unknown} value
 * @returns {boolean} true for a checkbox-like "on" value
 */
function isFlagOn(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * @param {unknown} value a comma-separated filter value
 * @returns {string[]} the trimmed, lowercased tokens
 */
function parseList(value) {
  if (typeof value !== 'string') return [];
  return value.split(',').map((part) => part.trim().toLowerCase()).filter((part) => part !== '');
}

/**
 * @param {unknown} value comma-separated sponsorship states, or `f1_friendly`
 * @returns {string[] | null} the allowed states, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for a value outside the allowlist
 */
function normalizeSponsorshipFilter(value) {
  const parts = parseList(value);
  if (parts.length === 0) return null;
  const allowed = [];
  for (const part of parts) {
    if (part === 'f1_friendly') {
      allowed.push('confirmed', 'likely');
    } else if (SPONSORSHIP_STATUSES.includes(part)) {
      allowed.push(part);
    } else {
      throw validationError(
        `sponsorship must be one of ${SPONSORSHIP_STATUSES.join(', ')}, f1_friendly`,
        'sponsorship',
      );
    }
  }
  return allowed;
}

/**
 * @param {unknown} value comma-separated OPT/CPT states
 * @returns {string[] | null} the allowed states, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for a value outside the allowlist
 */
function normalizeOptCptFilter(value) {
  const parts = parseList(value);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (!OPT_CPT_STATUSES.includes(part)) {
      throw validationError(`optCpt must be one of ${OPT_CPT_STATUSES.join(', ')}`, 'optCpt');
    }
  }
  return parts;
}

/**
 * @param {unknown} value comma-separated sources (`manual`, `brave_bookmarks`, `email_alert`)
 * @returns {string[] | null} the allowed sources, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for a value outside the allowlist
 */
function normalizeSourceFilter(value) {
  const parts = parseList(value);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (!SOURCES.includes(part)) {
      throw validationError(`source must be one of ${SOURCES.join(', ')}`, 'source');
    }
  }
  return parts;
}

/**
 * @param {unknown} value duration in months
 * @returns {number | null} the whole month count, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for anything else
 */
function normalizeContractDuration(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(number) || number < 1 || number > MAX_CONTRACT_MONTHS) {
    throw validationError(
      `contractDuration must be a whole number between 1 and ${MAX_CONTRACT_MONTHS}`,
      'contractDuration',
    );
  }
  return number;
}

/** Ways the Deadline filter can narrow the list. */
const DEADLINE_FILTERS = Object.freeze(['upcoming', 'due7', 'has']);

/** Longest "posted within" window the filter accepts, in days. */
const MAX_POSTED_WITHIN_DAYS = 365;

/**
 * @param {unknown} value a number of days, as sent by the Posted-within select
 * @returns {number | null} the whole day count, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for anything else
 */
function normalizePostedWithin(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(number) || number < 1 || number > MAX_POSTED_WITHIN_DAYS) {
    throw validationError(
      `postedWithin must be a whole number of days between 1 and ${MAX_POSTED_WITHIN_DAYS}`,
      'postedWithin',
    );
  }
  return number;
}

/**
 * @param {unknown} value `upcoming`, `due7` or `has`
 * @returns {string | null} the filter, or null when it is not set
 * @throws {StoreError} VALIDATION_ERROR for a value outside the allowlist
 */
function normalizeDeadlineFilter(value) {
  if (value === '' || value === null || value === undefined) return null;
  const text = String(value).trim().toLowerCase();
  if (text === '') return null;
  if (!DEADLINE_FILTERS.includes(text)) {
    throw validationError(`deadline must be one of ${DEADLINE_FILTERS.join(', ')}`, 'deadline');
  }
  return text;
}

/**
 * @param {unknown} value `''` (or absent) for the active list, `only` (or
 *   `archived`) for the Archive view
 * @returns {'' | 'only'} the archive mode
 * @throws {StoreError} VALIDATION_ERROR for a value outside the allowlist
 */
function normalizeArchiveFilter(value) {
  if (value === '' || value === null || value === undefined) return '';
  const text = String(value).trim().toLowerCase();
  if (text === '' || text === 'active') return '';
  if (text === 'only' || text === 'archived') return 'only';
  throw validationError('archive must be "" (active jobs) or "only" (the archive)', 'archive');
}

/**
 * @param {unknown} value a Salary bracket id from `SALARY_RANGES`
 * @returns {{ id: string, label: string, min: number, max: number | null } | null}
 *   the bracket, or null when the filter is not set
 * @throws {StoreError} VALIDATION_ERROR for an id outside the allowlist
 */
function normalizeSalaryRangeFilter(value) {
  const range = salaryRangeOf(value);
  if (range !== null) return range;
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  throw validationError(
    `salaryRange must be one of ${SALARY_RANGES.map((item) => item.id).join(', ')}`,
    'salaryRange',
  );
}

/**
 * Filter and sort the stored jobs. Returns a new array; the jobs themselves are
 * the stored records, so callers must not mutate them.
 *
 * Rejected jobs are the archive: they are in `data.jobs` like any other job, but
 * the list leaves them out unless `archive: 'only'` asks for them, so the active
 * view stays clean without anything being thrown away.
 * @param {Record<string, any>} data
 * @param {{
 *   stage?: string, q?: string, sort?: string, board?: string, folder?: string,
 *   sponsorship?: string, optCpt?: string, hasSalary?: boolean,
 *   isContract?: boolean, contractDuration?: string | number, source?: string,
 *   postedWithin?: string | number, deadline?: string, today?: string,
 *   location?: string, salaryRange?: string, archive?: string,
 *   columnFilters?: Record<string, { op: string, value?: string | number }>,
 * }} [filters] `today` (`YYYY-MM-DD`) is the day the date filters measure from;
 *   today's local date when it is left out; `archive: 'only'` lists the archive;
 *   `folder` keeps the rows whose source folder is that folder (its tag, so
 *   case and punctuation never matter); `q` looks in the title, company, notes,
 *   source folder and every academic field; `columnFilters` holds one condition
 *   per table column, keyed by column id, and every condition must hold;
 *   `board` is compared on the board a record resolves to (`recordBoardLabel`),
 *   so the clean name the dropdown offers finds every job of that board whatever
 *   raw bookmark title the folder gave it, and `NBER` finds every role saved in
 *   the `NBER` bookmark folder whatever site its link points at
 * @returns {Record<string, any>[]}
 * @throws {StoreError} VALIDATION_ERROR for an unknown filter, sort value or column condition
 */
export function listJobs(data, filters = {}) {
  const stage = typeof filters.stage === 'string' ? filters.stage.trim() : '';
  const board = typeof filters.board === 'string' ? filters.board.trim() : '';
  const folder = typeof filters.folder === 'string' ? filters.folder.trim() : '';
  const folderTag = sourceTagOf(folder);
  const q = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  const archive = normalizeArchiveFilter(filters.archive);
  const sort = typeof filters.sort === 'string' && filters.sort !== '' ? filters.sort : 'updated_desc';
  const sponsorship = normalizeSponsorshipFilter(filters.sponsorship);
  const optCpt = normalizeOptCptFilter(filters.optCpt);
  const hasSalary = isFlagOn(filters.hasSalary);
  const isContract = isFlagOn(filters.isContract);
  const contractDuration = normalizeContractDuration(filters.contractDuration);
  const source = normalizeSourceFilter(filters.source);
  const postedWithin = normalizePostedWithin(filters.postedWithin);
  const deadline = normalizeDeadlineFilter(filters.deadline);
  const location = typeof filters.location === 'string' ? filters.location.trim() : '';
  const salaryRange = normalizeSalaryRangeFilter(filters.salaryRange);
  const today = isValidDateOnly(filters.today) ? filters.today : todayLocalDate();
  let columnFilters;
  try {
    columnFilters = normalizeColumnFilters(filters.columnFilters);
  } catch (error) {
    if (!(error instanceof ColumnFilterError)) throw error;
    throw validationError(error.message, 'columnFilters');
  }

  const compare = SORT_COMPARATORS[sort];
  if (compare === undefined) {
    throw validationError(`sort must be one of ${SORTS.map((option) => option.id).join(', ')}`, 'sort');
  }
  if (stage !== '' && !isStage(stage)) {
    throw validationError(`stage must be one of ${STAGE_LIST}`, 'stage');
  }

  return data.jobs
    .filter((job) => {
      if (archive === 'only' ? !isArchived(job) : isArchived(job)) return false;
      if (stage !== '' && job.stage !== stage) return false;
      if (board !== '' && recordBoardKey(job) !== boardLabelKey(board)) return false;
      if (folder !== '' && sourceTagOf(job.sourceFolder) !== folderTag) return false;
      if (sponsorship !== null && !sponsorship.includes(job.sponsorshipStatus)) return false;
      if (optCpt !== null && !optCpt.includes(job.optCptStatus)) return false;
      if (hasSalary && job.salary.trim() === '') return false;
      if (isContract && job.isContract !== true) return false;
      if (contractDuration !== null && job.contractDurationMonths !== contractDuration) return false;
      if (source !== null && !source.includes(job.source)) return false;
      if (location !== '' && !matchesLocationFilter(job.location, location)) return false;
      if (salaryRange !== null && !salaryRangeIncludes(salaryRange, annualSalaryOf(job.salary))) return false;
      if (postedWithin !== null) {
        const age = daysSince(job.postedOn, today);
        if (age === null || age > postedWithin) return false;
      }
      if (deadline !== null) {
        const left = daysUntil(job.applicationDeadline, today);
        if (left === null) return false;
        if (deadline === 'upcoming' && left < 0) return false;
        if (deadline === 'due7' && (left < 0 || left > 7)) return false;
      }
      if (!matchesColumnFilters(job, columnFilters)) return false;
      if (q === '') return true;
      const academic = academicValuesOf(job);
      const haystack = [
        job.title, job.company, job.notes, job.sourceFolder,
        academic.pis, academic.department, academic.university,
        academic.expectedStartDate, academic.duration, academic.extensionRange,
      ].join('\n').toLowerCase();
      return haystack.includes(q);
    })
    .sort(compare);
}

/**
 * The boards that at least one job belongs to, with their job counts, A to Z.
 * The board a record belongs to is `recordBoardLabel`: the short form of its
 * board label, except that every role saved in the `NBER` bookmark folder counts
 * as the one `NBER` board whatever site its link points at. Labels that differ
 * only by case are one board: the first label seen (in job order) is shown. The
 * counts follow the list: active jobs only unless `archive: 'only'` asks for the
 * archive, so a board option never promises more rows than the list shows.
 * @param {Record<string, any>} data
 * @param {{ archive?: string }} [filters]
 * @returns {{ board: string, count: number }[]}
 */
export function listBoards(data, filters = {}) {
  const archive = normalizeArchiveFilter(filters.archive);
  /** @type {Map<string, { board: string, count: number }>} */
  const counts = new Map();
  for (const job of data.jobs) {
    if (archive === 'only' ? !isArchived(job) : isArchived(job)) continue;
    const board = recordBoardLabel(job);
    if (board === '') continue;
    const key = board.toLowerCase();
    const entry = counts.get(key);
    if (entry === undefined) counts.set(key, { board, count: 1 });
    else entry.count += 1;
  }
  return [...counts.values()].sort((a, b) => compareText(a.board, b.board));
}

/**
 * The source folders at least one job came from, with their job counts, A to
 * Z. Folders that differ only by case or punctuation are one folder: the first
 * label seen (in job order) is the one shown. The counts follow the list, like
 * `listBoards`: active jobs only unless `archive: 'only'` asks for the archive.
 * @param {Record<string, any>} data
 * @param {{ archive?: string }} [filters]
 * @returns {{ folder: string, count: number }[]}
 */
export function listFolders(data, filters = {}) {
  const archive = normalizeArchiveFilter(filters.archive);
  /** @type {Map<string, { folder: string, count: number }>} */
  const counts = new Map();
  for (const job of data.jobs) {
    if (archive === 'only' ? !isArchived(job) : isArchived(job)) continue;
    const folder = normalizeSourceFolder(job.sourceFolder);
    if (folder === '') continue;
    const key = sourceTagOf(folder);
    if (key === '') continue;
    const entry = counts.get(key);
    if (entry === undefined) counts.set(key, { folder, count: 1 });
    else entry.count += 1;
  }
  return [...counts.values()].sort((a, b) => compareText(a.folder, b.folder));
}

/**
 * The academic fields one bookmark item states. An item from the academic
 * folder that carries none falls back to reading its own title, so a snapshot
 * built before these fields existed still fills them in; an item from the jobs
 * folder never has its title read for academic facts.
 * @param {any} item one snapshot item
 * @param {string} folder the folder the bookmark was filed in, or ""
 * @returns {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }}
 */
function academicOfItem(item, folder) {
  const source = item !== null && typeof item === 'object' ? item : {};
  const stated = academicFieldsOf(source);
  const none = stated.pis.length === 0 && ACADEMIC_TEXT_FIELDS.every((field) => stated[field] === '');
  if (!none || folder === '') return stated;
  return academicFieldsOf(parseAcademicFields({ title: textOf(source.title) }));
}

/**
 * Fill in academic facts a record does not hold yet. Nothing is overwritten: a
 * PI, a department or a start date the row already has always wins, so a later
 * import can only add what a row is missing.
 * @param {Record<string, any>} job the stored record, mutated in place
 * @param {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }} academic the facts an import read
 * @returns {boolean} true when the record changed
 */
function fillAcademicFields(job, academic) {
  let changed = false;
  if (normalizePiList(job.pis).length === 0 && academic.pis.length > 0) {
    job.pis = normalizePiList(academic.pis);
    changed = true;
  }
  for (const field of ACADEMIC_TEXT_FIELDS) {
    if (textOf(job[field]) === '' && academic[field] !== '') {
      job[field] = academic[field];
      changed = true;
    }
  }
  return changed;
}

/**
 * True when a stored row is a raw alert an email or a feed pulled in - the role
 * the user has not vetted. A bookmark of the same link promotes that row.
 * @param {any} job a stored record
 * @returns {boolean}
 */
function isAlertRecord(job) {
  if (job === null || typeof job !== 'object') return false;
  return job.ingestOrigin === 'email_alert' || job.source === 'email_alert';
}

/**
 * Promote the rows of one bookmarked URL into the `conference` board: the role
 * the user saved by hand becomes the row, so the `Board = conference` filter
 * lists it and it is no longer a raw alert. The alert row is kept, not
 * replaced - its stage, notes, salary, location, academic fields, id and stage
 * history stay as they are, and only the source becomes the bookmark, with the
 * bookmark's own day and whatever academic facts its title states. When several
 * rows carry the same link (an alert pulled twice), the one that is kept is the
 * first bookmark already tracked, else the first alert, and the other alert
 * rows are removed with their stage events.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {string} url the normalized link a bookmark names
 * @param {any} item the snapshot item that bookmarked it
 * @param {string} now ISO timestamp, injectable for tests
 * @returns {{ promoted: number, removed: number }} rows promoted into a bookmark, and duplicate rows dropped
 */
function promoteBookmarkedUrl(data, url, item, now) {
  const matches = data.jobs.filter((job) => job.url === url);
  const alerts = matches.filter(isAlertRecord);
  if (alerts.length === 0) return { promoted: 0, removed: 0 };

  const keep = matches.find((job) => !isAlertRecord(job)) ?? alerts[0];
  if (isAlertRecord(keep)) {
    keep.source = 'brave_bookmarks';
    keep.ingestOrigin = '';
    if (keep.bookmarkedAt === null && isText(item.bookmarkedAt)) keep.bookmarkedAt = item.bookmarkedAt;
    const folder = normalizeSourceFolder(item.sourceFolder);
    if (textOf(keep.sourceFolder) === '' && folder !== '') {
      keep.sourceFolder = folder;
      keep.sourceTag = sourceTagOf(folder);
    }
    fillAcademicFields(keep, academicOfItem(item, folder));
    keep.updatedAt = now;
  }

  const gone = matches.filter((job) => job !== keep).map((job) => job.id);
  if (gone.length > 0) {
    const dropped = new Set(gone);
    data.jobs = data.jobs.filter((job) => !dropped.has(job.id));
    data.events = data.events.filter((event) => !dropped.has(event.jobId));
  }
  return { promoted: 1, removed: gone.length };
}

/**
 * Merge one bookmarks snapshot (see src/import/braveSnapshot.js) into the
 * document: insert the URLs that are not tracked yet, promote an alert row the
 * user has now bookmarked into the `conference` board (dropping any duplicate
 * alert row of the same link), attribute jobs that have no board yet, and fill
 * in the folder and academic facts of the academic-roles folder. Existing jobs
 * are never overwritten - stage, notes, dates and `updatedAt` stay as they are;
 * what an import may still fill in is an empty `sourceBoard` (never on a job
 * whose board the user chose by hand), an empty `sourceFolder`, and an academic
 * field the row does not state yet. The run is recorded as `lastImport`.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {{ items?: any[], boards?: any[] }} snapshot
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {{ startedAt: string, status: 'succeeded', found: number, inserted: number, skipped: number,
 *   attributed: number, promoted: number, removed: number }}
 */
export function mergeBookmarks(data, snapshot, now = nowIso()) {
  const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items) ? snapshot.items : [];
  const entries = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.boards) ? snapshot.boards : [];
  const index = buildBoardIndex(entries);
  const knownUrls = new Set(
    data.jobs.map((job) => job.url).filter((url) => typeof url === 'string' && url !== ''),
  );
  /** @type {Map<string, any>} the first item that names each usable url */
  const itemByUrl = new Map();
  for (const item of items) {
    const url = normalizeJobUrl(item === null || typeof item !== 'object' ? null : item.url);
    if (url !== null && !itemByUrl.has(url)) itemByUrl.set(url, item);
  }
  let inserted = 0;
  let skipped = 0;
  let promoted = 0;
  let removed = 0;

  for (const item of items) {
    const url = normalizeJobUrl(item === null || typeof item !== 'object' ? null : item.url);
    if (url === null) {
      skipped += 1;
      continue;
    }
    if (knownUrls.has(url)) {
      skipped += 1;
      const outcome = promoteBookmarkedUrl(data, url, item === null || typeof item !== 'object' ? {} : item, now);
      promoted += outcome.promoted;
      removed += outcome.removed;
      continue;
    }
    const company = deriveCompany(url);
    const title = isText(item.title) && !isPlaceholderTitle(item.title)
      ? item.title.trim()
      : (company !== '' ? company : UNTITLED_JOB);
    const board = normalizeBoardLabel(isText(item.board) ? item.board : attributeBoard(url, index));
    const folder = normalizeSourceFolder(item.sourceFolder);
    const job = makeJob(
      {
        title, company, url, stage: 'saved', location: '', salary: '', notes: '', appliedOn: null, nextActionOn: null,
        sourceBoard: board, sourceBoardUrl: '', sourceBoardManual: false,
        sourceFolder: folder, sourceTag: sourceTagOf(folder),
        ...academicOfItem(item, folder),
      },
      {
        id: data.nextJobId,
        source: 'brave_bookmarks',
        bookmarkedAt: isText(item.bookmarkedAt) ? item.bookmarkedAt : null,
        createdAt: now,
        updatedAt: now,
      },
    );
    data.nextJobId += 1;
    data.jobs.push(job);
    addEvent(data, job.id, null, 'saved', now);
    rememberAlert(data, alertIdentityOf(job));
    knownUrls.add(url);
    inserted += 1;
  }

  let attributed = 0;
  for (const job of data.jobs) {
    if (job.sourceBoard !== '' || job.sourceBoardManual === true || job.url === null) continue;
    const board = attributeBoard(job.url, index);
    if (board === '') continue;
    job.sourceBoard = board;
    attributed += 1;
  }

  for (const job of data.jobs) {
    if (job.url === null) continue;
    const item = itemByUrl.get(job.url);
    if (item === undefined) continue;
    const folder = normalizeSourceFolder(item.sourceFolder);
    if (textOf(job.sourceFolder) === '' && folder !== '') {
      job.sourceFolder = folder;
      job.sourceTag = sourceTagOf(folder);
    }
    fillAcademicFields(job, academicOfItem(item, folder));
  }

  const run = {
    startedAt: now, status: 'succeeded', found: items.length, inserted, skipped, attributed, promoted, removed,
  };
  data.lastImport = run;
  return run;
}

/**
 * True while a job came in from a job-alert email and has not been looked at
 * yet; `app.js` highlights those rows until the Inspect action opens the job.
 * @param {Record<string, any>} job
 * @returns {boolean}
 */
export function isNewAlert(job) {
  return job !== null && typeof job === 'object'
    && job.ingestOrigin === 'email_alert'
    && job.alertReviewedAt === null;
}

/**
 * Mark an imported alert job as reviewed, so its highlight goes away. The
 * review does not touch `updatedAt`: reading a lead is not editing it. The
 * job's URL and company + title fingerprint are added to the seen-alert
 * ledger, which a delete does not undo.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {number} id
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {boolean} true when the job was an unreviewed alert and is now reviewed
 */
export function markAlertReviewed(data, id, now = nowIso()) {
  const job = findJob(data, id);
  if (job === null || !isNewAlert(job)) return false;
  job.alertReviewedAt = now;
  rememberAlert(data, alertIdentityOf(job));
  return true;
}

/**
 * Merge parsed job-alert items (see src/domain/alertParser.js) into the
 * document. A URL that is already tracked is skipped and an existing job is
 * never overwritten: an alert import only ever adds new rows, as stage `Saved`
 * with `source` and `ingestOrigin` set to `email_alert` and `alertReviewedAt`
 * left null so the table can highlight them until they are reviewed. The run
 * is recorded as `lastAlertImport`.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {{ items?: any[] }} snapshot the parsed alert items
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {{ startedAt: string, status: 'succeeded', found: number, inserted: number, skipped: number, titles: string[] }}
 */
export function mergeAlerts(data, snapshot, now = nowIso()) {
  const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items) ? snapshot.items : [];
  const ledger = ledgerOf(data);
  const knownUrls = new Set([
    ...ledger.urls,
    ...data.jobs.map((job) => job.url).filter((url) => typeof url === 'string' && url !== ''),
  ]);
  const knownFingerprints = new Set(ledger.fingerprints);
  let inserted = 0;
  let skipped = 0;
  const titles = [];

  for (const item of items) {
    const source = item !== null && typeof item === 'object' ? item : {};
    const url = normalizeJobUrl(source.url);
    const statedCompany = isText(source.company) && !isPlaceholderTitle(source.company)
      ? source.company.trim().slice(0, 120)
      : '';
    const host = url === null ? '' : deriveCompany(url);
    const rawTitle = isText(source.title) ? source.title.trim() : '';
    // A caption such as "[image: Jobright.ai Job Icon]" is never a job: an item
    // that sends one is skipped rather than stored, so no row can be named after
    // a logo even when a feed or an older parser sends one. A blank title still
    // falls back to the company or the host, as it always has.
    if (rawTitle !== '' && isPlaceholderTitle(rawTitle)) {
      skipped += 1;
      continue;
    }
    const title = rawTitle !== ''
      ? rawTitle.slice(0, 200)
      : (statedCompany !== '' ? statedCompany : (host !== '' ? host : UNTITLED_JOB));
    // Only a company the alert actually names can form a fingerprint; a host
    // fallback would merge unrelated postings that share a title.
    const fingerprint = alertFingerprint(statedCompany !== '' && statedCompany !== host ? statedCompany : '', title);
    if (url === null || knownUrls.has(url) || (fingerprint !== '' && knownFingerprints.has(fingerprint))) {
      skipped += 1;
      continue;
    }
    const company = statedCompany !== '' ? statedCompany : host;
    const contractMonths = wholeNumberOrNull(source.contractDurationMonths, 1, MAX_CONTRACT_MONTHS);
    const job = makeJob(
      {
        title,
        company,
        url,
        stage: 'saved',
        location: textOf(source.location).trim().slice(0, 160),
        salary: textOf(source.salaryText ?? source.salary).trim().slice(0, 120),
        notes: '',
        appliedOn: null,
        nextActionOn: null,
        postedOn: isValidDateOnly(source.postedOn) ? source.postedOn : null,
        applicationDeadline: isValidDateOnly(source.applicationDeadline) ? source.applicationDeadline : null,
        sourceBoard: normalizeBoardLabel(source.sourceBoard),
        sourceBoardUrl: '',
        sourceBoardManual: false,
        minYearsExp: wholeNumberOrNull(source.minYearsExp, 0, MAX_YEARS_EXP),
        isContract: source.isContract === true || contractMonths !== null,
        contractDurationMonths: contractMonths,
        optCptStatus: OPT_CPT_STATUSES.includes(source.optCptStatus) ? source.optCptStatus : 'unknown',
        sponsorEvidence: textOf(source.sponsorEvidence).trim().slice(0, MAX_SPONSOR_EVIDENCE),
        sponsorshipStatus: SPONSORSHIP_STATUSES.includes(source.sponsorshipStatus) ? source.sponsorshipStatus : 'unknown',
        responsibilities: textOf(source.responsibilities)
          .replace(/\r\n?/g, '\n')
          .replace(CONTROL_CHARS, '')
          .trim()
          .slice(0, MAX_RESPONSIBILITIES),
        ingestOrigin: 'email_alert',
        alertReviewedAt: null,
      },
      { id: data.nextJobId, source: 'email_alert', bookmarkedAt: null, createdAt: now, updatedAt: now },
    );
    data.nextJobId += 1;
    data.jobs.push(job);
    addEvent(data, job.id, null, 'saved', now);
    rememberAlert(data, alertIdentityOf(job));
    knownUrls.add(url);
    if (fingerprint !== '') knownFingerprints.add(fingerprint);
    if (titles.length < MAX_RUN_TITLES) titles.push(job.title);
    inserted += 1;
  }

  const run = { startedAt: now, status: 'succeeded', found: items.length, inserted, skipped, titles };
  data.lastAlertImport = run;
  return run;
}

/**
 * Join the quoted sponsorship sentences as long as the whole quote fits the
 * sponsor-evidence ceiling: a sentence is kept, or left out, whole - never cut
 * in the middle.
 * @param {unknown} sentences the `authorization` list of one page result
 * @returns {string}
 */
function wholeSentencesOf(sentences) {
  if (!Array.isArray(sentences)) return '';
  let kept = '';
  for (const item of sentences) {
    const sentence = textOf(item).trim();
    if (sentence === '') continue;
    const next = kept === '' ? sentence : `${kept} ${sentence}`;
    if (next.length > MAX_SPONSOR_EVIDENCE) break;
    kept = next;
  }
  return kept;
}

/**
 * Fill in what the enrichment route read from a posting page. Only fields the
 * alert left empty are touched: a salary, a board or a sponsorship sentence the
 * email itself stated always wins, so nothing an import already said is
 * overwritten. The academic facts a PI-facing page states (PI(s), department,
 * university, expected start, duration, extension) fill an empty academic field
 * the same way. The numeric salary bounds stay in the route's answer and are not
 * stored, because the salary filter reads bounds off the salary text with the
 * same rules.
 *
 * The parse report is recorded for every link that answered, a failed fetch
 * included: `parseStatus` (`ok`, `unmatched`, `no-text-pdf`, `fetch-failed`,
 * `js-shell`),
 * `parseConfidence` and the short `parseSnippet` preview, so a row whose fields
 * stayed blank says why.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {any[]} results the `results` of POST /api/imports/job-pages, one entry per link
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {{ matched: number, updated: number }} how many rows a result named, and how many of those changed
 */
export function applyJobPageFacts(data, results, now = nowIso()) {
  const list = Array.isArray(results) ? results : [];
  const byUrl = new Map();
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue;
    if (entry.ok !== true && entry.ok !== false) continue;
    const url = normalizeJobUrl(entry.url);
    if (url !== null) byUrl.set(url, entry);
  }
  if (byUrl.size === 0) return { matched: 0, updated: 0 };

  let matched = 0;
  let updated = 0;
  for (const job of Array.isArray(data?.jobs) ? data.jobs : []) {
    if (job === null || typeof job !== 'object') continue;
    const facts = typeof job.url === 'string' ? byUrl.get(job.url) : undefined;
    if (facts === undefined) continue;
    matched += 1;
    let changed = false;

    if (facts.ok === true) {
      const board = normalizeBoardLabel(facts.board);
      if (job.sourceBoardManual !== true && textOf(job.sourceBoard) === '' && board !== '') {
        job.sourceBoard = board;
        changed = true;
      }
      const salary = textOf(facts.salaryRange).trim().slice(0, MAX_SALARY_TEXT);
      if (textOf(job.salary) === '' && salary !== '') {
        job.salary = salary;
        changed = true;
      }
      const evidence = wholeSentencesOf(facts.authorization);
      if (textOf(job.sponsorEvidence) === '' && evidence !== '') {
        job.sponsorEvidence = evidence;
        changed = true;
      }
      if (fillAcademicFields(job, academicFieldsOf(facts.academic))) changed = true;
    }

    const status = PARSE_STATUSES.includes(facts.parseStatus) ? facts.parseStatus : '';
    if (status !== '' && job.parseStatus !== status) {
      job.parseStatus = status;
      changed = true;
    }
    const confidence = parseConfidenceOf(facts.parseConfidence);
    if (confidence !== null && job.parseConfidence !== confidence) {
      job.parseConfidence = confidence;
      changed = true;
    }
    const snippet = singleLine(facts.snippet, MAX_PARSE_SNIPPET);
    if (snippet !== '' && job.parseSnippet !== snippet) {
      job.parseSnippet = snippet;
      changed = true;
    }
    if (changed) {
      job.updatedAt = now;
      updated += 1;
    }
  }
  return { matched, updated };
}

/**
 * Merge the alert feed the Google Apps Script bridge writes
 * (`apptracker-alerts.json`: `{ exportedAt, messages: [{ id, from, subject, date, body }] }`).
 * Every message is parsed with the same `parseAlertText` the pasted alerts and
 * `.eml` files use, message ids already in the seen-alert ledger are skipped
 * outright, and the remaining items go through `mergeAlerts`, so URLs and
 * fingerprints keep working exactly as they do for a Gmail pull.
 * @param {Record<string, any>} data the document, mutated in place
 * @param {string} jsonText the feed file's text
 * @param {{ now?: string }} [options] `now` is injectable for tests
 * @returns {{
 *   exportedAt: string, messages: number, skippedMessages: number, items: number,
 *   run: { startedAt: string, status: 'succeeded', found: number, inserted: number, skipped: number, titles: string[] },
 * }} what was read and what the merge did
 * @throws {StoreError} IMPORT_FAILED when the text is not an alerts feed
 */
export function importAlertFeedJson(data, jsonText, options = {}) {
  let parsed;
  try {
    parsed = JSON.parse(textOf(jsonText));
  } catch {
    throw new StoreError('IMPORT_FAILED', 'The alerts feed is not valid JSON.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.messages)) {
    throw new StoreError('IMPORT_FAILED', 'The file has no "messages" list, so it is not an AppTracker alerts feed.');
  }
  const now = isText(options?.now) ? options.now : nowIso();
  const ledger = ledgerOf(data);
  const seenIds = new Set(ledger.messageIds);
  const items = [];
  let messages = 0;
  let skippedMessages = 0;

  for (const raw of parsed.messages) {
    const message = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const id = isText(message.id) ? message.id.trim().slice(0, 200) : '';
    if (id !== '' && seenIds.has(id)) {
      skippedMessages += 1;
      continue;
    }
    const alert = parseAlertText(textOf(message.body ?? message.text), {
      from: textOf(message.from),
      subject: textOf(message.subject),
      date: textOf(message.date),
    });
    if (id !== '') {
      seenIds.add(id);
      if (ledger.messageIds.length < MAX_SEEN_ENTRIES) ledger.messageIds.push(id);
    }
    messages += 1;
    for (const item of alert.items) items.push(item);
  }

  const run = mergeAlerts(data, { items }, now);
  return {
    exportedAt: isText(parsed.exportedAt) ? parsed.exportedAt : '',
    messages,
    skippedMessages,
    items: items.length,
    run,
  };
}

/**
 * One-line summary of an alert import run, short enough for the banner:
 * `Added "Role A", "Role B" (+3 more) from alerts (2 skipped).`
 * @param {{ found?: number, inserted?: number, skipped?: number, titles?: string[] } | null} run
 * @returns {string}
 */
export function alertImportMessage(run) {
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const found = count(run?.found);
  const inserted = count(run?.inserted);
  const skipped = count(run?.skipped);
  const skippedText = skipped > 0 ? ` (${skipped} skipped)` : '';
  if (inserted === 0) return `No new jobs. ${found} alert links checked, all already tracked.`;
  const titles = (Array.isArray(run?.titles) ? run.titles : []).filter((title) => isText(title));
  const quoted = titles.slice(0, 2).map((title) => `"${title}"`).join(', ');
  const rest = inserted - Math.min(titles.length, 2);
  const more = rest > 0 ? ` (+${rest} more)` : '';
  if (quoted === '') return `Added ${inserted} new job${inserted === 1 ? '' : 's'} from alerts${skippedText}.`;
  return `Added ${quoted}${more} from alerts${skippedText}.`;
}

/** Columns of the CSV export, in order: Excel opens a spreadsheet, a script gets data. */
const CSV_COLUMNS = Object.freeze([
  Object.freeze({ header: 'Id', value: (job) => String(job.id) }),
  Object.freeze({ header: 'Title', value: (job) => job.title }),
  Object.freeze({ header: 'Company', value: (job) => job.company }),
  Object.freeze({ header: 'URL', value: (job) => job.url ?? '' }),
  Object.freeze({ header: 'Stage', value: (job) => STAGE_LABELS[job.stage] ?? job.stage }),
  Object.freeze({ header: 'Applied on', value: (job) => job.appliedOn ?? '' }),
  Object.freeze({ header: 'Next action', value: (job) => job.nextActionOn ?? '' }),
  Object.freeze({ header: 'Posted', value: (job) => job.postedOn ?? '' }),
  Object.freeze({ header: 'Deadline', value: (job) => job.applicationDeadline ?? '' }),
  Object.freeze({ header: 'Location', value: (job) => job.location }),
  Object.freeze({ header: 'Salary', value: (job) => job.salary }),
  Object.freeze({ header: 'Notes', value: (job) => job.notes }),
  Object.freeze({ header: 'Source', value: (job) => job.source }),
  Object.freeze({ header: 'Board', value: (job) => job.sourceBoard }),
  Object.freeze({ header: 'Bookmarked', value: (job) => job.bookmarkedAt ?? '' }),
  Object.freeze({ header: 'Created', value: (job) => job.createdAt }),
  Object.freeze({ header: 'Updated', value: (job) => job.updatedAt }),
  Object.freeze({ header: 'Board URL', value: (job) => job.sourceBoardUrl }),
  Object.freeze({ header: 'Contract', value: (job) => contractText(job) }),
  Object.freeze({
    header: 'Contract months',
    value: (job) => (job.contractDurationMonths === null ? '' : String(job.contractDurationMonths)),
  }),
  Object.freeze({
    header: 'Exp (yrs)',
    value: (job) => (job.minYearsExp === null ? '' : String(job.minYearsExp)),
  }),
  Object.freeze({ header: 'OPT/CPT', value: (job) => OPT_CPT_LABELS[job.optCptStatus] ?? 'Unknown' }),
  Object.freeze({ header: 'Sponsors', value: (job) => SPONSORSHIP_LABELS[job.sponsorshipStatus] ?? 'Unknown' }),
  Object.freeze({ header: 'Sponsor evidence', value: (job) => job.sponsorEvidence }),
  Object.freeze({ header: 'Responsibilities', value: (job) => job.responsibilities }),
  Object.freeze({ header: 'PI(s)', value: (job) => academicValuesOf(job).pis }),
  Object.freeze({ header: 'Department', value: (job) => academicValuesOf(job).department }),
  Object.freeze({ header: 'University', value: (job) => academicValuesOf(job).university }),
  Object.freeze({ header: 'Expected start', value: (job) => academicValuesOf(job).expectedStartDate }),
  Object.freeze({ header: 'Duration', value: (job) => academicValuesOf(job).duration }),
  Object.freeze({ header: 'Extension', value: (job) => academicValuesOf(job).extensionRange }),
  Object.freeze({ header: 'Folder', value: (job) => job.sourceFolder }),
]);

/**
 * @param {unknown} value
 * @returns {string} the value as one RFC 4180 cell
 */
function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * Render jobs as CSV. Rows are CRLF-terminated and carry a UTF-8 byte-order mark
 * so Excel reads accented text and line breaks correctly.
 * @param {Record<string, any>[]} jobs
 * @returns {string}
 */
export function toCsv(jobs) {
  const lines = [CSV_COLUMNS.map((column) => csvCell(column.header)).join(',')];
  for (const job of Array.isArray(jobs) ? jobs : []) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(column.value(job))).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * The document as a pretty-printed JSON backup. The same text is what
 * `public/seed.json` holds, so a backup can be imported or seeded unchanged.
 * @param {Record<string, any>} data
 * @returns {string}
 */
export function toJson(data) {
  return `${JSON.stringify({
    version: DATA_VERSION,
    nextJobId: data.nextJobId,
    nextEventId: data.nextEventId,
    jobs: data.jobs,
    events: data.events,
    lastImport: data.lastImport,
    lastAlertImport: data.lastAlertImport ?? null,
    seenAlerts: coerceSeenAlerts(data.seenAlerts),
  }, null, 2)}\n`;
}

/**
 * Parse a JSON backup (or a seed file) into a document.
 * @param {string} text
 * @returns {Record<string, any>}
 * @throws {StoreError} IMPORT_FAILED when the text is not a job document
 */
export function fromJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreError('IMPORT_FAILED', 'that file is not valid JSON');
  }
  return coerceData(parsed);
}


/**
 * Table column values and the condition menu each header offers.
 *
 * Every table column holds one kind of value, and each kind allows a fixed set
 * of operators. public/app.js builds the condition menu of a header from this
 * module and public/storage.js applies the same rules in listJobs, so the two
 * never disagree about which rule a column offers, what the user types into it
 * or what the typed value is compared with.
 *
 * Pure - no I/O, no clock - and served to the browser as
 * /src/domain/columnFilters.js, so the page, the data layer and the Node tests
 * import one definition.
 */

import { ACADEMIC_COLUMNS, academicValuesOf } from './academicFields.js';
import { normalizeBoardLabel } from './boards.js';
import { isValidDateOnly } from './dates.js';
import { annualSalaryOf } from './salary.js';
import { STAGE_LABELS } from './stages.js';

/** Display labels for the OPT/CPT tri-state. */
export const OPT_CPT_LABELS = Object.freeze({ yes: 'Yes', no: 'No', unknown: 'Unknown' });

/** Display labels for the sponsorship state. */
export const SPONSORSHIP_LABELS = Object.freeze({
  confirmed: 'Confirmed',
  likely: 'Likely',
  unknown: 'Unknown',
  unlikely: 'Unlikely',
});

/**
 * The Contract cell, the CSV export and the condition on that column all read
 * this wording.
 * @param {any} job
 * @returns {string} "Yes (12m)", "Yes" or "No"
 */
export function contractText(job) {
  if (job === null || typeof job !== 'object' || job.isContract !== true) return 'No';
  return job.contractDurationMonths === 12 ? 'Yes (12m)' : 'Yes';
}

/** Text rules: case-insensitive text comparisons plus the two empty rules. */
const TEXT_OPERATORS = Object.freeze(['contains', 'equals', 'startsWith', 'isEmpty', 'isNotEmpty']);

/** Rules for a number the row holds, or an amount read from its salary text. */
const NUMBER_OPERATORS = Object.freeze([
  'equals', 'greaterThan', 'lessThan', 'atLeast', 'atMost', 'isEmpty', 'isNotEmpty',
]);

/** Date rules: whole day comparisons plus the two empty rules. */
const DATE_OPERATORS = Object.freeze(['on', 'before', 'after', 'isEmpty', 'isNotEmpty']);

/**
 * The rules each kind of column offers, in the order the condition menu lists
 * them. The operator ids are the whitelist for `normalizeColumnFilters`.
 */
export const COLUMN_FILTER_OPERATORS = Object.freeze({
  text: TEXT_OPERATORS,
  number: NUMBER_OPERATORS,
  money: NUMBER_OPERATORS,
  date: DATE_OPERATORS,
});

/** The words the condition menu shows next to each operator. */
export const COLUMN_FILTER_OPERATOR_LABELS = Object.freeze({
  contains: 'contains',
  equals: 'equals',
  startsWith: 'starts with',
  isEmpty: 'is empty',
  isNotEmpty: 'is not empty',
  greaterThan: 'is greater than',
  lessThan: 'is less than',
  atLeast: 'is at least',
  atMost: 'is at most',
  on: 'is on',
  before: 'is before',
  after: 'is after',
});

/** The two rules that only ask whether the cell is blank, so they take no value. */
const EMPTY_OPERATORS = Object.freeze(['isEmpty', 'isNotEmpty']);

/**
 * Which kind of value each table column holds. Kept keyed by the column ids of
 * TABLE_COLUMNS in public/storage.js; a test asserts the two lists agree.
 */
export const COLUMN_FILTER_COLUMNS = Object.freeze({
  title: 'text',
  board: 'text',
  jobUrl: 'text',
  posted: 'date',
  deadline: 'date',
  salary: 'money',
  location: 'text',
  minYearsExp: 'number',
  isContract: 'text',
  optCpt: 'text',
  sponsors: 'text',
  stage: 'text',
  responsibilities: 'text',
  ...Object.fromEntries(ACADEMIC_COLUMNS.map((column) => [column.id, 'text'])),
  folder: 'text',
});

/** The column ids whose cell is one of the academic fields of a record. */
const ACADEMIC_COLUMN_IDS = new Set(ACADEMIC_COLUMNS.map((column) => column.id));

/** What a value of each kind has to look like, for the message a bad entry earns. */
const VALUE_TERMS = Object.freeze({
  text: 'text',
  number: 'a number',
  money: 'an amount such as 120000',
  date: 'a date',
});

/**
 * The one error this module throws: the filter object handed to
 * `normalizeColumnFilters` names a column, a rule or a value the rules do not
 * allow. public/storage.js turns it into a StoreError with field columnFilters.
 */
export class ColumnFilterError extends Error {
  /** @param {string} message plain sentence naming the entry that was refused */
  constructor(message) {
    super(message);
    this.name = 'ColumnFilterError';
  }
}

/**
 * @param {unknown} columnId
 * @returns {'text' | 'number' | 'money' | 'date' | null} the kind of value the column holds, or null for an unknown column
 */
export function columnFilterKindOf(columnId) {
  if (typeof columnId !== 'string') return null;
  return COLUMN_FILTER_COLUMNS[columnId] ?? null;
}

/**
 * @param {unknown} columnId
 * @returns {{ id: string, label: string }[]} the rules the condition menu offers for that column, in menu order
 */
export function columnFilterOperatorsFor(columnId) {
  const kind = columnFilterKindOf(columnId);
  if (kind === null) return [];
  return COLUMN_FILTER_OPERATORS[kind].map((id) => ({ id, label: COLUMN_FILTER_OPERATOR_LABELS[id] }));
}

/**
 * @param {unknown} op
 * @returns {boolean} true when the rule compares a typed value, false for the two empty rules and for no rule at all
 */
export function columnFilterNeedsValue(op) {
  return typeof op === 'string' && op !== '' && !EMPTY_OPERATORS.includes(op);
}

/**
 * @param {unknown} kind
 * @returns {string} what the value box of that kind accepts, for messages
 */
export function columnFilterValueHint(kind) {
  return VALUE_TERMS[kind] ?? 'text';
}

/**
 * Read an amount typed into a number or money condition. Commas, dollar signs
 * and spaces are ignored and a trailing k multiplies by a thousand, so 120000,
 * 120,000, $120000 and 120k are the same amount.
 * @param {unknown} text
 * @returns {number | null} the amount, or null when the text is not a number
 */
function amountOf(text) {
  if (typeof text !== 'string') return null;
  const match = /^(-?\d+(?:\.\d+)?)([kK])?$/.exec(text.replace(/[,$\s]/g, ''));
  if (match === null) return null;
  const amount = Number(match[1]) * (match[2] === undefined ? 1 : 1000);
  return Number.isFinite(amount) ? amount : null;
}

/**
 * What a condition on this column compares. A text column answers with the
 * wording the cells show, Salary answers with the typed salary text so the two
 * empty rules still see a cell that says DOE, a date column answers with its
 * day, and a row with nothing in the cell answers an empty string or null.
 * @param {any} job
 * @param {string} columnId
 * @returns {string | number | null}
 */
export function columnFilterValueOf(job, columnId) {
  const row = job !== null && typeof job === 'object' ? job : {};
  if (columnId === 'title') return typeof row.title === 'string' ? row.title : '';
  if (columnId === 'board') return normalizeBoardLabel(row.sourceBoard);
  if (columnId === 'jobUrl') return typeof row.url === 'string' ? row.url : '';
  if (columnId === 'posted') {
    return typeof row.postedOn === 'string' && row.postedOn !== '' ? row.postedOn : null;
  }
  if (columnId === 'deadline') {
    return typeof row.applicationDeadline === 'string' && row.applicationDeadline !== ''
      ? row.applicationDeadline
      : null;
  }
  if (columnId === 'salary') return typeof row.salary === 'string' ? row.salary : '';
  if (columnId === 'location') return typeof row.location === 'string' ? row.location : '';
  if (columnId === 'minYearsExp') {
    return typeof row.minYearsExp === 'number' && Number.isFinite(row.minYearsExp) ? row.minYearsExp : null;
  }
  if (columnId === 'isContract') return contractText(row);
  if (columnId === 'optCpt') return OPT_CPT_LABELS[row.optCptStatus] ?? 'Unknown';
  if (columnId === 'sponsors') return SPONSORSHIP_LABELS[row.sponsorshipStatus] ?? 'Unknown';
  if (columnId === 'stage') return STAGE_LABELS[row.stage] ?? String(row.stage ?? '');
  if (columnId === 'responsibilities') {
    return typeof row.responsibilities === 'string' ? row.responsibilities : '';
  }
  if (ACADEMIC_COLUMN_IDS.has(columnId)) return academicValuesOf(row)[columnId];
  if (columnId === 'folder') return typeof row.sourceFolder === 'string' ? row.sourceFolder : '';
  return null;
}

/**
 * Check one condition against the rules of its column and return it with its
 * value in the shape the matcher reads: text trimmed, a number as a number, a
 * date as its YYYY-MM-DD day. A condition whose value is blank is returned as
 * null, because it cannot narrow anything; anything the rules refuse throws.
 * @param {string} columnId
 * @param {unknown} condition
 * @returns {{ op: string, value: string | number } | null}
 * @throws {ColumnFilterError} for an unknown column or rule, or a value that does not fit the column
 */
function normalizeCondition(columnId, condition) {
  const kind = columnFilterKindOf(columnId);
  if (kind === null) {
    throw new ColumnFilterError(`columnFilters.${columnId} is not a table column`);
  }
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) {
    throw new ColumnFilterError(`columnFilters.${columnId} must be an object with op and value`);
  }
  const op = typeof condition.op === 'string' ? condition.op.trim() : '';
  if (!COLUMN_FILTER_OPERATORS[kind].includes(op)) {
    throw new ColumnFilterError(
      `columnFilters.${columnId}.op must be one of ${COLUMN_FILTER_OPERATORS[kind].join(', ')}`,
    );
  }
  if (!columnFilterNeedsValue(op)) return { op, value: '' };

  const raw = condition.value;
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new ColumnFilterError(`columnFilters.${columnId}.value must be ${columnFilterValueHint(kind)}`);
  }
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (text === '') return null;
  if (kind === 'text') return { op, value: text };
  if (kind === 'number' || kind === 'money') {
    const amount = amountOf(text);
    if (amount === null) {
      throw new ColumnFilterError(`columnFilters.${columnId}.value must be ${columnFilterValueHint(kind)}`);
    }
    return { op, value: amount };
  }
  if (!isValidDateOnly(text)) {
    throw new ColumnFilterError(`columnFilters.${columnId}.value must be a real date`);
  }
  return { op, value: text };
}

/**
 * Validate a whole column filter object, keyed by column id. The ids are the
 * table columns of TABLE_COLUMNS; a condition whose value is blank is left out,
 * and anything else the rules refuse throws.
 * @param {unknown} raw `{ [columnId]: { op, value } }`, or nothing at all
 * @returns {Record<string, { op: string, value: string | number }>}
 * @throws {ColumnFilterError} for an unknown column or rule, or a value that does not fit the column
 */
export function normalizeColumnFilters(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ColumnFilterError('columnFilters must be an object keyed by column id');
  }
  const normalized = {};
  for (const [columnId, condition] of Object.entries(raw)) {
    const kept = normalizeCondition(columnId, condition);
    if (kept !== null) normalized[columnId] = kept;
  }
  return normalized;
}

/**
 * @param {unknown} value
 * @returns {boolean} true when the cell holds nothing to compare
 */
function isEmptyValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

/**
 * @param {string} op one of the numeric rules
 * @param {number | null} value the amount or year count the row holds
 * @param {number} wanted the amount the condition asks for
 * @returns {boolean} false when the row holds no amount to compare
 */
function compareAmount(op, value, wanted) {
  if (value === null) return false;
  if (op === 'equals') return value === wanted;
  if (op === 'greaterThan') return value > wanted;
  if (op === 'lessThan') return value < wanted;
  if (op === 'atLeast') return value >= wanted;
  if (op === 'atMost') return value <= wanted;
  return false;
}

/**
 * @param {string} op one of the date rules
 * @param {string | null} value the day the row holds
 * @param {string} wanted the day the condition asks for
 * @returns {boolean} false when the row holds no day to compare
 */
function compareDate(op, value, wanted) {
  if (value === null) return false;
  if (op === 'on') return value === wanted;
  if (op === 'before') return value < wanted;
  if (op === 'after') return value > wanted;
  return false;
}

/**
 * Whether one job satisfies one condition on one column. An empty rule only
 * asks whether the cell is blank; every other rule needs a value the row
 * actually holds, so a job with no salary amount or no day never matches a
 * comparison.
 * @param {any} job
 * @param {string} columnId
 * @param {{ op: string, value: string | number }} condition a condition `normalizeColumnFilters` returned
 * @returns {boolean}
 */
export function matchesColumnFilter(job, columnId, condition) {
  const kind = columnFilterKindOf(columnId);
  if (kind === null || condition === null || typeof condition !== 'object') return true;
  const value = columnFilterValueOf(job, columnId);
  if (condition.op === 'isEmpty') return isEmptyValue(value);
  if (condition.op === 'isNotEmpty') return !isEmptyValue(value);
  if (kind === 'text') {
    const text = String(value ?? '').toLowerCase();
    const wanted = String(condition.value).toLowerCase();
    if (condition.op === 'contains') return text.includes(wanted);
    if (condition.op === 'equals') return text === wanted;
    if (condition.op === 'startsWith') return text.startsWith(wanted);
    return true;
  }
  if (kind === 'number') {
    return compareAmount(condition.op, typeof value === 'number' ? value : null, Number(condition.value));
  }
  if (kind === 'money') {
    return compareAmount(condition.op, annualSalaryOf(value), Number(condition.value));
  }
  if (kind === 'date') return compareDate(condition.op, value, String(condition.value));
  return true;
}

/**
 * @param {any} job
 * @param {Record<string, { op: string, value: string | number }>} filters conditions `normalizeColumnFilters` returned, keyed by column id
 * @returns {boolean} true when the job satisfies every condition
 */
export function matchesColumnFilters(job, filters) {
  if (filters === null || typeof filters !== 'object') return true;
  for (const [columnId, condition] of Object.entries(filters)) {
    if (!matchesColumnFilter(job, columnId, condition)) return false;
  }
  return true;
}

/**
 * Salary text parsing: one sort key for the free-text `salary` field.
 *
 * Pure - no I/O, no clock, no locale - so the same text always yields the same
 * annual amount. Currencies are not converted: the symbol is ignored, because
 * the app has no exchange rates and the parse is only used for sorting.
 */

/** First number in the text, optionally with a k/m suffix. */
const NUMBER_TOKEN = /\d[\d,]*(?:\.\d+)?\s*([kKmM])?/;

/** Period words, longest first, matched as whole words inside a short window. */
const PERIOD_WORD = /\b(annum|yearly|year|yr|monthly|month|mo|weekly|week|wk|daily|day|hourly|hour|hr)\b/;

/** Characters after the number that are searched for a period word. */
const PERIOD_WINDOW = 24;

/** Multipliers that turn a rate into a yearly amount. */
const PERIOD_MULTIPLIER = Object.freeze({
  annum: 1,
  yearly: 1,
  year: 1,
  yr: 1,
  monthly: 12,
  month: 12,
  mo: 12,
  weekly: 52,
  week: 52,
  wk: 52,
  daily: 260,
  day: 260,
  hourly: 2080,
  hour: 2080,
  hr: 2080,
});

/** A number under four figures with no period word is read as an hourly rate. */
const HOURLY_THRESHOLD = 1000;
const HOURS_PER_YEAR = 2080;

/**
 * @param {unknown} text a free-text salary such as "$130K–$145K", "$45/hr" or "DOE"
 * @returns {number | null} the whole annual amount, or null when nothing usable is there
 */
export function annualSalaryOf(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!/\d/.test(trimmed)) return null;

  const match = NUMBER_TOKEN.exec(trimmed);
  if (match === null) return null;

  const suffix = (match[1] ?? '').toLowerCase();
  const digits = match[0].replace(/[^\d.]/g, '');
  let amount = Number(digits);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (suffix === 'k') amount *= 1000;
  else if (suffix === 'm') amount *= 1000000;

  const after = trimmed.slice(match.index + match[0].length, match.index + match[0].length + PERIOD_WINDOW);
  const period = PERIOD_WORD.exec(after.toLowerCase());
  const multiplier = period === null
    ? (amount < HOURLY_THRESHOLD ? HOURS_PER_YEAR : 1)
    : PERIOD_MULTIPLIER[period[1]];

  const annual = amount * multiplier;
  if (!Number.isFinite(annual) || annual <= 0) return null;
  return Math.round(annual);
}

/**
 * The ceiling the Salary select stops at: the brackets end at $200K and nothing
 * a job page states is kept as a bound above it, so one odd figure cannot
 * stretch a filter bracket.
 */
export const MAX_SALARY_BOUND = 200_000;

/**
 * The brackets the Salary select offers, capped at $200K: the list ends with
 * "$150K–$200K" and there is no "$200K+" choice. Each bracket is half-open -
 * `min` included, `max` excluded - so a range that ends at $80K never shows up
 * in both "$60K–$80K" and "$80K–$100K".
 *
 * The top bracket has no upper bound (`max: null`) on purpose: the dropdown
 * stops at $200K, but a posting that pays more must still be reachable through
 * the filter, so "$150K–$200K" is where every amount from $150K up lands.
 */
export const SALARY_RANGES = Object.freeze([
  Object.freeze({ id: 'under_60', label: 'Under $60K', min: 0, max: 60000 }),
  Object.freeze({ id: '60_80', label: '$60K–$80K', min: 60000, max: 80000 }),
  Object.freeze({ id: '80_100', label: '$80K–$100K', min: 80000, max: 100000 }),
  Object.freeze({ id: '100_125', label: '$100K–$125K', min: 100000, max: 125000 }),
  Object.freeze({ id: '125_150', label: '$125K–$150K', min: 125000, max: 150000 }),
  Object.freeze({ id: '150_200', label: '$150K–$200K', min: 150000, max: null }),
]);

/**
 * @param {unknown} id a Salary select value
 * @returns {{ id: string, label: string, min: number, max: number | null } | null}
 *   the bracket, or null when the value is blank or not one of the ids
 */
export function salaryRangeOf(id) {
  if (typeof id !== 'string') return null;
  const key = id.trim();
  if (key === '') return null;
  return SALARY_RANGES.find((range) => range.id === key) ?? null;
}

/**
 * True when an annual amount falls inside a bracket. A job whose salary text
 * names no amount (`DOE`, empty) is outside every bracket.
 * @param {{ min: number, max: number | null } | null} range the chosen bracket
 * @param {number | null} annual the amount `annualSalaryOf` read, or null
 * @returns {boolean}
 */
export function salaryRangeIncludes(range, annual) {
  if (range === null || range === undefined) return true;
  if (typeof annual !== 'number' || !Number.isFinite(annual) || annual <= 0) return false;
  if (annual < range.min) return false;
  return range.max === null ? true : annual < range.max;
}

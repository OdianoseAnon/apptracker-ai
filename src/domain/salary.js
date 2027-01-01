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
 * The ceiling the Salary select stops at: the buckets end at $200K and nothing
 * a job page states is kept as a bound above it, so one odd figure cannot
 * stretch a filter bucket.
 */
export const MAX_SALARY_BOUND = 200_000;

/** Width of one Salary bucket: every option is a $10,000 range. */
export const SALARY_BUCKET_STEP = 10_000;

/** The lowest amount the first bucket starts at. */
export const MIN_SALARY_BUCKET = 10_000;

/** The filter value that asks for jobs whose salary names no amount. */
export const SALARY_UNKNOWN = 'unknown';

/**
 * The $10,000 buckets the Salary dropdown offers, from "$10k–$20k" up to
 * "$190k–$200k": `id` is the value of the `<option>`, `label` is its text,
 * `min` is included and `max` excluded, so no amount lands in two buckets.
 *
 * A parsed amount is read through `salaryBucketOf`, which clamps to the first
 * bucket below $20k and to the last one from $190k up: a posting that pays more
 * than the dropdown stops at is still reachable through "$190k–$200k", and a
 * small hourly rate is still reachable through "$10k–$20k". There is no
 * "$200k+" choice.
 */
export const SALARY_RANGES = Object.freeze(
  Array.from({ length: 19 }, (_, index) => {
    const low = MIN_SALARY_BUCKET * (index + 1);
    const high = low + SALARY_BUCKET_STEP;
    return Object.freeze({
      id: `${low / 1000}_${high / 1000}`,
      label: `$${low / 1000}k–$${high / 1000}k`,
      min: low,
      max: high,
    });
  }),
);

/**
 * The one choice that is not a range: jobs whose salary text names no amount
 * (`DOE`, blank). It sits between "Any" and the buckets in the dropdown and
 * matches exactly the jobs no bucket can reach.
 */
export const SALARY_UNKNOWN_RANGE = Object.freeze({ id: SALARY_UNKNOWN, label: 'Unknown', min: null, max: null });

/**
 * The exact options the Salary filter dropdown shows, in order: "Any" (the
 * empty value, no filtering), "Unknown", then "$10k–$20k" through
 * "$190k–$200k".
 */
export const SALARY_FILTER_OPTIONS = Object.freeze([
  Object.freeze({ id: '', label: 'Any' }),
  SALARY_UNKNOWN_RANGE,
  ...SALARY_RANGES,
]);

/**
 * @param {unknown} id a Salary select value
 * @returns {{ id: string, label: string, min: number | null, max: number | null } | null}
 *   the bucket (or the Unknown choice), or null when the value is blank or not one of the ids
 */
export function salaryRangeOf(id) {
  if (typeof id !== 'string') return null;
  const key = id.trim();
  if (key === '') return null;
  if (key === SALARY_UNKNOWN) return SALARY_UNKNOWN_RANGE;
  return SALARY_RANGES.find((range) => range.id === key) ?? null;
}

/**
 * The $10,000 bucket a yearly amount lands in. The bucket edges are half-open
 * (`min` included, `max` excluded); an amount under $10k lands in the first
 * bucket and one from $190k up lands in the last, so every parsed amount maps
 * into exactly one option the dropdown offers.
 * @param {unknown} annual the amount `annualSalaryOf` read
 * @returns {{ id: string, label: string, min: number, max: number } | null} the bucket, or null when there is no amount
 */
export function salaryBucketOf(annual) {
  if (typeof annual !== 'number' || !Number.isFinite(annual) || annual <= 0) return null;
  if (annual < MIN_SALARY_BUCKET) return SALARY_RANGES[0];
  const index = Math.floor(annual / SALARY_BUCKET_STEP) - 1;
  return SALARY_RANGES[Math.max(0, Math.min(index, SALARY_RANGES.length - 1))];
}

/**
 * The bucket a salary text maps into, for the Salary cell's dropdown.
 * @param {unknown} text a stored salary such as "$120K–$150K" or "DOE"
 * @returns {{ id: string, label: string, min: number, max: number } | null} the bucket, or null when the text names no amount
 */
export function salaryBucketOfText(text) {
  return salaryBucketOf(annualSalaryOf(text));
}

/**
 * True when an annual amount falls inside the chosen option. No option means
 * no filtering; the Unknown option matches exactly the jobs whose salary text
 * names no amount (`DOE`, blank), which no bucket can reach.
 * @param {{ id?: string, min: number | null, max: number | null } | null} range the chosen bucket or the Unknown option
 * @param {number | null} annual the amount `annualSalaryOf` read, or null
 * @returns {boolean}
 */
export function salaryRangeIncludes(range, annual) {
  if (range === null || range === undefined) return true;
  const known = typeof annual === 'number' && Number.isFinite(annual) && annual > 0;
  if (range.id === SALARY_UNKNOWN) return !known;
  if (!known) return false;
  const bucket = salaryBucketOf(annual);
  return bucket !== null && bucket.id === range.id;
}

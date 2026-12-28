/**
 * Date helpers.
 *
 * Timestamps are ISO-8601 UTC strings. "Date only" values (`appliedOn`,
 * `nextActionOn`) are local `YYYY-MM-DD` strings and are never passed through
 * `toISOString()`, which would shift the day near midnight.
 */

/** Microseconds between 1601-01-01 (WebKit/Chromium epoch) and 1970-01-01. */
const WEBKIT_EPOCH_OFFSET_MS = 11644473600000;
const ONE_DAY_MS = 86400000;

/** @returns {string} current UTC time as an ISO-8601 string */
export function nowIso() {
  return new Date().toISOString();
}

/**
 * Convert a Chromium bookmark `date_added` value to an ISO string.
 * @param {unknown} value microseconds since 1601-01-01 UTC, as string or number
 * @returns {string | null} ISO string, or null when the value is unusable
 */
export function webkitMicrosToIso(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const micros = Number(value);
  if (!Number.isFinite(micros) || micros <= 0) return null;
  const ms = micros / 1000 - WEBKIT_EPOCH_OFFSET_MS;
  if (ms <= 0 || ms > Date.now() + ONE_DAY_MS) return null;
  return new Date(ms).toISOString();
}

/**
 * @param {unknown} value
 * @returns {boolean} true only for a real calendar date in `YYYY-MM-DD` form
 */
export function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

/** @returns {string} today's date in the machine's local time as `YYYY-MM-DD` */
export function todayLocalDate() {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Whole days from 1970-01-01 to a `YYYY-MM-DD` date. Computing on UTC midnight
 * keeps the count exact across daylight-saving changes.
 * @param {string} value a valid `YYYY-MM-DD` date
 * @returns {number} the day number
 */
function dayNumber(value) {
  return Math.round(Date.parse(`${value}T00:00:00Z`) / ONE_DAY_MS);
}

/**
 * The UTC calendar day of a timestamp, as `YYYY-MM-DD`.
 * @param {unknown} value an ISO-8601 timestamp or any string `Date.parse` accepts (an email `Date` header)
 * @returns {string | null} the day, or null when the value is not a usable timestamp
 */
export function isoDateOnly(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  const day = new Date(ms).toISOString().slice(0, 10);
  return isValidDateOnly(day) ? day : null;
}

/**
 * Shift a date by a number of days.
 * @param {unknown} dateStr `YYYY-MM-DD`
 * @param {number} days whole days to add (negative to go back)
 * @returns {string | null} the shifted `YYYY-MM-DD` date, or null when either input is unusable
 */
export function addDays(dateStr, days) {
  if (!isValidDateOnly(dateStr) || !Number.isInteger(days)) return null;
  const shifted = new Date((dayNumber(dateStr) + days) * ONE_DAY_MS);
  const value = shifted.toISOString().slice(0, 10);
  return isValidDateOnly(value) ? value : null;
}

/**
 * How many whole days ago a date was. A date in the future counts as 0, so
 * "posted today" and "posted tomorrow" both read as Today.
 * @param {unknown} dateStr the date to measure, `YYYY-MM-DD`
 * @param {string} [today] the reference day, `YYYY-MM-DD`; today's local date by default
 * @returns {number | null} an integer >= 0, or null when either value is not a real date
 */
export function daysSince(dateStr, today = todayLocalDate()) {
  if (!isValidDateOnly(dateStr) || !isValidDateOnly(today)) return null;
  const difference = dayNumber(today) - dayNumber(dateStr);
  return difference < 0 ? 0 : difference;
}

/**
 * How many days are left until a date. Negative means the date has passed.
 * @param {unknown} dateStr the date to measure, `YYYY-MM-DD`
 * @param {string} [today] the reference day, `YYYY-MM-DD`; today's local date by default
 * @returns {number | null} a signed integer (0 = today), or null when either value is not a real date
 */
export function daysUntil(dateStr, today = todayLocalDate()) {
  if (!isValidDateOnly(dateStr) || !isValidDateOnly(today)) return null;
  return dayNumber(dateStr) - dayNumber(today);
}

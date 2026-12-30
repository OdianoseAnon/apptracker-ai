/**
 * US places for the Location dropdowns: the 50 states plus DC, a short city
 * list per state, "Remote" and "Unknown", and the matcher that compares a job's
 * stored location with what the filter holds.
 *
 * Pure - no I/O, no network, no clock - and served to the browser as
 * /src/domain/usLocations.js, so the state dropdown, the state-filtered city
 * dropdown, the table cell and the filter in public/storage.js all read one
 * dataset that needs no external lookup: every option is bundled here.
 */

/** State codes and names, so "Austin, TX" and "Austin, Texas" are one place. */
const STATE_NAMES = Object.freeze({
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
});

/** The cities offered for each state: the biggest metros plus the capital. */
const CITIES_BY_STATE = Object.freeze({
  AK: ['Anchorage', 'Fairbanks', 'Juneau'],
  AL: ['Birmingham', 'Huntsville', 'Mobile', 'Montgomery'],
  AR: ['Bentonville', 'Fayetteville', 'Fort Smith', 'Little Rock'],
  AZ: ['Chandler', 'Mesa', 'Phoenix', 'Scottsdale', 'Tempe', 'Tucson'],
  CA: ['Bakersfield', 'Fresno', 'Irvine', 'Long Beach', 'Los Angeles', 'Oakland', 'Palo Alto', 'Sacramento', 'San Diego', 'San Francisco', 'San Jose', 'Santa Clara', 'Sunnyvale'],
  CO: ['Aurora', 'Boulder', 'Colorado Springs', 'Denver', 'Fort Collins'],
  CT: ['Bridgeport', 'Hartford', 'New Haven', 'Stamford'],
  DC: ['Washington'],
  DE: ['Dover', 'Newark', 'Wilmington'],
  FL: ['Fort Lauderdale', 'Jacksonville', 'Miami', 'Orlando', 'St. Petersburg', 'Tallahassee', 'Tampa'],
  GA: ['Alpharetta', 'Atlanta', 'Augusta', 'Columbus', 'Macon', 'Savannah'],
  HI: ['Hilo', 'Honolulu'],
  IA: ['Cedar Rapids', 'Davenport', 'Des Moines', 'Iowa City'],
  ID: ['Boise', 'Idaho Falls', 'Meridian'],
  IL: ['Aurora', 'Chicago', 'Evanston', 'Naperville', 'Peoria', 'Springfield'],
  IN: ['Bloomington', 'Carmel', 'Fort Wayne', 'Indianapolis', 'South Bend'],
  KS: ['Kansas City', 'Overland Park', 'Topeka', 'Wichita'],
  KY: ['Bowling Green', 'Frankfort', 'Lexington', 'Louisville'],
  LA: ['Baton Rouge', 'Lafayette', 'New Orleans', 'Shreveport'],
  MA: ['Boston', 'Cambridge', 'Springfield', 'Waltham', 'Worcester'],
  MD: ['Annapolis', 'Baltimore', 'Bethesda', 'Rockville', 'Silver Spring'],
  ME: ['Augusta', 'Bangor', 'Portland'],
  MI: ['Ann Arbor', 'Detroit', 'Grand Rapids', 'Lansing', 'Troy'],
  MN: ['Bloomington', 'Duluth', 'Minneapolis', 'Rochester', 'Saint Paul'],
  MO: ['Columbia', 'Kansas City', 'Springfield', 'St. Louis'],
  MS: ['Biloxi', 'Gulfport', 'Hattiesburg', 'Jackson'],
  MT: ['Billings', 'Bozeman', 'Helena', 'Missoula'],
  NC: ['Asheville', 'Chapel Hill', 'Charlotte', 'Durham', 'Greensboro', 'Raleigh', 'Winston-Salem'],
  ND: ['Bismarck', 'Fargo', 'Grand Forks'],
  NE: ['Bellevue', 'Lincoln', 'Omaha'],
  NH: ['Concord', 'Manchester', 'Nashua'],
  NJ: ['Edison', 'Hoboken', 'Jersey City', 'Newark', 'Princeton', 'Trenton'],
  NM: ['Albuquerque', 'Las Cruces', 'Santa Fe'],
  NV: ['Carson City', 'Henderson', 'Las Vegas', 'Reno'],
  NY: ['Albany', 'Brooklyn', 'Buffalo', 'Ithaca', 'New York', 'Rochester', 'Syracuse'],
  OH: ['Akron', 'Cincinnati', 'Cleveland', 'Columbus', 'Dayton', 'Toledo'],
  OK: ['Norman', 'Oklahoma City', 'Tulsa'],
  OR: ['Bend', 'Eugene', 'Portland', 'Salem'],
  PA: ['Allentown', 'Harrisburg', 'Philadelphia', 'Pittsburgh', 'State College'],
  RI: ['Newport', 'Providence', 'Warwick'],
  SC: ['Charleston', 'Columbia', 'Greenville', 'Spartanburg'],
  SD: ['Pierre', 'Rapid City', 'Sioux Falls'],
  TN: ['Chattanooga', 'Franklin', 'Knoxville', 'Memphis', 'Nashville'],
  TX: ['Arlington', 'Austin', 'Dallas', 'El Paso', 'Fort Worth', 'Houston', 'Irving', 'Plano', 'Round Rock', 'San Antonio'],
  UT: ['Lehi', 'Ogden', 'Provo', 'Salt Lake City'],
  VA: ['Alexandria', 'Arlington', 'Norfolk', 'Reston', 'Richmond', 'Virginia Beach'],
  VT: ['Burlington', 'Montpelier', 'Rutland'],
  WA: ['Bellevue', 'Redmond', 'Seattle', 'Spokane', 'Tacoma', 'Vancouver'],
  WI: ['Green Bay', 'Kenosha', 'Madison', 'Milwaukee'],
  WV: ['Charleston', 'Huntington', 'Morgantown'],
  WY: ['Casper', 'Cheyenne', 'Laramie'],
});

/** The one non-city choice: a job that says it is remote wherever it sits. */
export const REMOTE_LOCATION = 'Remote';

/** The choice for a job whose location states no place at all. */
export const UNKNOWN_LOCATION = 'Unknown';

/** Ways an alert says a job is not tied to one office. */
const REMOTE_WORDS = /\b(?:remote|work from home|wfh|anywhere|telecommut\w*)\b/i;

/** Every choice the Location autocomplete list offers: Remote first, then A-Z. */
export const US_CITY_STATES = Object.freeze([
  REMOTE_LOCATION,
  ...Object.entries(CITIES_BY_STATE)
    .flatMap(([code, cities]) => cities.map((city) => `${city}, ${code}`))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
]);

/**
 * The 50 states plus DC, A to Z by state name: `value` is the two-letter code
 * the dropdowns send, `label` is the state name they show. This is the bundled
 * dataset behind the Location dropdowns, so no external lookup is needed.
 */
export const US_STATE_OPTIONS = Object.freeze(
  Object.entries(STATE_NAMES)
    .map(([code, name]) => Object.freeze({ value: code, label: name }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)),
);

/**
 * The exact options the Location filter dropdown shows, in order: "Any" (the
 * empty value, no filtering), "Remote", "Unknown", then the 50 states and DC.
 * A state choice may be narrowed further by the city dropdown, whose value is a
 * "City, ST" pair the same filter matches.
 */
export const US_LOCATION_FILTER_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Any' }),
  Object.freeze({ value: REMOTE_LOCATION, label: REMOTE_LOCATION }),
  Object.freeze({ value: UNKNOWN_LOCATION, label: UNKNOWN_LOCATION }),
  ...US_STATE_OPTIONS,
]);

/**
 * The options the Location cell dropdown of the table shows: "Unknown" (the
 * empty value, a job that states no place), "Remote", then the states.
 */
export const US_LOCATION_CELL_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Unknown' }),
  Object.freeze({ value: REMOTE_LOCATION, label: REMOTE_LOCATION }),
  ...US_STATE_OPTIONS,
]);

/**
 * @param {unknown} code a two-letter state code
 * @returns {string} the state name, or "" when the code is not one of the 50 states or DC
 */
export function usStateNameOf(code) {
  const key = String(code ?? '').trim().toUpperCase();
  return STATE_NAMES[key] ?? '';
}

/**
 * The city choices the city dropdown offers once a state is chosen.
 * @param {unknown} code a two-letter state code
 * @returns {{ value: string, label: string }[]} "City, ST" pairs, A to Z, or [] for an unknown code
 */
export function usCitiesOf(code) {
  const key = String(code ?? '').trim().toUpperCase();
  const cities = CITIES_BY_STATE[key];
  if (!Array.isArray(cities)) return [];
  return cities.map((city) => ({ value: `${city}, ${key}`, label: city }));
}

/**
 * The Location cell's selected option for a stored location: the state code the
 * location names, "Remote" for remote wording, or "" when it names no place.
 * The trailing code is read first, so "Washington, DC" is DC and not the state
 * of Washington; state names and then bare state codes are tried after it.
 * @param {unknown} location the job's stored `location` text
 * @returns {string} a state code, "Remote", or ""
 */
export function locationChoiceOf(location) {
  const text = tidy(location);
  if (text === '') return '';
  if (REMOTE_WORDS.test(text)) return REMOTE_LOCATION;
  const trailing = /(?:^|[,\s])([a-z]{2})$/.exec(text);
  if (trailing !== null) {
    const code = trailing[1].toUpperCase();
    if (STATE_NAMES[code] !== undefined) return code;
  }
  const names = Object.entries(STATE_NAMES).sort((a, b) => b[1].length - a[1].length);
  for (const [code, name] of names) {
    if (hasWord(text, name.toLowerCase())) return code;
  }
  for (const code of Object.keys(STATE_NAMES)) {
    if (hasWord(text, code.toLowerCase())) return code;
  }
  return '';
}

/**
 * The value a Location cell stores for a chosen option: the state's name for a
 * state code ("TX" -> "Texas"), "Remote" for Remote and "" for Unknown. A state
 * name stores the full word so the CSV, the PDF and the inspector read it.
 * @param {unknown} choice a value from `US_LOCATION_CELL_OPTIONS`
 * @returns {string}
 */
export function locationValueOf(choice) {
  const key = String(choice ?? '').trim();
  if (key === '' || key === UNKNOWN_LOCATION) return '';
  if (key === REMOTE_LOCATION) return REMOTE_LOCATION;
  return usStateNameOf(key) || key;
}

/**
 * Lookup from what the user may type for a state - its two-letter code or its
 * name - to both spellings, so "Austin, TX", "Austin, Texas" and "Texas" all
 * land on the same place.
 */
const STATE_LOOKUP = new Map(
  Object.entries(STATE_NAMES).flatMap(([code, name]) => {
    const entry = { code: code.toLowerCase(), name: name.toLowerCase() };
    return [[entry.code, entry], [entry.name, entry]];
  }),
);

/**
 * @param {unknown} value any filter or location text
 * @returns {string} lowercased, single-spaced text
 */
function tidy(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * @param {string} text
 * @returns {string} the text with RegExp metacharacters escaped
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * @param {string} haystack lowercased text
 * @param {string} word lowercased word or phrase
 * @returns {boolean} true when the word appears as a whole word
 */
function hasWord(haystack, word) {
  if (word === '') return false;
  return new RegExp(`\\b${escapeRegExp(word)}\\b`).test(haystack);
}

/**
 * True when a job's stored location satisfies the Location filter. "Remote"
 * matches any wording that says the job is not in an office, "Unknown" matches
 * exactly the jobs whose location is blank, a "City, ST" pair matches that city
 * with either the state code or the state name ("Austin, TX", "Austin, Texas",
 * "Austin, TX (Hybrid)"), and a bare state code or name matches any job in that
 * state. Anything else is a plain case-insensitive substring match, the way
 * Search works.
 * @param {unknown} jobLocation the job's `location` text
 * @param {unknown} filter what the Location filter holds
 * @returns {boolean}
 */
export function matchesLocationFilter(jobLocation, filter) {
  const wanted = tidy(filter);
  if (wanted === '') return true;
  const actual = tidy(jobLocation);
  if (wanted === tidy(UNKNOWN_LOCATION)) return actual === '';
  if (actual === '') return false;
  if (wanted === tidy(REMOTE_LOCATION)) return REMOTE_WORDS.test(actual);

  const pair = /^([^,]+?)\s*,\s*(.+)$/.exec(wanted);
  if (pair === null) {
    const state = STATE_LOOKUP.get(wanted);
    if (state !== undefined) return hasWord(actual, state.code) || hasWord(actual, state.name);
    return actual.includes(wanted);
  }

  const city = pair[1].trim();
  const state = STATE_LOOKUP.get(pair[2].trim());
  if (city === '' || state === undefined) return actual.includes(wanted);
  if (!hasWord(actual, city)) return false;
  return hasWord(actual, state.code) || hasWord(actual, state.name);
}

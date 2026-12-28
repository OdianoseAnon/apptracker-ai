/**
 * US places for the Location filter: a small fixed list of "City, ST" pairs
 * plus "Remote", and the matcher that compares a job's free-text location with
 * what the filter holds.
 *
 * Pure - no I/O, no network, no clock - and served to the browser as
 * /src/domain/usLocations.js, so the datalist in the page and the filter in
 * public/storage.js read one dataset. The list is a convenience for the
 * dropdown, not a limit: the filter also accepts any text typed by hand.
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

/** Ways an alert says a job is not tied to one office. */
const REMOTE_WORDS = /\b(?:remote|work from home|wfh|anywhere|telecommut\w*)\b/i;

/** Every choice the Location datalist offers: Remote first, then A-Z. */
export const US_CITY_STATES = Object.freeze([
  REMOTE_LOCATION,
  ...Object.entries(CITIES_BY_STATE)
    .flatMap(([code, cities]) => cities.map((city) => `${city}, ${code}`))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
]);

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
 * matches any wording that says the job is not in an office. A "City, ST" pair
 * matches that city with either the state code or the state name ("Austin,
 * TX", "Austin, Texas", "Austin, TX (Hybrid)"), and a bare state code or name
 * matches any job in that state. Anything else typed by hand is a plain
 * case-insensitive substring match, the way Search works.
 * @param {unknown} jobLocation the job's `location` text
 * @param {unknown} filter what the Location filter holds
 * @returns {boolean}
 */
export function matchesLocationFilter(jobLocation, filter) {
  const wanted = tidy(filter);
  if (wanted === '') return true;
  const actual = tidy(jobLocation);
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

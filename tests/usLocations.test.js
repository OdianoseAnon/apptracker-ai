import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_LOCATION,
  UNKNOWN_LOCATION,
  US_CITY_STATES,
  US_LOCATION_CELL_OPTIONS,
  US_LOCATION_FILTER_OPTIONS,
  US_STATE_OPTIONS,
  locationChoiceOf,
  locationValueOf,
  matchesLocationFilter,
  usCitiesOf,
  usStateNameOf,
} from '../src/domain/usLocations.js';

test('US_CITY_STATES offers Remote first and then City, ST pairs in A-Z order', () => {
  assert.equal(US_CITY_STATES[0], REMOTE_LOCATION);
  assert.equal(REMOTE_LOCATION, 'Remote');
  const places = US_CITY_STATES.slice(1);
  assert.ok(places.length > 100, 'the datalist covers every state');
  assert.deepEqual([...places].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), places, 'sorted once, for every browser');
  for (const place of places) {
    assert.match(place, /^[A-Z][^,]+(?: [^,]+)*, [A-Z]{2}$/, `${place} reads "City, ST"`);
  }
  assert.equal(new Set(places).size, places.length, 'no place is listed twice');
  for (const expected of ['Austin, TX', 'New York, NY', 'Seattle, WA', 'Washington, DC', 'San Francisco, CA']) {
    assert.ok(places.includes(expected), `${expected} is offered`);
  }
});

test('matchesLocationFilter matches a City, ST pair by city and state, Remote by wording, and text as typed', () => {
  assert.equal(matchesLocationFilter('Austin, TX', ''), true, 'no filter means every job');
  assert.equal(matchesLocationFilter('', 'Austin, TX'), false, 'a job with no location never matches a place');
  assert.equal(matchesLocationFilter('', 'Remote'), false);

  assert.equal(matchesLocationFilter('Austin, TX', 'Austin, TX'), true);
  assert.equal(matchesLocationFilter('austin, tx (hybrid)', 'Austin, TX'), true);
  assert.equal(matchesLocationFilter('Austin, Texas', 'austin, tx'), true, 'the state name is the same state');
  assert.equal(matchesLocationFilter('Austin, TX', 'Austin, Texas'), true, 'the filter may be typed with the state name');
  assert.equal(matchesLocationFilter('Austin, MN', 'Austin, TX'), false);
  assert.equal(matchesLocationFilter('Round Rock, TX', 'Austin, TX'), false, 'the city must be the one asked for');
  assert.equal(matchesLocationFilter('Somerset, NJ', 'Somerset, NJ'), true);

  assert.equal(matchesLocationFilter('Remote', 'Remote'), true);
  assert.equal(matchesLocationFilter('Remote (US)', 'remote'), true);
  assert.equal(matchesLocationFilter('Work from home', 'Remote'), true);
  assert.equal(matchesLocationFilter('Austin, TX', 'Remote'), false);

  assert.equal(matchesLocationFilter('Austin, TX', 'TX'), true, 'a bare state code matches every job in it');
  assert.equal(matchesLocationFilter('Austin, TX', 'Texas'), true, 'a bare state name matches too');
  assert.equal(matchesLocationFilter('Austin, TX', 'district of columbia'), false);
  assert.equal(matchesLocationFilter('Albany, NY', 'Texas'), false);

  assert.equal(matchesLocationFilter('Somerset, NJ', 'NJ'), true);
  assert.equal(matchesLocationFilter('Somerset, NJ', 'zz'), false, 'text that is not a place is a substring match');
  assert.equal(matchesLocationFilter('Somerset, NJ', 'somerset'), true);
  assert.equal(matchesLocationFilter(null, 'Remote'), false);
  assert.equal(matchesLocationFilter(undefined, ''), true);
});

test('US_STATE_OPTIONS is the 50 states plus DC, A to Z, and the dropdowns are built from it', () => {
  assert.equal(US_STATE_OPTIONS.length, 51, '50 states and DC');
  const labels = US_STATE_OPTIONS.map((option) => option.label);
  assert.deepEqual([...labels].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), labels, 'sorted by state name');
  assert.equal(new Set(US_STATE_OPTIONS.map((option) => option.value)).size, 51, 'no state code twice');
  for (const code of ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
    'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH',
    'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC']) {
    assert.ok(US_STATE_OPTIONS.some((option) => option.value === code), `${code} is offered`);
  }
  assert.equal(usStateNameOf('tx'), 'Texas');
  assert.equal(usStateNameOf('DC'), 'District of Columbia');
  assert.equal(usStateNameOf('ZZ'), '');

  assert.deepEqual(
    US_LOCATION_FILTER_OPTIONS.slice(0, 3),
    [{ value: '', label: 'Any' }, { value: 'Remote', label: 'Remote' }, { value: 'Unknown', label: 'Unknown' }],
  );
  assert.equal(US_LOCATION_FILTER_OPTIONS.length, 54, 'Any, Remote, Unknown and the 51 states');
  assert.deepEqual(US_LOCATION_CELL_OPTIONS.slice(0, 2), [
    { value: '', label: 'Unknown' },
    { value: 'Remote', label: 'Remote' },
  ]);
  assert.equal(US_LOCATION_CELL_OPTIONS.length, 53);
  assert.deepEqual(usCitiesOf('TX').slice(0, 2), [
    { value: 'Arlington, TX', label: 'Arlington' },
    { value: 'Austin, TX', label: 'Austin' },
  ]);
  assert.deepEqual(usCitiesOf('ZZ'), []);
});

test('the state-filtered city choices are "City, ST" values the filter matches', () => {
  const cities = usCitiesOf('TX');
  assert.equal(cities.some((city) => city.value === 'Austin, TX' && city.label === 'Austin'), true);
  for (const city of cities) {
    assert.equal(matchesLocationFilter('Austin, TX', city.value), city.value === 'Austin, TX');
    assert.equal(matchesLocationFilter('Austin, TX', 'TX'), true, 'the whole state still matches');
  }
});

test('locationChoiceOf reads a stored location back into the dropdown option, and locationValueOf stores it', () => {
  assert.equal(locationChoiceOf('Austin, TX'), 'TX');
  assert.equal(locationChoiceOf('Austin, Texas'), 'TX', 'the state name is the same state');
  assert.equal(locationChoiceOf('New York, NY (Hybrid)'), 'NY');
  assert.equal(locationChoiceOf('Washington, DC'), 'DC', 'the trailing code wins over the state of Washington');
  assert.equal(locationChoiceOf('Remote (US)'), 'Remote');
  assert.equal(locationChoiceOf('Work from home'), 'Remote');
  assert.equal(locationChoiceOf(''), '');
  assert.equal(locationChoiceOf(null), '');
  assert.equal(locationChoiceOf('Toronto, ON'), '', 'a place outside the US picks Unknown');

  assert.equal(locationValueOf('TX'), 'Texas');
  assert.equal(locationValueOf('DC'), 'District of Columbia');
  assert.equal(locationValueOf('Remote'), 'Remote');
  assert.equal(locationValueOf(''), '');
  assert.equal(locationValueOf(UNKNOWN_LOCATION), '');
  assert.equal(locationChoiceOf(locationValueOf('TX')), 'TX', 'storing and reading back is one state');
});

test('Unknown matches exactly the jobs whose location is blank', () => {
  assert.equal(UNKNOWN_LOCATION, 'Unknown');
  assert.equal(matchesLocationFilter('', 'Unknown'), true);
  assert.equal(matchesLocationFilter(null, 'Unknown'), true);
  assert.equal(matchesLocationFilter('Austin, TX', 'Unknown'), false);
  assert.equal(matchesLocationFilter('Remote', 'Unknown'), false);
  assert.equal(matchesLocationFilter('', 'Unknown'), true, 'a blank job is unknown whatever the filter case');
  assert.equal(matchesLocationFilter('', 'unknown'), true);
});

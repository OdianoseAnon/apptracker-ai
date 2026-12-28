import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_LOCATION,
  US_CITY_STATES,
  matchesLocationFilter,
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

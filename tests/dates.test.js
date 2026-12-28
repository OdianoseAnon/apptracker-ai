import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  daysSince,
  daysUntil,
  isoDateOnly,
  nowIso,
  webkitMicrosToIso,
  isValidDateOnly,
  todayLocalDate,
} from '../src/domain/dates.js';

test('webkitMicrosToIso converts the known Chromium bookmark timestamp', () => {
  assert.equal(webkitMicrosToIso('13442465399389775'), '2026-12-23T02:09:59.389Z');
  assert.equal(webkitMicrosToIso(13442465399389775), '2026-12-23T02:09:59.389Z');
});

test('webkitMicrosToIso rejects unusable values', () => {
  assert.equal(webkitMicrosToIso('0'), null);
  assert.equal(webkitMicrosToIso(0), null);
  assert.equal(webkitMicrosToIso(-1), null);
  assert.equal(webkitMicrosToIso('-5'), null);
  assert.equal(webkitMicrosToIso('abc'), null);
  assert.equal(webkitMicrosToIso(''), null);
  assert.equal(webkitMicrosToIso(null), null);
  assert.equal(webkitMicrosToIso(undefined), null);
  assert.equal(webkitMicrosToIso(NaN), null);
  assert.equal(webkitMicrosToIso(Infinity), null);
});

test('webkitMicrosToIso rejects a far-future timestamp', () => {
  const tenDaysAheadMicros = (Date.now() + 10 * 86400000 + 11644473600000) * 1000;
  assert.equal(webkitMicrosToIso(String(Math.trunc(tenDaysAheadMicros))), null);
});

test('isValidDateOnly accepts real calendar dates only', () => {
  assert.equal(isValidDateOnly('2026-02-28'), true);
  assert.equal(isValidDateOnly('2026-02-30'), false);
  assert.equal(isValidDateOnly('2026-2-8'), false);
  assert.equal(isValidDateOnly('2026-13-01'), false);
  assert.equal(isValidDateOnly('2026-00-10'), false);
  assert.equal(isValidDateOnly('2026-12-23T00:00:00Z'), false);
  assert.equal(isValidDateOnly(''), false);
  assert.equal(isValidDateOnly(20260228), false);
  assert.equal(isValidDateOnly(null), false);
});

test('todayLocalDate returns a local YYYY-MM-DD string', () => {
  const value = todayLocalDate();
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(isValidDateOnly(value), true);
  const now = new Date();
  const expected = `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  assert.equal(value, expected);
});

test('nowIso returns a parseable ISO-8601 UTC timestamp', () => {
  const value = nowIso();
  assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(Number.isNaN(Date.parse(value)), false);
});

test('isoDateOnly reads the UTC day of a timestamp or an email Date header', () => {
  assert.equal(isoDateOnly('2026-12-23T02:09:59.389Z'), '2026-12-23');
  assert.equal(isoDateOnly('Tue, 23 Dec 2026 10:00:00 +0000'), '2026-12-23');
  assert.equal(isoDateOnly('2026-12-23T23:30:00-05:00'), '2026-12-24', 'the UTC day is used, not the local one');
  assert.equal(isoDateOnly('not a date'), null);
  assert.equal(isoDateOnly(''), null);
  assert.equal(isoDateOnly(null), null);
  assert.equal(isoDateOnly(20261223), null);
});

test('addDays shifts inside a month and across a leap day, and rejects bad input', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29', '2024 is a leap year');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-12-31', 365), '2027-12-31');
  assert.equal(addDays('2026-01-10', 0), '2026-01-10');
  assert.equal(addDays('2026-02-30', 1), null, 'not a real date');
  assert.equal(addDays('2026-01-10', 1.5), null, 'whole days only');
  assert.equal(addDays(null, 1), null);
});

test('daysSince counts whole days back and treats a future date as today', () => {
  assert.equal(daysSince('2026-12-23', '2026-12-23'), 0);
  assert.equal(daysSince('2026-12-22', '2026-12-23'), 1);
  assert.equal(daysSince('2026-12-16', '2026-12-23'), 7);
  assert.equal(daysSince('2025-12-23', '2026-12-23'), 365);
  assert.equal(daysSince('2026-12-24', '2026-12-23'), 0, 'a date in the future never reads as negative');
  assert.equal(daysSince('2026-02-30', '2026-12-23'), null);
  assert.equal(daysSince(null, '2026-12-23'), null);
  assert.equal(daysSince('2026-12-23', 'today'), null);
  assert.equal(Number.isInteger(daysSince('2026-03-01', '2026-03-31')), true);
  assert.equal(daysSince('2026-03-01', '2026-03-31'), 30, 'crosses a DST month change exactly');
});

test('daysUntil is signed: negative when the date has passed, zero today', () => {
  assert.equal(daysUntil('2026-12-23', '2026-12-23'), 0);
  assert.equal(daysUntil('2026-12-24', '2026-12-23'), 1);
  assert.equal(daysUntil('2026-12-30', '2026-12-23'), 7);
  assert.equal(daysUntil('2026-12-22', '2026-12-23'), -1);
  assert.equal(daysUntil('2026-01-01', '2026-12-23'), -356);
  assert.equal(daysUntil('2026-02-30', '2026-12-23'), null);
  assert.equal(daysUntil('2026-12-23', ''), null);
  assert.equal(daysUntil(null, '2026-12-23'), null);
});

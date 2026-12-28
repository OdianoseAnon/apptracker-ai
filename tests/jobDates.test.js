import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StoreError,
  coerceData,
  createJob,
  emptyData,
  fromJson,
  listJobs,
  mergeAlerts,
  mergeBookmarks,
  toCsv,
  toJson,
  updateJob,
} from '../public/storage.js';

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-02T10:00:00.000Z';
const TODAY = '2026-12-23';

/**
 * @param {() => unknown} fn
 * @returns {StoreError} the error the call threw
 */
function thrownBy(fn) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof StoreError, `expected a StoreError, got ${String(err)}`);
    return err;
  }
  assert.fail('expected the call to throw');
}

/**
 * Six jobs covering every date state: posted today, posted earlier, deadlines
 * today / this week / later / expired, and one with no dates at all.
 */
function datedData() {
  const data = emptyData();
  const stamp = (n) => `2026-12-0${n}T10:00:00.000Z`;
  createJob(data, { title: 'A', postedOn: '2026-12-23', applicationDeadline: '2026-12-23' }, stamp(1));
  createJob(data, { title: 'B', postedOn: '2026-12-21', applicationDeadline: '2026-12-26' }, stamp(2));
  createJob(data, { title: 'C', postedOn: '2026-12-10', applicationDeadline: '2026-12-30' }, stamp(3));
  createJob(data, { title: 'D', postedOn: '2026-11-30', applicationDeadline: '2027-01-20' }, stamp(4));
  createJob(data, { title: 'E' }, stamp(5));
  createJob(data, { title: 'F', applicationDeadline: '2026-12-20' }, stamp(6));
  return data;
}

test('createJob validates postedOn and applicationDeadline as date-only fields', () => {
  const data = emptyData();
  const job = createJob(data, {
    title: 'Role', postedOn: '2026-12-01', applicationDeadline: '2026-12-31',
  }, T1);
  assert.equal(job.postedOn, '2026-12-01');
  assert.equal(job.applicationDeadline, '2026-12-31');

  const cases = [
    [{ title: 'Role', postedOn: '2026-2-3' }, 'postedOn'],
    [{ title: 'Role', postedOn: '2026-02-30' }, 'postedOn'],
    [{ title: 'Role', postedOn: 'yesterday' }, 'postedOn'],
    [{ title: 'Role', postedOn: 20261201 }, 'postedOn'],
    [{ title: 'Role', applicationDeadline: '2026-13-01' }, 'applicationDeadline'],
    [{ title: 'Role', applicationDeadline: 'soon' }, 'applicationDeadline'],
  ];
  for (const [input, field] of cases) {
    const err = thrownBy(() => createJob(emptyData(), input, T1));
    assert.equal(err.code, 'VALIDATION_ERROR', JSON.stringify(input));
    assert.equal(err.field, field, JSON.stringify(input));
  }
});

test('updateJob sets, changes and clears both dates, and a blank means null', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  assert.equal(job.postedOn, null);
  assert.equal(job.applicationDeadline, null);

  const set = updateJob(data, job.id, { postedOn: '2026-12-05', applicationDeadline: '2026-12-20' }, T2);
  assert.equal(set.postedOn, '2026-12-05');
  assert.equal(set.applicationDeadline, '2026-12-20');
  assert.equal(set.updatedAt, T2);

  const same = updateJob(data, job.id, { postedOn: '2026-12-05' }, '2026-01-03T10:00:00.000Z');
  assert.equal(same.updatedAt, T2, 'sending the same date is not a change');

  const cleared = updateJob(data, job.id, { postedOn: null, applicationDeadline: '' }, '2026-01-04T10:00:00.000Z');
  assert.equal(cleared.postedOn, null);
  assert.equal(cleared.applicationDeadline, null);

  const err = thrownBy(() => updateJob(data, job.id, { postedOn: '2026-02-30' }, '2026-01-05T10:00:00.000Z'));
  assert.equal(err.field, 'postedOn');
  assert.equal(cleared.postedOn, null, 'a rejected date never sticks');
});

test('the date fields survive coercion, a JSON backup round trip and old documents', () => {
  const data = datedData();
  const back = fromJson(toJson(data));
  assert.deepEqual(back.jobs, data.jobs);
  assert.equal(back.jobs[0].postedOn, '2026-12-23');
  assert.equal(back.jobs[0].applicationDeadline, '2026-12-23');

  const old = coerceData({ jobs: [{ id: 1, title: 'Old row' }] });
  assert.equal(old.jobs[0].postedOn, null);
  assert.equal(old.jobs[0].applicationDeadline, null);

  const odd = coerceData({
    jobs: [{ id: 2, title: 'Odd', postedOn: '2026-02-30', applicationDeadline: 'soon' }],
  });
  assert.equal(odd.jobs[0].postedOn, null, 'an impossible date is dropped');
  assert.equal(odd.jobs[0].applicationDeadline, null);
});

test('mergeAlerts carries the parsed dates and ignores unusable ones', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [
      {
        url: 'https://www.linkedin.com/jobs/view/1/',
        title: 'Dated alert',
        postedOn: '2026-12-21',
        applicationDeadline: '2026-12-31',
      },
      {
        url: 'https://www.linkedin.com/jobs/view/2/',
        title: 'Odd dates',
        postedOn: 'yesterday',
        applicationDeadline: '2026-02-30',
      },
    ],
  }, T1);

  assert.equal(data.jobs[0].postedOn, '2026-12-21');
  assert.equal(data.jobs[0].applicationDeadline, '2026-12-31');
  assert.equal(data.jobs[1].postedOn, null);
  assert.equal(data.jobs[1].applicationDeadline, null);

  const bookmarked = emptyData();
  mergeBookmarks(bookmarked, {
    items: [{ title: 'Bookmarked job', url: 'https://acme.example/careers/1', board: '' }],
    boards: [],
  }, T1);
  assert.equal(bookmarked.jobs[0].postedOn, null);
  assert.equal(bookmarked.jobs[0].applicationDeadline, null);
});

test('the Posted within filter keeps jobs posted inside the window and drops undated ones', () => {
  const data = datedData();
  const titles = (postedWithin) => listJobs(data, { postedWithin, today: TODAY }).map((job) => job.title).sort();

  assert.deepEqual(titles(''), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(titles('1'), ['A'], 'posted today counts as within 24h');
  assert.deepEqual(titles('3'), ['A', 'B']);
  assert.deepEqual(titles('7'), ['A', 'B']);
  assert.deepEqual(titles('14'), ['A', 'B', 'C'], 'C was posted 13 days ago');
  assert.deepEqual(titles('30'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(titles(14), ['A', 'B', 'C'], 'a number works like the string the select sends');

  for (const bad of ['0', 'abc', '366', '1.5']) {
    const err = thrownBy(() => listJobs(data, { postedWithin: bad, today: TODAY }));
    assert.equal(err.code, 'VALIDATION_ERROR', `postedWithin ${bad}`);
    assert.equal(err.field, 'postedWithin');
  }
});

test('the Deadline filter separates upcoming, due-in-a-week and any deadline', () => {
  const data = datedData();
  const titles = (deadline) => listJobs(data, { deadline, today: TODAY }).map((job) => job.title).sort();

  assert.deepEqual(titles(''), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(titles('has'), ['A', 'B', 'C', 'D', 'F']);
  assert.deepEqual(titles('upcoming'), ['A', 'B', 'C', 'D'], 'an expired deadline is not upcoming');
  assert.deepEqual(titles('due7'), ['A', 'B', 'C'], 'due today and the next seven days count');

  const err = thrownBy(() => listJobs(data, { deadline: 'soon', today: TODAY }));
  assert.equal(err.code, 'VALIDATION_ERROR');
  assert.equal(err.field, 'deadline');
});

test('posted_desc and deadline_asc order by date and leave undated jobs last', () => {
  const data = datedData();
  assert.deepEqual(listJobs(data, { sort: 'posted_desc' }).map((job) => job.title), [
    'A', 'B', 'C', 'D', 'F', 'E',
  ]);
  assert.deepEqual(listJobs(data, { sort: 'deadline_asc' }).map((job) => job.title), [
    'F', 'A', 'B', 'C', 'D', 'E',
  ]);
});

test('the CSV export carries the Posted and Deadline columns', () => {
  const data = emptyData();
  createJob(data, { title: 'Dated', postedOn: '2026-12-05', applicationDeadline: '2026-12-31' }, T1);
  createJob(data, { title: 'Undated' }, T2);

  const csv = toCsv(listJobs(data, {}));
  const [header, ...rows] = csv.replace('\uFEFF', '').trimEnd().split('\r\n');
  assert.equal(header.startsWith('Id,Title,Company,URL,Stage,Applied on,Next action,Posted,Deadline,Location,'), true);

  const dated = rows.find((row) => row.startsWith('1,'));
  assert.equal(dated.includes('2026-12-05'), true);
  assert.equal(dated.includes('2026-12-31'), true);
  const undated = rows.find((row) => row.startsWith('2,'));
  assert.equal(undated.split(',')[7], '', 'an undated job leaves both date cells empty');
  assert.equal(undated.split(',')[8], '');
});

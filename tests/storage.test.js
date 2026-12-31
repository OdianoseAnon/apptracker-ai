import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { todayLocalDate } from '../src/domain/dates.js';
import {
  SORTS,
  STORAGE_KEY,
  TABLE_COLUMNS,
  StoreError,
  clearData,
  coerceData,
  createJob,
  deleteJob,
  emptyData,
  fromJson,
  getJob,
  isArchived,
  listBoards,
  listFolders,
  listJobs,
  loadData,
  purgePlaceholderJobs,
  restoreArchivedJob,
  saveData,
  toCsv,
  toJson,
  updateJob,
} from '../public/storage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(HERE, '..', 'public', 'seed.json');

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-02T10:00:00.000Z';
const T3 = '2026-01-03T10:00:00.000Z';

/**
 * A localStorage stand-in. storage.js never reaches for `window` itself, it
 * takes a Storage-like object as a parameter, which is what makes it testable.
 * @param {Record<string, string>} [initial]
 */
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    has: (key) => map.has(key),
  };
}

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

test('an empty storage loads as an empty document with no error', () => {
  const { data, error } = loadData(memoryStorage());
  assert.equal(error, null);
  assert.deepEqual(data, emptyData());
  assert.equal(data.version, 1);
  assert.equal(data.nextJobId, 1);
  assert.equal(data.nextEventId, 1);
  assert.deepEqual(data.jobs, []);
  assert.deepEqual(data.events, []);
  assert.equal(data.lastImport, null);
});

test('saveData writes under one key and loadData reads it back unchanged', () => {
  const storage = memoryStorage();
  const data = emptyData();
  createJob(data, { title: 'Backend Engineer', url: 'https://jobs.contoso.example/p/1' }, T1);
  saveData(storage, data);

  assert.equal(storage.has(STORAGE_KEY), true);
  assert.deepEqual(loadData(storage), { data, error: null });
});

test('a corrupt or foreign stored value is reported and left where it is', () => {
  const broken = memoryStorage({ [STORAGE_KEY]: '{not json' });
  const first = loadData(broken);
  assert.deepEqual(first.data, emptyData());
  assert.match(first.error, /not valid JSON/);
  assert.equal(broken.getItem(STORAGE_KEY), '{not json', 'a bad read never destroys the stored value');

  const foreign = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ hello: 'world' }) });
  const second = loadData(foreign);
  assert.deepEqual(second.data, emptyData());
  assert.match(second.error, /no "jobs" list/);
});

test('a browser that blocks storage is reported, not thrown', () => {
  const blocked = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('SecurityError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };
  const loaded = loadData(blocked);
  assert.deepEqual(loaded.data, emptyData());
  assert.match(loaded.error, /blocking local storage/);

  const err = thrownBy(() => saveData(blocked, emptyData()));
  assert.equal(err.code, 'STORAGE_FAILED');
  assert.match(err.message, /Export a JSON backup/);

  assert.equal(clearData(blocked), false);
});

test('clearData removes the document', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: '{"jobs":[]}' });
  assert.equal(clearData(storage), true);
  assert.equal(storage.has(STORAGE_KEY), false);
  assert.deepEqual(loadData(storage), { data: emptyData(), error: null });
});

test('createJob fills the defaults a manual job needs', () => {
  const data = emptyData();
  const job = createJob(data, { title: '  Data Analyst  ' }, T1);

  assert.deepEqual(job, {
    id: 1,
    title: 'Data Analyst',
    company: '',
    url: null,
    stage: 'saved',
    location: '',
    salary: '',
    notes: '',
    source: 'manual',
    ingestOrigin: '',
    bookmarkedAt: null,
    alertReviewedAt: null,
    appliedOn: null,
    nextActionOn: null,
    postedOn: null,
    applicationDeadline: null,
    createdAt: T1,
    updatedAt: T1,
    sourceBoard: '',
    sourceBoardUrl: '',
    sourceBoardManual: false,
    minYearsExp: null,
    isContract: false,
    contractDurationMonths: null,
    optCptStatus: 'unknown',
    sponsorEvidence: '',
    sponsorshipStatus: 'unknown',
    responsibilities: '',
    sourceFolder: '',
    sourceTag: '',
    pis: [],
    department: '',
    university: '',
    expectedStartDate: '',
    duration: '',
    extensionRange: '',
    parseStatus: '',
    parseConfidence: null,
    parseSnippet: '',
  });
  assert.equal(data.nextJobId, 2);
  assert.deepEqual(data.events, [{ id: 1, jobId: 1, fromStage: null, toStage: 'saved', changedAt: T1 }]);
  assert.equal(data.nextEventId, 2);
});

test('createJob normalizes the url and keeps the query', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role', url: '  https://Example.example/a?b=1#frag  ' }, T1);
  assert.equal(job.url, 'https://example.example/a?b=1');

  const blank = createJob(data, { title: 'No link', url: '   ' }, T1);
  assert.equal(blank.url, null, 'a blank url is stored as null, not as an error');
});

test('createJob rejects every malformed field with a named validation error', () => {
  const cases = [
    [{}, 'title'],
    [{ title: '   ' }, 'title'],
    [{ title: 42 }, 'title'],
    [{ title: 'Role', company: 5 }, 'company'],
    [{ title: 'Role', url: 'javascript:void(0)' }, 'url'],
    [{ title: 'Role', stage: 'hired' }, 'stage'],
    [{ title: 'Role', appliedOn: '2026-2-3' }, 'appliedOn'],
    [{ title: 'Role', nextActionOn: '2026-02-30' }, 'nextActionOn'],
  ];
  for (const [input, field] of cases) {
    const data = emptyData();
    const err = thrownBy(() => createJob(data, input, T1));
    assert.equal(err.code, 'VALIDATION_ERROR', `input ${JSON.stringify(input)}`);
    assert.equal(err.field, field, `input ${JSON.stringify(input)}`);
    assert.equal(data.jobs.length, 0, 'nothing is stored when validation fails');
  }
});

test('a job created straight into Applied gets today as its applied date', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role', stage: 'applied' }, T1);
  assert.equal(job.appliedOn, todayLocalDate());
});

test('two jobs can never share a url', () => {
  const data = emptyData();
  createJob(data, { title: 'One', url: 'https://example.example/a#one' }, T1);
  const err = thrownBy(() => createJob(data, { title: 'Two', url: 'https://example.example/a#two' }, T1));
  assert.equal(err.code, 'DUPLICATE_URL');
  assert.equal(data.jobs.length, 1);

  const noUrl = createJob(data, { title: 'Three' }, T1);
  createJob(data, { title: 'Four' }, T1);
  assert.equal(noUrl.url, null, 'jobs without a url never clash');
  assert.equal(data.jobs.length, 3);
});

test('updateJob changes only what was sent and moves updatedAt only then', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role', company: 'Acme' }, T1);

  const same = updateJob(data, job.id, { title: 'Role' }, T2);
  assert.equal(same.updatedAt, T1, 'a patch that changes nothing does not touch the record');

  const changed = updateJob(data, job.id, { notes: 'referred by Sam', stage: 'interviewing' }, T2);
  assert.equal(changed.notes, 'referred by Sam');
  assert.equal(changed.stage, 'interviewing');
  assert.equal(changed.title, 'Role');
  assert.equal(changed.company, 'Acme');
  assert.equal(changed.updatedAt, T2);
  assert.deepEqual(data.events.map((e) => `${e.fromStage}>${e.toStage}`), ['null>saved', 'saved>interviewing']);
  assert.equal(data.events[1].changedAt, T2);
});

test('updateJob ignores fields that are not writable', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  const after = updateJob(data, job.id, {
    id: 99,
    source: 'brave_bookmarks',
    bookmarkedAt: T2,
    createdAt: T2,
    updatedAt: T2,
    stage: 'saved',
  }, T2);
  assert.equal(after.id, job.id);
  assert.equal(after.source, 'manual');
  assert.equal(after.sourceBoard, '');
  assert.equal(after.bookmarkedAt, null);
  assert.equal(after.updatedAt, T1);
  assert.equal(data.jobs.length, 1);
});

test('moving a job into Applied fills appliedOn, and a missing job is NOT_FOUND', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  const applied = updateJob(data, job.id, { stage: 'applied' }, T2);
  assert.equal(applied.appliedOn, todayLocalDate());
  assert.equal(thrownBy(() => updateJob(data, 999, { title: 'x' }, T2)).code, 'NOT_FOUND');
});

test('updateJob validates like createJob and can clear a field', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role', url: 'https://example.example/a' }, T1);
  assert.equal(thrownBy(() => updateJob(data, job.id, { stage: 'nope' }, T2)).field, 'stage');
  assert.equal(thrownBy(() => updateJob(data, job.id, { title: '' }, T2)).field, 'title');
  const cleared = updateJob(data, job.id, { url: null }, T2);
  assert.equal(cleared.url, null);
  assert.equal(cleared.updatedAt, T2);
});

test('changing a url onto another job is DUPLICATE_URL, keeping your own is fine', () => {
  const data = emptyData();
  const one = createJob(data, { title: 'One', url: 'https://example.example/a' }, T1);
  createJob(data, { title: 'Two', url: 'https://example.example/b' }, T1);
  const clash = thrownBy(() => updateJob(data, one.id, { url: 'https://example.example/b' }, T2));
  assert.equal(clash.code, 'DUPLICATE_URL');

  const kept = updateJob(data, one.id, { title: 'One (edited)', url: 'https://example.example/a' }, T2);
  assert.equal(kept.url, 'https://example.example/a');
  assert.equal(kept.title, 'One (edited)');
});

test('deleteJob removes the job and its history, and a second delete is NOT_FOUND', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  updateJob(data, job.id, { stage: 'applied' }, T2);
  assert.equal(data.events.length, 2);

  deleteJob(data, job.id);
  assert.equal(data.jobs.length, 0);
  assert.equal(data.events.length, 0);
  assert.equal(thrownBy(() => deleteJob(data, job.id)).code, 'NOT_FOUND');
  assert.equal(data.nextJobId, 2, 'ids are never reused after a delete');
});

test('getJob returns the job with its events, oldest first', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  updateJob(data, job.id, { stage: 'applied' }, T2);
  updateJob(data, job.id, { stage: 'offer' }, T3);

  const detail = getJob(data, job.id);
  assert.equal(detail.job.id, job.id);
  assert.deepEqual(detail.events.map((event) => event.toStage), ['saved', 'applied', 'offer']);
  assert.equal(getJob(data, 12345), null);
});

/**
 * Three jobs with different stages, dates and boards. `sourceBoard` is written
 * directly because no job-editing path is allowed to set it.
 */
function sampleData() {
  const data = emptyData();
  createJob(data, {
    title: 'Backend Engineer', company: 'Contoso', notes: 'ref: Ada', url: 'https://jobs.contoso.example/p/1',
  }, T1);
  createJob(data, { title: 'data analyst', company: 'Fabrikam', stage: 'applied', nextActionOn: '2026-01-05' }, T2);
  createJob(data, { title: 'Careers | Northwind', company: 'Northwind', nextActionOn: '2026-01-04' }, T3);
  data.jobs[0].sourceBoard = 'Contoso Careers';
  data.jobs[1].sourceBoard = 'LinkedIn';
  data.jobs[2].sourceBoard = 'linkedin';
  return data;
}

test('listJobs filters by stage, board and a case-insensitive search, newest first by default', () => {
  const data = sampleData();
  assert.deepEqual(listJobs(data, {}).map((job) => job.id), [3, 2, 1]);
  assert.deepEqual(listJobs(data, { stage: 'saved' }).map((job) => job.id), [3, 1]);
  assert.deepEqual(listJobs(data, { board: 'LINKEDIN' }).map((job) => job.id), [3, 2]);
  assert.deepEqual(listJobs(data, { q: 'CONTOSO' }).map((job) => job.id), [1], 'search covers the company');
  assert.deepEqual(listJobs(data, { q: 'ada' }).map((job) => job.id), [1], 'search covers the notes');
  assert.deepEqual(listJobs(data, { q: 'analyst' }).map((job) => job.id), [2], 'search covers the title');
  assert.deepEqual(listJobs(data, { q: 'nothing here' }), []);
});

test('listJobs sorts by created date, next action with empty dates last, and title', () => {
  const data = sampleData();
  assert.deepEqual(listJobs(data, { sort: 'created_desc' }).map((job) => job.id), [3, 2, 1]);
  assert.deepEqual(listJobs(data, { sort: 'next_action_asc' }).map((job) => job.id), [3, 2, 1]);
  assert.deepEqual(listJobs(data, { sort: 'title_asc' }).map((job) => job.title), [
    'Backend Engineer', 'Careers | Northwind', 'data analyst',
  ]);
});

test('listJobs rejects an unknown sort or stage, and never mutates the stored array', () => {
  const data = sampleData();
  assert.equal(thrownBy(() => listJobs(data, { sort: 'bogus' })).field, 'sort');
  assert.equal(thrownBy(() => listJobs(data, { stage: 'hired' })).field, 'stage');

  const list = listJobs(data, {});
  list.pop();
  assert.equal(data.jobs.length, 3, 'the caller gets a new array');
});

test('listBoards counts jobs per board, folds case, and shows the first label seen', () => {
  const data = sampleData();
  assert.deepEqual(listBoards(data), [
    { board: 'Contoso Careers', count: 1 },
    { board: 'LinkedIn', count: 2 },
  ]);
  assert.deepEqual(listBoards(emptyData()), []);
});

test('toCsv writes a UTF-8 spreadsheet: header, CRLF rows, escaped cells', () => {
  const data = emptyData();
  createJob(data, {
    title: 'Role, with comma',
    company: 'Acme "Quoted"',
    notes: 'line one\nline two',
    stage: 'interviewing',
  }, T1);

  const csv = toCsv(listJobs(data, {}));
  assert.equal(csv.startsWith('\uFEFFId,Title,Company,URL,Stage,Applied on,Next action,'), true);
  assert.equal(csv.endsWith('\r\n'), true);
  const lines = csv.replace('\uFEFF', '').trimEnd().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^1,"Role, with comma","Acme ""Quoted""",,Interviewing,/);
  assert.equal(lines[1].includes('"line one\nline two"'), true, 'a multi-line note stays in one quoted cell');
});

test('toJson and fromJson round-trip a whole document', () => {
  const data = sampleData();
  updateJob(data, 1, { stage: 'interviewing' }, T3);
  const text = toJson(data);
  const back = fromJson(text);
  assert.equal(back.jobs.length, 3);
  assert.deepEqual(back, data);
  assert.equal(back.events.some((event) => event.fromStage === 'saved'), true);
});

test('fromJson rejects anything that is not a job document', () => {
  assert.equal(thrownBy(() => fromJson('not json')).code, 'IMPORT_FAILED');
  assert.equal(thrownBy(() => fromJson('[]')).code, 'IMPORT_FAILED');
  assert.equal(thrownBy(() => fromJson('{"jobs": 3}')).code, 'IMPORT_FAILED');
});

test('coerceData drops unusable rows and duplicates, then repairs the counters', () => {
  const data = coerceData({
    jobs: [
      { id: 1, title: 'Kept', stage: 'saved' },
      { id: 1, title: 'Duplicate id' },
      { id: 2, title: '   ' },
      { id: 3, title: 'Same url', url: 'https://example.example/a' },
      { id: 4, title: 'Same url again', url: 'https://example.example/a' },
      { id: 5, title: 'Odd stage', stage: 'hired', appliedOn: '2026-13-40', source: 'magic' },
      { id: 0, title: 'No id' },
      'nonsense',
    ],
    events: [
      { id: 1, jobId: 1, fromStage: null, toStage: 'saved', changedAt: T1 },
      { id: 2, jobId: 999, toStage: 'saved' },
      { id: 3, jobId: 1, toStage: 'nonsense' },
    ],
    nextJobId: 2,
    lastImport: { startedAt: T2, status: 'failed', found: 2, inserted: 'x' },
  });

  assert.deepEqual(data.jobs.map((job) => job.title), ['Kept', 'Same url', 'Odd stage']);
  assert.equal(data.jobs[2].stage, 'saved');
  assert.equal(data.jobs[2].appliedOn, null);
  assert.equal(data.jobs[2].source, 'manual');
  assert.equal(data.nextJobId, 6, 'one past the highest surviving id');
  assert.deepEqual(data.events.map((event) => event.id), [1]);
  assert.equal(data.nextEventId, 2);
  assert.deepEqual(data.lastImport, {
    startedAt: T2, status: 'failed', found: 2, inserted: 0, skipped: 0, attributed: 0, promoted: 0, removed: 0,
  });
});

test('a manual board is validated, stored with its flag and link, and can be cleared', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);

  const preset = updateJob(data, job.id, { sourceBoard: 'linkedin' }, T2);
  assert.equal(preset.sourceBoard, 'linkedin');
  assert.equal(preset.sourceBoardManual, true);
  assert.equal(preset.sourceBoardUrl, '');

  const custom = updateJob(data, job.id, {
    sourceBoard: 'other', customBoardName: '  Acme   Jobs Board ', customBoardUrl: 'https://boards.acme.example/jobs#x',
  }, T3);
  assert.equal(custom.sourceBoard, 'Acme Jobs Board');
  assert.equal(custom.sourceBoardManual, true);
  assert.equal(custom.sourceBoardUrl, 'https://boards.acme.example/jobs', 'the fragment is dropped');

  const cleared = updateJob(data, job.id, { sourceBoard: '' }, T3);
  assert.equal(cleared.sourceBoard, '');
  assert.equal(cleared.sourceBoardUrl, '');
  assert.equal(cleared.sourceBoardManual, false);

  const noLink = updateJob(data, job.id, { sourceBoard: 'other', customBoardName: 'Acme' }, T3);
  assert.equal(noLink.sourceBoardUrl, '', 'a custom board without a link stores an empty url');
});

test('the board allowlist rejects unknown keys, blank custom names and non-http links', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  const cases = [
    [{ sourceBoard: 'LinkedIn' }, 'sourceBoard'],
    [{ sourceBoard: 'linkedin ' }, 'sourceBoard'],
    [{ sourceBoard: 'nope' }, 'sourceBoard'],
    [{ sourceBoard: 7 }, 'sourceBoard'],
    [{ sourceBoard: 'other' }, 'customBoardName'],
    [{ sourceBoard: 'other', customBoardName: '   ' }, 'customBoardName'],
    [{ sourceBoard: 'other', customBoardName: 'Acme', customBoardUrl: 'javascript:alert(1)' }, 'customBoardUrl'],
    [{ sourceBoard: 'other', customBoardName: 'Acme', customBoardUrl: 'not a url' }, 'customBoardUrl'],
    [{ sourceBoard: 'other', customBoardName: 'Acme', customBoardUrl: `https://x.example/${'a'.repeat(2100)}` }, 'customBoardUrl'],
  ];
  for (const [patch, field] of cases) {
    const err = thrownBy(() => updateJob(data, job.id, patch, T2));
    assert.equal(err.code, 'VALIDATION_ERROR', JSON.stringify(patch));
    assert.equal(err.field, field, JSON.stringify(patch));
  }
  assert.equal(data.jobs[0].sourceBoard, '', 'a rejected board never sticks');
});

test('a notes-only save leaves the board triple untouched and a repeated board is no change', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  data.jobs[0].sourceBoard = 'Northwind';
  data.jobs[0].sourceBoardManual = false;

  const notes = updateJob(data, job.id, { notes: 'follow up' }, T3);
  assert.equal(notes.sourceBoard, 'Northwind', 'an automatically attributed board survives a notes edit');
  assert.equal(notes.sourceBoardManual, false);
  assert.equal(notes.updatedAt, T3);

  data.jobs[0].sourceBoard = 'linkedin';
  data.jobs[0].sourceBoardManual = true;
  const same = updateJob(data, job.id, { sourceBoard: 'linkedin' }, '2026-01-04T00:00:00.000Z');
  assert.equal(same.updatedAt, T3, 'choosing the board the job already has is not a change');
});

test('phase 2 metadata fields round-trip with typed validation', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Role' }, T1);
  const updated = updateJob(data, job.id, {
    minYearsExp: 2,
    isContract: true,
    contractDurationMonths: 12,
    optCptStatus: 'yes',
    sponsorshipStatus: 'likely',
    sponsorEvidence: '  sponsors H-1B, per the posting  ',
    responsibilities: 'Own the reporting\r\nBuild dashboards',
  }, T2);
  assert.equal(updated.minYearsExp, 2);
  assert.equal(updated.isContract, true);
  assert.equal(updated.contractDurationMonths, 12);
  assert.equal(updated.optCptStatus, 'yes');
  assert.equal(updated.sponsorshipStatus, 'likely');
  assert.equal(updated.sponsorEvidence, 'sponsors H-1B, per the posting');
  assert.equal(updated.responsibilities, 'Own the reporting\nBuild dashboards', 'CRLF becomes LF');

  const cleared = updateJob(data, job.id, {
    minYearsExp: null,
    isContract: false,
    contractDurationMonths: null,
    optCptStatus: 'unknown',
    sponsorshipStatus: 'unknown',
  }, T3);
  assert.equal(cleared.minYearsExp, null);
  assert.equal(cleared.contractDurationMonths, null);
  assert.equal(cleared.isContract, false);

  const cases = [
    [{ minYearsExp: -1 }, 'minYearsExp'],
    [{ minYearsExp: 1.5 }, 'minYearsExp'],
    [{ minYearsExp: 41 }, 'minYearsExp'],
    [{ isContract: 1 }, 'isContract'],
    [{ isContract: 'yes' }, 'isContract'],
    [{ contractDurationMonths: 0 }, 'contractDurationMonths'],
    [{ contractDurationMonths: 61 }, 'contractDurationMonths'],
    [{ optCptStatus: 'maybe' }, 'optCptStatus'],
    [{ sponsorshipStatus: 'sometimes' }, 'sponsorshipStatus'],
    [{ sponsorEvidence: 'x'.repeat(241) }, 'sponsorEvidence'],
    [{ responsibilities: 'x'.repeat(1201) }, 'responsibilities'],
  ];
  for (const [patch, field] of cases) {
    const err = thrownBy(() => updateJob(data, job.id, patch, T3));
    assert.equal(err.field, field, JSON.stringify(patch).slice(0, 80));
  }
});

test('createJob accepts the board and metadata fields too, and keeps the defaults otherwise', () => {
  const data = emptyData();
  const job = createJob(data, {
    title: 'Contract Analyst',
    sourceBoard: 'other',
    customBoardName: 'Acme Jobs Board',
    customBoardUrl: 'https://boards.acme.example/jobs',
    isContract: true,
    contractDurationMonths: 12,
    optCptStatus: 'yes',
    sponsorshipStatus: 'confirmed',
  }, T1);
  assert.equal(job.sourceBoard, 'Acme Jobs Board');
  assert.equal(job.sourceBoardManual, true);
  assert.equal(job.sourceBoardUrl, 'https://boards.acme.example/jobs');
  assert.equal(job.isContract, true);
  assert.equal(job.contractDurationMonths, 12);
  assert.equal(job.optCptStatus, 'yes');
  assert.equal(job.sponsorshipStatus, 'confirmed');
});

test('listJobs filters by sponsorship, OPT/CPT, salary, contract and duration', () => {
  const data = emptyData();
  createJob(data, {
    title: 'Contract one', salary: '$130K–$145K', isContract: true, contractDurationMonths: 12,
    optCptStatus: 'yes', sponsorshipStatus: 'confirmed',
  }, T1);
  createJob(data, {
    title: 'No sponsor', salary: '$45/hr', isContract: true, contractDurationMonths: 12,
    optCptStatus: 'no', sponsorshipStatus: 'unlikely',
  }, T2);
  createJob(data, { title: 'Blank salary', sponsorshipStatus: 'unknown' }, T3);
  createJob(data, { title: 'Likely one', salary: 'DOE', sponsorshipStatus: 'likely' }, T3);

  const titles = (filters) => listJobs(data, filters).map((job) => job.title).sort();
  assert.deepEqual(titles({ sponsorship: 'confirmed,likely' }), ['Contract one', 'Likely one']);
  assert.deepEqual(titles({ sponsorship: 'f1_friendly' }), ['Contract one', 'Likely one']);
  assert.deepEqual(titles({ sponsorship: 'unknown' }), ['Blank salary']);
  assert.deepEqual(titles({ sponsorship: 'unlikely' }), ['No sponsor']);
  assert.deepEqual(titles({ optCpt: 'yes' }), ['Contract one']);
  assert.deepEqual(titles({ hasSalary: true }), ['Contract one', 'Likely one', 'No sponsor']);
  assert.deepEqual(titles({ isContract: true, contractDuration: 12 }), ['Contract one', 'No sponsor']);
  assert.deepEqual(titles({ contractDuration: '12', optCpt: 'no' }), ['No sponsor']);

  assert.equal(thrownBy(() => listJobs(data, { sponsorship: 'maybe' })).field, 'sponsorship');
  assert.equal(thrownBy(() => listJobs(data, { optCpt: 'maybe' })).field, 'optCpt');
  assert.equal(thrownBy(() => listJobs(data, { contractDuration: 0 })).field, 'contractDuration');
});

test('listJobs sorts by board, salary and sponsorship with gaps last either way', () => {
  const data = emptyData();
  createJob(data, { title: 'Low', salary: '$45/hr', sponsorshipStatus: 'unlikely' }, T1);
  createJob(data, { title: 'High', salary: '$130K–$145K', sponsorshipStatus: 'confirmed' }, T2);
  createJob(data, { title: 'DoE', salary: 'DOE', sponsorshipStatus: 'likely' }, T3);
  createJob(data, { title: 'Blank', sponsorshipStatus: 'unknown' }, T3);
  data.jobs[0].sourceBoard = 'linkedin';
  data.jobs[1].sourceBoard = 'Contoso Careers';
  data.jobs[2].sourceBoard = 'Acme';

  const sorted = (sort) => listJobs(data, { sort }).map((job) => job.title);
  assert.deepEqual(sorted('board_asc'), ['DoE', 'High', 'Low', 'Blank']);
  assert.deepEqual(sorted('salary_desc'), ['High', 'Low', 'Blank', 'DoE']);
  assert.deepEqual(sorted('salary_asc'), ['Low', 'High', 'Blank', 'DoE']);
  assert.deepEqual(sorted('sponsorship_desc'), ['High', 'DoE', 'Blank', 'Low']);
  assert.deepEqual(sorted('sponsorship_asc'), ['Low', 'Blank', 'DoE', 'High']);
  assert.deepEqual(SORTS.map((sort) => sort.id), [
    'updated_desc', 'created_desc', 'next_action_asc', 'title_asc', 'board_asc',
    'salary_desc', 'salary_asc', 'sponsorship_desc', 'sponsorship_asc',
    'posted_desc', 'deadline_asc',
  ]);
});

test('TABLE_COLUMNS holds the table columns in order', () => {
  assert.deepEqual(TABLE_COLUMNS.map((column) => column.id), [
    'title', 'board', 'jobUrl', 'posted', 'deadline', 'salary', 'location', 'minYearsExp',
    'isContract', 'optCpt', 'sponsors', 'stage', 'responsibilities',
    'pis', 'department', 'university', 'expectedStartDate', 'duration', 'extensionRange',
  ], 'the folder is provenance, not a column: the Board column is the one board field');
  assert.deepEqual(TABLE_COLUMNS.map((column) => column.label), [
    'Position', 'Board', 'Job Link', 'Posted', 'Deadline', 'Salary', 'Location', 'Exp (yrs)',
    'Contract', 'OPT/CPT', 'Sponsors', 'Stage', 'Responsibilities',
    'PI(s)', 'Department', 'University', 'Start', 'Duration', 'Extension',
  ]);
});

test('coerceData fills the board and metadata defaults of an older document', () => {
  const data = coerceData({ jobs: [{ id: 1, title: 'Old row', sourceBoard: 'linkedin' }] });
  const job = data.jobs[0];
  assert.equal(job.sourceBoard, 'linkedin');
  assert.equal(job.sourceBoardManual, false);
  assert.equal(job.sourceBoardUrl, '');
  assert.equal(job.minYearsExp, null);
  assert.equal(job.isContract, false);
  assert.equal(job.contractDurationMonths, null);
  assert.equal(job.optCptStatus, 'unknown');
  assert.equal(job.sponsorshipStatus, 'unknown');
  assert.equal(job.sponsorEvidence, '');
  assert.equal(job.responsibilities, '');
  assert.equal(job.ingestOrigin, '', 'an older job did not come from an alert email');
  assert.equal(job.alertReviewedAt, null);
  assert.equal(data.lastAlertImport, null, 'no job-alert import has run yet');

  const odd = coerceData({
    jobs: [{
      id: 2,
      title: 'Odd values',
      sourceBoardManual: 'yes',
      sourceBoardUrl: 'javascript:alert(1)',
      minYearsExp: 99,
      isContract: 1,
      contractDurationMonths: 0,
      optCptStatus: 'maybe',
      sponsorshipStatus: 'sometimes',
      sponsorEvidence: 7,
      responsibilities: ['x'],
    }],
  });
  const row = odd.jobs[0];
  assert.equal(row.sourceBoardManual, false, 'only a real boolean counts');
  assert.equal(row.sourceBoardUrl, '', 'a non-http board link is dropped');
  assert.equal(row.minYearsExp, null);
  assert.equal(row.isContract, false);
  assert.equal(row.contractDurationMonths, null);
  assert.equal(row.optCptStatus, 'unknown');
  assert.equal(row.sponsorshipStatus, 'unknown');
  assert.equal(row.sponsorEvidence, '');
  assert.equal(row.responsibilities, '');
});

test('the CSV export carries the board and metadata columns', () => {
  const data = emptyData();
  createJob(data, {
    title: 'Contract Analyst', salary: '$45/hr', isContract: true, contractDurationMonths: 12,
    optCptStatus: 'yes', sponsorshipStatus: 'unlikely', sourceBoard: 'other', customBoardName: 'Acme',
    customBoardUrl: 'https://boards.acme.example/jobs', responsibilities: 'Reporting, one; two',
  }, T1);
  const csv = toCsv(listJobs(data, {}));
  const header = csv.replace('\uFEFF', '').split('\r\n')[0];
  assert.equal(
    header.endsWith(
      'Board URL,Contract,Contract months,Exp (yrs),OPT/CPT,Sponsors,Sponsor evidence,Responsibilities,'
      + 'PI(s),Department,University,Expected start,Duration,Extension,Folder',
    ),
    true,
  );
  const row = csv.replace('\uFEFF', '').split('\r\n')[1];
  assert.equal(row.includes('https://boards.acme.example/jobs'), true);
  assert.equal(row.includes('Yes (12m)'), true);
  assert.equal(row.includes('"Reporting, one; two"'), true);
});

test('the one-time seed is a valid document holding the eight jobs carried over from SQLite', () => {
  const data = fromJson(fs.readFileSync(SEED_PATH, 'utf8'));
  assert.equal(data.jobs.length, 8);
  assert.equal(data.events.length, 8);
  assert.equal(data.nextJobId, 9);
  assert.equal(data.nextEventId, 9);
  for (const job of data.jobs) {
    assert.equal(job.source, 'brave_bookmarks');
    assert.equal(job.stage, 'saved');
    assert.equal(typeof job.url === 'string' && job.url.startsWith('https://'), true);
    assert.equal(job.bookmarkedAt !== null, true);
    assert.equal(job.sourceBoard, '');
  }
  assert.equal(data.lastImport.found, 9);
});

test('listJobs filters by location and salary range, and rejects an unknown bracket', () => {
  const data = emptyData();
  createJob(data, { title: 'Austin onsite', location: 'Austin, TX', salary: '$120,000 - $150,000' }, T1);
  createJob(data, { title: 'Austin remote', location: 'Remote (Austin, Texas)', salary: '$45/hr' }, T2);
  createJob(data, { title: 'New York hybrid', location: 'New York, NY (Hybrid)', salary: '$150K–$180K' }, T3);
  createJob(data, { title: 'No location', salary: 'DOE' }, T3);
  createJob(data, { title: 'Top of the scale', location: 'Seattle, WA', salary: '$250K' }, T3);

  const titles = (filters) => listJobs(data, filters).map((job) => job.title).sort();
  assert.deepEqual(titles({ location: 'Austin, TX' }), ['Austin onsite', 'Austin remote'],
    'the city and state match with either the state code or its name');
  assert.deepEqual(titles({ location: 'austin, tx' }), ['Austin onsite', 'Austin remote'], 'case never matters');
  assert.deepEqual(titles({ location: 'Austin, MN' }), [], 'another state of the same city name is another place');
  assert.deepEqual(titles({ location: 'Remote' }), ['Austin remote'], 'Remote matches the wording that says so');
  assert.deepEqual(titles({ location: 'hybrid' }), ['New York hybrid'], 'free text stays a plain substring match');
  assert.deepEqual(titles({ location: 'Unknown' }), ['No location'], 'Unknown matches the blank locations');
  assert.deepEqual(titles({ location: 'TX' }), ['Austin onsite', 'Austin remote'], 'a state code filters the whole state');
  assert.deepEqual(titles({ location: 'Texas' }), ['Austin onsite', 'Austin remote']);
  assert.deepEqual(titles({ location: 'Austin, TX' }), ['Austin onsite', 'Austin remote'], 'a city narrows the state');

  assert.deepEqual(titles({ salaryRange: '120_130' }), ['Austin onsite'], '$120,000 starts the $120k-$130k bucket');
  assert.deepEqual(titles({ salaryRange: '90_100' }), ['Austin remote'], '$45/hr is $93.6K a year');
  assert.deepEqual(titles({ salaryRange: '150_160' }), ['New York hybrid']);
  assert.deepEqual(titles({ salaryRange: '190_200' }), ['Top of the scale'], 'a $250K posting lands in the top bucket');
  assert.deepEqual(titles({ salaryRange: 'unknown' }), ['No location'], 'Unknown finds the DOE row no bucket can reach');
  assert.deepEqual(titles({ salaryRange: '120_130', hasSalary: true }), ['Austin onsite'],
    'a job with no amount (DOE) is in no bucket');
  assert.deepEqual(titles({ location: 'Austin, TX', salaryRange: '90_100' }), ['Austin remote'], 'the two filters combine');

  assert.equal(thrownBy(() => listJobs(data, { salaryRange: 'lots' })).field, 'salaryRange');
  assert.equal(thrownBy(() => listJobs(data, { salaryRange: 'over_200' })).field, 'salaryRange',
    'the dropdown is capped at $200K, so a $200K+ bracket is refused');
});

test('listJobs applies the column conditions beside the filters in the bar and refuses a bad rule', () => {
  const data = emptyData();
  createJob(data, { title: 'Austin analyst', location: 'Austin, TX', salary: '$130K–$145K', minYearsExp: 2 }, T1);
  createJob(data, { title: 'Remote hourly', location: 'Remote', salary: '$45/hr', isContract: true, minYearsExp: 1 }, T2);
  createJob(data, { title: 'No pay stated', salary: 'DOE', location: 'Seattle, WA' }, T3);
  const archived = createJob(data, { title: 'Archived one', salary: '$160K', minYearsExp: 5 }, T3);
  updateJob(data, archived.id, { stage: 'rejected' }, T3);

  const titles = (filters) => listJobs(data, filters).map((job) => job.title).sort();
  assert.deepEqual(titles({ columnFilters: { salary: { op: 'atLeast', value: '120000' } } }), ['Austin analyst']);
  assert.deepEqual(titles({ columnFilters: { salary: { op: 'lessThan', value: '100000' } } }), ['Remote hourly']);
  assert.deepEqual(titles({ columnFilters: { salary: { op: 'isNotEmpty' } } }),
    ['Austin analyst', 'No pay stated', 'Remote hourly'], 'DOE is text in the cell');
  assert.deepEqual(titles({ columnFilters: { location: { op: 'contains', value: 'austin' } } }), ['Austin analyst']);
  assert.deepEqual(titles({ columnFilters: { deadline: { op: 'isEmpty' } } }),
    ['Austin analyst', 'No pay stated', 'Remote hourly']);

  assert.deepEqual(
    titles({ q: 'analyst', columnFilters: { salary: { op: 'atLeast', value: '100k' } } }),
    ['Austin analyst'],
    'a condition narrows the list the search already narrowed',
  );
  assert.deepEqual(
    titles({ q: 'remote', columnFilters: { salary: { op: 'atLeast', value: '100k' } } }),
    [],
  );
  assert.deepEqual(
    titles({ columnFilters: { minYearsExp: { op: 'atLeast', value: 1 }, isContract: { op: 'equals', value: 'yes' } } }),
    ['Remote hourly'],
    'two conditions must both hold',
  );
  assert.deepEqual(
    titles({ columnFilters: { minYearsExp: { op: 'atLeast', value: 5 } }, archive: 'only' }),
    ['Archived one'],
    'the Archive view keeps the conditions and lists the rejected rows',
  );

  assert.equal(thrownBy(() => listJobs(data, { columnFilters: { nope: { op: 'contains', value: 'x' } } })).field,
    'columnFilters');
  assert.equal(thrownBy(() => listJobs(data, { columnFilters: { title: { op: 'atLeast', value: 3 } } })).field,
    'columnFilters');
  assert.equal(thrownBy(() => listJobs(data, { columnFilters: { salary: { op: 'atLeast', value: 'lots' } } })).field,
    'columnFilters');
  const refused = thrownBy(() => listJobs(data, { columnFilters: { salary: { op: 'atLeast', value: 'lots' } } }));
  assert.match(refused.message, /columnFilters\.salary\.value/);
});

test('a Rejected job leaves the active list, stays in storage and answers the Archive view', () => {
  const data = emptyData();
  const kept = createJob(data, { title: 'Still active', stage: 'applied' }, T1);
  const rejected = createJob(data, { title: 'Turned down', stage: 'applied' }, T1);

  updateJob(data, rejected.id, { stage: 'rejected' }, T2);
  assert.equal(isArchived(rejected), true);
  assert.equal(isArchived(kept), false);
  assert.equal(isArchived(null), false);
  assert.equal(data.jobs.length, 2, 'nothing is thrown away: the row is still stored');

  assert.deepEqual(listJobs(data, {}).map((job) => job.title), ['Still active'], 'the active list keeps it out');
  assert.deepEqual(listJobs(data, { archive: 'only' }).map((job) => job.title), ['Turned down']);
  assert.deepEqual(listJobs(data, { archive: 'only', q: 'turn' }).map((job) => job.title), ['Turned down'],
    'the archive searches like any other list');
  assert.deepEqual(listJobs(data, { archive: 'active' }).map((job) => job.title), ['Still active']);
  assert.equal(thrownBy(() => listJobs(data, { archive: 'sometimes' })).field, 'archive');

  data.jobs[1].sourceBoard = 'linkedin';
  data.jobs[0].sourceBoard = 'linkedin';
  assert.deepEqual(listBoards(data), [{ board: 'LinkedIn', count: 1 }], 'the board counts follow the active list');
  assert.deepEqual(listBoards(data, { archive: 'only' }), [{ board: 'LinkedIn', count: 1 }]);

  const roundTrip = JSON.parse(toJson(data));
  assert.equal(roundTrip.jobs.find((job) => job.title === 'Turned down').stage, 'rejected',
    'the archive survives a JSON backup');
});

test('restoreArchivedJob puts a rejected job back where it was, and is a no-op on an active job', () => {
  const data = emptyData();
  const job = createJob(data, { title: 'Back again' }, T1);
  updateJob(data, job.id, { stage: 'interviewing' }, T2);
  updateJob(data, job.id, { stage: 'rejected' }, T3);

  const restored = restoreArchivedJob(data, job.id, T3);
  assert.equal(restored.stage, 'interviewing', 'the stage it held before the rejection is read from its history');
  assert.equal(isArchived(restored), false);
  assert.deepEqual(data.events.map((event) => event.toStage), ['saved', 'interviewing', 'rejected', 'interviewing']);

  const plain = createJob(data, { title: 'Rejected from Saved' }, T1);
  updateJob(data, plain.id, { stage: 'rejected' }, T2);
  assert.equal(restoreArchivedJob(data, plain.id, T3).stage, 'saved', 'no earlier stage means Saved');

  const active = createJob(data, { title: 'Never rejected' }, T1);
  const before = data.events.length;
  assert.equal(restoreArchivedJob(data, active.id, T3).stage, 'saved');
  assert.equal(data.events.length, before, 'an active job is not touched');
  assert.equal(thrownBy(() => restoreArchivedJob(data, 98765, T3)).code, 'NOT_FOUND');
});

test('purgePlaceholderJobs deletes [image: …] rows and their history, leaving real jobs alone', () => {
  const data = emptyData();
  const real = createJob(data, { title: 'Data Analyst' }, T1);
  const caption = createJob(data, { title: '[image: Jobright.ai Job Icon]' }, T1);
  const trailing = createJob(data, { title: 'Software Engineer [image: logo]' }, T1);
  updateJob(data, caption.id, { stage: 'applied' }, T2);
  assert.equal(data.events.length, 4);

  assert.equal(purgePlaceholderJobs(data), 2, 'both caption rows go');
  assert.deepEqual(data.jobs.map((job) => job.id), [real.id]);
  assert.deepEqual(data.events.map((event) => event.jobId), [real.id]);
  assert.equal(purgePlaceholderJobs(data), 0, 'a second pass finds nothing to do');
  assert.equal(data.nextJobId, 4, 'ids are never reused after the cleanup');
  assert.equal(trailing.title.startsWith('Software Engineer'), true, 'the row itself is what was removed, not renamed');
});

test('createJob and updateJob store the PI-facing facts and the source folder', () => {
  const data = emptyData();
  const job = createJob(data, {
    title: 'Predoctoral Research Assistant',
    pis: 'Prof. Jane Doe; John Smith',
    department: 'Department of Economics',
    university: 'Harvard University',
    expectedStartDate: 'Summer 2026',
    duration: '1 year',
    extensionRange: 'Renewable',
    sourceFolder: 'NBER',
  }, T1);
  assert.deepEqual(job.pis, ['Jane Doe', 'John Smith']);
  assert.equal(job.sourceFolder, 'NBER');
  assert.equal(job.sourceTag, 'nber');
  assert.equal(job.department, 'Department of Economics');
  assert.equal(job.university, 'Harvard University');
  assert.equal(job.expectedStartDate, 'Summer 2026');
  assert.equal(job.duration, '1 year');
  assert.equal(job.extensionRange, 'Renewable');

  const edited = updateJob(data, job.id, { university: '  Harvard   University ', sourceFolder: 'NBER 2026' }, T2);
  assert.equal(edited.university, 'Harvard University', 'the text is stored as one tidy line');
  assert.equal(edited.sourceFolder, 'NBER 2026');
  assert.equal(edited.sourceTag, 'nber-2026');
  assert.equal(edited.duration, '1 year', 'a field an update leaves out keeps its value');
  assert.deepEqual(edited.pis, ['Jane Doe', 'John Smith']);

  for (const [patch, field] of [
    [{ pis: 42 }, 'pis'],
    [{ university: 42 }, 'university'],
    [{ duration: ['1 year'] }, 'duration'],
    [{ sourceFolder: 7 }, 'sourceFolder'],
  ]) {
    const err = thrownBy(() => updateJob(data, job.id, patch, T3));
    assert.equal(err.code, 'VALIDATION_ERROR', JSON.stringify(patch));
    assert.equal(err.field, field, JSON.stringify(patch));
  }
  assert.equal(getJob(data, job.id).job.university, 'Harvard University', 'a refused update changes nothing');
});

test('coerceData fills the academic defaults of an older document', () => {
  const data = coerceData({
    jobs: [
      { id: 1, title: 'Old row' },
      {
        id: 2, title: 'Odd row', pis: 'Prof. Jane Doe', department: 7, university: 'Harvard University',
        expectedStartDate: null, duration: ['x'], extensionRange: 'Renewable', sourceFolder: 'NBER 2026',
      },
    ],
  });
  const old = data.jobs[0];
  assert.equal(old.sourceFolder, '');
  assert.equal(old.sourceTag, '');
  assert.deepEqual(old.pis, []);
  assert.equal(old.department, '');
  assert.equal(old.university, '');
  assert.equal(old.expectedStartDate, '');
  assert.equal(old.duration, '');
  assert.equal(old.extensionRange, '');

  const odd = data.jobs[1];
  assert.deepEqual(odd.pis, ['Jane Doe'], 'a name list stored as text is read back as a list');
  assert.equal(odd.department, '', 'a value that is not text is dropped');
  assert.equal(odd.university, 'Harvard University');
  assert.equal(odd.expectedStartDate, '');
  assert.equal(odd.duration, '');
  assert.equal(odd.extensionRange, 'Renewable');
  assert.equal(odd.sourceFolder, 'NBER 2026');
  assert.equal(odd.sourceTag, 'nber-2026');
});

test('listFolders counts the source folders and the folder filter keeps one of them', () => {
  const data = emptyData();
  createJob(data, { title: 'RA one', sourceFolder: 'NBER' }, T1);
  createJob(data, { title: 'RA two', sourceFolder: 'nber' }, T2);
  createJob(data, { title: 'Predoc', sourceFolder: 'NBER 2026' }, T3);
  createJob(data, { title: 'Plain job' }, T3);
  const archived = createJob(data, { title: 'Old RA', sourceFolder: 'NBER' }, T1);
  updateJob(data, archived.id, { stage: 'rejected' }, T2);

  assert.deepEqual(listFolders(data), [
    { folder: 'NBER', count: 2 },
    { folder: 'NBER 2026', count: 1 },
  ], 'folders that differ only by case are one folder, and the archive is left out');
  assert.deepEqual(listFolders(data, { archive: 'only' }), [{ folder: 'NBER', count: 1 }]);

  const titles = (filters) => listJobs(data, { sort: 'title_asc', ...filters }).map((job) => job.title);
  assert.deepEqual(titles({ folder: 'NBER' }), ['RA one', 'RA two']);
  assert.deepEqual(titles({ folder: 'nber' }), ['RA one', 'RA two'], 'case never matters');
  assert.deepEqual(titles({ folder: 'NBER 2026' }), ['Predoc']);
  assert.deepEqual(titles({ folder: 'nber 2026' }), ['Predoc'], 'spacing and punctuation never matter');
  assert.deepEqual(titles({ folder: 'jobs' }), [], 'a folder nobody came from matches nothing');
  assert.deepEqual(titles({ folder: 'NBER', archive: 'only' }), ['Old RA'], 'the archive filter still applies');
});

test('the search box looks in the folder and the PI-facing fields', () => {
  const data = emptyData();
  createJob(data, {
    title: 'Predoctoral Research Assistant', sourceFolder: 'NBER', pis: ['Jane Doe'],
    department: 'Department of Economics', university: 'Harvard University', duration: '1 year',
  }, T1);
  createJob(data, { title: 'Data Analyst', company: 'Contoso' }, T2);
  const found = (q) => listJobs(data, { q, sort: 'title_asc' }).map((job) => job.title);
  assert.deepEqual(found('nber'), ['Predoctoral Research Assistant'], 'the folder is searched');
  assert.deepEqual(found('jane doe'), ['Predoctoral Research Assistant'], 'the PI is searched');
  assert.deepEqual(found('harvard'), ['Predoctoral Research Assistant'], 'the university is searched');
  assert.deepEqual(found('economics'), ['Predoctoral Research Assistant'], 'the department is searched');
  assert.deepEqual(found('1 year'), ['Predoctoral Research Assistant'], 'the duration is searched');
  assert.deepEqual(found('contoso'), ['Data Analyst'], 'the title, company and notes still match');
  assert.deepEqual(found('predoc'), ['Predoctoral Research Assistant']);
});


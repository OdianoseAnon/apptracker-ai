import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFERENCE_BOARD_LABEL,
  MAX_SHORT_BOARD_CHARS,
  UNIFIED_BOARD_FOLDER,
  boardLabelKey,
  isJobsFolderBookmark,
  recordBoardKey,
  recordBoardLabel,
  shortBoardLabel,
} from '../src/domain/boardLabels.js';
import { createJob, emptyData, listBoards, listJobs, mergeBookmarks } from '../public/storage.js';

test('shortBoardLabel reads one clean source name out of a raw board label', () => {
  const cases = [
    ['jobright.ai', 'Jobright'],
    ['Jobright AI', 'Jobright'],
    ['Job Recommendations | Jobright AI', 'Jobright'],
    ['linkedin', 'LinkedIn'],
    ['(24) Jordan Lee | LinkedIn', 'LinkedIn'],
    ['realanalystjobs', 'RealAnalystJobs'],
    ['Real Analyst Jobs', 'RealAnalystJobs'],
    ['migratemate', 'MigrateMate'],
    ['Migrate Mate | Land your dream job in the US', 'MigrateMate'],
    ['ziprecruiter', 'ZipRecruiter'],
    ['handshake', 'Handshake'],
    ['Research Assistant Positions – not at the NBER | NBER', 'NBER'],
    ['nber.org', 'NBER'],
    ['Search Jobs | U-M Careers', 'U-M Careers'],
    ['University of Michigan', 'U-M Careers'],
    ['Apply - Interfolio', 'Interfolio'],
    ['AppTracker Alerts - Project editor - Apps Script', 'Apps Script'],
    ['Job Application for Research Professional at Pre-Doctoral Program', 'Job Application for Research'],
    ['Applied AI Engineer - Early Career at goaly, Palo Alto, CA', 'Applied AI Engineer'],
    ['Acme Jobs Board', 'Acme Jobs Board'],
    ['  Acme   Jobs  ', 'Acme Jobs'],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(shortBoardLabel(raw), expected, raw);
  }
});

test('shortBoardLabel is idempotent, blank-safe and capped', () => {
  for (const raw of ['jobright.ai', 'linkedin', 'Research Assistant Positions – not at the NBER | NBER', 'Acme Jobs Board']) {
    const once = shortBoardLabel(raw);
    assert.equal(shortBoardLabel(once), once, `${raw} shortens once and stays put`);
  }
  for (const value of ['', '   ', null, undefined, 42, {}, []]) {
    assert.equal(shortBoardLabel(value), '', JSON.stringify(value));
  }
  const long = shortBoardLabel('Very Long Bookmark Title That Goes On And On About Careers');
  assert.ok(long.length <= MAX_SHORT_BOARD_CHARS, `a short label is capped (${long.length})`);
  assert.equal(long.includes('…'), false, 'the cap cuts at a word, without an ellipsis');
  assert.equal(MAX_SHORT_BOARD_CHARS, 28);
});

test('boardLabelKey compares a raw bookmark title and the short name as one board', () => {
  assert.equal(
    boardLabelKey('Research Assistant Positions – not at the NBER | NBER'),
    boardLabelKey('NBER'),
  );
  assert.equal(boardLabelKey('linkedin'), boardLabelKey('LinkedIn'));
  assert.equal(boardLabelKey(''), '');
  assert.notEqual(boardLabelKey('NBER'), boardLabelKey('LinkedIn'));
});

test('listJobs matches the Board filter on the short label while the raw label is kept', () => {
  const data = emptyData();
  createJob(data, { title: 'NBER predoc', sourceBoard: 'other', customBoardName: 'Research Assistant Positions – not at the NBER | NBER' }, '2026-01-01T00:00:00.000Z');
  createJob(data, { title: 'UMich RA', sourceBoard: 'other', customBoardName: 'Search Jobs | U-M Careers' }, '2026-01-01T00:00:00.000Z');
  createJob(data, { title: 'Plain LinkedIn role', sourceBoard: 'linkedin' }, '2026-01-01T00:00:00.000Z');

  const titles = (filters) => listJobs(data, filters).map((job) => job.title).sort();
  assert.deepEqual(titles({ board: 'NBER' }), ['NBER predoc']);
  assert.deepEqual(titles({ board: 'U-M Careers' }), ['UMich RA']);
  assert.deepEqual(titles({ board: 'LinkedIn' }), ['Plain LinkedIn role']);
  assert.deepEqual(titles({ board: 'linkedin' }), ['Plain LinkedIn role'], 'the raw spelling still finds it');
  assert.equal(data.jobs[0].sourceBoard, 'Research Assistant Positions – not at the NBER | NBER',
    'the raw bookmark title stays in the stored record');
  assert.deepEqual(listBoards(data).map((item) => item.board), [
    'LinkedIn',
    'NBER',
    'U-M Careers',
  ], 'listBoards reports the short labels the Board dropdown offers');
});

test('a record saved in the NBER bookmark folder is one NBER board whatever its domain', () => {
  const data = emptyData();
  const at = (iso) => iso;
  createJob(data, {
    title: 'Interfolio predoc', url: 'https://apply.interfolio.com/101',
    sourceBoard: 'other', customBoardName: 'Interfolio', sourceFolder: 'NBER',
  }, at('2026-01-01T00:00:00.000Z'));
  createJob(data, {
    title: 'Workday RA', url: 'https://nber.wd1.myworkdayjobs.com/job/102',
    sourceBoard: 'other', customBoardName: 'Workday', sourceFolder: 'nber',
  }, at('2026-01-02T00:00:00.000Z'));
  createJob(data, {
    title: 'Greenhouse RA', url: 'https://boards.greenhouse.io/nber/jobs/103',
    sourceBoard: 'other', customBoardName: 'Research Assistant Positions – not at the NBER | NBER',
    sourceFolder: 'NBER',
  }, at('2026-01-03T00:00:00.000Z'));
  createJob(data, {
    title: 'Unlabelled bookmark', url: 'https://www.nber.org/job-openings/104', sourceBoard: '',
    sourceFolder: 'NBER',
  }, at('2026-01-04T00:00:00.000Z'));
  createJob(data, {
    title: 'Plain LinkedIn role', url: 'https://www.linkedin.com/jobs/view/1', sourceBoard: 'linkedin',
  }, at('2026-01-05T00:00:00.000Z'));

  assert.equal(recordBoardLabel(data.jobs[0]), 'NBER', 'the folder wins over the Interfolio board label');
  assert.equal(recordBoardLabel(data.jobs[1]), 'NBER', 'the folder tag is case-folded');
  assert.equal(recordBoardLabel(data.jobs[3]), 'NBER', 'a folder record with no board label still has one');
  assert.equal(recordBoardLabel(data.jobs[4]), 'LinkedIn');
  assert.equal(recordBoardLabel(null), '');
  assert.equal(recordBoardLabel({ sourceFolder: 'NBER 2026', sourceBoard: 'linkedin' }), 'LinkedIn',
    'another folder is not the unified board');
  assert.equal(recordBoardLabel({ sourceTag: 'nber', sourceBoard: 'workday' }), UNIFIED_BOARD_FOLDER,
    'a stored source tag is read the same way as the folder');
  assert.equal(recordBoardKey({ sourceFolder: 'NBER', sourceBoard: '' }), 'nber');

  const nber = listJobs(data, { board: 'NBER' }).map((job) => job.title).sort();
  assert.deepEqual(nber, ['Greenhouse RA', 'Interfolio predoc', 'Unlabelled bookmark', 'Workday RA'],
    'Board = NBER returns every role saved in the folder');
  assert.deepEqual(listJobs(data, { board: 'interfolio' }).map((job) => job.title), [],
    'a folder record is no longer split out under its own domain board');
  assert.deepEqual(listJobs(data, { board: 'LinkedIn' }).map((job) => job.title), ['Plain LinkedIn role']);
  assert.deepEqual(listBoards(data), [
    { board: 'LinkedIn', count: 1 },
    { board: 'NBER', count: 4 },
  ], 'the board counts follow the same resolution the filter uses');
  assert.equal(data.jobs[0].sourceBoard, 'Interfolio', 'the stored board label is never rewritten');
  assert.equal(data.jobs[0].sourceFolder, 'NBER', 'the stored folder is kept for the record');
});

test('a jobs-folder bookmark is the conference board and keeps its raw board label', () => {
  assert.equal(CONFERENCE_BOARD_LABEL, 'conference');
  assert.equal(recordBoardLabel({ source: 'brave_bookmarks', sourceBoard: 'Search Jobs | U-M Careers' }), 'conference');
  assert.equal(recordBoardLabel({ source: 'brave_bookmarks', sourceFolder: 'jobs', sourceBoard: 'linkedin' }), 'conference');
  assert.equal(recordBoardLabel({ source: 'brave_bookmarks', sourceFolder: 'NBER', sourceBoard: 'Interfolio' }), 'NBER',
    'the NBER folder still wins over the jobs-folder rule');
  assert.equal(recordBoardLabel({ source: 'brave_bookmarks', sourceBoardManual: true, sourceBoard: 'linkedin' }), 'LinkedIn',
    'a board the user chose by hand keeps their choice');
  assert.equal(recordBoardLabel({ source: 'email_alert', ingestOrigin: 'email_alert', sourceBoard: 'linkedin' }), 'LinkedIn',
    'an unvetted alert keeps its own board label');
  assert.equal(
    recordBoardLabel({ source: 'email_alert', ingestOrigin: 'email_alert', sourceFolder: 'jobs', sourceBoard: 'linkedin' }),
    'LinkedIn',
    'an alert is never read as a jobs-folder bookmark whatever folder it names',
  );
  assert.equal(isJobsFolderBookmark({ source: 'manual' }), false);
  assert.equal(isJobsFolderBookmark({ source: 'email_alert', ingestOrigin: 'email_alert' }), false);
  assert.equal(recordBoardKey({ source: 'brave_bookmarks' }), 'conference');

  const data = emptyData();
  mergeBookmarks(data, {
    items: [{ title: 'NBER predoc', url: 'https://www.nber.org/job-openings/1', board: 'Research Assistant Positions – not at the NBER | NBER' }],
    boards: [],
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(data.jobs[0].sourceBoard, 'Research Assistant Positions – not at the NBER | NBER',
    'the raw bookmark title stays in the record');
  assert.equal(listJobs(data, { board: 'conference' }).length, 1, 'the board filter reads the one conference option');
  assert.deepEqual(listBoards(data), [{ board: 'conference', count: 1 }]);
});

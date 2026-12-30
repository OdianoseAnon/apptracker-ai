import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SHORT_BOARD_CHARS,
  boardLabelKey,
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
    'linkedin',
    'Research Assistant Positions – not at the NBER | NBER',
    'Search Jobs | U-M Careers',
  ], 'listBoards still reports the raw labels it always reported');
});

test('a merge keeps the raw board label so search and the exports are unaffected', () => {
  const data = emptyData();
  mergeBookmarks(data, {
    items: [{ title: 'NBER predoc', url: 'https://www.nber.org/job-openings/1', board: 'Research Assistant Positions – not at the NBER | NBER' }],
    boards: [],
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(data.jobs[0].sourceBoard, 'Research Assistant Positions – not at the NBER | NBER');
  assert.equal(listJobs(data, { board: 'NBER' }).length, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBraveSnapshot } from '../src/import/braveSnapshot.js';
import { createJob, emptyData, listBoards, mergeBookmarks, updateJob } from '../public/storage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.sample.json');
const FOLDER = 'Bookmarks bar/jobs';
const NOW = '2026-01-02T03:04:05.000Z';

/**
 * Run the real read-only snapshot over a temp copy of the fixture, so the merge
 * is always tested against what the server actually sends.
 * @returns {ReturnType<typeof readBraveSnapshot>}
 */
function fixtureSnapshot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-merge-'));
  try {
    const bookmarksCopy = path.join(dir, 'Bookmarks');
    fs.copyFileSync(FIXTURE_PATH, bookmarksCopy);
    return readBraveSnapshot({ bookmarksPath: bookmarksCopy, folderPath: FOLDER }, NOW);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a first import inserts the four usable bookmarks and skips the other three', () => {
  const data = emptyData();
  const run = mergeBookmarks(data, fixtureSnapshot(), NOW);

  assert.equal(run.status, 'succeeded');
  assert.equal(run.found, 7);
  assert.equal(run.inserted, 4);
  assert.equal(run.skipped, 3, 'the duplicate URL and the two unusable URLs are skipped');
  assert.equal(run.attributed, 0, 'new jobs are attributed on insert, not afterwards');
  assert.deepEqual(data.lastImport, run);

  assert.deepEqual(data.jobs.map((job) => job.title), [
    'Careers | Northwind',
    'Backend Engineer',
    'Data Analyst',
    'litware.example',
  ]);
  assert.deepEqual(data.jobs.map((job) => job.sourceBoard), ['Northwind', 'Contoso Careers', '', '']);
  assert.deepEqual(data.jobs.map((job) => job.company), [
    'northwind.example',
    'jobs.contoso.example',
    'careers.fabrikam.example',
    'litware.example',
  ]);
  assert.equal(data.jobs[0].url, 'https://www.northwind.example/careers/', 'the fragment is dropped');
  assert.equal(data.jobs[0].source, 'brave_bookmarks');
  assert.equal(data.jobs[0].stage, 'saved');
  assert.equal(data.jobs[0].createdAt, NOW);
  assert.equal(data.jobs[0].bookmarkedAt !== null, true);
  assert.equal(data.events.length, 4, 'each new job gets its first stage event');
  assert.equal(data.nextJobId, 5);
});

test('the board panel lists only boards that at least one job is attributed to', () => {
  const data = emptyData();
  mergeBookmarks(data, fixtureSnapshot(), NOW);
  assert.deepEqual(listBoards(data), [
    { board: 'Contoso Careers', count: 1 },
    { board: 'Northwind', count: 1 },
  ]);
});

test('importing the same bookmarks again changes nothing at all', () => {
  const data = emptyData();
  const snapshot = fixtureSnapshot();
  mergeBookmarks(data, snapshot, NOW);
  const jobsBefore = JSON.parse(JSON.stringify(data.jobs));
  const eventsBefore = JSON.parse(JSON.stringify(data.events));

  const run = mergeBookmarks(data, snapshot, '2026-01-03T00:00:00.000Z');
  assert.equal(run.inserted, 0);
  assert.equal(run.skipped, 7);
  assert.deepEqual(data.jobs, jobsBefore);
  assert.deepEqual(data.events, eventsBefore);
  assert.equal(data.lastImport.startedAt, '2026-01-03T00:00:00.000Z');
});

test('an existing job keeps its stage, notes and timestamp; only an empty board is filled', () => {
  const data = emptyData();
  const manual = createJob(data, {
    title: 'Backend Engineer',
    url: 'https://jobs.contoso.example/p/123',
    stage: 'interviewing',
    notes: 'call back on Monday',
  }, '2026-01-01T00:00:00.000Z');
  assert.equal(manual.sourceBoard, '');

  const run = mergeBookmarks(data, fixtureSnapshot(), NOW);
  assert.equal(run.inserted, 3, 'the already tracked URL is skipped');
  assert.equal(run.skipped, 4);
  assert.equal(run.attributed, 1);

  const kept = data.jobs.find((job) => job.id === manual.id);
  assert.equal(kept.stage, 'interviewing');
  assert.equal(kept.notes, 'call back on Monday');
  assert.equal(kept.updatedAt, '2026-01-01T00:00:00.000Z', 'an import never bumps updatedAt');
  assert.equal(kept.sourceBoard, 'Contoso Careers');
});

test('a job that already has a board keeps it', () => {
  const data = emptyData();
  createJob(data, { title: 'Careers', url: 'https://www.northwind.example/careers/' }, NOW);
  data.jobs[0].sourceBoard = 'My Board';

  const run = mergeBookmarks(data, fixtureSnapshot(), NOW);
  assert.equal(run.attributed, 0);
  assert.equal(data.jobs[0].sourceBoard, 'My Board');
});

test('a re-import never touches a manually chosen board, but still fills an automatic one', () => {
  const data = emptyData();
  const preset = createJob(data, { title: 'Backend Engineer', url: 'https://jobs.contoso.example/p/123' }, NOW);
  const custom = createJob(data, { title: 'Careers', url: 'https://www.northwind.example/careers/' }, NOW);
  const manualClear = createJob(data, { title: 'Data Analyst', url: 'https://careers.fabrikam.example/roles/2' }, NOW);
  const automatic = createJob(data, { title: 'Backend Engineer (auto)', url: 'https://jobs.contoso.example/p/999' }, NOW);

  updateJob(data, preset.id, { sourceBoard: 'linkedin' }, NOW);
  updateJob(data, custom.id, {
    sourceBoard: 'other', customBoardName: 'Acme Jobs Board', customBoardUrl: 'https://boards.acme.example/jobs',
  }, NOW);
  updateJob(data, manualClear.id, { sourceBoard: '' }, NOW);
  const before = data.jobs.map((job) => ({ ...job }));

  const run = mergeBookmarks(data, fixtureSnapshot(), '2026-01-03T00:00:00.000Z');

  for (const job of [preset, custom]) {
    const after = data.jobs.find((row) => row.id === job.id);
    const was = before.find((row) => row.id === job.id);
    assert.equal(after.sourceBoard, was.sourceBoard, `job ${job.id} keeps its board`);
    assert.equal(after.sourceBoardManual, true, `job ${job.id} stays manual`);
    assert.equal(after.sourceBoardUrl, was.sourceBoardUrl, `job ${job.id} keeps its board link`);
    assert.equal(after.updatedAt, was.updatedAt, `job ${job.id} keeps its timestamp`);
  }
  assert.equal(custom.sourceBoard, 'Acme Jobs Board');
  assert.equal(custom.sourceBoardUrl, 'https://boards.acme.example/jobs');

  const cleared = data.jobs.find((row) => row.id === manualClear.id);
  assert.equal(cleared.sourceBoardManual, false, 'a cleared board is automatic again');
  assert.equal(cleared.sourceBoard, '', 'the fixture cannot attribute that url');

  const filled = data.jobs.find((row) => row.id === automatic.id);
  assert.equal(filled.sourceBoardManual, false);
  assert.equal(filled.sourceBoard, 'Contoso Careers', 'an unattributed, non-manual job is still attributed');
  assert.equal(run.attributed >= 1, true);
  assert.equal(run.status, 'succeeded');
});

test('a snapshot with no items is an empty run, not an error', () => {
  const data = emptyData();
  const run = mergeBookmarks(data, { items: [], boards: [] }, NOW);
  assert.deepEqual(run, {
    startedAt: NOW, status: 'succeeded', found: 0, inserted: 0, skipped: 0, attributed: 0,
  });
  assert.equal(data.jobs.length, 0);
  assert.equal(run, data.lastImport);
});

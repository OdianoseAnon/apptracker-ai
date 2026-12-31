import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBraveSnapshot } from '../src/import/braveSnapshot.js';
import {
  createJob, emptyData, listBoards, listFolders, listJobs, mergeAlerts, mergeBookmarks, updateJob,
} from '../public/storage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.sample.json');
const NBER_FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.nber.sample.json');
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

test('the Board dropdown lists one conference board for the jobs-folder bookmarks', () => {
  const data = emptyData();
  mergeBookmarks(data, fixtureSnapshot(), NOW);
  assert.deepEqual(listBoards(data), [{ board: 'conference', count: 4 }],
    'every vetted jobs-folder bookmark is the conference board');
  assert.deepEqual(data.jobs.map((job) => job.sourceBoard), ['Northwind', 'Contoso Careers', '', ''],
    'the attributed board label stays in the record for search and the exports');
  assert.equal(listJobs(data, { board: 'conference' }).length, 4);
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
    startedAt: NOW, status: 'succeeded', found: 0, inserted: 0, skipped: 0, attributed: 0, promoted: 0, removed: 0,
  });
  assert.equal(data.jobs.length, 0);
  assert.equal(run, data.lastImport);
});

test('bookmarking a role an alert already pulled promotes it into conference and keeps what it carried', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{
      title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1', company: 'NBER',
      location: 'Cambridge, MA', salaryText: '$60K–$70K', sourceBoard: 'linkedin',
    }],
  }, '2026-01-01T00:00:00.000Z');
  const alert = data.jobs[0];
  updateJob(data, alert.id, { stage: 'interviewing', notes: 'spoke to the PI' }, '2026-01-01T06:00:00.000Z');
  assert.equal(listBoards(data).some((item) => item.board === 'conference'), false,
    'an unvetted alert is not a conference role yet');

  const run = mergeBookmarks(data, {
    items: [{
      title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1#apply',
      bookmarkedAt: '2026-01-02T00:00:00.000Z', board: '', sourceFolder: 'NBER',
    }],
    boards: [],
  }, NOW);

  assert.equal(run.inserted, 0, 'no second row is created');
  assert.equal(run.promoted, 1);
  assert.equal(run.removed, 0);
  assert.equal(data.jobs.length, 1, 'the alert row itself became the bookmark');
  const promoted = data.jobs[0];
  assert.equal(promoted.id, alert.id, 'the row keeps its id and history');
  assert.equal(promoted.source, 'brave_bookmarks');
  assert.equal(promoted.ingestOrigin, '', 'it is no longer a raw alert');
  assert.equal(promoted.stage, 'interviewing', 'the stage the user set is kept');
  assert.equal(promoted.notes, 'spoke to the PI', 'the notes the user wrote are kept');
  assert.equal(promoted.salary, '$60K–$70K');
  assert.equal(promoted.location, 'Cambridge, MA');
  assert.equal(promoted.sourceFolder, 'NBER');
  assert.equal(listJobs(data, { board: 'NBER' }).length, 1);
  assert.equal(listJobs(data, { board: 'LinkedIn' }).length, 0, 'it is no longer listed as an alert board');
  assert.equal(data.events.filter((event) => event.jobId === alert.id).length >= 1, true,
    'its stage history survives the promotion');
});

test('a duplicate alert row of the bookmarked link is dropped and its events go with it', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{ title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1', company: 'NBER', sourceBoard: 'linkedin' }],
  }, '2026-01-01T00:00:00.000Z');
  // An older pull left a second row for the same link; it carries its own event.
  const duplicate = { ...data.jobs[0], id: data.nextJobId };
  data.nextJobId += 1;
  data.jobs.push(duplicate);
  data.events.push({ id: data.nextEventId, jobId: duplicate.id, fromStage: null, toStage: 'saved', changedAt: NOW });
  data.nextEventId += 1;
  assert.equal(data.jobs.length, 2, 'the fixture holds two rows for one link');

  const run = mergeBookmarks(data, {
    items: [{ title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1', sourceFolder: 'NBER' }],
    boards: [],
  }, NOW);

  assert.equal(run.promoted, 1);
  assert.equal(run.removed, 1, 'the duplicate alert row is removed instead of staying beside the bookmark');
  assert.equal(data.jobs.length, 1);
  assert.equal(data.jobs[0].id < duplicate.id, true, 'the first row is the one that was kept');
  assert.equal(data.events.every((event) => event.jobId === data.jobs[0].id), true,
    'the removed row leaves no orphaned stage events');
  assert.equal(listJobs(data, { board: 'NBER' }).length, 1);
});

test('a second import of the same bookmark promotes nothing and changes nothing', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{ title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1', company: 'NBER' }],
  }, '2026-01-01T00:00:00.000Z');
  const snapshot = {
    items: [{ title: 'Research Assistant', url: 'https://www.nber.org/job-openings/ra-1', sourceFolder: 'NBER' }],
    boards: [],
  };
  mergeBookmarks(data, snapshot, NOW);
  const before = JSON.parse(JSON.stringify(data.jobs));
  const run = mergeBookmarks(data, snapshot, '2026-01-03T00:00:00.000Z');
  assert.equal(run.promoted, 0);
  assert.equal(run.removed, 0);
  assert.deepEqual(data.jobs, before);
});

/**
 * Run the real read-only snapshot over a temp copy of the NBER fixture.
 * @returns {ReturnType<typeof readBraveSnapshot>}
 */
function nberSnapshot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-nber-'));
  try {
    const bookmarksCopy = path.join(dir, 'Bookmarks');
    fs.copyFileSync(NBER_FIXTURE_PATH, bookmarksCopy);
    return readBraveSnapshot({ bookmarksPath: bookmarksCopy, folderPath: FOLDER }, NOW);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the NBER folder ingests beside the jobs folder with the facts its titles state', () => {
  const data = emptyData();
  const run = mergeBookmarks(data, nberSnapshot(), NOW);

  assert.equal(run.status, 'succeeded');
  assert.equal(run.found, 5, 'one bookmarked job plus four academic bookmarks');
  assert.equal(run.inserted, 4);
  assert.equal(run.skipped, 1, 'the javascript: bookmarklet is skipped');

  const [job, predoc, assistant, application] = data.jobs;
  assert.deepEqual(data.jobs.map((row) => row.sourceFolder), ['', 'NBER', 'NBER', 'NBER']);
  assert.deepEqual(data.jobs.map((row) => row.sourceTag), ['', 'nber', 'nber', 'nber']);
  assert.equal(job.title, 'Backend Engineer');
  assert.equal(job.source, 'brave_bookmarks');
  assert.deepEqual(job.pis, [], 'a job from the jobs folder is never read for PI facts');
  assert.equal(job.department, '');

  assert.deepEqual(predoc.pis, ['Jane Doe']);
  assert.equal(predoc.department, 'Department of Economics');
  assert.equal(predoc.university, 'Harvard University');
  assert.equal(predoc.expectedStartDate, 'Summer 2026');
  assert.equal(predoc.duration, '1 year');
  assert.equal(predoc.extensionRange, 'Renewable');

  assert.deepEqual(assistant.pis, []);
  assert.equal(assistant.university, 'University of Chicago');
  assert.equal(assistant.expectedStartDate, 'July 2026');
  assert.equal(assistant.duration, '12 months');
  assert.equal(assistant.extensionRange, 'With possibility of extension up to 1 additional year');

  assert.equal(application.expectedStartDate, 'Fall 2026', 'a bookmark in a sub-folder is read like the rest');
  assert.equal(application.duration, '2 years');
  assert.equal(application.extensionRange, '', 'no extension is stated');

  assert.deepEqual(listFolders(data), [{ folder: 'NBER', count: 3 }]);
  assert.deepEqual(listJobs(data, { folder: 'nber' }).map((row) => row.sourceFolder), ['NBER', 'NBER', 'NBER']);
  assert.equal(listJobs(data, { folder: 'nber' }).length, 3);
});

test('a tracked row is filled in from its NBER bookmark and keeps what it states itself', () => {
  const data = emptyData();
  const url = 'https://www.nber.org/job-openings/predoctoral-research-assistant';
  const manual = createJob(data, { title: 'Predoc role', url, university: 'Yale University' }, NOW);

  const run = mergeBookmarks(data, nberSnapshot(), NOW);
  assert.equal(run.inserted, 3, 'the already tracked link is skipped');
  assert.equal(run.skipped, 2);

  const kept = data.jobs.find((job) => job.id === manual.id);
  assert.equal(kept.title, 'Predoc role', 'the title the user typed wins');
  assert.equal(kept.university, 'Yale University', 'a fact the row already states is never overwritten');
  assert.equal(kept.sourceFolder, 'NBER', 'the empty folder is filled in');
  assert.equal(kept.sourceTag, 'nber');
  assert.deepEqual(kept.pis, ['Jane Doe']);
  assert.equal(kept.department, 'Department of Economics');
  assert.equal(kept.expectedStartDate, 'Summer 2026');
  assert.equal(kept.updatedAt, NOW, 'an import never bumps updatedAt');

  const before = JSON.parse(JSON.stringify(kept));
  mergeBookmarks(data, nberSnapshot(), '2026-01-05T00:00:00.000Z');
  assert.deepEqual(data.jobs.find((job) => job.id === manual.id), before, 'a second run changes nothing');
});

test('a bookmark outside the academic folder never has its title read for PI facts', () => {
  const data = emptyData();
  mergeBookmarks(data, {
    items: [{
      title: 'Research Assistant - Department of Economics - Harvard University',
      url: 'https://acme.example/jobs/1',
      bookmarkedAt: null,
      board: '',
      sourceFolder: '',
      sourceTag: '',
    }],
    boards: [],
  }, NOW);
  const job = data.jobs[0];
  assert.equal(job.sourceFolder, '');
  assert.deepEqual(job.pis, []);
  assert.equal(job.department, '');
  assert.equal(job.university, '');
});

test('a snapshot built before the academic fields existed still fills them from the title', () => {
  const data = emptyData();
  const run = mergeBookmarks(data, {
    items: [{
      title: 'Predoc - Prof. Jane Doe - Department of Economics - Harvard University'
        + ' (Summer 2026 start, 1 year, renewable)',
      url: 'https://www.nber.org/job-openings/old-snapshot',
      bookmarkedAt: null,
      board: '',
      sourceFolder: 'NBER',
      sourceTag: 'nber',
    }],
    boards: [],
  }, NOW);
  assert.equal(run.inserted, 1);
  const job = data.jobs[0];
  assert.deepEqual(job.pis, ['Jane Doe']);
  assert.equal(job.department, 'Department of Economics');
  assert.equal(job.university, 'Harvard University');
  assert.equal(job.expectedStartDate, 'Summer 2026');
  assert.equal(job.duration, '1 year');
  assert.equal(job.extensionRange, 'Renewable');
});

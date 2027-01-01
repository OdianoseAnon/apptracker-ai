import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StoreError,
  applyJobPageFacts,
  coerceData,
  createJob,
  emptyData,
  fromJson,
  isNewAlert,
  listJobs,
  markAlertReviewed,
  mergeAlerts,
  mergeBookmarks,
  toJson,
  updateJob,
} from '../public/storage.js';

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-02T10:00:00.000Z';

/**
 * @returns {Record<string, any>[]} two parsed alert items, shaped like
 *   `parseAlertText` returns them (see tests/alertParser.test.js)
 */
function sampleItems() {
  return [
    {
      url: 'https://www.linkedin.com/jobs/view/3928123456/',
      title: 'Data Analyst',
      company: 'Acme Corp',
      location: 'New York, NY',
      salaryText: '$120,000 - $150,000',
      minYearsExp: 3,
      isContract: false,
      contractDurationMonths: null,
      optCptStatus: 'yes',
      sponsorshipStatus: 'unlikely',
      sponsorEvidence: 'We do not sponsor',
      sourceBoard: 'linkedin',
      snippet: 'Data Analyst https://www.linkedin.com/jobs/view/3928123456/',
    },
    {
      url: 'https://www.ziprecruiter.com/c/Litware/Job/Reporting-Analyst/-in-Remote',
      title: 'Reporting Analyst',
      company: '',
      location: 'Remote',
      salaryText: '$45/hr',
      minYearsExp: 3,
      isContract: true,
      contractDurationMonths: 12,
      optCptStatus: 'yes',
      sponsorshipStatus: 'likely',
      sponsorEvidence: 'Visa sponsorship available',
      sourceBoard: 'ziprecruiter',
      snippet: '',
    },
  ];
}

test('a first alert import inserts Saved rows tagged email_alert with their parsed fields', () => {
  const data = emptyData();
  const run = mergeAlerts(data, { items: sampleItems() }, T1);

  assert.deepEqual(run, {
    startedAt: T1, status: 'succeeded', found: 2, inserted: 2, skipped: 0, titles: ['Data Analyst', 'Reporting Analyst'],
  });
  assert.deepEqual(data.lastAlertImport, run);
  assert.equal(data.lastImport, null, 'the Brave run record is left alone');
  assert.equal(data.jobs.length, 2);
  assert.equal(data.events.length, 2, 'each new job gets its first stage event');

  const [first, second] = data.jobs;
  assert.equal(first.id, 1);
  assert.equal(first.title, 'Data Analyst');
  assert.equal(first.company, 'Acme Corp');
  assert.equal(first.url, 'https://www.linkedin.com/jobs/view/3928123456/');
  assert.equal(first.stage, 'saved');
  assert.equal(first.source, 'email_alert');
  assert.equal(first.ingestOrigin, 'email_alert');
  assert.equal(first.alertReviewedAt, null);
  assert.equal(first.sourceBoard, 'linkedin');
  assert.equal(first.sourceBoardManual, false);
  assert.equal(first.location, 'New York, NY');
  assert.equal(first.salary, '$120,000 - $150,000');
  assert.equal(first.minYearsExp, 3);
  assert.equal(first.isContract, false);
  assert.equal(first.contractDurationMonths, null);
  assert.equal(first.optCptStatus, 'yes');
  assert.equal(first.sponsorshipStatus, 'unlikely');
  assert.equal(first.sponsorEvidence, 'We do not sponsor');
  assert.equal(first.createdAt, T1);
  assert.equal(first.updatedAt, T1);
  assert.equal(isNewAlert(first), true);

  assert.equal(second.company, 'ziprecruiter.com', 'an item with no company falls back to its host');
  assert.equal(second.isContract, true);
  assert.equal(second.contractDurationMonths, 12);
  assert.equal(second.sponsorshipStatus, 'likely');
  assert.equal(isNewAlert(second), true);
  assert.equal(data.nextJobId, 3);
  assert.equal(data.nextEventId, 3);
});

test('alert imports never overwrite a job that is already tracked', () => {
  const data = emptyData();
  const manual = createJob(data, {
    title: 'Data Analyst', url: 'https://www.linkedin.com/jobs/view/3928123456/', stage: 'applied', notes: 'called back',
  }, T1);
  updateJob(data, manual.id, { sourceBoard: 'other', customBoardName: 'Acme Jobs Board' }, T1);
  const before = { ...data.jobs[0] };

  const run = mergeAlerts(data, { items: sampleItems() }, T2);
  assert.equal(run.inserted, 1, 'only the second URL is new');
  assert.equal(run.skipped, 1);
  assert.equal(run.found, 2);

  const kept = data.jobs.find((job) => job.id === manual.id);
  assert.deepEqual(kept, before, 'stage, notes, board and timestamps of the existing job stay untouched');
  assert.equal(kept.source, 'manual');
  assert.equal(kept.ingestOrigin, '');
  assert.equal(isNewAlert(kept), false);
});

test('importing the same alert again changes nothing and records the empty run', () => {
  const data = emptyData();
  const snapshot = { items: sampleItems() };
  mergeAlerts(data, snapshot, T1);
  const jobsBefore = JSON.parse(JSON.stringify(data.jobs));
  const eventsBefore = JSON.parse(JSON.stringify(data.events));

  const run = mergeAlerts(data, snapshot, T2);
  assert.deepEqual(run, { startedAt: T2, status: 'succeeded', found: 2, inserted: 0, skipped: 2, titles: [] });
  assert.deepEqual(data.jobs, jobsBefore);
  assert.deepEqual(data.events, eventsBefore);
  assert.equal(data.lastAlertImport.startedAt, T2);
});

test('reviewing an alert job clears its highlight without touching updatedAt', () => {
  const data = emptyData();
  mergeAlerts(data, { items: sampleItems() }, T1);
  const [first] = data.jobs;

  assert.equal(markAlertReviewed(data, first.id, T2), true);
  assert.equal(first.alertReviewedAt, T2);
  assert.equal(first.updatedAt, T1, 'reading a lead is not editing it');
  assert.equal(isNewAlert(first), false);
  assert.equal(markAlertReviewed(data, first.id, T2), false, 'a second look changes nothing');
  assert.equal(markAlertReviewed(data, 999, T2), false);

  const manual = createJob(data, { title: 'Plain manual job' }, T2);
  assert.equal(markAlertReviewed(data, manual.id, T2), false, 'only alert jobs carry the flag');
  assert.equal(manual.alertReviewedAt, null);
});

test('the source filter narrows the list to one provenance and refuses unknown sources', () => {
  const data = emptyData();
  mergeAlerts(data, { items: sampleItems() }, T1);
  createJob(data, { title: 'Manual job' }, T1);
  mergeBookmarks(data, {
    items: [{ title: 'Bookmarked job', url: 'https://acme.example/careers/1', board: '' }],
    boards: [],
  }, T1);

  assert.deepEqual(listJobs(data, { source: 'email_alert' }).map((job) => job.title).sort(), [
    'Data Analyst', 'Reporting Analyst',
  ]);
  assert.deepEqual(listJobs(data, { source: 'brave_bookmarks' }).map((job) => job.title), ['Bookmarked job']);
  assert.deepEqual(listJobs(data, { source: 'manual' }).map((job) => job.title), ['Manual job']);
  assert.equal(listJobs(data, { source: '' }).length, 4);
  assert.equal(listJobs(data, { source: 'email_alert,manual' }).length, 3, 'a comma list works like the other filters');

  assert.throws(() => listJobs(data, { source: 'magic' }), (error) => {
    assert.ok(error instanceof StoreError);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.field, 'source');
    return true;
  });
});

test('alert provenance survives coercion and a JSON backup round trip', () => {
  const data = emptyData();
  mergeAlerts(data, { items: sampleItems() }, T1);
  markAlertReviewed(data, 1, T2);

  const back = fromJson(toJson(data));
  assert.deepEqual(back, data);
  assert.equal(back.jobs[0].ingestOrigin, 'email_alert');
  assert.equal(back.jobs[0].alertReviewedAt, T2);
  assert.equal(back.jobs[1].alertReviewedAt, null);
  assert.deepEqual(back.lastAlertImport, data.lastAlertImport);

  const odd = coerceData({
    jobs: [{ id: 1, title: 'Odd', ingestOrigin: 'magic', alertReviewedAt: 7 }],
    lastAlertImport: { startedAt: T1, found: 3, inserted: 'x' },
  });
  assert.equal(odd.jobs[0].ingestOrigin, '');
  assert.equal(odd.jobs[0].alertReviewedAt, null);
  assert.deepEqual(odd.lastAlertImport, { startedAt: T1, status: 'succeeded', found: 3, inserted: 0, skipped: 0, titles: [] });
});

test('an alert snapshot without items is an empty run, not an error', () => {
  const data = emptyData();
  const run = mergeAlerts(data, { items: [] }, T1);
  assert.deepEqual(run, { startedAt: T1, status: 'succeeded', found: 0, inserted: 0, skipped: 0, titles: [] });
  assert.deepEqual(mergeAlerts(data, null, T1), run);
  assert.equal(data.jobs.length, 0);
});

test('an alert item with no usable URL or unusable values is coerced, not trusted', () => {
  const data = emptyData();
  const run = mergeAlerts(data, {
    items: [
      null,
      { url: 'javascript:alert(1)', title: 'Bad URL' },
      {
        url: 'https://acme.example/careers/9',
        title: '  ',
        minYearsExp: 99,
        isContract: 'yes',
        contractDurationMonths: 0,
        optCptStatus: 'maybe',
        sponsorshipStatus: 'sometimes',
        sponsorEvidence: 42,
      },
    ],
  }, T1);

  assert.equal(run.inserted, 1);
  assert.equal(run.skipped, 2);
  const [job] = data.jobs;

  assert.equal(job.title, 'acme.example', 'no title falls back to the host-derived company');
  assert.equal(job.minYearsExp, null);
  assert.equal(job.isContract, false);
  assert.equal(job.contractDurationMonths, null);
  assert.equal(job.optCptStatus, 'unknown');
  assert.equal(job.sponsorshipStatus, 'unknown');
  assert.equal(job.sponsorEvidence, '');
  assert.equal(job.source, 'email_alert');
});

test('applyJobPageFacts fills only the fields the alert left empty and keeps what the alert said', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [
      {
        url: 'https://www.linkedin.com/jobs/view/3928123456/', title: 'Data Analyst', company: 'Acme Corp',
        sourceBoard: '', salaryText: '', sponsorEvidence: '',
      },
      {
        url: 'https://acme.example/careers/9', title: 'BI Developer', company: 'Northwind',
        sourceBoard: 'LinkedIn', salaryText: '$100K', sponsorEvidence: 'We sponsor visas for this role.',
      },
    ],
  }, T1);

  const outcome = applyJobPageFacts(data, [
    {
      url: 'https://www.linkedin.com/jobs/view/3928123456/', ok: true, reason: '', board: 'linkedin',
      salaryRange: '$120K–$150K', salaryMin: 120000, salaryMax: 150000,
      authorization: ['We sponsor H-1B visas for this role.'],
    },
    {
      url: 'https://acme.example/careers/9', ok: true, reason: '', board: 'jobright.ai',
      salaryRange: '$130K', salaryMin: 130000, salaryMax: 130000,
      authorization: ['Visa sponsorship is available for this team.'],
    },
    {
      url: 'https://acme.example/careers/ghost', ok: false, reason: 'the page answered 403', board: '',
      salaryRange: '', salaryMin: null, salaryMax: null, authorization: [],
    },
  ], T2);

  assert.deepEqual(outcome, { matched: 2, updated: 1 }, 'only the row with room to fill counts as updated');

  const [filled, kept] = data.jobs;
  assert.equal(filled.sourceBoard, 'linkedin', 'an empty board is named from the link host');
  assert.equal(filled.salary, '$120K–$150K');
  assert.equal(filled.sponsorEvidence, 'We sponsor H-1B visas for this role.');
  assert.equal(filled.updatedAt, T2);
  assert.equal('salaryMin' in filled, false, 'the bounds stay out of the row');
  assert.equal('salaryMax' in filled, false);

  assert.equal(kept.sourceBoard, 'LinkedIn', 'the board the alert named is left alone');
  assert.equal(kept.salary, '$100K');
  assert.equal(kept.sponsorEvidence, 'We sponsor visas for this role.');
  assert.equal(kept.updatedAt, T1, 'a row nothing could fill keeps its timestamp');
});

test('applyJobPageFacts quotes whole sentences, drops failed pages and tolerates an empty batch', () => {
  const data = emptyData();
  mergeAlerts(data, { items: [{ url: 'https://acme.example/jobs/1', title: 'Analyst', company: 'Acme' }] }, T1);
  const line = 'We sponsor H-1B visas for this role and support every new graduate on the team.';

  const outcome = applyJobPageFacts(data, [
    {
      url: 'https://acme.example/jobs/1', ok: true, reason: '', board: '', salaryRange: '',
      salaryMin: null, salaryMax: null, authorization: [line, line, line, line],
    },
    {
      url: 'https://acme.example/jobs/404', ok: false, reason: 'the page answered 403', board: '',
      salaryRange: '$99K', salaryMin: 99000, salaryMax: 99000, authorization: [line],
    },
  ], T2);

  assert.deepEqual(outcome, { matched: 1, updated: 1 }, 'a failed page fills nothing in');
  const job = data.jobs[0];
  assert.ok(job.sponsorEvidence.length <= 240, 'the quote stays inside the cell ceiling');
  assert.equal(job.sponsorEvidence.endsWith('.'), true, 'a sentence is kept or dropped whole, never cut short');
  assert.equal(job.sponsorEvidence.length > 0, true);
  assert.equal(job.salary, '', 'a page with no pay range leaves the salary alone');
  assert.equal(job.sourceBoard, '', 'an unknown host names no board');

  assert.deepEqual(applyJobPageFacts(data, [], T2), { matched: 0, updated: 0 });
  assert.deepEqual(applyJobPageFacts(data, null, T2), { matched: 0, updated: 0 });
  assert.equal(data.jobs.length, 1, 'no page result ever adds a row');
});

test('applyJobPageFacts fills the academic facts a posting page states and never replaces them', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{ url: 'https://www.nber.org/job-openings/ra', title: 'Research Assistant', company: 'NBER' }],
  }, T1);

  const outcome = applyJobPageFacts(data, [{
    url: 'https://www.nber.org/job-openings/ra', ok: true, reason: '', board: '', salaryRange: '',
    authorization: [],
    academic: {
      pis: ['Prof. Jane Doe'], department: 'Department of Economics', university: 'Harvard University',
      expectedStartDate: 'Summer 2026', duration: '1 year', extensionRange: 'Renewable',
    },
  }], T2);
  assert.deepEqual(outcome, { matched: 1, updated: 1 });

  const job = data.jobs[0];
  assert.deepEqual(job.pis, ['Jane Doe'], 'an honorific is dropped on the way in');
  assert.equal(job.department, 'Department of Economics');
  assert.equal(job.university, 'Harvard University');
  assert.equal(job.expectedStartDate, 'Summer 2026');
  assert.equal(job.duration, '1 year');
  assert.equal(job.extensionRange, 'Renewable');
  assert.equal(job.updatedAt, T2);

  const again = applyJobPageFacts(data, [{
    url: 'https://www.nber.org/job-openings/ra', ok: true, reason: '', board: '', salaryRange: '',
    authorization: [],
    academic: { pis: ['John Smith'], university: 'Yale University', duration: '2 years' },
  }], T1);
  assert.deepEqual(again, { matched: 1, updated: 0 }, 'a row that already states the facts is left alone');
  assert.deepEqual(job.pis, ['Jane Doe']);
  assert.equal(job.university, 'Harvard University');
  assert.equal(job.duration, '1 year');
  assert.equal(job.updatedAt, T2, 'a page that filled nothing in does not move the timestamp');
});

test('applyJobPageFacts records the parse report, a failed fetch included', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [
      { url: 'https://www.nber.org/job-openings/ra', title: 'Research Assistant', company: 'NBER' },
      { url: 'https://www.nber.org/job-openings/scan', title: 'Scanned advert', company: 'NBER' },
    ],
  }, T1);

  const outcome = applyJobPageFacts(data, [
    {
      url: 'https://www.nber.org/job-openings/ra', ok: true, reason: '', board: '', salaryRange: '$60K–$70K',
      authorization: [], academic: { pis: ['Yunan Ji'] },
      parseStatus: 'ok', parseConfidence: 0.83, snippet: 'Economics Predoctoral Fellowship at Georgetown University',
    },
    {
      url: 'https://www.nber.org/job-openings/scan', ok: false, reason: 'the page answered 403', board: '',
      salaryRange: '', authorization: [], academic: {}, parseStatus: 'fetch-failed', parseConfidence: 0, snippet: '',
    },
  ], T2);
  assert.deepEqual(outcome, { matched: 2, updated: 2 });

  const [ra, scan] = data.jobs;
  assert.equal(ra.parseStatus, 'ok');
  assert.equal(ra.parseConfidence, 0.83);
  assert.equal(ra.parseSnippet, 'Economics Predoctoral Fellowship at Georgetown University');
  assert.deepEqual(ra.pis, ['Yunan Ji']);
  assert.equal(ra.salary, '$60K–$70K');
  assert.equal(scan.parseStatus, 'fetch-failed', 'a failed fetch still says why the row is blank');
  assert.equal(scan.parseConfidence, 0);
  assert.equal(scan.salary, '', 'a failed fetch fills nothing but the report');
  assert.deepEqual(scan.pis, []);

  const coerced = coerceData({
    jobs: [
      { id: 1, title: 'Row', parseStatus: 'nope', parseConfidence: 4, parseSnippet: 'x'.repeat(400) },
      { id: 2, title: 'Old row' },
      { id: 3, title: 'Shell row', parseStatus: 'js-shell', parseConfidence: 0, parseSnippet: 'Loading…' },
    ],
  });
  assert.equal(coerced.jobs[0].parseStatus, '', 'an unknown parse status is dropped');
  assert.equal(coerced.jobs[0].parseConfidence, 1, 'a confidence out of range is clamped');
  assert.equal(coerced.jobs[0].parseSnippet.length, 240, 'the preview is capped');
  assert.equal(coerced.jobs[1].parseStatus, '', 'a record saved before the report existed loads with an empty one');
  assert.equal(coerced.jobs[1].parseConfidence, null);
  assert.equal(coerced.jobs[2].parseStatus, 'js-shell', 'a JavaScript shell survives a save and a reload');
});

test('applyJobPageFacts stores js-shell and the retrieved chunk preview', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{ url: 'https://apply.interfolio.com/123456', title: 'Predoc', company: 'Georgetown University' }],
  }, T1);

  const outcome = applyJobPageFacts(data, [{
    url: 'https://apply.interfolio.com/123456', ok: true, reason: '', board: 'interfolio', salaryRange: '',
    authorization: [], academic: {}, parseStatus: 'js-shell', parseConfidence: 0,
    snippet: 'Research Assistant {{$ctrl.job.title}}',
  }], T2);

  assert.deepEqual(outcome, { matched: 1, updated: 1 });
  const [job] = data.jobs;
  assert.equal(job.parseStatus, 'js-shell');
  assert.equal(job.parseSnippet, 'Research Assistant {{$ctrl.job.title}}',
    'the chunk that was read is kept, so the blank fields can be explained');
  assert.equal(job.updatedAt, T2);
});

test('an alert item titled with an [image: …] caption is skipped, never saved as a job', () => {
  const data = emptyData();
  const run = mergeAlerts(data, {
    items: [
      { url: 'https://jobright.ai/jobs/info/6b2bd3703e6a59afa76c96f4', title: '[image: Jobright.ai Job Icon]' },
      { url: 'https://www.linkedin.com/jobs/view/3928123456/', title: 'Photo [image: logo]', company: 'Acme' },
      { url: 'https://www.linkedin.com/jobs/view/3928123457/', title: 'Data Analyst', company: 'Acme' },
    ],
  }, T1);

  assert.equal(run.inserted, 1, 'only the row that names a role is stored');
  assert.equal(run.skipped, 2);
  assert.deepEqual(run.titles, ['Data Analyst']);
  assert.deepEqual(data.jobs.map((job) => job.title), ['Data Analyst']);
  assert.equal(data.jobs.some((job) => /\[image:/i.test(job.title)), false, 'no stored row is named after an icon');
});

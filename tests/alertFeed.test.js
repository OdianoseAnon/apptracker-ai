import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StoreError,
  alertFingerprint,
  alertImportMessage,
  coerceData,
  deleteJob,
  emptyData,
  fromJson,
  importAlertFeedJson,
  markAlertReviewed,
  mergeAlerts,
  mergeBookmarks,
  resetSeenAlerts,
  toJson,
} from '../public/storage.js';

const T1 = '2026-01-05T11:00:00.000Z';
const T2 = '2026-01-06T11:00:00.000Z';
const T3 = '2026-01-07T11:00:00.000Z';
const FEED_DATE = '2026-01-05T10:00:00.000Z';
const LINKEDIN_FROM = 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>';
const LINKEDIN_URL = 'https://www.linkedin.com/jobs/view/Data-Analyst-at-Acme-Corp-3928123456/';
const ROTATED_URL = 'https://www.linkedin.com/jobs/view/9876543210/';

/** The plain-text body the Apps Script bridge sends: `getPlainBody()` of a LinkedIn alert. */
const LINKEDIN_BODY = [
  'Acme Corp · New York, NY',
  'Data Analyst',
  'https://www.linkedin.com/jobs/view/Data-Analyst-at-Acme-Corp-3928123456/?trk=public_jobs_alert&refId=abcd',
  'Posted 2 days ago',
].join('\n');

/** A second alert for the same company and title behind a rotated job link. */
const ROTATED_BODY = [
  'Acme Corp · Remote',
  'Data Analyst',
  `${ROTATED_URL}?trk=public_jobs_alert`,
].join('\n');

/**
 * @param {{ id: string, body: string }[]} messages
 * @returns {string} the JSON text of an `apptracker-alerts.json` feed
 */
function feedOf(messages) {
  return JSON.stringify({
    exportedAt: T2,
    messages: messages.map(({ id, body }) => ({
      id,
      from: LINKEDIN_FROM,
      subject: 'Data Analyst at Acme Corp',
      date: FEED_DATE,
      body,
    })),
  });
}

test('importAlertFeedJson parses the feed, records the message id and merges the new job', () => {
  const data = emptyData();
  const result = importAlertFeedJson(data, feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]), { now: T1 });

  assert.equal(result.exportedAt, T2);
  assert.equal(result.messages, 1);
  assert.equal(result.skippedMessages, 0);
  assert.equal(result.items, 1);
  assert.deepEqual(result.run, {
    startedAt: T1, status: 'succeeded', found: 1, inserted: 1, skipped: 0, titles: ['Data Analyst'],
  });
  assert.deepEqual(data.lastAlertImport, result.run);

  const [job] = data.jobs;
  assert.equal(job.title, 'Data Analyst');
  assert.equal(job.company, 'Acme Corp');
  assert.equal(job.url, LINKEDIN_URL, 'tracking parameters are stripped before storing');
  assert.equal(job.postedOn, '2026-01-03', 'the message Date header anchors "Posted 2 days ago"');
  assert.equal(job.source, 'email_alert');
  assert.equal(job.sourceBoard, 'linkedin');
  assert.equal(job.alertReviewedAt, null);

  assert.deepEqual(data.seenAlerts, {
    urls: [LINKEDIN_URL],
    fingerprints: ['acme corp|data analyst'],
    messageIds: ['msg-1'],
  });
});

test('pulling the same feed again skips the message outright and adds nothing', () => {
  const data = emptyData();
  const feed = feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]);
  importAlertFeedJson(data, feed, { now: T1 });
  const jobsBefore = JSON.parse(JSON.stringify(data.jobs));

  const second = importAlertFeedJson(data, feed, { now: T2 });
  assert.equal(second.messages, 0);
  assert.equal(second.skippedMessages, 1);
  assert.equal(second.items, 0);
  assert.deepEqual(second.run, {
    startedAt: T2, status: 'succeeded', found: 0, inserted: 0, skipped: 0, titles: [],
  });
  assert.deepEqual(data.jobs, jobsBefore);
  assert.deepEqual(data.seenAlerts.messageIds, ['msg-1']);
});

test('a re-posted alert with a rotated link is skipped by its company + title fingerprint', () => {
  const data = emptyData();
  importAlertFeedJson(data, feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]), { now: T1 });

  const second = importAlertFeedJson(data, feedOf([{ id: 'msg-2', body: ROTATED_BODY }]), { now: T2 });
  assert.equal(second.items, 1, 'the new message is parsed');
  assert.deepEqual(second.run, {
    startedAt: T2, status: 'succeeded', found: 1, inserted: 0, skipped: 1, titles: [],
  });
  assert.equal(data.jobs.length, 1);
  assert.equal(data.jobs[0].url, LINKEDIN_URL, 'the original row is untouched');
  assert.deepEqual(data.seenAlerts.urls, [LINKEDIN_URL], 'the rotated link never entered the ledger');
});

test('a deleted alert job stays in the ledger, so the next pull does not resurrect it', () => {
  const data = emptyData();
  importAlertFeedJson(data, feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]), { now: T1 });
  deleteJob(data, 1);
  assert.equal(data.jobs.length, 0);
  assert.deepEqual(data.seenAlerts.urls, [LINKEDIN_URL], 'deleting records the link instead of forgetting it');
  assert.deepEqual(data.seenAlerts.fingerprints, ['acme corp|data analyst']);

  const again = importAlertFeedJson(data, feedOf([{ id: 'msg-2', body: ROTATED_BODY }]), { now: T2 });
  assert.equal(again.run.inserted, 0);
  assert.equal(again.run.skipped, 1);
  assert.equal(data.jobs.length, 0);

  const sameLink = mergeAlerts(data, {
    items: [{ url: `${LINKEDIN_URL}?utm_source=x`, title: 'Data Analyst', company: 'Acme Corp' }],
  }, T2);
  assert.equal(sameLink.inserted, 0, 'the URL is skipped too');
  assert.equal(sameLink.skipped, 1);
});

test('a reviewed alert job is remembered even after it is deleted', () => {
  const data = emptyData();
  mergeAlerts(data, {
    items: [{ url: LINKEDIN_URL, title: 'Data Analyst', company: 'Acme Corp', sourceBoard: 'linkedin' }],
  }, T1);
  assert.equal(markAlertReviewed(data, 1, T1), true);
  assert.deepEqual(data.seenAlerts.fingerprints, ['acme corp|data analyst']);
  deleteJob(data, 1);

  const run = mergeAlerts(data, {
    items: [{ url: ROTATED_URL, title: 'DATA ANALYST!', company: 'Acme Corp.', sourceBoard: 'linkedin' }],
  }, T2);
  assert.equal(run.inserted, 0, 'punctuation and case do not defeat the fingerprint');
  assert.equal(run.skipped, 1);
});

test('a bookmark import records its link so a later alert for the same posting is skipped', () => {
  const data = emptyData();
  mergeBookmarks(data, {
    items: [{ title: 'Bookmarked Role', url: 'https://acme.example/careers/1', board: '' }],
    boards: [],
  }, T1);
  assert.deepEqual(data.seenAlerts.urls, ['https://acme.example/careers/1']);

  const run = mergeAlerts(data, {
    items: [{ url: 'https://acme.example/careers/1#apply', title: 'Bookmarked Role', company: 'Acme' }],
  }, T2);
  assert.equal(run.inserted, 0, 'the bookmark link is already in the ledger');
  assert.equal(run.skipped, 1);
  assert.equal(data.jobs.length, 1);
});

test('fingerprints only form from a named company: host fallbacks never collapse distinct postings', () => {
  const data = emptyData();
  const run = mergeAlerts(data, {
    items: [
      { url: 'https://www.ziprecruiter.com/c/Litware/Job/Data-Analyst/-in-Remote', title: 'Data Analyst' },
      { url: 'https://www.ziprecruiter.com/c/OtherCo/Job/Data-Analyst', title: 'Data Analyst' },
    ],
  }, T1);
  assert.equal(run.inserted, 2, 'two unnamed companies with the same title are two jobs');
  assert.deepEqual(data.seenAlerts.fingerprints, []);
  assert.equal(alertFingerprint('', 'Data Analyst'), '');
  assert.equal(alertFingerprint('Acme Corp', 'Data Analyst'), 'acme corp|data analyst');
});

test('resetSeenAlerts forgets the ledger so the same alerts can be pulled again', () => {
  const data = emptyData();
  const feed = feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]);
  importAlertFeedJson(data, feed, { now: T1 });

  resetSeenAlerts(data);
  assert.deepEqual(data.seenAlerts, { urls: [], fingerprints: [], messageIds: [] });
  assert.equal(data.jobs.length, 1, 'active jobs are not touched by the reset');

  const again = importAlertFeedJson(data, feed, { now: T2 });
  assert.equal(again.messages, 1, 'the message id is parsed again after the reset');
  assert.equal(again.run.skipped, 1, 'but the live job still holds the URL');

  deleteJob(data, 1);
  resetSeenAlerts(data);
  const imported = importAlertFeedJson(data, feed, { now: T3 });
  assert.equal(imported.run.inserted, 1, 'with the job gone and the ledger reset the alert returns');
});

test('the seen ledger survives coercion and a JSON backup round trip', () => {
  const data = emptyData();
  importAlertFeedJson(data, feedOf([{ id: 'msg-1', body: LINKEDIN_BODY }]), { now: T1 });

  const back = fromJson(toJson(data));
  assert.deepEqual(back, data);
  assert.deepEqual(back.seenAlerts, data.seenAlerts);

  const odd = coerceData({
    jobs: [],
    seenAlerts: {
      urls: ['https://acme.example/a#top', 'not a url', 7, 'https://acme.example/a', ''],
      fingerprints: ['Acme Corp|Data Analyst', 'nonsense', 4, null],
      messageIds: ['msg-1', '   ', 'msg-1', 5],
    },
  });
  assert.deepEqual(odd.seenAlerts, {
    urls: ['https://acme.example/a'],
    fingerprints: ['acme corp|data analyst'],
    messageIds: ['msg-1'],
  });
  assert.deepEqual(coerceData({ jobs: [] }).seenAlerts, { urls: [], fingerprints: [], messageIds: [] });
  assert.deepEqual(coerceData({ jobs: [], seenAlerts: 'nope' }).seenAlerts,
    { urls: [], fingerprints: [], messageIds: [] });
});

test('alertImportMessage names at most two roles and counts the rest', () => {
  assert.equal(
    alertImportMessage({ found: 1, inserted: 1, skipped: 0, titles: ['Data Analyst'] }),
    'Added "Data Analyst" from alerts.',
  );
  assert.equal(
    alertImportMessage({ found: 2, inserted: 2, skipped: 1, titles: ['Role A', 'Role B'] }),
    'Added "Role A", "Role B" from alerts (1 skipped).',
  );
  assert.equal(
    alertImportMessage({ found: 5, inserted: 5, skipped: 2, titles: ['Role A', 'Role B', 'Role C', 'Role D', 'Role E'] }),
    'Added "Role A", "Role B" (+3 more) from alerts (2 skipped).',
  );
  assert.equal(
    alertImportMessage({ found: 3, inserted: 0, skipped: 3, titles: [] }),
    'No new jobs. 3 alert links checked, all already tracked.',
  );
  assert.equal(alertImportMessage(null), 'No new jobs. 0 alert links checked, all already tracked.');
});

test('importAlertFeedJson refuses text that is not an alerts feed', () => {
  for (const text of ['not json', '[]', '{"messages": 3}', '{"exportedAt":"2026-01-01"}', null]) {
    assert.throws(() => importAlertFeedJson(emptyData(), text), (error) => {
      assert.ok(error instanceof StoreError);
      assert.equal(error.code, 'IMPORT_FAILED');
      return true;
    }, `must reject ${JSON.stringify(text)}`);
  }
});

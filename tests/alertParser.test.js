import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAlertBoard,
  isJobLink,
  parseAlertText,
  stripTrackingParams,
} from '../src/domain/alertParser.js';
import {
  decodeEncodedWords,
  htmlToText,
  parseEmailMessage,
} from '../src/domain/emailMessage.js';

const LINKEDIN_FROM = 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>';
const ZIP_FROM = 'ZipRecruiter <alerts@ziprecruiter.com>';
const MIGRATE_FROM = 'MigrateMate <digest@migratemate.com>';
const REAL_FROM = 'RealAnalystJobs <alerts@realanalystjobs.com>';

const LINKEDIN_HTML = [
  '<html><body><table>',
  '<tr><td><a href="https://www.linkedin.com/jobs/view/Data-Analyst-at-Acme-Corp-3928123456/?trk=public_jobs_alert&refId=abcd&trackingId=xyz">Data Analyst</a></td></tr>',
  '<tr><td>Acme Corp · New York, NY</td></tr>',
  '<tr><td>$120,000 - $150,000</td></tr>',
  '<tr><td>We do not sponsor visas for this role.</td></tr>',
  '<tr><td><a href="https://www.linkedin.com/jobs/view/Data-Analyst-at-Acme-Corp-3928123456/?trk=public_jobs_alert&refId=abcd&trackingId=xyz">View job</a></td></tr>',
  '<tr><td><a href="https://www.linkedin.com/comm/redirect?url=x">Unsubscribe</a></td></tr>',
  '<tr><td><a href="https://www.linkedin.com/help/linkedin/answer/1">Help</a></td></tr>',
  '</table></body></html>',
].join('');

test('detectAlertBoard reads the sender first and the subject second', () => {
  assert.equal(detectAlertBoard({ from: LINKEDIN_FROM }), 'linkedin');
  assert.equal(detectAlertBoard({ from: ZIP_FROM }), 'ziprecruiter');
  assert.equal(detectAlertBoard({ from: MIGRATE_FROM }), 'migratemate');
  assert.equal(detectAlertBoard({ from: REAL_FROM }), 'realanalystjobs');
  assert.equal(detectAlertBoard({ from: 'Handshake <notifications@joinhandshake.com>' }), 'handshake');
  assert.equal(detectAlertBoard({ from: 'Jobright <alerts@jobright.ai>' }), 'jobright.ai');
  assert.equal(detectAlertBoard({ subject: 'Your LinkedIn job alert' }), 'linkedin');
  assert.equal(detectAlertBoard({ from: 'Someone <friend@example.com>', subject: 'jobs' }), '');
  assert.equal(detectAlertBoard(), '');
  assert.equal(detectAlertBoard({ from: 7, subject: null }), '');
});

test('stripTrackingParams drops click trackers, keeps real parameters and normalizes', () => {
  assert.equal(
    stripTrackingParams('https://www.linkedin.com/jobs/view/3928123456/?trk=public_jobs&refId=abc&trackingId=xyz'),
    'https://www.linkedin.com/jobs/view/3928123456/',
  );
  assert.equal(
    stripTrackingParams('https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst?lvk=1&utm_source=alert&b=2&a=1#frag'),
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst?a=1&b=2',
    'remaining parameters are sorted and the fragment is dropped',
  );
  assert.equal(stripTrackingParams('javascript:alert(1)'), null);
  assert.equal(stripTrackingParams('not a url'), null);
  assert.equal(stripTrackingParams(''), null);
  assert.equal(stripTrackingParams(null), null);
});

test('isJobLink accepts postings and rejects footers, social links and search pages', () => {
  assert.equal(isJobLink('https://www.linkedin.com/jobs/view/3928123456/'), true);
  assert.equal(isJobLink('https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst'), true);
  assert.equal(isJobLink('https://migratemate.com/jobs/analyst-acme'), true);
  assert.equal(isJobLink('https://realanalystjobs.com/job/reporting-analyst'), true);
  assert.equal(isJobLink('https://app.joinhandshake.com/jobs/12345'), true);
  assert.equal(isJobLink('https://acme.example/careers/data-analyst'), true);
  assert.equal(isJobLink('https://acme.example/openings?jobId=42'), true);

  assert.equal(isJobLink('https://www.linkedin.com/comm/redirect?url=x'), false);
  assert.equal(isJobLink('https://www.linkedin.com/help/linkedin/answer/1'), false);
  assert.equal(isJobLink('https://www.linkedin.com/jobs/search/?keywords=data'), false);
  assert.equal(isJobLink('https://www.ziprecruiter.com/jobs/alerts'), false);
  assert.equal(isJobLink('https://www.linkedin.com/unsubscribe?token=1'), false);
  assert.equal(isJobLink('https://www.facebook.com/acme'), false);
  assert.equal(isJobLink('https://acme.example/about-us'), false);
  assert.equal(isJobLink('not a url'), false);
});

test('a LinkedIn HTML digest yields its job with title, company, place, salary and sponsor evidence', () => {
  const parsed = parseAlertText(LINKEDIN_HTML, { from: LINKEDIN_FROM, subject: '2 new jobs for you' });
  assert.equal(parsed.board, 'linkedin');
  assert.equal(parsed.items.length, 1, 'the same job linked twice is one item and the footer links are ignored');

  const [item] = parsed.items;
  assert.equal(item.url, 'https://www.linkedin.com/jobs/view/Data-Analyst-at-Acme-Corp-3928123456/');
  assert.equal(item.title, 'Data Analyst');
  assert.equal(item.company, 'Acme Corp');
  assert.equal(item.location, 'New York, NY');
  assert.equal(item.salaryText, '$120,000 - $150,000');
  assert.equal(item.sponsorshipStatus, 'unlikely');
  assert.equal(item.sponsorEvidence, 'We do not sponsor');
  assert.equal(item.sourceBoard, 'linkedin');
  assert.equal(item.minYearsExp, null);
  assert.equal(item.isContract, false);
  assert.equal(item.contractDurationMonths, null);
  assert.equal(item.optCptStatus, 'unknown');
});

test('a ZipRecruiter text alert fills in salary, contract length, experience and OPT/CPT', () => {
  const text = [
    'Your job alert from ZipRecruiter',
    '',
    'Data Analyst',
    'https://www.ziprecruiter.com/c/Acme-Corp/Job/Data-Analyst/-in-Remote?lvk=abc123&utm_source=alert',
    'Remote · $45/hr · 1 year contract',
    '3+ years of experience · Accepts OPT/CPT',
    'Apply now',
  ].join('\n');

  const parsed = parseAlertText(text, { from: ZIP_FROM });
  assert.equal(parsed.board, 'ziprecruiter');
  assert.equal(parsed.items.length, 1);

  const [item] = parsed.items;
  assert.equal(item.url, 'https://www.ziprecruiter.com/c/Acme-Corp/Job/Data-Analyst/-in-Remote');
  assert.equal(item.title, 'Data Analyst');
  assert.equal(item.location, 'Remote');
  assert.equal(item.salaryText, '$45/hr');
  assert.equal(item.minYearsExp, 3);
  assert.equal(item.isContract, true);
  assert.equal(item.contractDurationMonths, 12, 'one year is stored as twelve months');
  assert.equal(item.optCptStatus, 'yes');
  assert.equal(item.sponsorshipStatus, 'unknown');
  assert.equal(item.sponsorEvidence, '');
  assert.equal(item.sourceBoard, 'ziprecruiter');
});

test('every job link in one alert becomes its own item, in order and without duplicates', () => {
  const text = [
    'New jobs for you',
    '',
    'Data Analyst',
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote?lvk=1',
    'Data Analyst (again)',
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote?lvk=2&utm_medium=email',
    'Reporting Analyst',
    'https://www.ziprecruiter.com/c/Litware/Job/Reporting-Analyst/-in-Chicago,IL?lvk=3',
    'Manage alerts: https://www.ziprecruiter.com/jobs/alerts',
  ].join('\n');

  const parsed = parseAlertText(text, { from: ZIP_FROM });
  assert.deepEqual(parsed.items.map((item) => item.url), [
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote',
    'https://www.ziprecruiter.com/c/Litware/Job/Reporting-Analyst/-in-Chicago,IL',
  ]);
  assert.deepEqual(parsed.items.map((item) => item.title), ['Data Analyst', 'Reporting Analyst']);
});

test('a MigrateMate alert reports a positive sponsorship statement as evidence', () => {
  const text = [
    'MigrateMate daily digest',
    '',
    'Business Analyst',
    'https://migratemate.com/jobs/business-analyst-acme?utm_source=digest&utm_medium=email',
    'Company: Acme Analytics',
    'Location: Austin, TX',
    'Salary: $95,000 - $110,000',
    'OPT/CPT friendly',
    'Visa sponsorship available',
  ].join('\n');

  const parsed = parseAlertText(text, { from: MIGRATE_FROM });
  assert.equal(parsed.board, 'migratemate');
  const [item] = parsed.items;
  assert.equal(item.url, 'https://migratemate.com/jobs/business-analyst-acme');
  assert.equal(item.title, 'Business Analyst');
  assert.equal(item.company, 'Acme Analytics');
  assert.equal(item.location, 'Austin, TX');
  assert.equal(item.salaryText, '$95,000 - $110,000');
  assert.equal(item.optCptStatus, 'yes');
  assert.equal(item.sponsorshipStatus, 'likely');
  assert.equal(item.sponsorEvidence, 'Visa sponsorship available');
  assert.equal(item.sourceBoard, 'migratemate');
});

test('a RealAnalystJobs alert keeps the exact "without sponsorship" evidence and reads a range of years', () => {
  const text = [
    'RealAnalystJobs Alert',
    '',
    'Reporting Analyst',
    'https://realanalystjobs.com/job/reporting-analyst-litware',
    'Company: Litware',
    'Location: Remote',
    'Salary: $120,000 - $150,000',
    '5-7 years of experience',
    'Candidates must be authorized to work without sponsorship.',
  ].join('\n');

  const parsed = parseAlertText(text, { from: REAL_FROM });
  assert.equal(parsed.board, 'realanalystjobs');
  const [item] = parsed.items;
  assert.equal(item.title, 'Reporting Analyst');
  assert.equal(item.company, 'Litware');
  assert.equal(item.location, 'Remote');
  assert.equal(item.salaryText, '$120,000 - $150,000');
  assert.equal(item.minYearsExp, 5, 'the lower end of the range is the minimum');
  assert.equal(item.optCptStatus, 'unknown');
  assert.equal(item.sponsorshipStatus, 'unlikely');
  assert.equal(item.sponsorEvidence, 'without sponsorship');
  assert.equal(item.sourceBoard, 'realanalystjobs');
});

test('a negative sponsorship phrase wins over a positive one, and a bare link gives what it can', () => {
  const text = [
    'Analyst',
    'https://www.linkedin.com/jobs/view/1/?trk=x',
    'Sponsorship available for strong candidates, but we do not sponsor OPT candidates.',
  ].join('\n');

  const parsed = parseAlertText(text, {});
  const [item] = parsed.items;
  assert.equal(item.sponsorshipStatus, 'unlikely');
  assert.equal(item.sponsorEvidence, 'we do not sponsor');
  assert.equal(item.optCptStatus, 'no');
  assert.equal(item.sourceBoard, 'linkedin', 'the board of the link is used when the sender is unknown');
  assert.equal(item.company, '', 'nothing is invented for a company the alert never names');
});

test('an alert without job links, empty input and maxItems behave', () => {
  assert.deepEqual(parseAlertText('', { from: LINKEDIN_FROM }), { board: 'linkedin', items: [] });
  assert.deepEqual(parseAlertText(null, {}), { board: '', items: [] });
  assert.deepEqual(parseAlertText('Just text, https://www.linkedin.com/help/x and https://acme.example/about'), {
    board: '',
    items: [],
  });

  const text = [
    'One', 'https://www.linkedin.com/jobs/view/1/',
    'Two', 'https://www.linkedin.com/jobs/view/2/',
    'Three', 'https://www.linkedin.com/jobs/view/3/',
  ].join('\n');
  const capped = parseAlertText(text, { maxItems: 2 });
  assert.deepEqual(capped.items.map((item) => item.title), ['One', 'Two']);
});

test('htmlToText keeps anchor labels above their links and drops chrome', () => {
  const html = [
    '<html><head><style>a{color:red}</style></head><body>',
    '<!-- comment -->',
    '<p>Hello&nbsp;<b>there</b></p>',
    '<a href="https://acme.example/careers/1?x=1&amp;y=2">Data <em>Analyst</em></a>',
    '<a href="https://acme.example/empty"></a>',
    '<script>alert(1)</script>',
    '</body></html>',
  ].join('');
  assert.equal(
    htmlToText(html),
    ['Hello there', 'Data Analyst', 'https://acme.example/careers/1?x=1&y=2', 'https://acme.example/empty'].join('\n'),
  );
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(7), '');
});

test('decodeEncodedWords decodes base64 and Q encoded headers and leaves plain text alone', () => {
  assert.equal(decodeEncodedWords('=?UTF-8?B?TGlua2VkSW4gSm9iIEFsZXJ0cw==?='), 'LinkedIn Job Alerts');
  assert.equal(decodeEncodedWords('=?utf-8?Q?2_new_jobs_for_you?='), '2 new jobs for you');
  assert.equal(decodeEncodedWords('Plain subject'), 'Plain subject');
  assert.equal(decodeEncodedWords(null), '');
});

test('a multipart .eml with quoted-printable text parses to the same job as pasted text', () => {
  const raw = [
    'From: =?UTF-8?B?TGlua2VkSW4gSm9iIEFsZXJ0cw==?= <jobalerts-noreply@linkedin.com>',
    'Subject: =?utf-8?Q?2_new_jobs_for_you?=',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Data Analyst',
    'https://www.linkedin.com/jobs/view/3928123456/?trk=3Dabc',
    'Acme Corp =C2=B7 New York, NY',
    'We do not sponsor visas.',
    '',
    '--b1',
    'Content-Type: text/html; charset="UTF-8"',
    '',
    '<p>ignored while a plain-text part exists</p>',
    '--b1--',
  ].join('\r\n');

  const message = parseEmailMessage(raw);
  assert.equal(message.from, 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>');
  assert.equal(message.subject, '2 new jobs for you');
  assert.equal(message.text.includes('Acme Corp · New York, NY'), true, 'the quoted-printable · is decoded');
  assert.equal(message.text.includes('ignored while a plain-text part exists'), false, 'text/plain wins over html');

  const parsed = parseAlertText(message.text, { from: message.from, subject: message.subject });
  assert.equal(parsed.board, 'linkedin');
  const [item] = parsed.items;
  assert.equal(item.url, 'https://www.linkedin.com/jobs/view/3928123456/');
  assert.equal(item.title, 'Data Analyst');
  assert.equal(item.company, 'Acme Corp');
  assert.equal(item.sponsorshipStatus, 'unlikely');
  assert.equal(item.sponsorEvidence, 'We do not sponsor');
});

test('a base64 HTML-only .eml decodes to text and yields its job link', () => {
  const html = [
    '<html><body>',
    '<a href="https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote?lvk=9">Data Analyst</a>',
    '<p>Acme · Remote</p>',
    '</body></html>',
  ].join('');
  const raw = [
    'From: ZipRecruiter <alerts@ziprecruiter.com>',
    'Subject: New jobs for you',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(html, 'utf8').toString('base64').replace(/(.{60})/g, '$1\r\n'),
  ].join('\r\n');

  const message = parseEmailMessage(raw);
  assert.equal(message.subject, 'New jobs for you');
  const parsed = parseAlertText(message.text, { from: message.from, subject: message.subject });
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].url, 'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote');
  assert.equal(parsed.items[0].title, 'Data Analyst');
  assert.equal(parsed.items[0].company, 'Acme');
  assert.equal(parsed.items[0].location, 'Remote');
});

test('parseEmailMessage tolerates empty input and text without headers', () => {
  assert.deepEqual(parseEmailMessage(''), { from: '', subject: '', date: '', text: '' });
  assert.deepEqual(parseEmailMessage(null), { from: '', subject: '', date: '', text: '' });
  const plain = parseEmailMessage('Data Analyst https://www.linkedin.com/jobs/view/1/');
  assert.equal(plain.text.includes('https://www.linkedin.com/jobs/view/1/'), true);
  assert.equal(plain.from, '');
});

test('postedOn resolves relative wording against the email Date header', () => {
  const text = [
    'Data Analyst',
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote',
    'Posted 2 days ago',
    'Apply by Dec 31, 2026',
  ].join('\n');

  const parsed = parseAlertText(text, { from: ZIP_FROM, date: 'Tue, 23 Dec 2026 10:00:00 +0000' });
  const [item] = parsed.items;
  assert.equal(item.postedOn, '2026-12-21', '2 days before the email date');
  assert.equal(item.applicationDeadline, '2026-12-31');

  const today = parseAlertText('Analyst\nhttps://acme.example/careers/1\nPosted today', { date: '2026-12-23T08:00:00Z' });
  assert.equal(today.items[0].postedOn, '2026-12-23');
  const yesterday = parseAlertText('Analyst\nhttps://acme.example/careers/1\nPosted yesterday', { date: '2026-12-23T08:00:00Z' });
  assert.equal(yesterday.items[0].postedOn, '2026-12-22');
});

test('an explicit today option stands in when the text is pasted without an email date', () => {
  const parsed = parseAlertText('Analyst\nhttps://acme.example/careers/1\n2 days ago', { today: '2026-12-23' });
  assert.equal(parsed.items[0].postedOn, '2026-12-21', 'a bare "2 days ago" is still a posted date');
  assert.equal(parsed.items[0].applicationDeadline, null);
});

test('deadlines read every common phrasing and date format', () => {
  const reference = { date: '2026-12-20T10:00:00Z' };
  const deadlineOf = (line) => parseAlertText(
    `Analyst\nhttps://acme.example/careers/1\n${line}`,
    reference,
  ).items[0].applicationDeadline;

  assert.equal(deadlineOf('Apply by Jan 15'), '2027-01-15', 'a year-less date far in the past rolls forward');
  assert.equal(deadlineOf('Applications close on Dec 27'), '2026-12-27', 'a nearby year-less date keeps the year');
  assert.equal(deadlineOf('Closes on 5 Jan 2027'), '2027-01-05', 'day-first dates parse too');
  assert.equal(deadlineOf('Deadline: 2027-01-05'), '2027-01-05', 'an ISO date is taken as written');
  assert.equal(deadlineOf('Application deadline: 12/31/2026'), '2026-12-31');
  assert.equal(deadlineOf('Applications close in 5 days'), '2026-12-25', 'relative deadlines count forward');
  assert.equal(deadlineOf('Easy Apply'), null, 'no deadline phrase means no deadline');
});

test('posted dates accept absolute dates and a year-less date leans into the past', () => {
  const postedOf = (line, date) => parseAlertText(
    `Analyst\nhttps://acme.example/careers/1\n${line}`,
    { date },
  ).items[0].postedOn;

  assert.equal(postedOf('Posted: Dec 5, 2026', '2026-12-20T10:00:00Z'), '2026-12-05');
  assert.equal(postedOf('Date posted: 12/05/2026', '2026-12-20T10:00:00Z'), '2026-12-05');
  assert.equal(postedOf('Posted on Dec 30', '2026-01-02T10:00:00Z'), '2025-12-30', 'a date after the email is last year');
  assert.equal(postedOf('Listed 3 hours ago', '2026-12-20T10:00:00Z'), '2026-12-20', 'hours ago is today');
  assert.equal(postedOf('No dates in this alert', '2026-12-20T10:00:00Z'), null);
});

test('a .eml Date header feeds the relative posted date', () => {
  const raw = [
    'From: ZipRecruiter <alerts@ziprecruiter.com>',
    'Subject: New jobs for you',
    'Date: Tue, 23 Dec 2026 10:00:00 +0000',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    'Data Analyst',
    'https://www.ziprecruiter.com/c/Acme/Job/Data-Analyst/-in-Remote',
    'Posted 2 days ago',
  ].join('\r\n');

  const message = parseEmailMessage(raw);
  assert.equal(message.date, 'Tue, 23 Dec 2026 10:00:00 +0000');
  const parsed = parseAlertText(message.text, { from: message.from, subject: message.subject, date: message.date });
  assert.equal(parsed.items[0].postedOn, '2026-12-21');
});




/** One listing block the way LinkedIn's plain-text job alert prints it. */
function linkedinBlock(title, lines, url) {
  return [...[title, ...lines], `View job: ${url}`, '', '---------------------------------------------------------', ''].join('\n');
}

test('LinkedIn /comm/ job links are the same posting as /jobs/view/ and drop eid and otpToken', () => {
  assert.equal(
    stripTrackingParams('https://www.linkedin.com/comm/jobs/view/4505137880/?trackingId=abc&refId=def&eid=xyz&otpToken=123'),
    'https://www.linkedin.com/jobs/view/4505137880/',
  );
  assert.equal(isJobLink('https://www.linkedin.com/jobs/view/4505137880/'), true);
  assert.equal(isJobLink('https://www.linkedin.com/jobs/search-results/?keywords=analyst'), false, 'a results page is not a posting');
});

test('a LinkedIn "View job:" block names the role and the company, skipping chrome and place lines', () => {
  const text = [
    'Hi Odianose,',
    '',
    'Netflix is hiring for a Data Engineer (L5) role. This is based on your alert for "software engineer".',
    ...linkedinBlock('Data Engineer (L5)', ['Netflix', 'United States', '', '5 company alumni'], 'https://www.linkedin.com/comm/jobs/view/4350364210/?trackingId=aaa').split('\n'),
    ...linkedinBlock('Data Analyst', ['Remote', 'Crossing Hurdles', 'United States', 'Apply with resume & profile'], 'https://www.linkedin.com/comm/jobs/view/4503990713/?trackingId=bbb').split('\n'),
    ...linkedinBlock('Data Scientist', ['Remote', '$100/hr', 'Codefeast', 'United States', 'Apply with resume & profile'], 'https://www.linkedin.com/comm/jobs/view/4505000000/?trackingId=ccc').split('\n'),
    ...linkedinBlock('Software Developer - Entry Level (Remote)', ['Torentify', 'United States'], 'https://www.linkedin.com/comm/jobs/view/4505418064/?trackingId=ddd').split('\n'),
    'Government jobs',
    '<https://www.linkedin.com/comm/jobs/search-results/?keywords=data>',
    ...linkedinBlock('Data Analyst', ['Robert Half', 'Grand Rapids', 'Apply with resume & profile'], 'https://www.linkedin.com/comm/jobs/view/4506171675/?trackingId=eee').split('\n'),
  ].join('\n');

  const parsed = parseAlertText(text, { from: LINKEDIN_FROM });
  assert.equal(parsed.board, 'linkedin');
  assert.deepEqual(
    parsed.items.map((item) => [item.title, item.company]),
    [
      ['Data Engineer (L5)', 'Netflix'],
      ['Data Analyst', 'Crossing Hurdles'],
      ['Data Scientist', 'Codefeast'],
      ['Software Developer - Entry Level (Remote)', 'Torentify'],
      ['Data Analyst', 'Robert Half'],
    ],
    'chrome, places and pay tags never become the title, and a role that says (Remote) keeps its wording',
  );
  assert.equal(parsed.items[0].url, 'https://www.linkedin.com/jobs/view/4350364210/');
  assert.equal(parsed.items[0].sourceBoard, 'linkedin');
});

test('the link a "Jobs similar to" digest opens with is named by that sentence', () => {
  const text = [
    'Jobs similar to Head of Strategic Partnerships at Solace https://www.linkedin.com/comm/jobs/view/4501493543?refId=yyy',
    '',
    ...linkedinBlock('Head of Partnerships', ['Braintrust', 'United States'], 'https://www.linkedin.com/comm/jobs/view/4503018766/?trackingId=zzz').split('\n'),
  ].join('\n');

  const parsed = parseAlertText(text, { from: LINKEDIN_FROM });
  assert.deepEqual(
    parsed.items.map((item) => [item.title, item.company]),
    [['Head of Strategic Partnerships', 'Solace'], ['Head of Partnerships', 'Braintrust']],
  );
});

test('a link repeated in one alert takes its title from the occurrence that names the role', () => {
  const url = 'https://jobright.ai/jobs/info/6b2bd3703e6a59afa76c96f4?utm_source=1121&imp_id=1';
  const text = [
    '[image: Jobright.ai Job Icon]',
    '',
    'Jobright Instant Alert',
    '',
    'Always be the first to apply',
    '[image: Jobright.ai Job Icon]',
    `<${url}>`,
    '',
    'NVIDIA',
    '',
    'Artificial Intelligence (AI) · Public Company',
    '',
    '95%',
    '',
    'Software Engineer, Full Stack - New College Grad 2027',
    `<${url}>`,
    '',
    '$109K/yr - $214K/yr',
    '',
    'Santa Clara, CA',
    '',
    '10 hours ago · Be an early applicant',
    'APPLY NOW',
    `<${url}>`,
    '',
    'More Opportunities',
    '<https://jobright.ai/jobs/recommend>',
  ].join('\n');

  const parsed = parseAlertText(text, { from: 'Jobright Job Alert <noreply@jobright.ai>' });
  assert.equal(parsed.items.length, 1, 'the recommend page is not a posting and a repeated link is one item');
  const [item] = parsed.items;
  assert.equal(item.title, 'Software Engineer, Full Stack - New College Grad 2027');
  assert.equal(item.company, 'NVIDIA', 'the company sits above the "Industry · Company type" tag');
  assert.equal(item.url, 'https://jobright.ai/jobs/info/6b2bd3703e6a59afa76c96f4');
  assert.equal(item.salaryText, '$109K/yr');
});

test('an account-security email is skipped whole, even when it carries a job link', () => {
  const text = [
    'Hi Odianose,',
    '',
    'Here is your verification code: 369208. It expires in 10 minutes.',
    '',
    ...linkedinBlock('Data Engineer (L5)', ['Netflix', 'United States'], 'https://www.linkedin.com/comm/jobs/view/4350364210/?trackingId=aaa').split('\n'),
  ].join('\n');

  const security = parseAlertText(text, {
    from: 'LinkedIn <security-noreply@linkedin.com>',
    subject: "Here's your verification code 369208",
  });
  assert.deepEqual(security.items, [], 'a sign-in code mail is never a job');

  const device = parseAlertText('New device signed in to your Real Analyst Jobs account at 10:00.', {
    from: REAL_FROM,
    subject: 'New device signed in to your Real Analyst Jobs account',
  });
  assert.equal(device.items.length, 0, 'a new-device notice is never a job');

  const pasted = parseAlertText('Here’s your verification code 369208. Enter it to sign in.');
  assert.equal(pasted.items.length, 0, 'a paste with no subject is judged by its opening lines');

  const reset = parseAlertText('We received a request to reset your password.', {
    from: 'LinkedIn <security-noreply@linkedin.com>',
    subject: 'Your LinkedIn password was changed',
  });
  assert.equal(reset.items.length, 0);

  const role = parseAlertText(
    linkedinBlock('Security Engineer', ['Acme', 'Austin, TX'], 'https://www.linkedin.com/comm/jobs/view/4505137880/?trackingId=zzz'),
    { from: LINKEDIN_FROM, subject: 'Security Engineer at Acme - new job alert' },
  );
  assert.deepEqual(role.items.map((item) => item.title), ['Security Engineer'], 'a real posting for a security role still comes through');
});

test('an [image: …] caption is cut out before the title is read, and a row left with nothing is dropped', () => {
  const text = [
    '[image: Netflix logo] Software Engineer',
    'Netflix',
    'United States',
    'View job: https://www.linkedin.com/comm/jobs/view/4505137880/?trackingId=aaa',
    '',
    '---------------------------------------------------------',
  ].join('\n');

  const parsed = parseAlertText(text, { from: LINKEDIN_FROM });
  assert.deepEqual(
    parsed.items.map((item) => [item.title, item.company]),
    [['Software Engineer', 'Netflix']],
    'the caption is cut out and the role that shared its line is the title',
  );

  const labelled = parseAlertText(
    'Job title: [image: Acme logo]\nApply: https://boards.greenhouse.io/acme/jobs/123',
    { from: 'Acme Talent <jobs@acme.example>' },
  );
  assert.deepEqual(labelled.items, [], 'a labelled title that is only a placeholder is dropped, never read on from the next line');

  const good = parseAlertText(
    ['Software Engineer', 'Netflix', 'View job: https://www.linkedin.com/comm/jobs/view/4505137880/?trackingId=aaa', '', '---'].join('\n'),
    { from: LINKEDIN_FROM },
  );
  assert.deepEqual(good.items.map((item) => item.title), ['Software Engineer'], 'the same block with a real title is kept');
});

test('a Jobright listing whose logo line is the only thing above the link is dropped, not named after the icon', () => {
  const url = 'https://jobright.ai/jobs/info/6b2bd3703e6a59afa76c96f4';
  const text = [
    '[image: Jobright.ai Job Icon]',
    '',
    'Jobright Instant Alert',
    '',
    'Always be the first to apply',
    '',
    '[image: Jobright.ai Job Icon]',
    '',
    `<${url}>`,
    '',
    'More Opportunities',
    '<https://jobright.ai/jobs/recommend>',
  ].join('\n');

  const parsed = parseAlertText(text, { from: 'Jobright Job Alert <noreply@jobright.ai>' });
  assert.deepEqual(parsed.items, [], 'a link with no role named anywhere is not a job row');

  const onlyIcon = parseAlertText(
    ['[image: Jobright.ai Job Icon]', 'View job: https://www.linkedin.com/comm/jobs/view/4505137880/', '---'].join('\n'),
    { from: LINKEDIN_FROM },
  );
  assert.deepEqual(onlyIcon.items, [], 'the caption never becomes the title and the company line never stands in for it');
});

test('a listing with no title of its own is dropped instead of being stored nameless', () => {
  const parsed = parseAlertText(
    ['https://www.linkedin.com/comm/jobs/view/4505137880/', '---'].join('\n'),
    { from: LINKEDIN_FROM },
  );
  assert.deepEqual(parsed.items, [], 'a bare link has no row to hang on');

  const html = [
    '<table><tr><td><img alt="Jobright.ai Job Icon" src="https://cdn.example/icon.png"></td></tr>',
    '<tr><td><a href="https://jobright.ai/jobs/info/6b2bd3703e6a59afa76c96f4">Data Analyst</a></td></tr></table>',
  ].join('\n');
  const fromHtml = parseAlertText(html, { from: 'Jobright Job Alert <noreply@jobright.ai>' });
  assert.deepEqual(fromHtml.items.map((item) => item.title), ['Data Analyst'], 'an <img> alt text never reaches the title');
});


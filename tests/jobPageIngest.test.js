import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SENTENCES,
  authorizationSentences,
  ingestJobPage,
  ingestJobPages,
  looksLikeProse,
  parseJobPageText,
  shortSalaryOf,
} from '../src/import/jobPageIngest.js';

/** A posting page with the facts scattered among nav chrome. */
const PAGE = [
  '<html><head><title>Data Analyst - Acme</title><style>.x{color:red}</style></head><body>',
  '<nav><a href="/jobs">Jobs</a> <a href="/login">Sign in</a></nav>',
  '<h1>Data Analyst</h1>',
  '<p>Compensation: $120,000 - $150,000 per year, depending on experience.</p>',
  '<p>We are able to sponsor H-1B visas for this role, and we accept OPT and CPT candidates.</p>',
  '<p>This position is not eligible for visa sponsorship now or in the future.</p>',
  '<p>Optional: quarterly bonus and a home office stipend for every employee.</p>',
  '<p>Cookie policy: we use cookies to improve your experience. See https://acme.example/privacy</p>',
  '<footer>All rights reserved. Sign up for job alerts.</footer>',
  '</body></html>',
].join('\n');

test('shortSalaryOf keeps a short range or hourly rate and refuses noise', () => {
  const cases = [
    ['Salary: $109K/yr - $214K/yr', '$109K–$214K'],
    ['Compensation: $120,000 - $150,000 per year', '$120K–$150K'],
    ['Pay: $150K–$180K', '$150K–$180K'],
    ['The rate is $45/hr for this contract', '$45/hr'],
    ['$45.00 per hour', '$45/hr'],
    ['Pay range: $60 per hour', '$60/hr'],
    ['$130K', '$130K'],
    ['DOE', ''],
    ['', ''],
    ['$1', ''],
    ['$9,000,000 per year', ''],
    ['Copyright 2026 Acme Inc.', ''],
    [null, ''],
  ];
  for (const [text, expected] of cases) {
    assert.equal(shortSalaryOf(text), expected, String(text));
  }
});

test('authorizationSentences keeps only the sentence around a sponsorship or OPT/CPT match', () => {
  const sentences = authorizationSentences(PAGE);
  assert.equal(sentences.length, 2, 'the two statements come through, the bonus line does not');
  assert.match(sentences[0], /sponsor H-1B visas/);
  assert.match(sentences[1], /not eligible for visa sponsorship/);
  assert.equal(sentences.some((sentence) => /Optional: quarterly bonus/.test(sentence)), false,
    '"Optional" is not an OPT match');
  assert.equal(sentences.some((sentence) => /cookies|Sign in|All rights reserved/i.test(sentence)), false,
    'nav chrome and cookie notices are never quoted');
  assert.equal(MAX_SENTENCES, 3);
});

test('authorizationSentences caps the list, drops repeats and tolerates an empty page', () => {
  const text = [
    'We sponsor visas for this role and support every new graduate.',
    'We sponsor visas for this role and support every new graduate.',
    'Candidates on F1 or OPT must hold valid work authorization documents.',
    'CPT students are welcome to apply for this internship position.',
    'The team ships a data platform used by every analyst in the company.',
  ].join('\n');

  const capped = authorizationSentences(text, { max: 2 });
  assert.equal(capped.length, 2);
  assert.equal(new Set(capped).size, 2, 'a repeated sentence is kept once');
  assert.equal(authorizationSentences(text).length, 3, 'three at most by default');
  assert.equal(authorizationSentences('The team ships a data platform used by every analyst.').length, 0);
  assert.deepEqual(authorizationSentences(''), []);
  assert.deepEqual(authorizationSentences(null), []);
  assert.deepEqual(authorizationSentences(42), []);
});

test('looksLikeProse rejects fragments, links and cookie banners', () => {
  assert.equal(looksLikeProse('We sponsor H-1B visas for this role and pay relocation costs.'), true);
  assert.equal(looksLikeProse('Sponsorship'), false);
  assert.equal(looksLikeProse('Sponsorship available'), false, 'too short to be a sentence');
  assert.equal(looksLikeProse('Read more at https://acme.example/visa for the policy we sponsor.'), false);
  assert.equal(looksLikeProse('We use cookies and we sponsor nothing; see our privacy policy page.'), false);
  assert.equal(looksLikeProse('12345 67890 24680 13579 24680 13579 24680 13579 24680 13579'), false);
  assert.equal(looksLikeProse('A '.repeat(200)), false, 'a paragraph is not a sentence');
});

test('parseJobPageText returns only the short salary range and the sentences', () => {
  const facts = parseJobPageText('Salary: $120,000 - $150,000 per year. We sponsor H-1B visas for this role.');
  assert.deepEqual(Object.keys(facts).sort(), ['authorization', 'salaryRange']);
  assert.equal(facts.salaryRange, '$120K–$150K');
  assert.deepEqual(facts.authorization, ['We sponsor H-1B visas for this role.']);
  assert.equal(JSON.stringify(facts).includes('120,000'), false, 'no raw figure and no page text is carried out');
});

test('ingestJobPage fetches once, keeps the facts and hands back no HTML', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => PAGE };
  };

  const result = await ingestJobPage('https://acme.example/careers/data-analyst?utm_source=x', { fetch: fakeFetch });
  assert.equal(calls.length, 1, 'one GET per page');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].url, 'https://acme.example/careers/data-analyst?utm_source=x');
  assert.equal(result.ok, true);
  assert.equal(result.reason, '');
  assert.equal(result.salaryRange, '$120K–$150K');
  assert.equal(result.authorization.length, 2);
  assert.deepEqual(Object.keys(result).sort(), ['authorization', 'ok', 'reason', 'salaryRange', 'url']);
  assert.equal(JSON.stringify(result).includes('<'), false, 'no markup leaves the function');
  assert.equal('html' in result, false);
  assert.equal('responsibilities' in result, false, 'the bulky description is never kept');
});

test('ingestJobPage reports a failed fetch, a non-job link and a batch in order', async () => {
  const notFound = await ingestJobPage('https://acme.example/careers/ghost', {
    fetch: async () => ({ ok: false, status: 404, text: async () => '' }),
  });
  assert.equal(notFound.ok, false);
  assert.match(notFound.reason, /404/);
  assert.equal(notFound.salaryRange, '');

  const thrown = await ingestJobPage('https://acme.example/careers/boom', {
    fetch: async () => { throw new TypeError('network down'); },
  });
  assert.equal(thrown.ok, false);
  assert.match(thrown.reason, /network down|TypeError/);

  const bad = await ingestJobPage('javascript:alert(1)', { fetch: async () => { throw new Error('never called'); } });
  assert.equal(bad.ok, false);
  assert.equal(bad.url, '');

  const batch = await ingestJobPages(
    ['https://acme.example/careers/data-analyst', 'https://acme.example/careers/ghost', ''],
    {
      fetch: async (url) => (url.endsWith('ghost')
        ? { ok: false, status: 410, text: async () => '' }
        : { ok: true, status: 200, text: async () => PAGE }),
    },
  );
  assert.equal(batch.length, 2, 'blank links are dropped before any fetch');
  assert.deepEqual(batch.map((entry) => entry.ok), [true, false]);
});

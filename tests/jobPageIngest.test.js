import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONCURRENT_PAGES,
  MAX_BATCH_URLS,
  MAX_CONCURRENT_PAGES,
  MAX_SENTENCES,
  authorizationSentences,
  ingestJobPage,
  ingestJobPages,
  looksLikeProse,
  parseJobPageText,
  salaryFactsOf,
  shortSalaryOf,
} from '../src/import/jobPageIngest.js';
import { cachedMarkdownOf, clearMarkdownCache } from '../src/import/markdownCache.js';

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

test('salaryFactsOf annualises hourly and monthly pay and caps both bounds at $200K', () => {
  assert.deepEqual(salaryFactsOf('The rate is $45/hr for this contract'), {
    salaryRange: '$45/hr',
    salaryMin: 93600,
    salaryMax: 93600,
  });
  assert.deepEqual(salaryFactsOf('Pay: $5,000 per month'), {
    salaryRange: '$5K',
    salaryMin: 60000,
    salaryMax: 60000,
  });
  const wide = salaryFactsOf('Compensation: $150,000 - $400,000 per year');
  assert.equal(wide.salaryRange, '$150K–$400K', 'the cell keeps the range the page itself states');
  assert.equal(wide.salaryMin, 150000);
  assert.equal(wide.salaryMax, 200000, 'a bound above the filter ceiling is capped, not stored');
  assert.equal(salaryFactsOf('Base: $250,000 per year').salaryMin, 200000);
  assert.deepEqual(salaryFactsOf('DOE'), { salaryRange: '', salaryMin: null, salaryMax: null });
  assert.deepEqual(salaryFactsOf(null), { salaryRange: '', salaryMin: null, salaryMax: null });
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

test('parseJobPageText returns the salary facts, the sentences and the parse report', () => {
  const facts = parseJobPageText('Salary: $120,000 - $150,000 per year. We sponsor H-1B visas for this role.');
  assert.deepEqual(
    Object.keys(facts).sort(),
    ['academic', 'authorization', 'parseConfidence', 'parseStatus', 'salaryMax', 'salaryMin', 'salaryRange', 'snippet'],
  );
  assert.equal(facts.salaryRange, '$120K–$150K');
  assert.equal(facts.salaryMin, 120000);
  assert.equal(facts.salaryMax, 150000);
  assert.deepEqual(facts.authorization, ['We sponsor H-1B visas for this role.']);
  assert.deepEqual(facts.academic, {}, 'a page that names no PI-facing fact adds no academic field');
  assert.equal(facts.parseStatus, 'unmatched', 'the text was read and named no academic field');
  assert.equal(facts.parseConfidence, 0);
  assert.equal(facts.snippet, 'Salary: $120,000 - $150,000 per year. We sponsor H-1B visas for this role.');
  assert.equal(JSON.stringify(facts).includes('120,000'), true, 'the snippet keeps the text that was read');
  assert.equal('html' in facts, false, 'no markup is carried out');
});

test('ingestJobPage fetches once, keeps the facts and hands back no HTML', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => PAGE };
  };

  const result = await ingestJobPage('https://acme.example/careers/data-analyst?utm_source=x', { fetch: fakeFetch });
  assert.equal(calls.length, 1, 'one GET per page');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].url, 'https://acme.example/careers/data-analyst?utm_source=x');
  assert.equal(result.ok, true);
  assert.equal(result.reason, '');
  assert.equal(result.salaryRange, '$120K–$150K');
  assert.equal(result.salaryMin, 120000);
  assert.equal(result.salaryMax, 150000);
  assert.equal(result.board, '', 'an unknown host names no board');
  assert.equal(result.authorization.length, 2);
  assert.deepEqual(
    Object.keys(result).sort(),
    ['academic', 'authorization', 'board', 'fromCache', 'markdownChars', 'ok', 'parseConfidence', 'parseStatus',
      'reason', 'salaryMax', 'salaryMin', 'salaryRange', 'snippet', 'source', 'url'],
  );
  assert.equal(result.source, 'html');
  assert.equal(result.fromCache, false, 'a page read for the first time came off the network');
  assert.equal(result.markdownChars > 0, true, 'the page was normalised to Markdown before it was parsed');
  assert.equal(result.parseStatus, 'unmatched');
  assert.equal(JSON.stringify(result).includes('<'), false, 'no markup leaves the function');
  assert.equal('html' in result, false);
  assert.equal('responsibilities' in result, false, 'the bulky description is never kept');
});

test('ingestJobPage names the board its link host belongs to', async () => {
  const fake = async () => ({
    ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE,
  });
  const linkedin = await ingestJobPage('https://www.linkedin.com/jobs/view/4012345678', { fetch: fake });
  assert.equal(linkedin.board, 'linkedin');
  assert.equal(linkedin.ok, true);
  const other = await ingestJobPage('https://careers.acme.example/jobs/9', { fetch: fake });
  assert.equal(other.board, '');
});

/** A tiny uncompressed PDF: one page, two drawn lines of text. */
function tinyPdf(lines) {
  const body = lines.map((line) => `(${line}) Tj 0 -14 Td`).join(' ');
  const stream = `BT /F1 12 Tf 72 720 Td ${body} ET`;
  return `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n2 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream\nendobj\n%%EOF\n`;
}

test('ingestJobPage reads a PDF posting into Markdown and parses it like a page', async () => {
  const pdf = tinyPdf([
    'Predoctoral Fellowship',
    'The fellow will work with Professor Jane Doe on applied economics.',
    'The appointment is for one year. Start date: Fall 2026.',
  ]);
  const bytes = Buffer.from(pdf, 'latin1');
  const calls = [];
  const result = await ingestJobPage('https://www.nber.org/sites/default/files/2026-11/Ji%20PreDoc%20Ad%202026%20%281%29.pdf', {
    fetch: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true, status: 200,
        headers: { get: () => 'application/pdf' },
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    },
  });
  assert.equal(calls.length, 1, 'one GET per posting');
  assert.equal(calls[0].init.headers.Accept.includes('application/pdf'), true, 'the fetch asks for a PDF too');
  assert.equal(result.ok, true);
  assert.equal(result.source, 'pdf');
  assert.deepEqual(result.academic.pis, ['Jane Doe']);
  assert.equal(result.academic.expectedStartDate, 'Fall 2026');
  assert.equal(result.academic.duration, 'one year');
  assert.equal(result.parseStatus, 'ok');
  assert.equal(result.parseConfidence > 0, true, 'a parsed row reports how sure the reading is');
  assert.equal(JSON.stringify(result).includes('%PDF'), false, 'no raw PDF bytes leave the function');
});

test('ingestJobPage reports a PDF that holds no readable text as no-text-pdf', async () => {
  const bytes = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n', 'latin1');
  const result = await ingestJobPage('https://acme.example/jobs/scan.pdf', {
    fetch: async () => ({
      ok: true, status: 200,
      headers: { get: () => 'application/pdf' },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    }),
  });
  assert.equal(result.ok, true, 'the bytes were fetched, only the text was missing');
  assert.equal(result.parseStatus, 'no-text-pdf');
  assert.deepEqual(result.academic, {});
  assert.equal(result.salaryRange, '');
  assert.equal(result.snippet, '');
});

test('ingestJobPage refuses a page that is neither HTML nor a PDF, and one that runs out of time', async () => {
  const image = await ingestJobPage('https://acme.example/jobs/photo.png', {
    fetch: async () => ({
      ok: true, status: 200, headers: { get: () => 'image/png' }, text: async () => 'binary',
    }),
  });
  assert.equal(image.ok, false);
  assert.match(image.reason, /not HTML/);
  assert.equal(image.parseStatus, 'fetch-failed', 'a page that contributed nothing says its fetch failed');
  assert.equal(image.salaryRange, '');
  assert.equal(image.salaryMin, null);
  assert.equal(image.board, '');
  assert.deepEqual(image.authorization, []);

  const slow = await ingestJobPage('https://acme.example/jobs/slow', {
    timeoutMs: 5000,
    fetch: async () => {
      const error = new Error('timed out');
      error.name = 'TimeoutError';
      throw error;
    },
  });
  assert.equal(slow.ok, false);
  assert.match(slow.reason, /longer than 5 s/);
  assert.equal(slow.salaryRange, '');
  assert.equal(slow.parseStatus, 'fetch-failed');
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

test('ingestJobPages keeps a batch inside the concurrency ceiling and reports each failing page', async () => {
  const urls = Array.from({ length: 6 }, (_, index) => `https://acme.example/jobs/${index}`);
  let running = 0;
  let peak = 0;
  const fakeFetch = async (url) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    if (url.endsWith('/2')) return { ok: false, status: 403, text: async () => '' };
    if (url.endsWith('/4')) throw new TypeError('socket hang up');
    return { ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
  };

  const results = await ingestJobPages(urls, { fetch: fakeFetch, concurrency: 99 });
  assert.equal(results.length, urls.length);
  assert.deepEqual(results.map((entry) => entry.url), urls, 'answers come back in the order the links were given');
  assert.deepEqual(results.map((entry) => entry.ok), [true, true, false, true, false, true]);
  assert.match(results[2].reason, /403/);
  assert.match(results[4].reason, /socket hang up|TypeError/);
  assert.equal(results[0].salaryRange, '$120K–$150K', 'the pages that answered still carry their facts');
  assert.equal(results[0].salaryMin, 120000);
  assert.ok(peak <= MAX_CONCURRENT_PAGES, `at most ${MAX_CONCURRENT_PAGES} pages at once (peak ${peak})`);
  assert.equal(peak, MAX_CONCURRENT_PAGES, 'the answer that asked for 99 was capped');

  assert.equal(MAX_BATCH_URLS, 12, 'the route refuses a longer list');
  assert.ok(DEFAULT_CONCURRENT_PAGES <= MAX_CONCURRENT_PAGES, 'the default sits under the ceiling');
  assert.deepEqual(await ingestJobPages([], { fetch: fakeFetch }), []);
  assert.deepEqual(await ingestJobPages(null, { fetch: fakeFetch }), []);

  const gentle = await ingestJobPages(urls.slice(0, 2), { fetch: fakeFetch, concurrency: 1 });
  assert.deepEqual(gentle.map((entry) => entry.ok), [true, true], 'one at a time still answers every link');
});

test('a re-parse reads the cached Markdown instead of fetching the page again', async () => {
  clearMarkdownCache();
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => PAGE };
  };
  const url = 'https://acme.example/careers/cached-analyst';

  const first = await ingestJobPage(url, { fetch: fakeFetch });
  assert.equal(first.fromCache, false, 'a page read for the first time came off the network');
  assert.equal(calls.length, 1);
  assert.equal(cachedMarkdownOf(url) !== null, true, 'the Markdown is kept for a second pass');

  const second = await ingestJobPage(url, { fetch: fakeFetch, preferCache: true });
  assert.equal(calls.length, 1, 'the cached pass made no request');
  assert.equal(second.fromCache, true);
  assert.equal(second.ok, true);
  assert.equal(second.salaryRange, first.salaryRange, 'the cached text gives the same facts');
  assert.equal(second.parseStatus, first.parseStatus);
  assert.equal(second.source, 'html', 'the cached entry remembers what it was read from');

  const fresh = await ingestJobPage(url, { fetch: fakeFetch });
  assert.equal(calls.length, 2, 'a plain read still fetches, so a pull sees a changed page');

  const cold = await ingestJobPage('https://acme.example/careers/never-read-anywhere', {
    fetch: fakeFetch, preferCache: true,
  });
  assert.equal(cold.fromCache, false, 'a link nobody has read yet goes to the network');
  assert.equal(calls.length, 3);

  const batch = await ingestJobPages([url], { fetch: async () => { throw new Error('never called'); }, preferCache: true });
  assert.equal(batch[0].fromCache, true, 'a batch asked for the cache answers without a fetch');
});

test('ingestJobPage labels a JavaScript shell page as js-shell', async () => {
  clearMarkdownCache();
  const shell = '<html><body><div id="app">Loading…</div></body></html>';
  const result = await ingestJobPage('https://acme.example/careers/shell-page', {
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => shell }),
  });
  assert.equal(result.ok, true, 'the page answered');
  assert.equal(result.parseStatus, 'js-shell', 'the shell says why the fields are blank');
  assert.deepEqual(result.academic, {});
  assert.equal(result.salaryRange, '');

  const interfolio = '<html><body><h1>Research Assistant</h1><p>{{$ctrl.job.title}}</p></body></html>';
  const bindings = await ingestJobPage('https://apply.interfolio.com/999999', {
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => interfolio }),
  });
  assert.equal(bindings.parseStatus, 'js-shell', 'an unfilled template is a shell, not a plain miss');
  assert.equal(bindings.board, '', 'a host that names no known board still reports none');
  assert.ok(bindings.snippet.includes('{{$ctrl'), 'the template text that was read is kept as the preview');
});

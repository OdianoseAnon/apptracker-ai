import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CELL_LINES,
  PDF_COLUMNS,
  PDF_PAGE_HEIGHT,
  PDF_PAGE_WIDTH,
  PDF_TITLE,
  buildPdfReport,
  pdfLinkLabel,
  pdfRowOf,
  pdfRowsOf,
  sanitizePdfLink,
  sanitizePdfText,
} from '../src/domain/pdfReport.js';

/**
 * @param {{ bytes: Uint8Array }} report
 * @returns {string} the file as text: every byte the builder writes is ASCII
 */
function textOf(report) {
  return Buffer.from(report.bytes).toString('latin1');
}

/**
 * @param {{ bytes: Uint8Array }} report
 * @returns {string[]} the strings the pages draw, one per `Tj`, unescaped - the
 *   cells as a reader sees them, without the link annotations
 */
function printedLinesOf(report) {
  return [...textOf(report).matchAll(/\(((?:[^()\\]|\\.)*)\) Tj/g)]
    .map((match) => match[1].replace(/\\([()\\])/g, '$1'));
}

/** One academic role as the report reads it. */
const ROLE = Object.freeze({
  title: 'Predoctoral Research Assistant',
  stage: 'interviewing',
  url: 'https://www.nber.org/job-openings/predoctoral-research-assistant',
  pis: ['Jane Doe'],
  department: 'Department of Economics',
  university: 'Harvard University',
  expectedStartDate: 'Summer 2026',
  duration: '1 year',
  extensionRange: 'Renewable',
});

test('the report is a landscape US Letter sheet with the nine columns across it', () => {
  assert.equal(PDF_PAGE_WIDTH, 792);
  assert.equal(PDF_PAGE_HEIGHT, 612);
  assert.equal(MAX_CELL_LINES, 3);
  assert.equal(typeof PDF_TITLE === 'string' && PDF_TITLE.length > 0, true);
  assert.deepEqual(PDF_COLUMNS.map((column) => column.label), [
    'Role', 'PI(s)', 'Department', 'University', 'Expected start', 'Duration', 'Extension',
    'Status', 'Role link',
  ]);
  const width = PDF_COLUMNS.reduce((sum, column) => sum + column.width, 0);
  assert.equal(width, PDF_PAGE_WIDTH - 72, 'the columns fill the content width exactly');
  for (const column of PDF_COLUMNS) {
    assert.equal(Number.isInteger(column.maxLines), true, `${column.key} states how tall a cell may grow`);
    assert.equal(column.maxLines <= MAX_CELL_LINES, true, `${column.key} stays within MAX_CELL_LINES`);
  }
  for (const key of ['pis', 'department', 'university', 'extension']) {
    const column = PDF_COLUMNS.find((entry) => entry.key === key);
    assert.equal(column.maxLines, MAX_CELL_LINES, `${key} gets the full cap, so a second PI is not dropped`);
  }
  const pis = PDF_COLUMNS.find((column) => column.key === 'pis');
  const link = PDF_COLUMNS.find((column) => column.key === 'link');
  assert.equal(pis.width >= 100, true, 'PI(s) is wide enough for a long name');
  assert.equal(link.width >= 88, true, 'the role link column holds a host and a path segment');
});

test('an empty list is still one valid page that says nothing matched', () => {
  const report = buildPdfReport([], { date: '2026-01-02' });
  const text = textOf(report);
  assert.equal(report.pages, 1);
  assert.equal(report.rows, 0);
  assert.equal(report.fileName, 'academic-roles-2026-01-02.pdf');
  assert.equal(text.startsWith('%PDF-1.4\n'), true);
  assert.equal(text.endsWith('%%EOF\n'), true);
  assert.equal(text.includes('No roles match the current filters.'), true);
  assert.equal(text.includes('Page 1 of 1'), true);
  assert.equal(text.includes(PDF_TITLE), true);
  assert.equal(text.includes('/Count 1'), true);
});

test('the cross-reference table points at every object it lists', () => {
  const report = buildPdfReport([ROLE, { ...ROLE, title: 'Research Assistant' }], { date: '2026-01-02' });
  const text = textOf(report);
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.equal(text.slice(startxref, startxref + 5), 'xref\n');
  const header = /^xref\n0 (\d+)\n/.exec(text.slice(startxref));
  const count = Number(header[1]);
  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) (\d{5}) ([nf]) $/gm)];
  assert.equal(entries.length, count);
  assert.equal(entries[0][3], 'f', 'object 0 is the free entry');
  for (let id = 1; id < count; id += 1) {
    const offset = Number(entries[id][1]);
    assert.equal(entries[id][3], 'n');
    assert.equal(text.startsWith(`${id} 0 obj\n`, offset), true, `object ${id} starts at its offset`);
  }
  assert.equal(text.includes(`/Size ${count} /Root 1 0 R`), true);
});

test('one row per role prints the header and every academic fact in its column', () => {
  const report = buildPdfReport([ROLE], { date: '2026-01-02' });
  const text = textOf(report);
  assert.equal(report.rows, 1);
  for (const header of ['(Role)', '(PI\\(s\\))', '(Department)', '(University)', '(Expected)',
    '(start)', '(Duration)', '(Extension)', '(Status)', '(Role link)']) {
    assert.equal(text.includes(header), true, `the header prints ${header}`);
  }
  for (const value of ['Predoctoral Research', 'Assistant', 'Jane Doe', 'Department of', 'Economics',
    'Harvard University', 'Summer 2026', '1 year', 'Renewable', 'Interviewing']) {
    assert.equal(text.includes(value), true, `the row prints ${value}`);
  }
  assert.equal(text.includes('/Subtype /Link'), true);
  assert.equal(text.includes(`/URI (${ROLE.url})`), true);
  const printed = printedLinesOf(report);
  assert.equal(printed.includes('www.nber.org/'), true, 'the host prints whole on its own line');
  assert.equal(printed.includes('job-openings/...'), true, 'the path is cut at a slash, not inside the host');
  assert.equal(printed.some((line) => line.includes('www.nber.org/job')), false,
    'no printed line splits the domain');
  assert.equal(printed.some((line) => line.includes('https://')), false, 'the printed label carries no scheme');
  assert.equal(text.includes('Exported 2026-01-02 - 1 role'), true);
});

test('two long PIs print in full and a long link breaks between path segments', () => {
  const long = {
    ...ROLE,
    title: 'Predoctoral Fellow, Empirical Economics',
    url: 'https://www.nber.org/job-openings/long-fields',
    pis: ['Alexandria Montgomery-Fitzgerald', 'Bartholomew J. Whitfield'],
    department: 'Department of Economics and Public Policy Studies',
    university: 'Massachusetts Institute of Technology',
    expectedStartDate: 'September 2026',
    duration: '24 months',
    extensionRange: 'Possible renewal for a second year',
  };
  const report = buildPdfReport([long], { date: '2026-01-02' });
  const text = textOf(report);
  assert.equal(report.pages, 1);
  for (const value of ['Alexandria', 'Montgomery-Fitzgerald,', 'Bartholomew J. Whitfield',
    'Economics and Public', 'Policy Studies', 'Massachusetts', 'Institute of', 'Technology',
    'September', '2026', 'for a second year']) {
    assert.equal(text.includes(value), true, `the row prints ${value}`);
  }
  assert.equal(text.includes(`/URI (${long.url})`), true, 'the annotation keeps the whole URL');
  assert.equal(text.includes('(www.nber.org/)'), true);
  assert.equal(text.includes('(job-openings/...)'), true);

  const deep = textOf(buildPdfReport([
    { ...ROLE, url: 'https://jobs.example/predoctoral-research-assistant' },
  ], { date: '2026-01-02' }));
  assert.equal(deep.includes('(jobs.example/)'), true, 'the host still prints whole');
  assert.equal(deep.includes('(predoctoral-research-)'), true, 'a segment wider than the column breaks at a hyphen');
  assert.equal(deep.includes('(assistant)'), true, 'the whole label is on the page');
});

test('a cell past its line cap is cut with an ellipsis at a word boundary', () => {
  const text = textOf(buildPdfReport([{
    ...ROLE,
    extensionRange: 'Possible renewal for a second year, conditional on funding and performance',
  }], { date: '2026-01-02' }));
  assert.equal(text.includes('(Possible renewal)'), true);
  assert.equal(text.includes('(for a second year,)'), true);
  assert.equal(text.includes('(conditional on...)'), true, 'the cut falls back to a whole word');
  assert.equal(text.includes('performance'), false, 'what does not fit is left off the page');
});

test('a link prints as its host and first path segment, whatever the URL', () => {
  assert.equal(
    pdfLinkLabel('https://www.nber.org/job-openings/predoctoral-research-assistant'),
    'www.nber.org/job-openings/...',
  );
  assert.equal(pdfLinkLabel('https://www.nber.org/jobs/1'), 'www.nber.org/jobs/...');
  assert.equal(pdfLinkLabel('http://acme.example/roles'), 'acme.example/roles');
  assert.equal(pdfLinkLabel('https://nber.org/'), 'nber.org');
  assert.equal(pdfLinkLabel('https://jobs.example/apply?id=7'), 'jobs.example/apply/...');
  assert.equal(pdfLinkLabel('javascript:alert(1)'), '');
  assert.equal(pdfLinkLabel(null), '');
});

test('a parenthesis is escaped and a link that is not http or https is never printed', () => {
  const hostile = { ...ROLE, title: 'RA (Summer 2026)', url: 'javascript:alert(1)' };
  const text = textOf(buildPdfReport([hostile], { date: '2026-01-02' }));
  assert.equal(text.includes('RA \\(Summer 2026\\)'), true, 'parentheses are escaped inside the string');
  assert.equal(text.includes('javascript'), false, 'a javascript: link never reaches the file');
  assert.equal(text.includes('/Subtype /Link'), false, 'no annotation is written for an unusable link');
  for (const url of [
    'data:text/html,<script>alert(1)</script>',
    'file:///C:/jobs/list.html',
    'mailto:someone@example.edu',
  ]) {
    const one = textOf(buildPdfReport([{ ...ROLE, url }], { date: '2026-01-02' }));
    assert.equal(one.includes('/Subtype /Link'), false, `${url} is not a role link`);
  }
});

test('only an https link becomes a URI annotation, and private fields never reach the file', () => {
  const insecure = textOf(buildPdfReport([{ ...ROLE, url: 'http://acme.example/roles/9' }], { date: '2026-01-02' }));
  assert.equal(insecure.includes('/Subtype /Link'), false, 'an http posting carries no unencrypted URI');
  assert.equal(insecure.includes('http://'), false, 'the scheme is never written');
  assert.equal(insecure.includes('acme.example/roles'), true, 'its label still prints in the Role link column');

  const secure = textOf(buildPdfReport([{ ...ROLE }], { date: '2026-01-02' }));
  assert.equal(secure.includes(`/URI (${ROLE.url})`), true);
  assert.equal(secure.includes('http://'), false, 'every annotation is an https link');

  const privateFields = textOf(buildPdfReport([{
    ...ROLE,
    notes: 'SECRET NOTE about salary expectations',
    sponsorEvidence: 'SECRET EVIDENCE sentence',
    salary: '$123,456',
    sourceBoard: 'conference',
    id: 7,
    createdAt: '2026-01-01T00:00:00.000Z',
  }], { date: '2026-01-02' }));
  for (const gone of ['SECRET', '123,456', 'conference', '2026-01-01T00:00:00']) {
    assert.equal(privateFields.includes(gone), false, `the report never prints ${gone}`);
  }
});

test('a long list breaks pages, repeats the header and numbers every page', () => {
  const roles = Array.from({ length: 90 }, (unused, index) => ({ ...ROLE, title: `Role ${index + 1}` }));
  const report = buildPdfReport(roles, { date: '2026-01-02' });
  const text = textOf(report);
  assert.equal(report.rows, 90);
  assert.equal(report.pages > 1, true);
  assert.equal(text.match(/\/Type \/Page /g).length, report.pages, 'one page object per page');
  assert.equal(text.match(/\(Role\)/g).length, report.pages, 'the column header repeats on every page');
  const footers = [...text.matchAll(/\(Page (\d+) of (\d+)\)/g)];
  assert.equal(footers.length, report.pages);
  assert.deepEqual(
    footers.map((match) => match[1]),
    Array.from({ length: report.pages }, (unused, index) => String(index + 1)),
  );
  for (const footer of footers) assert.equal(footer[2], String(report.pages));
  assert.equal(text.includes('Exported 2026-01-02 - 90 roles'), true);
});

test('every byte of the file is printable ASCII', () => {
  const report = buildPdfReport([
    { ...ROLE, title: 'Caf\u00E9 \u2014 RA\u0007 \u00E9', university: 'Universit\u00E9 de Montr\u00E9al' },
  ], { date: '2026-01-02' });
  const text = textOf(report);
  assert.equal([...text].some((char) => char.charCodeAt(0) > 126), false, 'no byte above ~ is written');
  assert.equal(text.includes('Caf - RA'), true, 'a dash is folded and the accents are dropped');
  assert.equal(text.includes('Universit'), true);
});

test('text and links are sanitized before they are printed', () => {
  assert.equal(sanitizePdfText('  Data\u0007   Analyst  '), 'Data Analyst');
  assert.equal(sanitizePdfText('a\u2014b\u2018c\u2019 \u201Cquoted\u201D \u2026'), 'a-b\'c\' "quoted" ...');
  assert.equal(sanitizePdfText('Caf\u00E9'), 'Caf');
  assert.equal(sanitizePdfText(42), '42');
  assert.equal(sanitizePdfText(null), '');
  assert.equal(sanitizePdfText('x'.repeat(500)).length, 200);
  assert.equal(sanitizePdfText('x'.repeat(500), 10), 'x'.repeat(10));
  assert.equal(sanitizePdfLink('https://www.nber.org/jobs/1'), 'https://www.nber.org/jobs/1');
  assert.equal(sanitizePdfLink('http://acme.example/roles'), 'http://acme.example/roles');
  assert.equal(sanitizePdfLink('javascript:alert(1)'), '');
  assert.equal(sanitizePdfLink(' file:///C:/jobs.html '), '');
  assert.equal(sanitizePdfLink('data:text/html,hi'), '');
  assert.equal(sanitizePdfLink(null), '');
});

test('pdfRowOf maps a record to the nine cells and fills what it does not know', () => {
  assert.deepEqual(pdfRowOf({}), {
    role: 'Untitled role', pis: '', department: '', university: '', expectedStart: '',
    duration: '', extension: '', status: '', link: '',
  });
  assert.deepEqual(pdfRowOf(ROLE), {
    role: 'Predoctoral Research Assistant', pis: 'Jane Doe', department: 'Department of Economics',
    university: 'Harvard University', expectedStart: 'Summer 2026', duration: '1 year',
    extension: 'Renewable', status: 'Interviewing', link: ROLE.url,
  });
  assert.equal(pdfRowOf({ stage: 'saved' }).status, 'Saved');
  assert.equal(pdfRowOf({ stage: 'mystery' }).status, 'mystery', 'an unknown stage prints as stored');
  assert.deepEqual(pdfRowsOf(null), []);
  assert.equal(pdfRowsOf([{}, {}]).length, 2);
});

test('the file name and the subtitle carry the export date, today when none is given', () => {
  const dated = buildPdfReport([ROLE, ROLE], { date: '2026-01-02' });
  assert.equal(dated.fileName, 'academic-roles-2026-01-02.pdf');
  assert.equal(textOf(dated).includes('Exported 2026-01-02 - 2 roles'), true);
  const undated = buildPdfReport([]);
  assert.match(undated.fileName, /^academic-roles-\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.equal(buildPdfReport(null).rows, 0);
  assert.equal(buildPdfReport(null, null).pages, 1);
});

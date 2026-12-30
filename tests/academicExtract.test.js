import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_FIELD_TERMS,
  DEFAULT_TOP_CHUNKS,
  PARSE_STATUS_OK,
  PARSE_STATUS_UNMATCHED,
  chunkMarkdown,
  createRetrievalAdapter,
  extractAcademicFields,
  filenameHintOf,
  personsIn,
  scoreChunks,
  topChunksOf,
} from '../src/domain/academicExtract.js';
import { parseJobPageText } from '../src/import/jobPageIngest.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JI = fs.readFileSync(path.join(HERE, 'fixtures', 'nber', 'ji-predoc.txt'), 'utf8');
const KOWALSKI = fs.readFileSync(path.join(HERE, 'fixtures', 'nber', 'kowalski-ra.txt'), 'utf8');
const JI_URL = 'https://www.nber.org/sites/default/files/2026-11/Ji%20PreDoc%20Ad%202026%20%281%29.pdf';
const KOWALSKI_URL = 'https://users.nber.org/~kowalski/Kowalski.Latest.RA.Posting.pdf';

test('the Ji predoc advert text yields PI, department, university, start and duration', () => {
  const result = extractAcademicFields({ markdown: JI, url: JI_URL });
  assert.deepEqual(result.fields.pis, ['Yunan Ji']);
  assert.equal(result.fields.department, 'School of Business');
  assert.equal(result.fields.university, 'Georgetown University');
  assert.equal(result.fields.expectedStartDate, 'Spring or Summer 2027');
  assert.equal(result.fields.duration, 'one year');
  assert.equal('extensionRange' in result.fields, false, 'the advert states no extension');
  assert.equal(result.parseStatus, PARSE_STATUS_OK);
  assert.ok(result.parseConfidence >= 0.8, `confidence sits high (${result.parseConfidence})`);
  assert.ok(result.snippet.startsWith('Economics Predoctoral Fellowship at Georgetown University'));
  assert.equal(result.passes.hint, '', 'the body named the PI, so the filename hint stayed out');
  assert.equal(result.provenance.university.agreed, true, 'pass 1 and pass 2 agreed on the university');
  assert.equal(result.passes.pass2.expectedStartDate, 'Spring or Summer 2027', 'pass 2 reads the season range');
});

test('the Kowalski RA advert text yields two PIs, the university, start and duration', () => {
  const result = extractAcademicFields({ markdown: KOWALSKI, url: KOWALSKI_URL });
  assert.deepEqual(result.fields.pis, ['Amanda Kowalski', 'David Chan']);
  assert.equal(result.fields.university, 'University of Michigan', 'the place phrase is trimmed off');
  assert.equal(result.fields.expectedStartDate, 'Immediate or May–July 2027');
  assert.equal(result.fields.duration, 'two years');
  assert.equal('department' in result.fields, false, 'the posting names no department');
  assert.equal(result.parseStatus, PARSE_STATUS_OK);
  assert.ok(result.parseConfidence > 0, 'a parsed row reports how sure the reading is');
});

test('the pipeline reads the salary of the same text beside the academic fields', () => {
  const facts = parseJobPageText(JI, { url: JI_URL });
  assert.equal(facts.salaryRange, '$60K–$70K');
  assert.equal(facts.salaryMin, 60000);
  assert.equal(facts.salaryMax, 70000);
  assert.equal(facts.parseStatus, PARSE_STATUS_OK);
  assert.deepEqual(facts.academic.pis, ['Yunan Ji']);

  const kowalski = parseJobPageText(KOWALSKI, { url: KOWALSKI_URL });
  assert.equal(kowalski.salaryRange, '', 'a competitive salary names no amount');
  assert.equal(kowalski.parseStatus, PARSE_STATUS_OK);
});

test('a filename hint is a low-confidence PI fallback only when the body names nobody', () => {
  const body = 'Research Assistant\nPositions are available at the University of Michigan in Ann Arbor.\nStart date: Fall 2026.';
  const hinted = extractAcademicFields({ markdown: body, url: KOWALSKI_URL });
  assert.deepEqual(hinted.fields.pis, ['Kowalski (filename)']);
  assert.equal(hinted.passes.hint, 'Kowalski');
  assert.equal(hinted.provenance.pis.source, 'hint');
  assert.ok(hinted.parseConfidence < 0.5, `a hint keeps the confidence low (${hinted.parseConfidence})`);

  const named = extractAcademicFields({ markdown: `${body}\nProfessor Jane Doe leads the project.`, url: KOWALSKI_URL });
  assert.deepEqual(named.fields.pis, ['Jane Doe']);
  assert.equal(named.passes.hint, '', 'no hint when the text names the PI');
});

test('filenameHintOf reads a surname out of a PDF filename and ignores anything else', () => {
  assert.equal(filenameHintOf(JI_URL), 'Ji');
  assert.equal(filenameHintOf(KOWALSKI_URL), 'Kowalski');
  assert.equal(filenameHintOf('https://acme.example/careers/data-analyst'), '');
  assert.equal(filenameHintOf('https://acme.example/files/posting.pdf'), '');
  assert.equal(filenameHintOf('https://acme.example/files/Acme%20Ad%202026.pdf'), 'Acme');
  assert.equal(filenameHintOf('https://acme.example/x.pdf?download=1'), '');
  assert.equal(filenameHintOf(null), '');
});

test('personsIn reads the names out of a clause and refuses institutions', () => {
  assert.deepEqual(personsIn('Amanda Kowalski (Michigan) and David Chan (Berkeley)'), ['Amanda Kowalski', 'David Chan']);
  assert.deepEqual(personsIn('Professor Yunan Ji, on applied economics'), ['Yunan Ji']);
  assert.deepEqual(personsIn('Harvard University'), []);
  assert.deepEqual(personsIn(''), []);
  assert.deepEqual(personsIn(null), []);
});

test('extractAcademicFields reports unmatched for text that names no academic field', () => {
  const result = extractAcademicFields({ markdown: 'We are hiring a barista in the downtown cafe. Apply today.' });
  assert.deepEqual(result.fields, {});
  assert.equal(result.parseStatus, PARSE_STATUS_UNMATCHED);
  assert.equal(result.parseConfidence, 0);
  assert.deepEqual(extractAcademicFields({}).fields, {});
  assert.equal(extractAcademicFields(null).parseStatus, PARSE_STATUS_UNMATCHED);
  assert.equal(extractAcademicFields({ markdown: '   ' }).snippet, '');
});

test('chunkMarkdown splits a PDF page into readable chunks and scoreChunks ranks by term', () => {
  const chunks = chunkMarkdown(JI);
  assert.ok(chunks.length >= 4, `the advert becomes several chunks (${chunks.length})`);
  assert.equal(chunks.every((chunk, index) => chunk.index === index), true);
  assert.equal(chunks.every((chunk) => chunk.text.length <= 900), true);

  const scores = scoreChunks(chunks, ['Georgetown University']);
  assert.equal(scores.length, chunks.length);
  const top = topChunksOf(chunks, ['Georgetown University'], 1);
  assert.equal(top.length, 1);
  assert.ok(top[0].text.includes('Georgetown'));
  assert.deepEqual(chunkMarkdown(''), []);
  assert.deepEqual(chunkMarkdown(null), []);
});

test('createRetrievalAdapter is local TF-IDF by default and falls back to it when an endpoint fails', async () => {
  const local = createRetrievalAdapter();
  assert.equal(local.mode, 'tfidf');
  const chunks = chunkMarkdown(KOWALSKI);
  const ranked = await local.rank(chunks, ALL_FIELD_TERMS, DEFAULT_TOP_CHUNKS);
  assert.ok(ranked.length > 0 && ranked.length <= DEFAULT_TOP_CHUNKS);

  let called = false;
  const remote = createRetrievalAdapter({
    apiUrl: 'https://extract.example/rank',
    apiKey: 'secret',
    fetch: async (url, init) => {
      called = true;
      assert.equal(init.headers.Authorization, 'Bearer secret');
      return { ok: true, json: async () => ({ chunks: [chunks.length - 1, 0] }) };
    },
  });
  assert.equal(remote.mode, 'external');
  const picked = await remote.rank(chunks, ALL_FIELD_TERMS, DEFAULT_TOP_CHUNKS);
  assert.equal(called, true);
  assert.deepEqual(picked.map((chunk) => chunk.index), [chunks.length - 1, 0]);

  const broken = createRetrievalAdapter({
    apiUrl: 'https://extract.example/rank',
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  const fallback = await broken.rank(chunks, ALL_FIELD_TERMS, DEFAULT_TOP_CHUNKS);
  assert.ok(fallback.length > 0, 'a failing endpoint falls back to the local score');
});

test('a ranked chunk list from the retrieval hook is read by pass 3', () => {
  const markdown = [
    'Intro text about the lab.',
    'The posting: positions at the University of Michigan.',
    'PI: Jane Doe',
    'Start date: Fall 2026.',
  ].join('\n\n');
  const chunks = chunkMarkdown(markdown);
  const last = chunks[chunks.length - 1];
  const result = extractAcademicFields({ markdown }, { ranked: [last] });
  assert.equal(result.passes.pass3.expectedStartDate, 'Fall 2026');
  assert.deepEqual(result.fields.pis, ['Jane Doe']);
});

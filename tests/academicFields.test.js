import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACADEMIC_COLUMNS,
  ACADEMIC_FOLDER_NAME,
  MAX_ACADEMIC_TEXT,
  MAX_FOLDER_CHARS,
  MAX_PI_COUNT,
  academicColumnLabel,
  academicValuesOf,
  emptyAcademicFields,
  hasAcademicFields,
  normalizePiList,
  normalizePiName,
  normalizeSourceFolder,
  parseAcademicFields,
  singleLine,
  sourceTagOf,
} from '../src/domain/academicFields.js';

test('the academic folder is NBER and a bookmark text is one tidy line', () => {
  assert.equal(ACADEMIC_FOLDER_NAME, 'NBER');
  assert.equal(singleLine('  Data\u0007   Analyst  ', MAX_ACADEMIC_TEXT), 'Data Analyst');
  assert.equal(singleLine('word '.repeat(40), 20).length <= 20, true);
  assert.equal(singleLine(null, 20), '');
});

test('a folder name keeps its case, a tag is the lower-case slug the filter reads', () => {
  assert.equal(normalizeSourceFolder('NBER'), 'NBER');
  assert.equal(normalizeSourceFolder('  NBER  '), 'NBER');
  assert.equal(normalizeSourceFolder(''), '');
  assert.equal(normalizeSourceFolder('x'.repeat(80)).length, MAX_FOLDER_CHARS);
  assert.equal(sourceTagOf('NBER'), 'nber');
  assert.equal(sourceTagOf('NBER 2026'), 'nber-2026');
  assert.equal(sourceTagOf('  RAs / Predocs  '), 'ras-predocs');
  assert.equal(sourceTagOf(''), '');
});

test('a PI name drops the honorific, and a single word is not a name', () => {
  assert.equal(normalizePiName('Prof. Jane Doe'), 'Jane Doe');
  assert.equal(normalizePiName('Dr. Adithya Kulkarni'), 'Adithya Kulkarni');
  assert.equal(normalizePiName('Jane Doe'), 'Jane Doe');
  assert.equal(normalizePiName('Doe'), '');
  assert.equal(normalizePiName(''), '');
  assert.equal(normalizePiName(null), '');
});

test('a PI list splits on separators, removes repeats and refuses organisations or roles', () => {
  assert.deepEqual(normalizePiList('Jane Doe; John Smith and Jane Doe'), ['Jane Doe', 'John Smith']);
  assert.deepEqual(normalizePiList(['Prof. Jane Doe', 'jane doe']), ['Jane Doe'], 'repeats go whatever their case');
  assert.deepEqual(normalizePiList(['Harvard University', 'Research Assistant', 'Jane Doe']), ['Jane Doe']);
  assert.deepEqual(normalizePiList(null), []);
  assert.deepEqual(normalizePiList(['a']), []);
  const many = ['Anna Adams', 'Ben Baker', 'Cara Clark', 'Dan Diaz', 'Eve Evans',
    'Finn Ford', 'Gus Grant', 'Hana Hall', 'Ivan Ives'];
  assert.equal(normalizePiList(many).length, MAX_PI_COUNT);
});

test('parseAcademicFields reads a role title into the PI-facing fields', () => {
  const facts = parseAcademicFields({
    title: 'Predoctoral Research Assistant - Prof. Jane Doe - Department of Economics'
      + ' - Harvard University (Summer 2026 start, 1 year, renewable)',
  });
  assert.deepEqual(facts, {
    pis: ['Jane Doe'],
    department: 'Department of Economics',
    university: 'Harvard University',
    expectedStartDate: 'Summer 2026',
    duration: '1 year',
    extensionRange: 'Renewable',
  });
});

test('parseAcademicFields reads a PI clause out of a posting page', () => {
  const facts = parseAcademicFields({
    text: 'Working with Prof. Adithya Kulkarni at the University of California. Duration: 18 months.',
  });
  assert.deepEqual(facts, {
    pis: ['Adithya Kulkarni'],
    university: 'University of California',
    duration: '18 months',
  });
});

test('a labelled PI list names every PI and the department in the other word order', () => {

test('an extension is only read when the text affirms one', () => {
  const allowed = parseAcademicFields({
    title: 'Predoc',
    text: 'The appointment is for two years, renewable for up to one additional year.',
  });
  assert.deepEqual(allowed, { duration: 'two years', extensionRange: 'Renewable for up to one additional year' });

  const withTail = parseAcademicFields({
    title: 'Research Assistant (start July 2026, 12 months, with possibility of extension,'
      + ' up to 1 additional year) - University of Chicago',
  });
  assert.equal(withTail.extensionRange, 'With possibility of extension up to 1 additional year');
  assert.equal(withTail.expectedStartDate, 'July 2026');
  assert.equal(withTail.duration, '12 months');

  for (const title of [
    'RA role (no extension possible)',
    'Predoc (Fall 2026 start, 2 years, no extension)',
    'Research Assistant, 1 year, not renewable',
  ]) {
    assert.equal('extensionRange' in parseAcademicFields({ title }), false, `${title} states no extension`);
  }
});

test('the bookmark title wins over the page text, field by field', () => {
  const facts = parseAcademicFields({ title: 'Predoc (Summer 2026 start)', text: 'Start date: Fall 2026' });
  assert.deepEqual(facts, { expectedStartDate: 'Summer 2026' });
});

test('parseAcademicFields answers an empty object for anything it cannot read', () => {
  assert.deepEqual(parseAcademicFields({}), {});
  assert.deepEqual(parseAcademicFields(null), {});
  assert.deepEqual(parseAcademicFields({ title: '', text: '' }), {});
  assert.deepEqual(parseAcademicFields({ title: 'Data Analyst' }), {});
  assert.deepEqual(parseAcademicFields({ title: 'Senior Backend Engineer - Contoso' }), {});
});

test('emptyAcademicFields is the shape every record carries', () => {
  assert.deepEqual(emptyAcademicFields(), {
    pis: [], department: '', university: '', expectedStartDate: '', duration: '', extensionRange: '',
  });
});

test('academicValuesOf prints the record as the table and the PDF read it', () => {
  assert.deepEqual(academicValuesOf({ pis: ['Jane Doe', 'John Smith'], university: 'Harvard University' }), {
    pis: 'Jane Doe, John Smith', department: '', university: 'Harvard University',
    expectedStartDate: '', duration: '', extensionRange: '',
  });
  assert.deepEqual(academicValuesOf(null), {
    pis: '', department: '', university: '', expectedStartDate: '', duration: '', extensionRange: '',
  });
});

test('hasAcademicFields is false for a plain job and true for a folder or one fact', () => {
  assert.equal(hasAcademicFields({ title: 'Data Analyst', sourceFolder: '' }), false);
  assert.equal(hasAcademicFields(null), false);
  assert.equal(hasAcademicFields({ title: 'Data Analyst', sourceFolder: 'NBER' }), true);
  assert.equal(hasAcademicFields({ title: 'Data Analyst', duration: '1 year' }), true);
  assert.equal(hasAcademicFields({ title: 'Data Analyst', pis: ['Jane Doe'] }), true);
});

test('the academic columns are the six the sheet, the toggles and the PDF share', () => {
  assert.deepEqual(ACADEMIC_COLUMNS.map((column) => column.id), [
    'pis', 'department', 'university', 'expectedStartDate', 'duration', 'extensionRange',
  ]);
  assert.deepEqual(ACADEMIC_COLUMNS.map((column) => column.label), [
    'PI(s)', 'Department', 'University', 'Start', 'Duration', 'Extension',
  ]);
  assert.equal(academicColumnLabel('pis'), 'PI(s)');
  assert.equal(academicColumnLabel('folder'), 'folder', 'an unknown id is echoed, never guessed');
});

  const facts = parseAcademicFields({
    title: 'RA - PI: Jane Doe, John Smith - Statistics Department - Columbia University',
  });
  assert.deepEqual(facts.pis, ['Jane Doe', 'John Smith']);
  assert.equal(facts.department, 'Statistics Department');
  assert.equal(facts.university, 'Columbia University');
});

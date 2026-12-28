import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_FOLDER_NAME,
  CUSTOM_BOARD_KEY,
  MAX_BOARD_LABEL,
  MAX_BOARD_URL,
  PRESET_BOARDS,
  attributeBoard,
  buildBoardIndex,
  isPresetBoardKey,
  normalizeBoardLabel,
  presetBoardLabel,
  registrableHost,
} from '../src/domain/boards.js';

test('the boards folder name and label cap are the documented constants', () => {
  assert.equal(BOARD_FOLDER_NAME, 'boards');
  assert.equal(MAX_BOARD_LABEL, 80);
});

test('the seven board presets are fixed, ordered and matched exactly', () => {
  assert.deepEqual(PRESET_BOARDS.map((preset) => preset.key), [
    'realanalystjobs', 'migratemate', 'linkedin', 'ziprecruiter', 'handshake', 'jobright.ai', 'other',
  ]);
  assert.deepEqual(PRESET_BOARDS.map((preset) => preset.label), [
    'realanalystjobs', 'migratemate', 'linkedin', 'ziprecruiter', 'handshake', 'jobright.ai', 'other',
  ]);
  assert.equal(CUSTOM_BOARD_KEY, 'other');
  assert.equal(MAX_BOARD_URL, 2000);

  for (const preset of PRESET_BOARDS) {
    assert.equal(isPresetBoardKey(preset.key), true, preset.key);
    assert.equal(presetBoardLabel(preset.key), preset.label, preset.key);
  }
  for (const value of ['', 'LinkedIn', 'linkedin ', 'nope', null, undefined, 7]) {
    assert.equal(isPresetBoardKey(value), false, String(value));
    assert.equal(presetBoardLabel(value), '', String(value));
  }
  assert.equal(presetBoardLabel('jobright.ai'), 'jobright.ai');
  assert.equal(presetBoardLabel('nope'), '');
});

test('registrableHost keeps the last two labels and understands two-part suffixes', () => {
  assert.equal(registrableHost('https://jobs.contoso.example/p/123'), 'contoso.example');
  assert.equal(registrableHost('https://www.linkedin.com/jobs/'), 'linkedin.com');
  assert.equal(registrableHost('https://x.co.uk/a'), 'x.co.uk');
  assert.equal(registrableHost('https://WWW.Example.COM./'), 'example.com');
  assert.equal(registrableHost('https://contoso.example'), 'contoso.example');
  assert.equal(registrableHost('https://localhost:4317/jobs'), 'localhost');
});

test('registrableHost returns an empty string for unusable input', () => {
  assert.equal(registrableHost('not a url'), '');
  assert.equal(registrableHost(''), '');
  assert.equal(registrableHost(null), '');
  assert.equal(registrableHost(42), '');
});

test('normalizeBoardLabel trims, collapses spaces and caps the length', () => {
  assert.equal(normalizeBoardLabel('  LinkedIn   Jobs  '), 'LinkedIn Jobs');
  assert.equal(normalizeBoardLabel(''), '');
  assert.equal(normalizeBoardLabel(null), '');
  assert.equal(normalizeBoardLabel(7), '');
  assert.equal(normalizeBoardLabel('a'.repeat(120)).length, MAX_BOARD_LABEL);
});

test('attributeBoard prefers an exact URL and ignores the fragment', () => {
  const index = buildBoardIndex([{ board: 'LinkedIn', url: 'https://www.linkedin.com/jobs/' }]);
  assert.equal(attributeBoard('https://www.linkedin.com/jobs/#results', index), 'LinkedIn');
  assert.equal(attributeBoard('https://www.linkedin.com/jobs/', index), 'LinkedIn');
});

test('attributeBoard falls back to the registrable host and prefers the longest path prefix', () => {
  const index = buildBoardIndex([
    { board: 'LinkedIn', url: 'https://www.linkedin.com/jobs/' },
    { board: 'LinkedIn Saved', url: 'https://www.linkedin.com/jobs/collections/recommended/' },
  ]);
  assert.equal(attributeBoard('https://www.linkedin.com/jobs/view/123', index), 'LinkedIn');
  assert.equal(
    attributeBoard('https://www.linkedin.com/jobs/collections/recommended/?ref=1', index),
    'LinkedIn Saved',
  );
  assert.equal(attributeBoard('https://www.linkedin.com/feed/', index), 'LinkedIn Saved');
});

test('attributeBoard breaks a host tie on the longest bookmark URL, then the label', () => {
  const index = buildBoardIndex([
    { board: 'Contoso Short', url: 'https://www.contoso.example/' },
    { board: 'Contoso Jobs', url: 'https://www.contoso.example/jobs' },
  ]);
  assert.equal(attributeBoard('https://jobs.contoso.example/p/123', index), 'Contoso Jobs');

  const sameLength = buildBoardIndex([
    { board: 'Zeta Board', url: 'https://www.example.com/aa' },
    { board: 'Alpha Board', url: 'https://www.example.com/bb' },
  ]);
  assert.equal(attributeBoard('https://careers.example.com/cc', sameLength), 'Alpha Board');
});

test('attributeBoard falls back to the board name inside the host or path', () => {
  const index = buildBoardIndex([
    { board: 'Wellfound', url: 'https://wellfound.com/jobs' },
    { board: 'Wellfound Remote', url: 'https://other.example/board' },
  ]);
  assert.equal(attributeBoard('https://www.wellfound.example/roles/1', index), 'Wellfound');
  assert.equal(attributeBoard('https://misc.example/wellfoundremote/1', index), 'Wellfound Remote');
});

test('a board label shorter than three characters never matches by name', () => {
  const index = buildBoardIndex([{ board: 'X', url: 'https://other.example/' }]);
  assert.equal(attributeBoard('https://x.example/roles/1', index), '');
});

test('attributeBoard leaves a job unattributed when nothing matches', () => {
  const index = buildBoardIndex([{ board: 'LinkedIn', url: 'https://www.linkedin.com/jobs/' }]);
  assert.equal(attributeBoard('https://careers.fabrikam.example/roles?gh_jid=42', index), '');
  assert.equal(attributeBoard('https://careers.fabrikam.example/roles', buildBoardIndex([])), '');
  assert.equal(attributeBoard('https://careers.fabrikam.example/roles', null), '');
  assert.equal(attributeBoard('javascript:void(0)', index), '');
  assert.equal(attributeBoard(null, index), '');
});

test('buildBoardIndex ignores unusable entries and keeps the first of duplicate labels', () => {
  const entries = [
    { board: '', url: 'https://www.linkedin.com/jobs/' },
    { board: 'Bookmarklet', url: 'javascript:void(0)' },
    { board: 'LinkedIn', url: 'https://www.linkedin.com/jobs/' },
    { board: 'linkedin', url: 'https://www.linkedin.com/jobs/view/' },
    { board: 'LinkedIn', url: 'https://www.linkedin.com/jobs/collections/' },
    null,
  ];
  const index = buildBoardIndex(entries);
  assert.deepEqual(index.entries.map((entry) => entry.board), ['LinkedIn']);
  assert.equal(index.entries[0].url, 'https://www.linkedin.com/jobs/');
  assert.equal(attributeBoard('https://www.linkedin.com/jobs/view/9', index), 'LinkedIn');
  assert.deepEqual(buildBoardIndex(entries), index);
  assert.deepEqual(buildBoardIndex(undefined).entries, []);
});

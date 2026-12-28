import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJobUrl, deriveCompany } from '../src/domain/url.js';

test('normalizeJobUrl keeps a valid https URL unchanged', () => {
  assert.equal(normalizeJobUrl('https://jobs.contoso.example/p/123'), 'https://jobs.contoso.example/p/123');
});

test('normalizeJobUrl accepts http and trims surrounding whitespace', () => {
  assert.equal(normalizeJobUrl('http://example.com'), 'http://example.com/');
  assert.equal(normalizeJobUrl('  https://example.com/x  '), 'https://example.com/x');
});

test('normalizeJobUrl lowercases the host and keeps the path case', () => {
  assert.equal(normalizeJobUrl('https://EXAMPLE.com/Path/Keep'), 'https://example.com/Path/Keep');
});

test('normalizeJobUrl adds the root path when the path is empty', () => {
  assert.equal(normalizeJobUrl('https://example.com'), 'https://example.com/');
});

test('normalizeJobUrl drops the fragment and keeps the query string', () => {
  assert.equal(
    normalizeJobUrl('https://www.northwind.example/careers/#open-roles'),
    'https://www.northwind.example/careers/',
  );
  assert.equal(
    normalizeJobUrl('https://careers.fabrikam.example/roles?gh_jid=42'),
    'https://careers.fabrikam.example/roles?gh_jid=42',
  );
  assert.equal(normalizeJobUrl('https://a.example/p?b=2#frag'), 'https://a.example/p?b=2');
});

test('normalizeJobUrl rejects non-http schemes', () => {
  assert.equal(normalizeJobUrl('javascript:void(0)'), null);
  assert.equal(normalizeJobUrl('file:///C:/jobs/list.html'), null);
  assert.equal(normalizeJobUrl('mailto:jobs@example.com'), null);
});

test('normalizeJobUrl rejects non-strings, empty values, and garbage', () => {
  assert.equal(normalizeJobUrl(null), null);
  assert.equal(normalizeJobUrl(undefined), null);
  assert.equal(normalizeJobUrl(42), null);
  assert.equal(normalizeJobUrl({}), null);
  assert.equal(normalizeJobUrl([]), null);
  assert.equal(normalizeJobUrl(''), null);
  assert.equal(normalizeJobUrl('   '), null);
  assert.equal(normalizeJobUrl('not a url'), null);
  assert.equal(normalizeJobUrl('example.com/jobs'), null);
});

test('deriveCompany strips one leading www and keeps other hosts', () => {
  assert.equal(deriveCompany('https://www.example.com/jobs'), 'example.com');
  assert.equal(deriveCompany('https://jobs.contoso.example/p/123'), 'jobs.contoso.example');
  assert.equal(deriveCompany('https://www.northwind.example/careers/'), 'northwind.example');
});

test('deriveCompany strips only the first www', () => {
  assert.equal(deriveCompany('https://www.www.example.com/'), 'www.example.com');
});

test('deriveCompany returns an empty string for unusable input', () => {
  assert.equal(deriveCompany(null), '');
  assert.equal(deriveCompany(undefined), '');
  assert.equal(deriveCompany(''), '');
  assert.equal(deriveCompany('not a url'), '');
  assert.equal(deriveCompany(42), '');
});

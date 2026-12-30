import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CACHED_MARKDOWN,
  cachedMarkdownOf,
  clearMarkdownCache,
  markdownCacheSnapshot,
  rememberMarkdown,
} from '../src/import/markdownCache.js';

test('the Markdown cache keeps one entry per link and hands the same text back', () => {
  clearMarkdownCache();
  assert.equal(rememberMarkdown('https://acme.example/jobs/1', {
    markdown: '# Data Analyst\n\nOwn the reporting.', source: 'html', fetchedAt: '2026-01-01T00:00:00.000Z', parseStatus: 'unmatched',
  }), true);
  const entry = cachedMarkdownOf('https://acme.example/jobs/1');
  assert.equal(entry.markdown.includes('Own the reporting.'), true);
  assert.equal(entry.source, 'html');
  assert.equal(entry.parseStatus, 'unmatched');
  assert.equal(entry.chars, entry.markdown.length);
  assert.equal(cachedMarkdownOf('https://acme.example/jobs/2'), null);

  assert.equal(rememberMarkdown('https://acme.example/jobs/1', { markdown: 'refetched text' }), true);
  assert.equal(cachedMarkdownOf('https://acme.example/jobs/1').markdown, 'refetched text', 'a re-fetch replaces the entry');
  assert.equal(rememberMarkdown('', { markdown: 'x' }), false);
  assert.equal(rememberMarkdown('https://acme.example/jobs/3', { markdown: '' }), false);
  clearMarkdownCache();
});

test('the cache is inspectable as a snapshot with a preview and drops the oldest entry past its cap', () => {
  clearMarkdownCache();
  rememberMarkdown('https://acme.example/jobs/1', { markdown: `# Heading\n\n${'text '.repeat(100)}`, source: 'html' });
  const snapshot = markdownCacheSnapshot({ preview: 20 });
  assert.equal(snapshot.size, 1);
  assert.equal(snapshot.entries[0].url, 'https://acme.example/jobs/1');
  assert.equal(snapshot.entries[0].preview.length <= 20, true);
  assert.equal(snapshot.entries[0].preview.includes('\n'), false, 'the preview is one line');
  assert.equal(snapshot.entries[0].markdown, undefined, 'the whole text is never handed out by the snapshot');

  for (let index = 0; index < MAX_CACHED_MARKDOWN + 3; index += 1) {
    rememberMarkdown(`https://acme.example/jobs/bulk-${index}`, { markdown: `posting ${index}` });
  }
  const capped = markdownCacheSnapshot();
  assert.equal(capped.size, MAX_CACHED_MARKDOWN, 'the cache never grows past its cap');
  assert.equal(cachedMarkdownOf('https://acme.example/jobs/1'), null, 'the oldest entry was dropped first');
  assert.equal(cachedMarkdownOf(`https://acme.example/jobs/bulk-${MAX_CACHED_MARKDOWN + 2}`) !== null, true);
  clearMarkdownCache();
});

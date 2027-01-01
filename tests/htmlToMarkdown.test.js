import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToMarkdown } from '../src/import/htmlToMarkdown.js';

test('htmlToMarkdown keeps the main body as Markdown and drops scripts, styles and navigation', () => {
  const html = [
    '<!doctype html><html><head><title>Data Analyst - Acme</title>',
    '<style>.x { color: red }</style><script>window.evil = 1;</script></head><body>',
    '<header><a href="/">Home</a></header>',
    '<nav><a href="/jobs">Jobs</a> <a href="/login">Sign in</a></nav>',
    '<main><h1>Data Analyst</h1>',
    '<p>Compensation: $120,000 - $150,000 per year &amp; benefits.</p>',
    '<ul><li>Build dashboards</li><li>Own reporting</li></ul>',
    '<form><label>Email</label><input type="text"></form>',
    '</main><footer>All rights reserved.</footer>',
    '<!-- a comment about nothing --></body></html>',
  ].join('\n');
  const markdown = htmlToMarkdown(html);
  assert.equal(markdown.includes('# Data Analyst'), true, 'a heading becomes a Markdown heading');
  assert.equal(markdown.includes('- Build dashboards'), true, 'a list item becomes a dash item');
  assert.equal(markdown.includes('Own reporting'), true);
  assert.equal(markdown.includes('&amp;'), false, 'entities are decoded');
  assert.equal(markdown.includes('benefits.'), true);
  for (const dropped of ['window.evil', 'color: red', 'Sign in', 'All rights reserved', 'a comment about nothing', '<input']) {
    assert.equal(markdown.includes(dropped), false, `${dropped} is dropped`);
  }
});

test('htmlToMarkdown keeps an <article> body when the page has no <main>, and tolerates junk', () => {
  const html = '<body><div>Menu</div><article><h2>Research Assistant</h2><p>Work with Professor Jane Doe.</p></article></body>';
  const markdown = htmlToMarkdown(html);
  assert.equal(markdown.includes('Research Assistant'), true);
  assert.equal(markdown.includes('Professor Jane Doe'), true);
  assert.equal(markdown.includes('Menu'), false, 'the body outside the article is dropped');

  assert.equal(htmlToMarkdown(''), '');
  assert.equal(htmlToMarkdown(null), '');
  assert.equal(htmlToMarkdown(42), '');
  assert.equal(htmlToMarkdown('<p> </p><br>'), '');
});

test('htmlToMarkdown handles nested elements of the same tag and keeps one blank line at most', () => {
  const html = '<nav><nav><a href="/a">Inner menu</a></nav></nav><main><p>First line</p><p></p><p></p><p>Second line</p></main>';
  const markdown = htmlToMarkdown(html);
  assert.equal(markdown.includes('Inner menu'), false);
  assert.equal(markdown.includes('First line'), true);
  assert.equal(markdown.includes('Second line'), true);
  assert.equal(markdown.includes('\n\n\n'), false, 'runs of blank lines collapse');
});

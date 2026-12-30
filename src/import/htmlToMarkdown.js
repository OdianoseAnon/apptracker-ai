/**
 * Turn a posting's HTML into clean Markdown before anything parses it.
 *
 * Reading fields out of raw markup is guesswork: a menu item, a cookie banner
 * and a real sentence look the same once the tags are gone, and a `<title>`
 * runs into the page body. This module strips what is never prose (scripts,
 * styles, navigation, headers, footers, sidebars, forms, comments) and keeps
 * the main body as Markdown-ish text: `#` headings, `-` list items, one line
 * per paragraph. The extractor downstream reads that text, which is also what
 * the Markdown cache keeps so a re-parse is a read, not a fetch.
 *
 * `htmlToText` in `src/domain/emailMessage.js` stays the plain-text reader the
 * alert parser uses; this one exists for the posting pipeline and keeps the
 * structure a field pass needs.
 */

/** Elements whose whole content is dropped: they never carry the posting. */
const DROPPED_BLOCKS = Object.freeze([
  'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object',
  'nav', 'header', 'footer', 'aside', 'form', 'button', 'select', 'label', 'dialog',
]);

/** Tags that start a new line and the heading level each one carries. */
const BLOCK_TAGS = Object.freeze({
  h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6,
  p: 0, div: 0, section: 0, article: 0, main: 0, span: 0, blockquote: 0, pre: 0,
  ul: 0, ol: 0, dl: 0, dt: 0, dd: 0, table: 0, tr: 0, thead: 0, tbody: 0, br: 0, hr: 0,
});

/** Named characters a posting actually uses. */
const NAMED_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', amp2: '&',
});

/**
 * @param {string} text text that may carry HTML entities
 * @returns {string} the text with its entities decoded
 */
function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/**
 * Drop every element of a kind, content included. Nested tags of the same name
 * are balanced by counting, so one `<nav>` inside another cannot end the drop
 * early.
 * @param {string} html
 * @param {string} tag lower-case tag name
 * @returns {string}
 */
function dropElements(html, tag) {
  const pattern = new RegExp(`<${tag}\\b[^>]*>|<\\/${tag}\\s*>`, 'gi');
  let result = '';
  let depth = 0;
  let last = 0;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const closing = match[0].startsWith('</');
    if (depth === 0) result += html.slice(last, match.index);
    if (closing) depth = Math.max(0, depth - 1);
    else if (!/\/>$/.test(match[0])) depth += 1;
    last = pattern.lastIndex;
    if (depth === 0) last = pattern.lastIndex;
  }
  if (depth === 0) result += html.slice(last);
  return result;
}

/**
 * @param {string} html markup
 * @returns {string} the markup inside the first `<main>` or `<article>`, or the markup itself when there is none
 */
function mainContentOf(html) {
  for (const tag of ['main', 'article']) {
    const open = new RegExp(`<${tag}\\b[^>]*>`, 'i').exec(html);
    if (open === null) continue;
    const close = html.toLowerCase().lastIndexOf(`</${tag}>`);
    if (close > open.index) {
      const inside = html.slice(open.index + open[0].length, close);
      if (inside.replace(/<[^>]*>/g, '').trim().length > 40) return inside;
    }
  }
  return html;
}

/**
 * The readable body of an HTML page as Markdown-ish text: headings as `#`,
 * list items as `-`, one paragraph per line, no scripts, no styles, no
 * navigation and no comments.
 * @param {unknown} html the fetched markup
 * @returns {string} the Markdown, or "" when the markup holds no text
 */
export function htmlToMarkdown(html) {
  if (typeof html !== 'string' || html.trim() === '') return '';
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const tag of DROPPED_BLOCKS) body = dropElements(body, tag);
  body = mainContentOf(body);

  // Links and emphasis keep their text only: an href in the middle of a
  // sentence is noise to every field rule, and a bold word is still a word.
  body = body.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, ' $1 ');
  body = body.replace(/<(?:strong|b|em|i|u|small|mark)\b[^>]*>([\s\S]*?)<\/(?:strong|b|em|i|u|small|mark)>/gi, ' $1 ');

  // Headings first, so their text is not flattened into a paragraph line.
  body = body.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (match, level, inner) => {
    const text = inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return text === '' ? '\n' : `\n\n${'#'.repeat(Number(level))} ${text}\n\n`;
  });
  body = body.replace(/<li\b[^>]*>/gi, '\n- ');
  body = body.replace(/<\/li>/gi, '\n');
  body = body.replace(/<br\s*\/?>/gi, '\n');
  body = body.replace(/<\/(?:td|th)>/gi, ' ');
  body = body.replace(/<[^>]*>/g, ' ');
  body = decodeEntities(body);
  body = body.replace(/\r\n?/g, '\n');
  body = body
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .filter((line, index, lines) => line !== '' || (lines[index - 1] ?? '') !== '')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return body;
}

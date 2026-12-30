import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, '..', 'public');
const HTML = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'), 'utf8');
const JS = fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8');
const STORE = fs.readFileSync(path.join(PUBLIC_DIR, 'storage.js'), 'utf8');

const THEME_TOKENS = [
  '--bg', '--panel', '--text', '--muted', '--border',
  '--accent', '--accent-hover', '--on-accent', '--danger',
  '--link', '--focus-ring', '--glow', '--bg-image', '--board', '--board-bg',
  '--thead-bg', '--th-active-bg', '--cell-bg', '--cell-hover-bg',
  '--tone-bookmark-bg', '--tone-alert-bg', '--tone-board-bg', '--tone-linkedin-bg',
  '--tone-jobright-bg', '--tone-realanalystjobs-bg', '--tone-handshake-bg',
  '--tone-ziprecruiter-bg', '--tone-migratemate-bg', '--tone-predoc-bg', '--tone-university-bg',
];

/** Every board-aware row tint, so each one is checked against the light ink. */
const TONE_BACKGROUNDS = THEME_TOKENS.filter((token) => token.startsWith('--tone-') && token.endsWith('-bg'));

/**
 * @param {string} hex a #rrggbb colour
 * @returns {number} the WCAG relative luminance
 */
function luminance(hex) {
  const number = hex.replace('#', '');
  const channels = [0, 2, 4]
    .map((start) => Number.parseInt(number.slice(start, start + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/**
 * @param {string} first a #rrggbb colour
 * @param {string} second a #rrggbb colour
 * @returns {number} the WCAG contrast ratio between them
 */
function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * @param {string} block the declaration block of a theme
 * @param {string} token a custom property name
 * @returns {string} the #rrggbb value it holds
 */
function tokenOf(block, token) {
  const match = block.match(new RegExp(`${token}: (#[0-9a-fA-F]{6});`));
  assert.ok(match !== null, `${token} must be a hex colour in this theme`);
  return match[1];
}

/**
 * @param {string} css
 * @param {string} selector
 * @returns {string} the declaration block that belongs to the selector
 */
function blockOf(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} must exist in styles.css`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

const DARK = blockOf(CSS, ':root[data-theme="dark"]');
const LIGHT = blockOf(CSS, ':root[data-theme="light"]');

test('public/ holds the page, its two modules, the stylesheet, the tab icon and the one-time seed', () => {
  assert.deepEqual(
    fs.readdirSync(PUBLIC_DIR).sort(),
    ['app.js', 'favicon.svg', 'index.html', 'seed.json', 'storage.js', 'styles.css'],
  );
});

test('index.html paints the stored theme before the stylesheet can load', () => {
  assert.match(HTML, /<html lang="en" data-theme="light">/, 'the clerical light theme is the default');
  assert.match(HTML, /var theme = 'light';/, 'the first paint falls back to light');
  assert.match(HTML, /localStorage\.getItem\('appTracker\.theme'\)/);
  const scriptAt = HTML.indexOf('<script>');
  const linkAt = HTML.indexOf('<link rel="stylesheet" href="/styles.css">');
  assert.ok(scriptAt > 0, 'the inline theme script must exist');
  assert.ok(linkAt > 0, 'the stylesheet link must exist');
  assert.ok(scriptAt < linkAt, 'the theme script must run before the stylesheet is requested');
});

test('index.html carries the toggle button and the boards controls', () => {
  assert.match(HTML, /<button type="button" id="theme-toggle" class="button theme-toggle" aria-pressed="false">Dark mode<\/button>/);
  assert.match(HTML, /<section class="boards" id="boards-panel" aria-label="Boards" hidden>/);
  assert.match(HTML, /<ul id="boards-list" class="boards-list" role="list"><\/ul>/);
  assert.match(HTML, /<label for="board-filter" class="filter-label">Board<\/label>/);
  assert.match(HTML, /<select id="board-filter"><\/select>/);
});

test('index.html carries the export, import and wipe controls', () => {
  for (const id of ['export-json', 'export-csv', 'import-json', 'import-file', 'wipe-all']) {
    assert.ok(HTML.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.match(HTML, /<input type="file" id="import-file" accept="application\/json,\.json" hidden>/);
});

test('storage.js is pure data code: no DOM, no fetch, no HTML strings', () => {
  for (const token of ['innerHTML', 'fetch(', 'window.']) {
    assert.equal(STORE.includes(token), false, `storage.js must not contain "${token}"`);
  }
  assert.ok(STORE.includes('export function loadData(storage)'), 'storage takes its Storage-like object as a parameter');
});

test('styles.css defines both themes and nothing depends on the OS colour scheme', () => {
  assert.equal(CSS.includes('prefers-color-scheme'), false);
  for (const token of THEME_TOKENS) {
    assert.ok(DARK.includes(`${token}:`), `the dark theme must define ${token}`);
    assert.ok(LIGHT.includes(`${token}:`), `the light theme must define ${token}`);
  }
});

test('the two themes carry the documented palettes', () => {
  assert.match(DARK, /--bg: #05070d;/);
  assert.match(DARK, /--panel: #0a0f1c;/);
  assert.match(DARK, /--text: #dbe7f5;/);
  assert.match(DARK, /--accent: #00d4ff;/);
  assert.match(DARK, /--accent-hover: #38bdf8;/);
  assert.match(DARK, /--on-accent: #05070d;/);

  assert.match(LIGHT, /--bg: #f3f6f4;/);
  assert.match(LIGHT, /--panel: #ffffff;/);
  assert.match(LIGHT, /--text: #0f172a;/);
  assert.match(LIGHT, /--accent: #1d6f42;/);
  assert.match(LIGHT, /--accent-hover: #175c36;/);
  assert.match(LIGHT, /--on-accent: #ffffff;/);
  assert.match(LIGHT, /--border: #d0d7de;/);
  assert.match(LIGHT, /--focus-ring: #1f2937;/);
  assert.match(LIGHT, /--cell-bg: #ffffff;/);
});

test('the light theme keeps every ink and surface pair readable at 4.5:1 or better', () => {
  const PAIRS = [
    ['--text', '--panel'], ['--text', '--bg'], ['--muted', '--panel'], ['--muted', '--bg'],
    ['--on-accent', '--accent'], ['--on-accent', '--accent-hover'],
    ['--link', '--panel'], ['--danger', '--panel'], ['--board', '--board-bg'],
    ['--text', '--thead-bg'], ['--text', '--th-active-bg'], ['--text', '--cell-bg'],
    ['--muted', '--cell-hover-bg'],
    ['--text', '--new-alert-bg'],
    ['--stage-saved', '--stage-saved-bg'], ['--stage-applied', '--stage-applied-bg'],
    ['--stage-interviewing', '--stage-interviewing-bg'], ['--stage-offer', '--stage-offer-bg'],
    ['--stage-rejected', '--stage-rejected-bg'],
  ];
  for (const [ink, surface] of PAIRS) {
    const ratio = contrast(tokenOf(LIGHT, ink), tokenOf(LIGHT, surface));
    assert.ok(ratio >= 4.5, `${ink} on ${surface} is ${ratio.toFixed(2)}:1, which is under 4.5:1`);
  }
});

test('the board tints keep the ink readable and stay subtle in both themes', () => {
  for (const surface of TONE_BACKGROUNDS) {
    const light = contrast(tokenOf(LIGHT, '--text'), tokenOf(LIGHT, surface));
    assert.ok(light >= 4.5, `light --text on ${surface} is ${light.toFixed(2)}:1`);
    const dark = contrast(tokenOf(DARK, '--text'), tokenOf(DARK, surface));
    assert.ok(dark >= 4.5, `dark --text on ${surface} is ${dark.toFixed(2)}:1`);

    // Subtle: a tint is a tint, not a highlighter - the light sheet stays pale and
    // the dark one stays dark, so the row still reads as a row.
    assert.ok(luminance(tokenOf(LIGHT, surface)) > 0.7, `${surface} must stay a pale sheet in light mode`);
    assert.ok(luminance(tokenOf(DARK, surface)) < 0.08, `${surface} must stay a dark surface in dark mode`);
  }
  assert.equal(new Set(TONE_BACKGROUNDS.map((token) => tokenOf(LIGHT, token))).size, TONE_BACKGROUNDS.length,
    'every board tint is its own colour');
});

test('every var() used in styles.css is defined in both themes or in the shared block', () => {
  const shared = blockOf(CSS, ':root');
  const used = new Set([...CSS.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1]));
  assert.ok(used.size > 0);
  for (const token of used) {
    if (shared.includes(`${token}:`)) continue;
    assert.ok(DARK.includes(`${token}:`), `${token} is missing from the dark theme`);
    assert.ok(LIGHT.includes(`${token}:`), `${token} is missing from the light theme`);
  }
});

test('active controls use the glow, links use the link token and boards have their own badge', () => {
  assert.match(CSS, /:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\)[^}]*box-shadow: var\(--glow\)/);
  assert.match(CSS, /\.external-link \{\s*color: var\(--link\);/);
  assert.match(CSS, /\.badge-board \{ background: var\(--board-bg\); color: var\(--board\)/);
  assert.match(CSS, /\.board-item\[aria-current="true"\] \{[^}]*box-shadow: var\(--glow\)/);
});

test('every id app.js caches exists in index.html', () => {
  const ids = [...JS.matchAll(/document\.getElementById\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(HTML.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.ok(ids.includes('theme-toggle'));
  assert.ok(ids.includes('board-filter'));
  assert.ok(ids.includes('boards-list'));
});

test('app.js switches the theme through one key and keeps aria-pressed in step', () => {
  assert.match(JS, /const THEME_KEY = 'appTracker\.theme';/);
  assert.match(JS, /document\.documentElement\.setAttribute\('data-theme', next\)/);
  assert.match(JS, /window\.localStorage\.setItem\(THEME_KEY, next\)/);
  assert.match(JS, /document\.documentElement\.dataset\.theme === 'dark'/);
  assert.match(JS, /dom\.themeToggle\.setAttribute\('aria-pressed', state\.theme === 'dark' \? 'true' : 'false'\)/);
  assert.match(JS, /dom\.themeToggle\.addEventListener\('click', toggleTheme\)/);
  assert.match(JS, /theme: 'light',/, 'light is the state default');
  assert.equal(JS.includes('innerHTML'), false);
});

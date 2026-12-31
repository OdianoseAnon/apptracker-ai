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
  '--bg', '--panel', '--text', '--muted', '--border', '--hairline',
  '--accent', '--accent-hover', '--on-accent', '--danger',
  '--link', '--focus-ring', '--bg-image', '--board', '--board-bg',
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

test('index.html carries the icon theme toggle and the one Board filter', () => {
  assert.match(
    HTML,
    /<button type="button" id="theme-toggle" class="button icon-button menu-action theme-toggle" aria-pressed="false" aria-label="Dark mode" title="Dark mode">/,
    'the theme toggle is an icon button with its label in aria-label',
  );
  assert.match(HTML, /<label for="board-filter" class="filter-label">Board<\/label>/);
  assert.match(HTML, /<select id="board-filter"><\/select>/);

  // The separate boards strip is gone: a board is picked in the Board filter.
  assert.equal(HTML.includes('boards-panel'), false, 'no second list of boards sits above the sheet');
  assert.equal(HTML.includes('boards-list'), false, 'the boards strip markup is gone');
  assert.equal(HTML.includes('class="boards"'), false, 'there is no boards band any more');
  assert.equal(HTML.includes('folder-filter'), false, 'the Folder filter is gone from the toolbar');
});

test('index.html carries the import and export format pairs and the wipe control', () => {
  for (const id of ['import-format', 'import-run', 'export-format', 'export-run', 'import-file', 'wipe-all']) {
    assert.ok(HTML.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.match(
    HTML,
    /<select id="import-format" class="menu-select">\s*<option value="brave">Brave<\/option>\s*<option value="json">JSON<\/option>\s*<\/select>/,
    'the import group picks Brave bookmarks or a JSON backup',
  );
  assert.match(
    HTML,
    /<select id="export-format" class="menu-select" title="[^"]+">\s*<option value="json">JSON<\/option>\s*<option value="csv">CSV<\/option>\s*<option value="pdf">PDF Table<\/option>\s*<\/select>/,
    'the export group picks JSON, CSV or the PDF table, named in full so it is not overlooked',
  );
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
  assert.match(DARK, /--bg: #0b0e0d;/);
  assert.match(DARK, /--panel: #121615;/);
  assert.match(DARK, /--text: #dfe7e3;/);
  assert.match(DARK, /--hairline: #2b3230;/, 'the night shift has one weight of rule');
  assert.match(DARK, /--accent: #7ab7aa;/, 'the dark accent is the light teal lifted to 60% lightness');
  assert.match(DARK, /--accent-hover: #96c8bd;/);
  assert.match(DARK, /--on-accent: #06100e;/);

  assert.match(LIGHT, /--bg: #f4f6f4;/, 'the canvas is #f4f6f4');
  assert.match(LIGHT, /--panel: #ffffff;/);
  assert.match(LIGHT, /--text: #111111;/);
  assert.match(LIGHT, /--accent: #1f5e5b;/, 'the accent is #1f5e5b');
  assert.match(LIGHT, /--accent-hover: #164644;/);
  assert.match(LIGHT, /--on-accent: #ffffff;/);
  assert.match(LIGHT, /--danger: #b91c1c;/, 'the alert red is #b91c1c');
  assert.match(LIGHT, /--link: #1f5e5b;/, 'a link carries the accent');
  assert.match(LIGHT, /--hairline: #c8d1cc;/, 'the hairlines are #c8d1cc');
  assert.match(LIGHT, /--border: #111111;/, 'the light theme draws black keylines');
  assert.match(LIGHT, /--focus-ring: #111111;/);
  assert.match(LIGHT, /--cell-bg: #ffffff;/);
  assert.match(LIGHT, /--board: #1f5e5b;/, 'a board chip carries the accent');
});

test('the ledger rules use the hairline, the controls keep their keyline, the alert dot is red', () => {
  // The 1px rules that divide the bands, the panes and the sheet: hairlines.
  const HAIRLINES = [
    ['.menu-drawer', /border-top: 1px solid var\(--hairline\);/],
    ['.toolbar', /border-bottom: 1px solid var\(--hairline\);/],
    ['.filters', /border-top: 1px solid var\(--hairline\);/],
    ['.filters-more', /border-top: 1px solid var\(--hairline\);/],
    ['.banner', /border-bottom: 1px solid var\(--hairline\);/],
    ['.inspector-bar', /border-bottom: 1px solid var\(--hairline\);/],
    ['.detail-disclosure', /border-top: 1px solid var\(--hairline\);/],
    ['#jobs-table thead th', /border-bottom: 1px solid var\(--hairline\);\s*border-right: 1px solid var\(--hairline\);/],
    ['#jobs-table th', /border-bottom: 1px solid var\(--hairline\);\s*border-right: 1px solid var\(--hairline\);/],
    ['.splitter::before', /background: var\(--hairline\);/],
    ['.col-resizer::after', /background: var\(--hairline\);/],
  ];
  for (const [selector, pattern] of HAIRLINES) {
    assert.match(blockOf(CSS, selector), pattern, `${selector} must draw a hairline`);
  }

  // A control keeps its black keyline, so a button never dissolves into the plane.
  for (const selector of ['.menu-select', '.row-delete', '.badge']) {
    assert.match(blockOf(CSS, selector), /border: 1px solid var\(--border\);/, `${selector} must keep its keyline`);
  }
  assert.match(blockOf(CSS, '.app-header'), /border-bottom: 2px solid var\(--border\);/, 'the masthead keeps the heavy rule');

  // The dot that marks a new alert is the one red, never the accent.
  const dot = blockOf(CSS, '.new-alert-dot');
  assert.match(dot, /background: var\(--danger\);/);
  assert.equal(dot.includes('--accent'), false, 'the dot is not painted with the accent');
});

test('the light theme keeps every ink and surface pair readable at 4.5:1 or better', () => {
  const PAIRS = [
    ['--text', '--panel'], ['--text', '--bg'], ['--muted', '--panel'], ['--muted', '--bg'],
    ['--on-accent', '--accent'], ['--on-accent', '--accent-hover'],
    ['--link', '--panel'], ['--link', '--bg'], ['--danger', '--panel'], ['--danger', '--bg'],
    ['--danger', '--new-alert-bg'], ['--board', '--board-bg'],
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

test('state is drawn flat: no glow token, an accent keyline on the pressed control, an underline on the sorted header', () => {
  assert.equal(CSS.includes('--glow'), false, 'the glow token is gone from the sheet and both themes');

  // Every shadow left is a hard offset for a floating layer (blur 0). A blurred
  // shadow is a glow by another name, so none is allowed back in.
  const shadows = [...CSS.matchAll(/box-shadow:\s*([^;]+);/g)].map((match) => match[1].trim());
  for (const shadow of shadows) {
    const blur = shadow.split(/\s+/)[2] ?? '0';
    assert.match(blur, /^0(px)?$/, `box-shadow "${shadow}" must stay a flat offset, not a glow`);
  }

  // Focus keeps a 2px outline and adds nothing else.
  assert.match(CSS, /:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\)/);
  assert.equal(/:focus-visible \{[^}]*box-shadow/.test(CSS), false, 'the focus ring is a keyline, not a halo');

  // A pressed, expanded or active icon control takes the accent border and the tint.
  assert.match(
    CSS,
    /\.menu-toggle\[aria-expanded="true"\],\s*\.icon-button\[aria-expanded="true"\],\s*\.icon-button\[aria-pressed="true"\],\s*\.icon-button\.is-active \{\s*border-color: var\(--accent\);\s*background: var\(--board-bg\);\s*color: var\(--accent\);/,
    'the pressed control is marked by its keyline and tint',
  );

  // The sorted column is marked the same way: a deeper header tint and a 2px underline.
  assert.match(
    CSS,
    /#jobs-table thead th\[aria-sort="ascending"\],\s*#jobs-table thead th\[aria-sort="descending"\] \{\s*background: var\(--th-active-bg\);\s*border-bottom: 2px solid var\(--accent\);/,
    'the sorted header carries a flat accent underline',
  );
  // The current row in the sheet is a keyline too.
  assert.match(
    CSS,
    /\.job-row button\.row\[aria-current="true"\] \{[^}]*border-left-color: var\(--accent\);/,
    'the current row takes the accent bar',
  );
  assert.equal(/\.job-row button\.row\[aria-current="true"\] \{[^}]*box-shadow/.test(CSS), false,
    'the current row is not lifted or lit');

  assert.match(CSS, /\.external-link \{\s*color: var\(--link\);/);
  assert.match(CSS, /\.badge-board \{ background: var\(--board-bg\); color: var\(--board\)/);
});

test('every transition sits in the 120-160ms band and stops under prefers-reduced-motion', () => {
  const transitions = [...CSS.matchAll(/transition:\s*([^;]+);/g)].map((match) => match[1].trim());
  assert.ok(transitions.length > 0, 'the controls fade their state instead of snapping');
  for (const value of transitions) {
    assert.match(value, /\b12\dms\b|\b1[3-6]\dms\b/, `transition "${value}" must stay between 120ms and 160ms`);
  }

  // No transition moves anything: only colour, background and the keyline fade.
  for (const value of transitions) {
    assert.equal(/\b(all|width|height|transform|max-height|inset)\b/.test(value), false,
      `transition "${value}" must not animate geometry`);
  }

  assert.match(
    CSS,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{\s*transition-duration: 1ms !important;/,
    'the sheet honours a reader who asks for less motion',
  );
});

test('every id app.js caches exists in index.html', () => {
  const ids = [...JS.matchAll(/document\.getElementById\('([^']+)'\)/g)].map((match) => match[1]);
  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.ok(HTML.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.ok(ids.includes('theme-toggle'));
  assert.ok(ids.includes('board-filter'));
  assert.ok(ids.includes('search-toggle'));
  assert.ok(ids.includes('import-format'));
  assert.equal(ids.includes('boards-list'), false, 'the boards strip is gone from the DOM');
  assert.equal(ids.includes('folder-filter'), false, 'the Folder filter is gone from the DOM');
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

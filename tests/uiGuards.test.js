import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JS = fs.readFileSync(path.join(HERE, '..', 'public', 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(HERE, '..', 'public', 'styles.css'), 'utf8');

/**
 * Pull several top-level functions out of public/app.js together, so a helper
 * can reach the helper it calls, and return the real things.
 * @param {string[]} names
 * @returns {Record<string, Function>}
 */
function extractAll(names) {
  const sources = names.map((name) => {
    const start = JS.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `app.js must define ${name}`);
    const end = JS.indexOf('\n}', start);
    assert.ok(end > start, `${name} must end with a closing brace on its own line`);
    return JS.slice(start, end + 2);
  });
  return new Function(`${sources.join('\n\n')}\nreturn { ${names.join(', ')} };`)();
}

/**
 * Pull a top-level function out of public/app.js and return the real thing, so
 * the browser guard can be exercised without a DOM.
 * @param {string} name
 * @returns {Function}
 */
function extract(name) {
  return extractAll([name])[name];
}

test('boardOf returns a label only when the API actually sent one', () => {
  const boardOf = extract('boardOf');
  assert.equal(boardOf({ sourceBoard: 'LinkedIn' }), 'LinkedIn');
  assert.equal(boardOf({ sourceBoard: '' }), '');
  assert.equal(boardOf({}), '');
  assert.equal(boardOf({ sourceBoard: null }), '');
  assert.equal(boardOf({ sourceBoard: 0 }), '');
});

test('the Board badge and the Board detail row are drawn only for a job that has a board', () => {
  assert.ok(JS.includes('function boardOf(job)'));
  assert.ok(JS.includes('const board = boardOf(job);'));
  assert.ok(JS.includes("if (board !== '') line2.appendChild(boardBadge(board));"));
  assert.ok(
    JS.includes("if (board !== '') addRow(dl, 'Board', boardValue(job, shortBoardLabel(board) || board));"),
    'the Board row sits in the provenance block, behind the disclosure',
  );
  assert.ok(!JS.includes('boardBadge(job.sourceBoard)'), 'no badge straight from the raw field');
  assert.ok(!JS.includes("addTextRow(meta, 'Board', job.sourceBoard)"), 'no blank Board row');
  assert.equal(JS.includes("addRow(meta, 'Board'"), false, 'the Board row is no longer on the face of the pane');
});

test('boardPresetsOf tolerates a payload without presets', () => {
  const boardPresetsOf = extract('boardPresetsOf');
  assert.deepEqual(boardPresetsOf({ boardPresets: [{ key: 'linkedin', label: 'linkedin' }] }), [
    { key: 'linkedin', label: 'linkedin' },
  ]);
  assert.deepEqual(boardPresetsOf({}), []);
  assert.deepEqual(boardPresetsOf(null), []);
  assert.deepEqual(boardPresetsOf({ boardPresets: 'nope' }), []);
});

test('boardUrlOf only returns a real http or https link', () => {
  const boardUrlOf = extract('boardUrlOf');
  assert.equal(boardUrlOf({ sourceBoardUrl: 'https://boards.acme.example/jobs' }), 'https://boards.acme.example/jobs');
  assert.equal(boardUrlOf({ sourceBoardUrl: '  http://jobs.example/board  ' }), 'http://jobs.example/board');
  assert.equal(boardUrlOf({ sourceBoardUrl: 'javascript:alert(1)' }), '');
  assert.equal(boardUrlOf({ sourceBoardUrl: 'not a url' }), '');
  assert.equal(boardUrlOf({ sourceBoardUrl: 7 }), '');
  assert.equal(boardUrlOf({}), '');
  assert.equal(boardUrlOf(null), '');
});

test('boardChoiceFromJob rebuilds the dropdown value from the manual flag', () => {
  const boardChoiceFromJob = extract('boardChoiceFromJob');
  const presets = [
    { key: 'linkedin', label: 'linkedin' },
    { key: 'other', label: 'other' },
  ];
  assert.equal(boardChoiceFromJob({ sourceBoard: 'linkedin', sourceBoardManual: false }, presets), '',
    'an automatically attributed board is never shown as a manual choice');
  assert.equal(boardChoiceFromJob({ sourceBoard: 'LinkedIn', sourceBoardManual: true }, presets), 'linkedin');
  assert.equal(boardChoiceFromJob({ sourceBoard: 'Acme Jobs Board', sourceBoardManual: true }, presets), 'other');
  assert.equal(boardChoiceFromJob({ sourceBoard: '', sourceBoardManual: true }, presets), 'other',
    'a manual flag with no label falls back to the custom inputs');
  assert.equal(boardChoiceFromJob(null, presets), '');
});

test('boardPayload sends the board only when the board part of the draft changed', () => {
  const boardPayload = extract('boardPayload');
  const draft = { boardChoice: '', boardName: '', boardUrl: '' };
  const same = { boardChoice: '', boardName: '', boardUrl: '' };
  assert.deepEqual(boardPayload(draft, same), {}, 'a notes-only save sends no board field');

  assert.deepEqual(
    boardPayload({ ...draft, boardChoice: 'linkedin' }, same),
    { sourceBoard: 'linkedin' },
  );
  assert.deepEqual(
    boardPayload({ boardChoice: 'other', boardName: 'Acme Jobs Board', boardUrl: ' https://acme.example/jobs ' }, same),
    { sourceBoard: 'other', customBoardName: 'Acme Jobs Board', customBoardUrl: 'https://acme.example/jobs' },
  );
  assert.deepEqual(
    boardPayload({ ...draft, boardChoice: '' }, { boardChoice: 'linkedin', boardName: '', boardUrl: '' }),
    { sourceBoard: '' },
    'choosing No board on a manual job clears it',
  );
  assert.deepEqual(
    boardPayload({ boardChoice: 'linkedin', boardName: '', boardUrl: '' }, { boardChoice: 'linkedin', boardName: '', boardUrl: '' }),
    {},
    'a preset left as it was is not sent again',
  );
});

test('a successful read clears the error banner that read raised', () => {
  assert.ok(JS.includes('state.banner = { text, kind, source, action };'));
  for (const source of ['jobs', 'detail']) {
    assert.ok(JS.includes(`clearErrorBanner('${source}')`), `${source} success must clear its own error`);
  }
  for (const source of ['jobs', 'detail', 'storage']) {
    assert.ok(JS.includes(`reportError(error, '${source}')`), `${source} failure must tag the banner`);
  }
  assert.ok(JS.includes('function clearErrorBanner(source = null)'));
  assert.ok(JS.includes('if (state.banner === null || state.banner.kind !== \'error\') return;'),
    'an info banner (for example "Imported 3 new jobs") is never cleared by this helper');
});

test('index.html carries the view toggle, the new filters and the table shell', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  for (const id of [
    'view-cards', 'view-table', 'column-toggles', 'sponsorship-filter', 'optcpt-filter',
    'has-salary', 'contract-only', 'table-view', 'table-wrap', 'jobs-table',
    'jobs-table-head', 'jobs-table-body', 'table-empty',
    'layout', 'pane-splitter', 'detail-pane',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  for (const text of ['Cards', 'Table', '1-Yr Contract', 'Has salary']) {
    assert.ok(html.includes(text), `index.html must carry the label "${text}"`);
  }
  assert.match(html, /<button type="button" id="view-cards" class="button icon-button view-button" aria-pressed="true" aria-label="Cards" title="Cards view"><svg class="icon" aria-hidden="true" focusable="false"><use href="#i-cards"><\/use><\/svg><span class="sr-only">Cards<\/span><\/button>/);
  assert.match(html, /<button type="button" id="view-table" class="button icon-button view-button" aria-pressed="false" aria-label="Table" title="Table view"><svg class="icon" aria-hidden="true" focusable="false"><use href="#i-table"><\/use><\/svg><span class="sr-only">Table<\/span><\/button>/);
  assert.match(html, /<main class="layout" id="layout" data-view="cards">/);
  assert.match(
    html,
    /<div id="pane-splitter" class="splitter" role="separator" aria-orientation="vertical" aria-label="Resize list and details" aria-valuemin="20" aria-valuemax="80" aria-valuenow="34" tabindex="0"><\/div>/,
  );
});

test('the tab icon is a static SVG that paints the light theme accent', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  assert.ok(
    html.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg">'),
    'index.html must declare the icon so the browser never asks for a missing /favicon.ico',
  );

  const svg = fs.readFileSync(path.join(HERE, '..', 'public', 'favicon.svg'), 'utf8');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32" width="32" height="32">/,
    'the icon must carry its own namespace and a square viewBox');
  assert.match(svg, /fill="#1f5e5b"/, 'the tile uses the light theme --accent');
  assert.match(svg, /fill="#164644"/, 'the header band uses the light theme --accent-hover');
  for (const token of ['<script', 'onload', 'onclick', '<style', 'href="http', 'url(', '<image', '<foreignObject']) {
    assert.equal(svg.includes(token), false, `the icon must stay a static drawing, found "${token}"`);
  }
});

test('Table mode takes the full viewport and the splitter belongs to Cards mode', () => {
  assert.match(CSS, /\.layout\[data-view="table"\] \{\s*grid-template-columns: minmax\(0, 1fr\);\s*\}/);
  assert.match(CSS, /\.layout\[data-view="table"\] \.splitter \{\s*display: none;\s*\}/);
  assert.match(CSS, /\.layout\[data-view="table"\] \.detail-pane \{\s*position: fixed;/);
  assert.match(CSS, /\.layout\[data-view="table"\] \.detail-pane\.is-collapsed \{\s*display: none;\s*\}/);
  assert.match(CSS, /\.splitter \{[^}]*cursor: col-resize;/);
  assert.match(CSS, /#jobs-table \{\s*border-collapse: separate;\s*border-spacing: 0;\s*table-layout: fixed;/);
  assert.match(CSS, /\.col-resizer \{[^}]*cursor: col-resize;/);
  assert.match(CSS, /\.cell-title \{(?:[^}]*\n)*?[^}]*text-overflow: ellipsis;/);
});

test('app.js keeps Table rows whole: the sheet gets the row, details slide in on request', () => {
  assert.ok(JS.includes('function detailVisible()'));
  assert.ok(JS.includes("if (state.view === 'table') return state.inspectorOpen;"));
  assert.ok(JS.includes('dom.layout.dataset.view = state.view;'));
  assert.ok(JS.includes("if (next === 'table') state.inspectorOpen = false;"));
  assert.ok(JS.includes('function closeInspector()'));
  assert.ok(JS.includes('function inspectorBar()'));
  assert.ok(JS.includes("'aria-label': `Inspect ${job.title}`,"), 'each row carries an icon-only Inspect action that names its job');
  assert.ok(JS.includes("className: 'inspector-bar'"));
  assert.ok(!JS.includes('innerHTML'), 'the inspector is built with el(), never HTML strings');

  const titleCell = JS.slice(JS.indexOf('function titleCell(job)'), JS.indexOf('function jobLinkCell(job)'));
  assert.ok(titleCell.includes('cell-title-wrap'));
  assert.ok(titleCell.includes('cell-inspect'));
  assert.ok(titleCell.includes('selectJob(job.id, { focusHeading: true })'), 'Inspect opens the detail for that job');
  assert.ok(titleCell.includes('button.title = job.url !== null ? job.url : job.title;'), 'the clipped title keeps its tooltip');
});

test('the pane split and the column widths each persist under their own key', () => {
  assert.ok(JS.includes("const SPLIT_KEY = 'appTracker.splitRatio';"));
  assert.ok(JS.includes("const COL_WIDTHS_KEY = 'appTracker.colWidths';"));
  assert.ok(JS.includes("dom.layout.style.setProperty('--split-list'"));
  assert.ok(JS.includes("dom.layout.style.setProperty('--split-detail'"));
  assert.ok(JS.includes('dom.splitter.setAttribute(\'aria-valuenow\''));
  assert.equal(JS.includes('dom.table.style.width ='), false,
    'the sheet stretches to the pane instead of being pinned to a pixel width');
  assert.ok(JS.includes('dom.table.insertBefore(group, dom.tableHead);'));
  for (const name of [
    'columnWidthOf', 'applyColumnWidths', 'renderColumnGroup', 'columnResizer',
    'applySplitRatio', 'nudgeSplit', 'wireSplitter', 'readSplitRatio', 'saveSplitRatio',
    'readColWidths', 'saveColWidths', 'parseColWidths', 'parseSplitRatio', 'clampColumnWidth',
  ]) {
    assert.ok(JS.includes(`function ${name}(`), `app.js must define ${name}`);
  }
  for (const call of [
    'th.appendChild(columnResizer(column));',
    'state.colWidths = readColWidths();',
    'state.splitRatio = readSplitRatio();',
    'wireSplitter();',
    'applySplitRatio();',
  ]) {
    assert.ok(JS.includes(call), `app.js must run ${call}`);
  }
});

test('parseColWidths keeps only usable pixel widths and clamps them', () => {
  const { parseColWidths, clampColumnWidth } = extractAll(['parseColWidths', 'clampColumnWidth']);
  assert.deepEqual(parseColWidths(null), {});
  assert.deepEqual(parseColWidths(''), {});
  assert.deepEqual(parseColWidths('not json'), {});
  assert.deepEqual(parseColWidths('[]'), {});
  assert.deepEqual(parseColWidths('42'), {});
  assert.deepEqual(parseColWidths('{"title":"wide","board":null,"stage":true}'), {});
  assert.deepEqual(parseColWidths('{"title":320,"board":12,"salary":4000,"location":"x"}'), {
    title: 320,
    board: 64,
    salary: 900,
  });
  assert.equal(clampColumnWidth('nope'), 64);
  assert.equal(clampColumnWidth(300.4), 300);
  assert.equal(clampColumnWidth(Number.NaN), 64);
});

test('parseSplitRatio falls back to 0.34 and stays inside 0.2-0.8', () => {
  const parseSplitRatio = extract('parseSplitRatio');
  assert.equal(parseSplitRatio(null), 0.34);
  assert.equal(parseSplitRatio(''), 0.34);
  assert.equal(parseSplitRatio('   '), 0.34);
  assert.equal(parseSplitRatio('wide'), 0.34);
  assert.equal(parseSplitRatio('0.5'), 0.5);
  assert.equal(parseSplitRatio('0.01'), 0.2);
  assert.equal(parseSplitRatio('-1'), 0.2);
  assert.equal(parseSplitRatio('5'), 0.8);
  assert.equal(parseSplitRatio('0.42000000000000004'), 0.42, 'float noise never reaches localStorage');
  assert.equal(parseSplitRatio('0.563456'), 0.5635, 'drags keep four decimals of precision');
});

test('app.js builds the Job Board select, the custom board inputs and the table controls', () => {
  for (const id of ['f-boardChoice', 'f-minYears', 'f-isContract', 'f-responsibilities']) {
    assert.ok(JS.includes(id), `app.js must build ${id}`);
  }
  for (const call of [
    "inputField('boardName', 'Custom board name', 'text', 80, false)",
    "inputField('boardUrl', 'Custom board link', 'url', 2000, false)",
    "inputField('contractMonths', 'Contract length (months)', 'number', 0, false)",
    "selectField('optCpt', 'OPT/CPT', OPT_CPT_OPTIONS)",
    "selectField('sponsorship', 'Sponsorship', SPONSORSHIP_OPTIONS)",
    "inputField('sponsorEvidence', 'Sponsor evidence', 'text', 240, false)",
  ]) {
    assert.ok(JS.includes(call), `app.js must build ${call}`);
  }
  assert.ok(JS.includes("const VIEW_KEY = 'appTracker.view';"));
  assert.ok(JS.includes("const HIDDEN_COLUMNS_KEY = 'appTracker.hiddenColumns';"));
  assert.ok(JS.includes('state.meta.tableColumns'), 'the table headers come from the column list');
  assert.ok(JS.includes("if (columnId === 'title') return 'title_asc';"));
  assert.ok(JS.includes("if (columnId === 'salary') return state.filters.sort === 'salary_asc' ? 'salary_asc' : 'salary_desc';"));
  assert.ok(JS.includes("if (columnId === 'sponsors') return state.filters.sort === 'sponsorship_asc' ? 'sponsorship_asc' : 'sponsorship_desc';"));
  assert.ok(JS.includes('state.filters.sponsorship = dom.sponsorshipFilter.value;'));
  assert.ok(JS.includes('state.filters.optCpt = dom.optCptFilter.value;'));
  assert.ok(JS.includes('state.filters.hasSalary = dom.hasSalary.checked;'));
  assert.ok(JS.includes("state.filters.contractDuration = dom.contractOnly.checked ? '12' : '';"));
  assert.ok(JS.includes('applyCellPatch(job.id, { sourceBoard: value });'));
  assert.ok(JS.includes('applyCellPatch(job.id, { isContract: true, contractDurationMonths: 12 });'));
});

test('app.js keeps the jobs in browser storage and asks the server only for bookmarks', () => {
  for (const route of ['/api/jobs', '/api/boards', '/api/meta', '/api/imports?']) {
    assert.equal(JS.includes(route), false, `app.js must not call ${route} any more`);
  }
  assert.ok(JS.includes("from './storage.js'"));
  assert.ok(JS.includes("getJson('/api/imports/brave')"));
  assert.ok(JS.includes('saveData(window.localStorage, state.data)'), 'every write goes through persist()');
  assert.ok(JS.includes('downloadFile(`jobtracker-${todayLocalDate()}.csv`'), 'the CSV export is a browser download');
  assert.ok(JS.includes('clearData(window.localStorage)'), 'the wipe button clears browser storage');
});

test('index.html and app.js wire the manual alert dialog, the Source filter and the new-row highlight', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  for (const id of [
    'source-filter', 'alerts-dialog', 'alerts-text', 'alerts-file',
    'alerts-submit', 'alerts-gmail', 'alerts-cancel', 'alerts-reset-seen',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  for (const value of ['email_alert', 'brave_bookmarks', 'manual']) {
    assert.ok(html.includes(`<option value="${value}">`), `the Source filter must offer ${value}`);
  }
  assert.equal(html.includes('id="import-alerts"'), false,
    'the separate Import Alerts header button is gone; Pull Alerts is the one alert button');
  assert.match(html, /<input type="file" id="alerts-file" accept="\.eml,message\/rfc822,\.json,application\/json" multiple>/);
  assert.match(html, /<button type="button" id="alerts-reset-seen" class="button">Reset seen history<\/button>/);

  assert.ok(JS.includes("from './src/domain/alertParser.js'"), 'the browser shares the alert parser');
  assert.ok(JS.includes("from './src/domain/emailMessage.js'"), 'the browser shares the .eml reader');
  for (const call of [
    'parseAlertText(message.text, { from: message.from, subject: message.subject, date: message.date })',
    'parseEmailMessage(raw)',
    'mergeAlerts(state.data, { items })',
    'markAlertReviewed(state.data, id)',
    "dom.sourceFilter.addEventListener('change'",
    'state.filters.source = dom.sourceFilter.value;',
    "getJson('/api/imports/gmail')",
    'openAlertsDialog',
    'closeAlertsDialog',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.ok(JS.includes('if (isNewAlert(job)) row.classList.add(\'is-new-alert\');'));
  assert.ok(JS.includes('if (isNewAlert(job)) item.classList.add(\'is-new-alert\');'));
  assert.ok(JS.includes("text: 'New alert'"), 'a fresh alert row carries a badge');
  assert.ok(JS.includes('SOURCE_LABELS[job.source] ?? job.source'), 'the detail pane shows the Source label');
  assert.ok(CSS.includes('.job-row.is-new-alert button.row'));
  assert.ok(CSS.includes('#jobs-table tbody tr.is-new-alert td'));
  assert.ok(CSS.includes('.badge-new-alert'));
  assert.ok(CSS.includes('.new-alert-dot'), 'the sheet marks a new alert with a dot instead of a word');
  assert.ok(CSS.includes('.alerts-dialog'));
});

test('index.html and app.js wire the Posted/Deadline columns, filters and the one-click Pull Alerts button', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  for (const id of ['pull-gmail', 'posted-within', 'deadline-filter']) {
    assert.ok(html.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.match(
    html,
    /<button type="button" id="pull-gmail" class="button icon-button menu-action" aria-label="Pull Alerts" title="Pull Alerts">/,
    'Pull Alerts is an icon button in the drawer, its words carried by aria-label and title',
  );
  for (const label of ['24h (≤1d)', '3 days', '7 days', '14 days', '30 days', 'Upcoming only', 'Due in ≤7d', 'Has deadline']) {
    assert.ok(html.includes(label), `the date filters must offer "${label}"`);
  }

  assert.ok(JS.includes("import { daysSince, daysUntil } from './src/domain/dates.js';"));
  for (const call of [
    "dom.pullAlertsButton.addEventListener('click', pullAlerts);",
    'state.filters.postedWithin = dom.postedWithin.value;',
    'state.filters.deadline = dom.deadlineFilter.value;',
    "if (columnId === 'posted') return 'posted_desc';",
    "if (columnId === 'deadline') return 'deadline_asc';",
    "if (columnId === 'posted') return postedCell(job);",
    "if (columnId === 'deadline') return deadlineCell(job);",
    "inputField('postedOn', 'Posted on', 'date', 0, false)",
    "inputField('applicationDeadline', 'Application deadline', 'date', 0, false)",
    "error.code === 'GMAIL_NOT_CONFIGURED'",
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  for (const name of ['postedText', 'deadlineInfo', 'postedCell', 'deadlineCell', 'dateCellInput']) {
    assert.ok(JS.includes(`function ${name}(`), `app.js must define ${name}`);
  }
  assert.ok(JS.includes("age === 0 ? 'Today'"), 'a same-day posted date reads Today');
  assert.ok(CSS.includes('.badge-deadline-expired'));
  assert.ok(CSS.includes('.badge-deadline-today'));
  assert.ok(CSS.includes('.badge-deadline-soon'));
  assert.ok(CSS.includes('.cell-date-wrap'));
});

test('app.js and storage.js pull the Apps Script feed, keep the seen ledger and degrade Gmail quietly', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  const store = fs.readFileSync(path.join(HERE, '..', 'public', 'storage.js'), 'utf8');
  assert.ok(html.includes('apptracker-alerts.json'), 'the dialog hint names the feed file');

  for (const call of [
    "getJson('/api/imports/alerts-file')",
    'importAlertFeedJson(state.data, feedText)',
    'pullAlertsFeed({ quiet: true })',
    'alertImportMessage(run)',
    'resetSeenAlerts(state.data)',
    "dom.alertsResetSeen.addEventListener('click', resetSeenHistory)",
    "error.code === 'GMAIL_AUTH_FAILED'",
    "error.code === 'ALERTS_FILE_NOT_CONFIGURED'",
    "from './storage.js'",
    'function alertFeedMessages(',
    'function gmailDegradedMessage(',
    'fresh.seenAlerts = keptSeen',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.equal(JS.includes('Imported ${run.inserted} new jobs from ${run.found} alert links'), false,
    'the long alert banner text is replaced by the per-title message');
  assert.equal(/GMAIL_APP_PASSWORD|GMAIL_USER/.test(JS), false, 'no password prompts or credential names in app.js');

  for (const name of ['importAlertFeedJson', 'resetSeenAlerts', 'alertImportMessage', 'alertFingerprint']) {
    assert.ok(store.includes(`export function ${name}(`), `storage.js must export ${name}`);
  }
  assert.ok(store.includes("from '../src/domain/alertParser.js'"), 'the feed importer shares the alert parser');
});

test('Pull Alerts is the one alerts button: it pulls by itself and keeps the manual dialog behind a banner link', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  // Every button in the masthead (drawer included) whose words or whose label
  // mention an alert, by id. The manual dialog below the masthead is not counted.
  const masthead = html.slice(0, html.indexOf('</header>'));
  const alertButtons = [...masthead.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter(([, attrs, inner]) => /alert/i.test(attrs) || /alert/i.test(inner))
    .map(([, attrs]) => (attrs.match(/id="([^"]+)"/) ?? [null, '(no id)'])[1]);
  assert.deepEqual(
    alertButtons,
    ['pull-gmail'],
    'the masthead keeps exactly one alerts button, and it is Pull Alerts',
  );

  const match = JS.match(/async function pullAlerts\(\) \{[\s\S]*?\n\}/);
  assert.ok(match !== null, 'app.js must define pullAlerts');
  const body = match[0];
  assert.ok(body.includes('const feed = await pullAlertsFeed({ quiet: false });'), 'Pull Alerts fetches the feed first');
  assert.ok(body.indexOf('pullAlertsFeed') < body.indexOf('await pullGmailAlerts();'), 'Gmail is tried only after the feed');
  assert.ok(body.includes("if (feed !== null || state.feedStatus !== 'not-configured') return;"),
    'Gmail is only reached when no feed is configured');
  assert.equal(body.includes('openAlertsDialog'), false, 'Pull Alerts never opens the dialog');
  assert.equal(body.includes('window.confirm') || body.includes('window.prompt'), false,
    'Pull Alerts never asks for input');
  assert.equal(/getElementById\('import-alerts'\)|importAlertsButton/.test(JS), false,
    'no header Import Alerts button or listener is left behind');

  for (const call of [
    'function manualAlertAction()',
    "return { label: 'Import alerts manually…', onClick: openAlertsDialog };",
    "showBanner(error.message, 'info', 'alerts', manualAlertAction())",
    "showBanner(gmailDegradedMessage(outcome), 'info', 'alerts', manualAlertAction())",
    "el('button', { className: 'banner-action', text: action.label, attrs: { type: 'button' } })",
    "state.feedStatus = 'not-configured';",
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.ok(CSS.includes('.banner-action'), 'the banner link is styled like a quiet link');
  assert.ok(html.includes('apptracker-alerts.json'), 'the dialog still explains the manual paste / .eml / .json options');
});

test('the secondary actions live in an icon-only drawer, not in the header row', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  assert.match(
    html,
    /<button type="button" id="menu-toggle" class="button icon-button menu-toggle" aria-expanded="false" aria-controls="menu-drawer" aria-label="Menu" title="Menu">/,
    'the drawer toggle is an icon whose name is in aria-label',
  );
  assert.match(html, /<div id="menu-drawer" class="menu-drawer" role="group" aria-label="Menu" hidden>/);

  const drawerStart = html.indexOf('<div id="menu-drawer"');
  const drawer = html.slice(drawerStart, html.indexOf('</header>'));
  for (const id of [
    'import-format', 'import-run', 'import-file', 'export-format', 'export-run',
    'pull-gmail', 'archive-toggle', 'theme-toggle', 'wipe-all',
  ]) {
    assert.ok(drawer.includes(`id="${id}"`), `the drawer must hold ${id}`);
  }
  // One format choice per action: the two pairs replace the four export buttons.
  assert.match(
    drawer,
    /<select id="import-format" class="menu-select">\s*<option value="brave">Brave<\/option>\s*<option value="json">JSON<\/option>\s*<\/select>/,
  );
  assert.match(
    drawer,
    /<select id="export-format" class="menu-select" title="[^"]+">\s*<option value="json">JSON<\/option>\s*<option value="csv">CSV<\/option>\s*<option value="pdf">PDF Table<\/option>\s*<\/select>/,
    'the export group lists the PDF table by its full name beside JSON and CSV',
  );
  for (const gone of ['export-json', 'export-csv', 'export-pdf', 'import-brave', 'import-json']) {
    assert.equal(html.includes(`id="${gone}"`), false, `the old ${gone} button is gone`);
  }

  const headerRow = html.slice(html.indexOf('<header class="app-header">'), drawerStart);
  for (const id of ['menu-toggle', 'last-import']) {
    assert.ok(headerRow.includes(`id="${id}"`), `the header row keeps only ${id}`);
  }
  assert.equal(headerRow.includes('id="wipe-all"'), false, 'Delete all data sits behind the menu');
  assert.equal(headerRow.includes('id="add-job"'), false, 'Add job moved to the toolbar');

  // Every control in the masthead is an icon with its words in aria-label: no
  // button in the header row or the drawer is a word.
  const controls = [...(headerRow + drawer).matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(controls.length >= 7, 'the masthead carries the toggle and the drawer actions');
  for (const [, attrs, inner] of controls) {
    assert.match(attrs, /class="[^"]*\bicon-button\b[^"]*"/, `a masthead control is an icon button: ${attrs.trim()}`);
    assert.match(attrs, /aria-label="[^"]+"/, `a masthead control names itself: ${attrs.trim()}`);
    assert.match(attrs, /title="[^"]+"/, `a masthead control carries a tooltip: ${attrs.trim()}`);
    assert.ok(inner.startsWith('<svg class="icon"'), `a masthead control draws a glyph, not a word: ${inner.slice(0, 40)}`);
  }

  for (const call of [
    'function renderMenu(',
    'function toggleMenu(',
    'function closeMenu(',
    "dom.menuToggle.addEventListener('click', toggleMenu);",
    'dom.menuDrawer.hidden = !state.menuOpen;',
    "dom.menuToggle.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');",
    'function runChosenImport(',
    'function runChosenExport(',
    "dom.importRun.addEventListener('click', runChosenImport);",
    "dom.exportRun.addEventListener('click', runChosenExport);",
    "if (dom.importFormat.value === 'json') {",
    'const format = dom.exportFormat.value;',
    "if (format === 'csv') exportCsv();",
    "else if (format === 'pdf') exportPdf();",
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.ok(CSS.includes('.menu-drawer {'), 'the drawer has its own layout');
  assert.ok(CSS.includes('.menu-toggle[aria-expanded="true"]'), 'the open drawer button is marked');
  assert.ok(CSS.includes('.menu-group {'), 'the drawer groups each action with its format choice');
  assert.ok(CSS.includes('.menu-select {'), 'the format select in the drawer has its own rule');
});

test('the search field is an icon-away box that opens on request, keeps its query and closes on Escape', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  assert.match(
    html,
    /<button type="button" id="search-toggle" class="button icon-button search-toggle" aria-expanded="false" aria-controls="search" aria-label="Search jobs" title="Search jobs">/,
  );
  assert.match(html, /<div id="search-box" class="search-box" hidden>/);
  assert.match(
    html,
    /<input type="search" id="search" class="search" placeholder="Search jobs…" aria-label="Search jobs" autocomplete="off">/,
  );
  const row = html.slice(html.indexOf('<div class="toolbar-row">'), html.indexOf('<div class="filters"'));
  assert.ok(row.includes('id="search-toggle"'), 'the search icon sits in the toolbar row');
  assert.ok(row.includes('id="search-box"'), 'the box it reveals sits beside it, not in the filter bar');

  for (const call of [
    'function renderSearch()',
    'function toggleSearch()',
    'function clearSearch()',
    "const open = state.searchOpen === true || state.filters.q.trim() !== '';",
    'dom.searchBox.hidden = !open;',
    "dom.searchToggle.setAttribute('aria-expanded', open ? 'true' : 'false');",
    "dom.searchToggle.classList.toggle('is-active', open);",
    'state.searchOpen = open;',
    'if (open) dom.search.focus();',
    "dom.searchToggle.addEventListener('click', toggleSearch);",
    'state.filters.q = dom.search.value;',
    "if (event.key !== 'Escape') return;",
    'state.searchOpen = false;',
    'searchOpen: false,',
    'renderSearch();',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  // A search with words in it is never collapsed out of sight.
  assert.ok(JS.includes("const open = state.searchOpen === true || state.filters.q.trim() !== '';"),
    'a live query forces the box open');
  assert.ok(CSS.includes('.search-box {'), 'the revealed box has its own rule');
  assert.ok(CSS.includes('.toolbar-row .search-box'), 'the box takes its place in the toolbar row when it opens');
});

test('the inspector opens on its core rows: the academic and provenance details start closed', () => {
  for (const call of [
    "const DISCLOSURE_KEYS = Object.freeze(['academic', 'provenance']);",
    'function disclosure(key, label, block)',
    'function provenanceBlock(job)',
    'function academicBlock(job)',
    'const open = state.disclosures[key] === true;',
    "className: 'button disclosure-toggle',",
    "'aria-expanded': open ? 'true' : 'false',",
    "'aria-controls': `disclosure-${key}`,",
    'block.id = `disclosure-${key}`;',
    'block.hidden = !open;',
    'const next = state.disclosures[key] !== true;',
    'if (state.disclosureJob !== job.id) {',
    'state.disclosures = Object.fromEntries(DISCLOSURE_KEYS.map((key) => [key, false]));',
    "pane.appendChild(disclosure('academic', 'Academic details', academicBlock(job)));",
    "pane.appendChild(disclosure('provenance', 'Provenance', provenanceBlock(job)));",
    'disclosures: {},',
    'disclosureJob: null,',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  // Both blocks start closed: the map is built false for every key, and a different
  // record starts over.
  assert.equal(/\[key, true\]/.test(JS), false, 'no disclosure starts open');
  // The provenance block is the one that carries the source, the board and the history.
  for (const row of ["addTextRow(dl, 'Source', SOURCE_LABELS[job.source] ?? job.source);",
    "addTextRow(dl, 'History', historyLine(state.detail.events));"]) {
    assert.ok(JS.includes(row), `the provenance block must hold ${row}`);
  }
  // The academic rows - state, city and the rest - stay nested in the academic block.
  assert.ok(JS.includes('for (const column of ACADEMIC_COLUMNS) {'), 'the academic rows are drawn per column');
  assert.ok(JS.includes('pane.appendChild(fields);') && JS.indexOf('pane.appendChild(fields);') < JS.indexOf('disclosure(\'academic\''),
    'the core rows come first and the disclosures sit below them');

  assert.ok(CSS.includes('.detail-disclosure {'), 'the disclosure wrapper has its own rule');
  assert.ok(CSS.includes('.disclosure-toggle {'), 'the disclosure button has its own rule');
  assert.ok(CSS.includes('.disclosure-toggle[aria-expanded="true"]'), 'an open disclosure is marked');
  assert.ok(CSS.includes('.disclosure-mark {'), 'the open/closed mark is styled');
});

test('a Rejected job is archived out of the active list and comes back through the Archive view', () => {
  for (const call of [
    'function setArchiveView(open)',
    'function archiveFilter()',
    "return state.archiveView ? 'only' : '';",
    'state.jobs = listJobs(state.data, { ...state.filters, columnFilters: state.columnFilters, archive: archiveFilter() });',
    'state.boards = listBoards(state.data, { archive: archiveFilter() });',
    "dom.archiveToggle.addEventListener('click', () => setArchiveView(!state.archiveView));",
    "dom.archiveExit.addEventListener('click', () => setArchiveView(false));",
    'function stageFilterOptions()',
    "if (value === 'rejected') announceArchived(updated);",
    "if (patch.stage === 'rejected') announceArchived(updated);",
    'function announceArchived(job)',
    'function restoreJob(job)',
    'restoreArchivedJob(state.data, job.id);',
    "text: 'Restore',",
    'if (isArchived(job)) addTextRow(meta, \'Archive\',',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  for (const id of ['archive-toggle', 'archive-badge', 'archive-exit']) {
    assert.ok(html.includes(`id="${id}"`), `index.html must define id="${id}"`);
  }
  assert.ok(JS.includes('dom.layout.dataset.archive = state.archiveView ?'), 'the layout knows it is showing the archive');
  assert.ok(CSS.includes('.archive-badge'), 'the Archive marker is styled');
  assert.ok(CSS.includes('.layout[data-archive="true"] .list-pane'), 'the Archive view is marked on the list');
  assert.ok(JS.includes('Nothing archived'), 'the empty Archive explains itself');
});

test('the Salary filter offers $10k buckets to $200k and the Location filter is a state dropdown', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /<select id="salary-range"><\/select>/);
  assert.match(html, /<select id="location-filter"><\/select>/);
  assert.match(html, /<select id="city-filter" class="city-filter"><\/select>/);
  assert.equal(html.includes('<datalist'), false, 'no free-text datalist is left in the page');
  assert.equal(html.includes('type="text" id="location-filter"'), false, 'the free-text location input is gone');
  assert.equal(JS.includes('$200K+'), false, 'no $200K+ choice is drawn by the page');
  assert.equal(JS.includes('textCellInput'), false, 'the free-text table cell input is gone');
  for (const call of [
    'function locationField()',
    'grid.appendChild(locationField());',
    'grid.appendChild(salaryField());',
    'for (const option of US_LOCATION_FILTER_OPTIONS) {',
    'for (const option of state.meta.salaryOptions) {',
    'function salaryCell(job)',
    'function locationCell(job)',
    "if (columnId === 'salary') return salaryCell(job);",
    "if (columnId === 'location') return locationCell(job);",
    'function boardGroups()',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.match(CSS, /\.filters \{[^}]*flex-wrap: wrap;/, 'the filter bar wraps instead of clipping');
  assert.equal(/\.filters \{[^}]*overflow-x: auto/.test(CSS), false, 'the filter bar never scrolls sideways');
});

test('every card and every table row carries its own Delete button and its board tint', () => {
  for (const call of [
    'function rowDeleteButton(job, className)',
    "item.appendChild(rowDeleteButton(job, 'row-delete'));",
    "wrapper.appendChild(rowDeleteButton(job, 'cell-delete'));",
    'function deleteJobConfirmed(job)',
    'function removeJobById(id)',
    'function toneOf(job)',
    'function boardToneOf(board)',
    'item.dataset.tone = toneOf(job);',
    'row.dataset.tone = toneOf(job);',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  for (const tone of [
    'bookmark', 'alert', 'board', 'linkedin', 'jobright', 'realanalystjobs',
    'handshake', 'ziprecruiter', 'migratemate', 'predoc', 'university',
  ]) {
    assert.ok(CSS.includes(`.job-row[data-tone="${tone}"] button.row`), `cards need the ${tone} tint`);
    assert.ok(CSS.includes(`#jobs-table tbody tr[data-tone="${tone}"] td`), `table rows need the ${tone} tint`);
  }
  assert.ok(CSS.includes('.row-delete'), 'the card ✕ is styled');
  assert.ok(CSS.includes('.cell-delete'), 'the table ✕ is styled');
  assert.ok(CSS.indexOf('.job-row[data-tone="linkedin"] button.row')
    < CSS.indexOf('.job-row button.row[aria-current="true"]'), 'a selected card still shows as selected');

  const newAlertCard = /\.job-row\.is-new-alert button\.row \{([^}]*)\}/.exec(CSS);
  assert.ok(newAlertCard !== null, 'the new-alert card rule exists');
  assert.equal(newAlertCard[1].includes('background'), false,
    'a board tint is never painted over by the new-alert cue - the accent edge and the badge say it is new');
  assert.ok(JS.includes("className: 'new-alert-dot',"), 'the table marks a new alert with a dot beside its title');
  assert.ok(JS.includes("attrs: { role: 'img', 'aria-label': 'New alert', title: 'Pulled from a job-alert email and not opened yet' },"),
    'the dot still says \"New alert\" to a screen reader');
  assert.ok(CSS.includes('#jobs-table tbody tr.is-new-alert td:first-child'), 'the table row keeps its accent edge');
});

test('the tone helpers read the board first and the source second', () => {
  const { toneOf, boardToneOf } = extractAll(['toneOf', 'boardToneOf', 'boardOf']);
  assert.equal(toneOf({ source: 'brave_bookmarks', sourceBoard: '' }), 'bookmark');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: '' }), 'alert');
  assert.equal(toneOf({ source: 'manual', sourceBoard: '' }), 'plain');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: 'LinkedIn' }), 'linkedin', 'a board outranks the source');
  assert.equal(toneOf({ source: 'brave_bookmarks', sourceBoard: 'jobright.ai' }), 'jobright');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: 'realanalystjobs' }), 'realanalystjobs');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: 'Handshake' }), 'handshake');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: 'ZipRecruiter' }), 'ziprecruiter');
  assert.equal(toneOf({ source: 'email_alert', sourceBoard: 'migratemate' }), 'migratemate');
  assert.equal(toneOf({ source: 'manual', sourceBoard: 'Arizona State University' }), 'university');
  assert.equal(toneOf({ source: 'manual', sourceBoard: 'Predoc Lab' }), 'predoc');
  assert.equal(toneOf({ source: 'manual', sourceBoard: 'Contoso Careers' }), 'board', 'any other board shares one tint');
  assert.equal(toneOf(null), 'plain');
  assert.equal(boardToneOf(''), 'plain');
});

test('index.html and app.js purge the [image: …] rows an older parser stored', () => {
  const store = fs.readFileSync(path.join(HERE, '..', 'public', 'storage.js'), 'utf8');
  assert.ok(JS.includes('function purgeBrokenRows()'));
  assert.ok(JS.includes('purgePlaceholderJobs(state.data)'));
  assert.ok(JS.includes('const purged = purgeBrokenRows();'), 'the load pass runs before the first render');
  const calls = (JS.match(/purgeBrokenRows\(\);/g) ?? []).length;
  assert.ok(calls >= 5, `every merge path purges (found ${calls} calls)`);
  assert.ok(JS.includes('broken "[image: …]" row'), 'the cleanup tells the user what it did');
  assert.ok(store.includes('export function purgePlaceholderJobs(data)'));
  assert.ok(store.includes("isPlaceholderTitle, parseAlertText"), 'the guard is the parser\'s own');
});

test('a pull reads the posting pages of the rows it just inserted and the merge stands when a page fails', () => {
  const store = fs.readFileSync(path.join(HERE, '..', 'public', 'storage.js'), 'utf8');
  const ingest = fs.readFileSync(path.join(HERE, '..', 'src', 'import', 'jobPageIngest.js'), 'utf8');

  for (const call of [
    'async function postJson(path, body)',
    'function newUrlsSince(before)',
    'function pageFillNote(filled)',
    'async function readPostingPages(urls)',
    'async function fillInFromPostingPages(urls)',
    "const answer = await postJson('/api/imports/job-pages', { urls: batch });",
    'const updated = applyJobPageFacts(state.data, results).updated;',
    'const before = new Set(state.data.jobs.map((job) => job.url));',
    'await finishAlertImport(items);',
    'const filled = await fillInFromPostingPages(newUrlsSince(before));',
    'const note = pageFillNote(await fillInFromPostingPages(newUrlsSince(before)));',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }

  assert.equal(JS.includes('/api/imports?'), false, 'the only POST body goes to /api/imports/job-pages');
  assert.equal(/postJson\('(?!\/api\/imports\/job-pages')/.test(JS), false, 'no other route is posted to');
  assert.ok(store.includes('export function applyJobPageFacts(data, results, now = nowIso())'),
    'storage.js owns the fill-in rules');

  const pageFillNote = extract('pageFillNote');
  assert.equal(pageFillNote(0), '');
  assert.equal(pageFillNote(1), 'Filled in 1 row from the posting pages.');
  assert.equal(pageFillNote(4), 'Filled in 4 rows from the posting pages.');
  assert.equal(pageFillNote(Number.NaN), '');

  const serverBatch = Number(ingest.match(/export const MAX_BATCH_URLS = (\d+);/)[1]);
  const browserBatch = Number(JS.match(/const JOB_PAGE_BATCH = (\d+);/)[1]);
  assert.equal(browserBatch, serverBatch, 'the browser asks for no more links than the route accepts');
  assert.equal(browserBatch > 0, true);

  const batchLoop = JS.match(/async function readPostingPages\(urls\) \{[\s\S]*?\n\}/);
  assert.ok(batchLoop !== null, 'app.js must define readPostingPages');
  assert.ok(batchLoop[0].includes('start += JOB_PAGE_BATCH'), 'the links go out in batches, never in one long list');
  assert.ok(batchLoop[0].includes('} catch {'), 'a failed batch leaves the merge that already happened alone');

  const fillIn = JS.match(/async function fillInFromPostingPages\(urls\) \{[\s\S]*?\n\}/);
  assert.ok(fillIn !== null, 'app.js must define fillInFromPostingPages');
  assert.ok(fillIn[0].indexOf('persist()') > fillIn[0].indexOf('applyJobPageFacts'),
    'nothing is saved until some row was filled in');
});

test('a row or the whole view can be re-parsed and the report says why a field stayed blank', () => {
  const html = fs.readFileSync(path.join(HERE, '..', 'public', 'index.html'), 'utf8');
  const ingest = fs.readFileSync(path.join(HERE, '..', 'src', 'import', 'jobPageIngest.js'), 'utf8');
  const routes = fs.readFileSync(path.join(HERE, '..', 'src', 'http', 'routes', 'imports.js'), 'utf8');

  assert.match(
    html,
    /<button type="button" id="reparse-view" class="button icon-button reparse-view" aria-label="Re-parse the roles on screen" title="Re-parse the roles on screen"><svg class="icon" aria-hidden="true" focusable="false"><use href="#i-reparse"><\/use><\/svg><\/button>/,
    'the toolbar carries an icon-only Re-parse button',
  );
  assert.ok(html.includes('<symbol id="i-reparse"'), 'the glyph is defined with the other icons');
  const row = html.slice(html.indexOf('<div class="toolbar-row">'), html.indexOf('<div class="filters"'));
  assert.ok(row.includes('id="reparse-view"'), 'the Re-parse button sits in the toolbar row');

  for (const call of [
    'const MAX_REPARSE_URLS = 48;',
    "dom.reparseView = document.getElementById('reparse-view');",
    "dom.reparseView.addEventListener('click', reparseView);",
    'function renderReparse()',
    'function onScreenUrls()',
    'async function reparsePostingPages(urls)',
    'function reparseNote(report)',
    'async function reparseView()',
    'async function reparseJob(job)',
    "const results = await readPostingPages(list);",
    'const outcome = applyJobPageFacts(state.data, results);',
    "className: 'button reparse-button',",
    "text: state.busy.reparse ? 'Re-parsing…' : 'Re-parse',",
    "reparseButton.addEventListener('click', () => reparseJob(job));",
    'reparse: false },',
    "dom.reparseView.classList.toggle('is-busy', state.busy.reparse);",
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.ok(CSS.includes('.icon-button.is-busy {'), 'the busy state is styled flat, like the other icon states');
  assert.equal(JS.includes('const before = new Set(state.data.jobs.map((job) => job.url)); await reparse'), false,
    'the pull flow is unchanged');
  // The cache is what makes a second pass cheap: the route asks for it and the
  // fetcher serves it before it touches the network.
  assert.ok(routes.includes('ingestJobPages(urls, { adapter, preferCache: true })'),
    'the route prefers the cached Markdown');
  assert.ok(ingest.includes('const preferCache = settings.preferCache === true;'),
    'the fetcher reads the cache only when it is asked to');
  assert.ok(ingest.includes('const cached = cachedMarkdownOf(url);'),
    'a re-parse of a cached link is a read, not a download');
  assert.equal(ingest.includes('preferCache = true'), false, 'the default stays a real fetch');

  const labelsAt = JS.indexOf('const PARSE_STATUS_LABELS');
  const labelsEnd = JS.indexOf('});', labelsAt) + 3;
  const noteAt = JS.indexOf('function reparseNote(report)');
  const noteEnd = JS.indexOf('\n}', noteAt) + 2;
  const reparseNote = new Function(
    `${JS.slice(labelsAt, labelsEnd)}\n${JS.slice(noteAt, noteEnd)}\nreturn reparseNote;`,
  )();
  assert.equal(reparseNote({ matched: 0, filled: 0, statuses: {} }), 'No posting page was re-read.');
  assert.equal(
    reparseNote({ matched: 1, filled: 1, statuses: { ok: 1 } }),
    'Re-parsed 1 role · filled in 1 · Text read 1.',
  );
  assert.equal(
    reparseNote({ matched: 2, filled: 0, statuses: { unmatched: 1, 'js-shell': 1 } }),
    'Re-parsed 2 roles · nothing new to fill in · No field matched 1, JavaScript-only page 1.',
  );
  assert.ok(JS.includes("'js-shell': 'JavaScript-only page',"), 'a JavaScript shell says so in the inspector');
});

test('each table header opens a condition menu that writes to the view state and reloads the list', () => {
  const store = fs.readFileSync(path.join(HERE, '..', 'public', 'storage.js'), 'utf8');

  assert.ok(JS.includes("from './src/domain/columnFilters.js'"), 'the page shares the column rules');
  assert.ok(store.includes("from '../src/domain/columnFilters.js'"), 'the data layer shares the column rules');
  assert.equal(JS.includes('function contractText('), false,
    'the contract wording has one definition, in the shared module');
  for (const op of ['contains', 'startsWith', 'atLeast', 'atMost', 'before', 'after', 'isNotEmpty']) {
    assert.equal(JS.includes(`'${op}'`), false, `the page never hard-codes the ${op} rule`);
  }

  assert.ok(JS.includes("const COLUMN_FILTERS_KEY = 'appTracker.columnFilters';"));
  assert.ok(JS.includes("window.localStorage.setItem(COLUMN_FILTERS_KEY, JSON.stringify(state.columnFilters))"),
    'the conditions persist under their own key');
  assert.ok(JS.includes('state.columnFilters = readColumnFilters();'), 'the conditions come back on load');
  assert.ok(JS.includes('columnFilters: state.columnFilters,'), 'listJobs receives the conditions');
  assert.ok(JS.includes('function columnFiltersActive()'));
  assert.match(JS, /renderTable\(\);\s+dom\.tableEmpty\.hidden = !empty;/,
    'the header stays on screen when a condition empties the table, so its menu can still be reached');
  assert.equal(JS.includes('else renderTable();'), false, 'the table is drawn whether or not any row matches');
  assert.ok(JS.includes('|| columnFiltersActive()'), 'an empty "No matches" page explains a header condition too');

  for (const name of [
    'parseColumnFilters', 'readColumnFilters', 'saveColumnFilters', 'columnFiltersActive',
    'columnLabelOf', 'columnConditionText', 'columnConditionButton', 'columnConditionMenu',
    'renderColumnMenu', 'toggleColumnMenu', 'closeColumnMenu', 'applyColumnCondition',
    'removeColumnCondition',
  ]) {
    assert.ok(JS.includes(`function ${name}(`), `app.js must define ${name}`);
  }
  for (const call of [
    'head.appendChild(columnConditionButton(column));',
    'renderColumnMenu();',
    'document.body.appendChild(menu);',
    'dom.columnMenu = menu;',
    "dom.tableWrap.addEventListener('scroll', () => closeColumnMenu());",
    "for (const operator of columnFilterOperatorsFor(column.id)) {",
    "opSelect.appendChild(el('option', { text: 'No condition', attrs: { value: '' } }));",
    'columnFilterNeedsValue(picked)',
    "text: 'Clear',",
    'event.stopPropagation();',
    'toggleColumnMenu(column.id);',
    "if (target === null || target.closest('.col-filter') === null) closeColumnMenu();",
    'state.columnMenu = null;',
    'const hint = columnFilterValueHint(columnFilterKindOf(columnId));',
    "showBanner(`${columnLabelOf(columnId)} needs ${hint}.`, 'error', 'jobs');",
    'normalizeColumnFilters({ [columnId]: { op, value: rawValue } })',
    "const kept = {};",
    'Object.assign(kept, normalizeColumnFilters({ [columnId]: condition }));',
  ]) {
    assert.ok(JS.includes(call), `app.js must contain ${call}`);
  }
  assert.ok(JS.includes('  columnFilters: {},'), 'the conditions live in the view state');
  assert.ok(JS.includes('  columnMenu: null,'), 'the open menu is part of the view state');

  assert.ok(CSS.includes('.th-head {'), 'the header text keeps its own clipping box');
  assert.ok(CSS.includes('.th-condition {'), 'the condition button is styled');
  assert.ok(CSS.includes('.th-condition.is-active'), 'an active condition is marked on the header');
  assert.ok(CSS.includes('.col-filter {'), 'the condition menu is styled');
  assert.match(CSS, /\.col-filter \{(?:[^}]*\n)*?[^}]*position: fixed;/,
    'the menu hangs off the page body so the table scroll box cannot clip it');
  assert.equal(JS.includes('th.appendChild(columnConditionMenu(column))'), false,
    'the menu never sits inside the scrolling table');
});


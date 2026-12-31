/**
 * Job Tracker front end: one ES module, no framework, no build. The browser owns
 * all of the data (see storage.js); the only things this page ever asks the
 * server for are read-only import snapshots (Brave bookmarks, optionally Gmail
 * job alerts, and optionally the Apps Script alert feed). State lives in the
 * single object below; render functions rebuild the affected DOM sections from
 * it, always with createElement/textContent.
 */

import {
  OPT_CPT_LABELS,
  PRESET_BOARDS,
  SALARY_RANGES,
  SORTS,
  SOURCE_LABELS,
  SPONSORSHIP_LABELS,
  STAGES,
  TABLE_COLUMNS,
  StoreError,
  alertImportMessage,
  applyJobPageFacts,
  clearData,
  createJob,
  deleteJob as removeStoredJob,
  emptyData,
  fromJson,
  getJob,
  importAlertFeedJson,
  isArchived,
  isNewAlert,
  listBoards,
  listJobs,
  loadData,
  markAlertReviewed,
  mergeAlerts,
  mergeBookmarks,
  purgePlaceholderJobs,
  resetSeenAlerts,
  restoreArchivedJob,
  saveData,
  toCsv,
  toJson,
  updateJob,
} from './storage.js';
import { parseAlertText } from './src/domain/alertParser.js';
import { parseEmailMessage } from './src/domain/emailMessage.js';
import { daysSince, daysUntil } from './src/domain/dates.js';
import { STAGE_LABELS } from './src/domain/stages.js';
import { ACADEMIC_COLUMNS, academicValuesOf, hasAcademicFields } from './src/domain/academicFields.js';
import { buildPdfReport } from './src/domain/pdfReport.js';
import {
  COLUMN_FILTER_OPERATOR_LABELS,
  columnFilterKindOf,
  columnFilterNeedsValue,
  columnFilterOperatorsFor,
  columnFilterValueHint,
  contractText,
  normalizeColumnFilters,
} from './src/domain/columnFilters.js';
import { SALARY_FILTER_OPTIONS, salaryBucketOfText } from './src/domain/salary.js';
import {
  US_LOCATION_CELL_OPTIONS,
  US_LOCATION_FILTER_OPTIONS,
  locationChoiceOf,
  locationValueOf,
  usCitiesOf,
} from './src/domain/usLocations.js';
import { recordBoardLabel, shortBoardLabel } from './src/domain/boardLabels.js';

/** Wording for the parse status a posting fetch records, for the inspector and tooltips. */
const PARSE_STATUS_LABELS = Object.freeze({
  ok: 'Text read',
  unmatched: 'No field matched',
  'no-text-pdf': 'PDF has no text',
  'fetch-failed': 'Fetch failed',
  'js-shell': 'JavaScript-only page',
});

const state = {
  meta: {
    stages: STAGES,
    sorts: SORTS,
    salaryRanges: SALARY_RANGES,
    salaryOptions: SALARY_FILTER_OPTIONS,
    boardPresets: PRESET_BOARDS.map(({ key, label }) => ({ key, label })),
    tableColumns: TABLE_COLUMNS,
  },
  data: emptyData(),
  jobs: [],
  /** The per-board counts of the list on screen, keyed to the Board filter. */
  boards: [],
  theme: 'light',
  view: 'cards',
  hiddenColumns: new Set(),
  columnsOpen: false,
  /** One condition per table column, keyed by column id: `{ op, value }`. */
  columnFilters: {},
  /** The column id whose condition menu is open, or null. */
  columnMenu: null,
  moreFiltersOpen: false,
  /** The ☰ Menu drawer: every secondary action lives behind it. */
  menuOpen: false,
  /** The search field is collapsed behind its icon until it is asked for. */
  searchOpen: false,
  /** True while the Archive view (Rejected jobs) is on screen instead of the active list. */
  archiveView: false,
  colWidths: {},
  splitRatio: 0.34,
  inspectorOpen: false,
  selectedId: null,
  mode: 'none',
  /**
   * The inspector's two disclosure blocks, keyed by `DISCLOSURE_KEYS`: both
   * start closed, so a record opens on its summary and never on a wall of dashes.
   */
  disclosures: {},
  /** The job whose disclosure state `state.disclosures` holds, so a repaint keeps it. */
  disclosureJob: null,
  filters: {
    stage: '',
    q: '',
    sort: 'updated_desc',
    board: '',
    location: '',
    /** The Location filter's state choice ("", "Remote", "Unknown" or a state code). */
    locationState: '',
    /** The city chosen under that state ("City, ST"), or "" for the whole state. */
    locationCity: '',
    salaryRange: '',
    sponsorship: '',
    optCpt: '',
    hasSalary: false,
    isContract: false,
    contractDuration: '',
    source: '',
    postedWithin: '',
    deadline: '',
  },
  lastImport: null,
  banner: null,
  detail: null,
  draft: null,
  status: null,
  titleError: false,
  busy: { import: false, save: false, delete: false, stage: false, alerts: false, feed: false, reparse: false },
  /** Last known state of the optional Gmail pull: 'unknown' | 'ready' | 'not-configured' | 'auth-required'. */
  gmailStatus: 'unknown',
  /** Last known state of the Apps Script alerts feed: 'unknown' | 'ready' | 'not-configured' | 'failed'. */
  feedStatus: 'unknown',
  /** The feed's own `exportedAt`, so the Pull Alerts tooltip can say how fresh it is. */
  feedExportedAt: '',
  loadingList: false,
};

const THEME_KEY = 'appTracker.theme';

/** Cards or Table; the table is never the first thing a new user sees. */
const VIEW_KEY = 'appTracker.view';

/** JSON array of table column ids the user hid. */
const HIDDEN_COLUMNS_KEY = 'appTracker.hiddenColumns';

/**
 * Columns the table leaves out until they are ticked in the Columns menu, so a
 * new table shows a row's essentials - Position, Board, Salary, Location,
 * OPT/CPT, Sponsors, Job Link and Stage - with the rest one click away. The
 * key absent from storage means these defaults, not "nothing hidden".
 */
const DEFAULT_HIDDEN_COLUMNS = Object.freeze([
  'posted', 'deadline', 'minYearsExp', 'isContract', 'responsibilities',
  'pis', 'department', 'university', 'expectedStartDate', 'duration', 'extensionRange',
]);

/** JSON object of `columnId -> px` widths dragged on the table headers. */
const COL_WIDTHS_KEY = 'appTracker.colWidths';

/** JSON object of `columnId -> { op, value }` conditions set in the column headers. */
const COLUMN_FILTERS_KEY = 'appTracker.columnFilters';

/** Fraction of the workspace the card list keeps in Cards mode (0.2-0.8). */
const SPLIT_KEY = 'appTracker.splitRatio';

/**
 * Header widths in px used until the user drags a column edge. They are set so the
 * eight columns a fresh browser shows (title, board, jobUrl, salary, location,
 * optCpt, sponsors, stage) fit a 1280px window without the sheet scrolling sideways.
 */
const COLUMN_WIDTHS = Object.freeze({
  title: 292,
  board: 124,
  jobUrl: 56,
  posted: 92,
  deadline: 124,
  salary: 106,
  location: 112,
  minYearsExp: 64,
  isContract: 88,
  optCpt: 88,
  sponsors: 96,
  stage: 100,
  responsibilities: 190,
  pis: 150,
  department: 140,
  university: 140,
  expectedStartDate: 100,
  duration: 84,
  extensionRange: 130,
});

/** Width a column falls back to when COLUMN_WIDTHS has no entry for it. */
const FALLBACK_COLUMN_WIDTH = 120;

/** Sponsorship choices for the edit form and the inline Sponsors cell. */
const SPONSORSHIP_OPTIONS = Object.freeze([
  Object.freeze({ value: 'confirmed', label: 'Confirmed' }),
  Object.freeze({ value: 'likely', label: 'Likely' }),
  Object.freeze({ value: 'unknown', label: 'Unknown' }),
  Object.freeze({ value: 'unlikely', label: 'Unlikely' }),
]);

/** OPT/CPT choices for the edit form and the inline OPT/CPT cell. */
const OPT_CPT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'yes', label: 'Accepts OPT/CPT' }),
  Object.freeze({ value: 'no', label: 'No OPT/CPT' }),
  Object.freeze({ value: 'unknown', label: 'Unknown' }),
]);

/** Set once the user wipes everything, so the one-time seed cannot come back. */
const SEED_DISMISSED_KEY = 'appTracker.seedDismissed';

/** One-time import payload carried over from the old SQLite database. */
const SEED_URL = '/seed.json';

/** StoreError codes whose message is written for the user and shown as-is. */
const DIRECT_ERROR_CODES = new Set([
  'VALIDATION_ERROR', 'DUPLICATE_URL', 'STORAGE_FAILED', 'IMPORT_FAILED', 'GMAIL_NOT_CONFIGURED',
]);

const dom = {};
let saveButton = null;
let searchTimer = null;

/** Age past which the alerts feed is called stale in the banner, in hours. */
const FEED_STALE_HOURS = 12;

/**
 * How many posting links one POST /api/imports/job-pages request carries; the
 * server refuses a longer list, so the links of a big merge go out in batches.
 */
const JOB_PAGE_BATCH = 12;

/** Most links one Re-parse view click reads, so a long list stays a few batches. */
const MAX_REPARSE_URLS = 48;


function cacheDom() {
  dom.layout = document.getElementById('layout');
  dom.splitter = document.getElementById('pane-splitter');
  dom.addButton = document.getElementById('add-job');
  dom.menuToggle = document.getElementById('menu-toggle');
  dom.menuDrawer = document.getElementById('menu-drawer');
  dom.archiveToggle = document.getElementById('archive-toggle');
  dom.archiveBadge = document.getElementById('archive-badge');
  dom.archiveExit = document.getElementById('archive-exit');
  dom.importFormat = document.getElementById('import-format');
  dom.importRun = document.getElementById('import-run');
  dom.pullAlertsButton = document.getElementById('pull-gmail');
  dom.alertsDialog = document.getElementById('alerts-dialog');
  dom.alertsText = document.getElementById('alerts-text');
  dom.alertsFile = document.getElementById('alerts-file');
  dom.alertsSubmit = document.getElementById('alerts-submit');
  dom.alertsGmail = document.getElementById('alerts-gmail');
  dom.alertsCancel = document.getElementById('alerts-cancel');
  dom.alertsResetSeen = document.getElementById('alerts-reset-seen');
  dom.exportFormat = document.getElementById('export-format');
  dom.exportRun = document.getElementById('export-run');
  dom.importFile = document.getElementById('import-file');
  dom.wipeButton = document.getElementById('wipe-all');
  dom.lastImport = document.getElementById('last-import');
  dom.themeToggle = document.getElementById('theme-toggle');
  dom.banner = document.getElementById('banner');
  dom.searchToggle = document.getElementById('search-toggle');
  dom.reparseView = document.getElementById('reparse-view');
  dom.searchBox = document.getElementById('search-box');
  dom.search = document.getElementById('search');
  dom.stageFilter = document.getElementById('stage-filter');
  dom.boardFilter = document.getElementById('board-filter');
  dom.sponsorshipFilter = document.getElementById('sponsorship-filter');
  dom.optCptFilter = document.getElementById('optcpt-filter');
  dom.hasSalary = document.getElementById('has-salary');
  dom.contractOnly = document.getElementById('contract-only');
  dom.sourceFilter = document.getElementById('source-filter');
  dom.postedWithin = document.getElementById('posted-within');
  dom.deadlineFilter = document.getElementById('deadline-filter');
  dom.sortSelect = document.getElementById('sort-select');
  dom.viewCards = document.getElementById('view-cards');
  dom.viewTable = document.getElementById('view-table');
  dom.columnToggles = document.getElementById('column-toggles');
  dom.columnsMenu = document.getElementById('columns-menu');
  dom.columnsToggle = document.getElementById('columns-toggle');
  dom.locationFilter = document.getElementById('location-filter');
  dom.cityFilter = document.getElementById('city-filter');
  dom.salaryRange = document.getElementById('salary-range');
  dom.moreFiltersButton = document.getElementById('more-filters');
  dom.moreFiltersPanel = document.getElementById('more-filters-panel');
  dom.listLoading = document.getElementById('list-loading');
  dom.jobsList = document.getElementById('jobs-list');
  dom.listEmpty = document.getElementById('list-empty');
  dom.tableView = document.getElementById('table-view');
  dom.table = document.getElementById('jobs-table');
  dom.tableWrap = document.getElementById('table-wrap');
  dom.tableHead = document.getElementById('jobs-table-head');
  dom.tableBody = document.getElementById('jobs-table-body');
  dom.tableEmpty = document.getElementById('table-empty');
  dom.colRefs = new Map();
  /** The open condition menu, which lives on the page body instead of the table. */
  dom.columnMenu = null;
  dom.detailPane = document.getElementById('detail-pane');
}

/** @returns {'dark' | 'light'} the theme the page was painted with; light on a first load */
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/**
 * Switch the theme: the attribute drives every colour, and the choice is kept in
 * localStorage. A blocked or full storage must never break the toggle.
 * @param {'dark' | 'light'} theme
 */
function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    window.localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage is unavailable: the toggle still works for this page view.
  }
  renderHeader();
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

/**
 * @param {string} tag
 * @param {{ className?: string, text?: string, attrs?: Record<string, string> }} [options]
 * @returns {HTMLElement}
 */
function el(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) {
    for (const [name, value] of Object.entries(options.attrs)) node.setAttribute(name, value);
  }
  return node;
}

/** @param {number} value @returns {string} */
function pad2(value) {
  return String(value).padStart(2, '0');
}

/** @param {string} iso @returns {string} local 24-hour HH:MM */
function hhmm(iso) {
  const date = new Date(iso);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** @param {string} iso @returns {string} local YYYY-MM-DD of an instant */
function localDateOf(iso) {
  const date = new Date(iso);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** @returns {string} today's local date as YYYY-MM-DD, built from local parts */
function todayLocalDate() {
  const date = new Date();
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** @param {string} iso @returns {string} relative time for list rows */
function relativeTime(iso) {
  const minutes = (Date.now() - Date.parse(iso)) / 60000;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${Math.floor(minutes)} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return localDateOf(iso);
}

/** @param {{ nextActionOn: string | null, stage: string }} job @returns {boolean} */
function isOverdue(job) {
  if (!job.nextActionOn) return false;
  if (job.stage === 'offer' || job.stage === 'rejected') return false;
  return job.nextActionOn < todayLocalDate();
}

/** @param {string} url @returns {string} */
function hostOf(url) {
  const parsed = new URL(url);
  return parsed.hostname;
}

/** @param {string} stageId @returns {string} the human label, or the id when unknown */
function stageLabel(stageId) {
  return STAGE_LABELS[stageId] ?? stageId;
}

/**
 * @returns {boolean} true when a filter kept behind the "More filters" button is narrowing the list
 */
function extraFiltersActive() {
  return state.filters.sponsorship !== ''
    || state.filters.hasSalary
    || state.filters.isContract
    || state.filters.contractDuration !== ''
    || state.filters.source !== ''
    || state.filters.postedWithin !== ''
    || state.filters.deadline !== '';
}

/** @returns {boolean} true when a column header carries a condition */
function columnFiltersActive() {
  return Object.keys(state.columnFilters).length > 0;
}

/** @returns {boolean} true when any filter is narrowing the list */
function filtersActive() {
  return state.filters.stage !== ''
    || state.filters.board !== ''
    || state.filters.q.trim() !== ''
    || state.filters.location.trim() !== ''
    || state.filters.salaryRange !== ''
    || state.filters.optCpt !== ''
    || columnFiltersActive()
    || extraFiltersActive();
}

/**
 * GET a JSON endpoint on the local server. The only caller is the Brave
 * bookmarks snapshot; every other answer comes from browser storage.
 * @param {string} path
 * @returns {Promise<any>}
 */
async function getJson(path) {
  let response;
  try {
    response = await fetch(path, { headers: { Accept: 'application/json' } });
  } catch {
    throw new StoreError('NETWORK', 'cannot reach the local server - is npm start still running?');
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data !== null && typeof data === 'object' && data.error ? data.error : {};
    throw new StoreError(
      typeof detail.code === 'string' ? detail.code : 'UNKNOWN',
      typeof detail.message === 'string' ? detail.message : `the server answered ${response.status}`,
    );
  }
  return data;
}

/**
 * POST a JSON body to the local server and read the JSON answer. The only
 * caller is the posting-page reader for freshly pulled alert rows.
 * @param {string} path
 * @param {unknown} body
 * @returns {Promise<any>}
 */
async function postJson(path, body) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new StoreError('NETWORK', 'cannot reach the local server - is npm start still running?');
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const detail = data !== null && typeof data === 'object' && data.error ? data.error : {};
    throw new StoreError(
      typeof detail.code === 'string' ? detail.code : 'UNKNOWN',
      typeof detail.message === 'string' ? detail.message : `the server answered ${response.status}`,
    );
  }
  return data;
}

/**
 * @param {string} text
 * @param {'info' | 'error'} kind
 * @param {string | null} [source] the request that produced the message
 * @param {{ label: string, onClick: () => void } | null} [action] optional one-click follow-up drawn inside the banner
 */
function showBanner(text, kind, source = null, action = null) {
  state.banner = { text, kind, source, action };
  renderBanner();
}

function clearBanner() {
  state.banner = null;
  renderBanner();
}

/**
 * Drop an error banner once the request that raised it succeeds again, so a
 * recovered failure never leaves stale red text on screen. Call it with no
 * source when the user starts a fresh action, which clears any error.
 * @param {string | null} [source]
 */
function clearErrorBanner(source = null) {
  if (state.banner === null || state.banner.kind !== 'error') return;
  if (source !== null && state.banner.source !== source) return;
  clearBanner();
}

function renderBanner() {
  const node = dom.banner;
  node.textContent = '';
  const isError = state.banner !== null && state.banner.kind === 'error';
  node.classList.toggle('error', isError);
  if (state.banner === null) {
    node.hidden = true;
    node.setAttribute('role', 'status');
    return;
  }
  node.hidden = false;
  node.setAttribute('role', isError ? 'alert status' : 'status');
  node.appendChild(el('p', { className: 'banner-text', text: state.banner.text }));
  const action = state.banner.action;
  if (action !== null && typeof action === 'object' && typeof action.onClick === 'function') {
    const button = el('button', { className: 'banner-action', text: action.label, attrs: { type: 'button' } });
    button.addEventListener('click', action.onClick);
    node.appendChild(button);
  }
  const close = el('button', { className: 'banner-close', text: '×', attrs: { type: 'button' } });
  close.addEventListener('click', clearBanner);
  node.appendChild(close);
}

/**
 * @param {unknown} error
 * @param {string | null} [source] the request that failed, so a later success can clear it
 */
function reportError(error, source = null) {
  const message = error instanceof Error ? error.message : String(error);
  const direct = error instanceof StoreError && DIRECT_ERROR_CODES.has(error.code);
  showBanner(direct ? message : `Something went wrong: ${message}`, 'error', source);
}

function renderHeader() {
  renderMenu();
  dom.importRun.disabled = state.busy.import;
  dom.importRun.title = state.busy.import ? 'Importing…' : 'Import the chosen format';
  dom.exportRun.disabled = state.busy.import;
  renderReparse();
  dom.pullAlertsButton.disabled = state.busy.alerts || state.busy.feed;
  const alertTitle = state.feedStatus === 'ready'
    ? 'Fetch the Apps Script alerts feed and add unseen jobs'
    : (state.gmailStatus === 'ready'
      ? 'Read the job-alert emails from Gmail and add unseen jobs'
      : 'Fetch job alerts and add unseen jobs');
  dom.pullAlertsButton.title = state.feedExportedAt === ''
    ? alertTitle
    : `${alertTitle} · feed exported ${hhmm(state.feedExportedAt)}`;
  dom.pullAlertsButton.setAttribute('aria-label', state.busy.alerts || state.busy.feed ? 'Pulling alerts' : 'Pull Alerts');
  dom.themeToggle.setAttribute('aria-pressed', state.theme === 'dark' ? 'true' : 'false');
  dom.themeToggle.setAttribute('aria-label', state.theme === 'dark' ? 'Light mode' : 'Dark mode');
  dom.themeToggle.title = state.theme === 'dark' ? 'Light mode' : 'Dark mode';

  const line = dom.lastImport;
  if (state.lastImport === null) {
    line.hidden = true;
    line.textContent = '';
    line.classList.remove('error');
    return;
  }
  const time = hhmm(state.lastImport.startedAt);
  const failed = state.lastImport.status === 'failed';
  line.hidden = false;
  line.classList.toggle('error', failed);
  line.textContent = failed ? `last import failed · ${time}` : `last import: ${state.lastImport.inserted} new · ${time}`;
}

/**
 * The stages the Stage filter offers. The active list leaves Rejected out - an
 * archived job never shows up there, and the Archive view is the way to it - and
 * the Archive only ever lists Rejected jobs.
 * @returns {{ id: string, label: string }[]}
 */
function stageFilterOptions() {
  return state.archiveView
    ? state.meta.stages.filter((stage) => stage.id === 'rejected')
    : state.meta.stages.filter((stage) => stage.id !== 'rejected');
}

/**
 * The boards the Board dropdown shows, one entry per clean source name: raw
 * bookmark titles that shorten to the same name ("Search Jobs | U-M Careers" and
 * "U-M Careers") are one entry with their counts added up, so the option label
 * carries the count the separate Boards strip used to print.
 * @returns {{ label: string, board: string, count: number }[]} A to Z by label
 */
function boardGroups() {
  /** @type {Map<string, { label: string, board: string, count: number }>} */
  const groups = new Map();
  for (const item of state.boards) {
    const label = shortBoardLabel(item.board);
    if (label === '') continue;
    const key = label.toLowerCase();
    const entry = groups.get(key);
    if (entry === undefined) groups.set(key, { label, board: item.board, count: item.count });
    else entry.count += item.count;
  }
  return [...groups.values()].sort((a, b) => (a.label.toLowerCase() < b.label.toLowerCase()
    ? -1
    : (a.label.toLowerCase() > b.label.toLowerCase() ? 1 : 0)));
}

/**
 * The value the Location filter hands `listJobs`: the chosen city ("City, ST")
 * when the city dropdown narrowed a state, else the state / Remote / Unknown
 * choice itself.
 * @returns {string}
 */
function locationFilterValue() {
  if (state.filters.locationCity !== '') return state.filters.locationCity;
  return state.filters.locationState;
}

function renderFilters() {
  dom.stageFilter.textContent = '';
  dom.stageFilter.appendChild(el('option', { text: 'All', attrs: { value: '' } }));
  for (const stage of stageFilterOptions()) {
    dom.stageFilter.appendChild(el('option', { text: stage.label, attrs: { value: stage.id } }));
  }
  dom.stageFilter.value = state.filters.stage;

  dom.boardFilter.textContent = '';
  dom.boardFilter.appendChild(el('option', { text: 'All', attrs: { value: '' } }));
  for (const item of boardGroups()) {
    dom.boardFilter.appendChild(el('option', { text: `${item.label} (${item.count})`, attrs: { value: item.label } }));
  }
  dom.boardFilter.value = shortBoardLabel(state.filters.board);

  dom.sortSelect.textContent = '';
  for (const sort of state.meta.sorts) {
    dom.sortSelect.appendChild(el('option', { text: sort.label, attrs: { value: sort.id } }));
  }
  dom.sortSelect.value = state.filters.sort;

  dom.locationFilter.textContent = '';
  for (const option of US_LOCATION_FILTER_OPTIONS) {
    dom.locationFilter.appendChild(el('option', { text: option.label, attrs: { value: option.value } }));
  }
  dom.locationFilter.value = state.filters.locationState;

  dom.cityFilter.textContent = '';
  const cities = usCitiesOf(state.filters.locationState);
  const cityEnabled = cities.length > 0;
  dom.cityFilter.appendChild(el('option', { text: cityEnabled ? 'All cities' : '—', attrs: { value: '' } }));
  for (const city of cities) {
    dom.cityFilter.appendChild(el('option', { text: city.label, attrs: { value: city.value } }));
  }
  dom.cityFilter.disabled = !cityEnabled;
  dom.cityFilter.value = cityEnabled ? state.filters.locationCity : '';

  dom.salaryRange.textContent = '';
  for (const option of state.meta.salaryOptions) {
    dom.salaryRange.appendChild(el('option', { text: option.label, attrs: { value: option.id } }));
  }
  dom.salaryRange.value = state.filters.salaryRange;

  dom.sponsorshipFilter.value = state.filters.sponsorship;
  dom.optCptFilter.value = state.filters.optCpt;
  dom.hasSalary.checked = state.filters.hasSalary === true;
  dom.contractOnly.checked = state.filters.isContract === true
    && String(state.filters.contractDuration) === '12';
  dom.sourceFilter.value = state.filters.source;
  dom.postedWithin.value = state.filters.postedWithin;
  dom.deadlineFilter.value = state.filters.deadline;
  renderMoreFilters();
}

/**
 * Keep the "More filters" button in step with the filters it hides: the button
 * carries the accent marker while a hidden filter is narrowing the list, and the
 * panel follows the toggle.
 */
function renderMoreFilters() {
  dom.moreFiltersButton.classList.toggle('is-active', extraFiltersActive());
  dom.moreFiltersButton.setAttribute('aria-expanded', state.moreFiltersOpen ? 'true' : 'false');
  dom.moreFiltersPanel.hidden = !state.moreFiltersOpen;
}

/**
 * Keep the ☰ Menu drawer, its icon toggles and the Archive toggle in step with
 * the state. The drawer is the home of every secondary action (the import and
 * export groups, Pull Alerts, Dark mode, Delete all data and the Archive), so the
 * header itself keeps only the menu button and the last-import line.
 */
function renderMenu() {
  dom.menuToggle.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');
  dom.menuDrawer.hidden = !state.menuOpen;
  dom.archiveToggle.setAttribute('aria-pressed', state.archiveView ? 'true' : 'false');
  const archiveLabel = state.archiveView ? 'Back to active' : 'Archive';
  dom.archiveToggle.setAttribute('aria-label', archiveLabel);
  dom.archiveToggle.title = archiveLabel;
}

/**
 * Keep the toolbar's Re-parse button in step with the run in flight: it is
 * disabled and marked busy while POST /api/imports/job-pages is answering, so
 * one click cannot ask for the same batch twice.
 */
function renderReparse() {
  dom.reparseView.disabled = state.busy.reparse;
  dom.reparseView.classList.toggle('is-busy', state.busy.reparse);
  const label = state.busy.reparse ? 'Re-parsing the roles on screen' : 'Re-parse the roles on screen';
  dom.reparseView.setAttribute('aria-label', label);
  dom.reparseView.title = label;
}

/**
 * Keep the search icon and the box it reveals in step: the box is closed by
 * default and forced open whenever it holds a query, so an active search is
 * never hidden behind a collapsed control.
 */
function renderSearch() {
  const open = state.searchOpen === true || state.filters.q.trim() !== '';
  dom.searchBox.hidden = !open;
  dom.searchToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  dom.searchToggle.classList.toggle('is-active', open);
}

/** Open or close the search box; closing it takes the query with it. */
function toggleSearch() {
  const open = state.searchOpen !== true;
  state.searchOpen = open;
  if (!open) clearSearch();
  renderSearch();
  if (open) dom.search.focus();
}

/** Empty the search field and reload the list when it was filtering anything. */
function clearSearch() {
  dom.search.value = '';
  if (state.filters.q === '') return;
  state.filters.q = '';
  loadJobs();
}

function toggleMenu() {
  state.menuOpen = !state.menuOpen;
  renderMenu();
}

/** Close the drawer once one of its actions ran, so it never sits over the list. */
function closeMenu() {
  if (!state.menuOpen) return;
  state.menuOpen = false;
  renderMenu();
}

/**
 * Show the Archive (Rejected jobs: kept in storage, kept out of the active list)
 * or come back to the active list. The stage filter is reset because it refers
 * to the list that was on screen, and an open detail belongs to the old list.
 * @param {boolean} open
 */
function setArchiveView(open) {
  const next = open === true;
  if (next === state.archiveView) return;
  state.archiveView = next;
  state.filters.stage = '';
  state.columnsOpen = false;
  state.mode = 'none';
  state.selectedId = null;
  state.detail = null;
  state.draft = null;
  state.status = null;
  state.inspectorOpen = false;
  closeMenu();
  clearErrorBanner();
  loadBoards();
  loadJobs();
  renderAll();
}

/** @returns {'' | 'only'} what every list and board count asks `storage.js` for */
function archiveFilter() {
  return state.archiveView ? 'only' : '';
}

/** @returns {{ label: string, onClick: () => void }} the banner's one-click way into the Archive */
function archiveAction() {
  return { label: 'Open Archive', onClick: () => setArchiveView(true) };
}

/**
 * The tint a job's board earns: a known board gets its own colour, any other
 * board the shared board tint. A board is matched on its label, case-insensitive,
 * so "LinkedIn", "linkedin" and "LinkedIn Jobs" are one board.
 * @param {string} board the board label of a job
 * @returns {string} the tone id used as `data-tone` in the page
 */
function boardToneOf(board) {
  const label = String(board ?? '').toLowerCase();
  if (label === '') return 'plain';
  if (label.includes('linkedin')) return 'linkedin';
  if (label.includes('jobright')) return 'jobright';
  if (label.includes('realanalystjobs') || label.includes('real analyst jobs')) return 'realanalystjobs';
  if (label.includes('handshake')) return 'handshake';
  if (label.includes('ziprecruiter')) return 'ziprecruiter';
  if (label.includes('migratemate')) return 'migratemate';
  if (label.includes('predoc') || label.includes('postdoc')) return 'predoc';
  if (label.includes('university') || label.includes('college') || label.includes('school')) return 'university';
  return 'board';
}

/**
 * The colour a row or card is tinted with. A board always wins: each board has
 * its own subtle tint. Without a board the source decides - a Brave bookmark is
 * plain white, an alert-pull row a soft yellow - and a hand-added job stays
 * untinted.
 * @param {any} job
 * @returns {string} "plain", "bookmark", "alert" or a board tone id
 */
function toneOf(job) {
  if (job === null || typeof job !== 'object') return 'plain';
  const board = boardOf(job);
  if (board !== '') return boardToneOf(board);
  if (job.source === 'brave_bookmarks') return 'bookmark';
  if (job.source === 'email_alert') return 'alert';
  return 'plain';
}

/**
 * Recompute the per-board counts the Board filter prints in its option labels
 * from the stored jobs, and repaint the filters. The counts cover the list on
 * screen: the active jobs, or the Archive.
 */
function loadBoards() {
  state.boards = listBoards(state.data, { archive: archiveFilter() });
  renderFilters();
}

/**
 * Recompute the list for the current filters from browser storage and re-render.
 * The Archive view lists the Rejected jobs instead of the active ones.
 * @param {{ selectFirst?: boolean }} [options]
 */
function loadJobs(options = {}) {
  try {
    state.jobs = listJobs(state.data, { ...state.filters, columnFilters: state.columnFilters, archive: archiveFilter() });
    clearErrorBanner('jobs');
  } catch (error) {
    reportError(error, 'jobs');
    return;
  }
  state.loadingList = false;
  if (options.selectFirst && state.selectedId === null && state.jobs.length > 0) {
    if (loadDetail(state.jobs[0].id)) {
      state.mode = 'view';
      state.status = null;
    }
  } else if (state.selectedId !== null && !state.jobs.some((job) => job.id === state.selectedId)) {
    if (state.mode === 'view') {
      state.selectedId = null;
      state.detail = null;
      state.mode = 'none';
      state.inspectorOpen = false;
    }
  }
  renderAll();
}

/**
 * @param {number} id
 * @returns {boolean} true when the job and its events were loaded
 */
function loadDetail(id) {
  const detail = getJob(state.data, id);
  if (detail === null) {
    const error = new StoreError('NOT_FOUND', `job ${id} was not found`);
    reportError(error, 'detail');
    return false;
  }
  clearErrorBanner('detail');
  state.detail = detail;
  state.selectedId = detail.job.id;
  return true;
}

/** Read the last import run out of the stored document. */
function loadLastImport() {
  state.lastImport = state.data.lastImport;
  renderHeader();
}

/**
 * @param {number} id
 * @param {{ focusHeading?: boolean }} [options]
 */
function selectJob(id, options = {}) {
  clearErrorBanner();
  if (markAlertReviewed(state.data, id)) persist();
  if (!loadDetail(id)) return;
  state.mode = 'view';
  state.inspectorOpen = true;
  state.draft = null;
  state.titleError = false;
  state.status = null;
  renderAll();
  if (options.focusHeading) focusHeading();
}

function focusHeading() {
  const heading = dom.detailPane.querySelector('.detail-title');
  if (heading) heading.focus();
}

function renderAll() {
  renderHeader();
  renderList();
  renderDetail();
  renderBanner();
  renderMoreFilters();
  renderSearch();
}

function wireEvents() {
  dom.menuToggle.addEventListener('click', toggleMenu);
  dom.archiveToggle.addEventListener('click', () => setArchiveView(!state.archiveView));
  dom.archiveExit.addEventListener('click', () => setArchiveView(false));
  // Any action in the drawer closes it, except the two toggles that stay useful
  // with the menu open (Dark mode and Archive, which repaint in place).
  dom.menuDrawer.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (target === null || target === dom.themeToggle || target === dom.archiveToggle) return;
    closeMenu();
  });
  dom.addButton.addEventListener('click', startNewJob);
  dom.importRun.addEventListener('click', runChosenImport);
  dom.exportRun.addEventListener('click', runChosenExport);
  dom.pullAlertsButton.addEventListener('click', pullAlerts);
  dom.alertsSubmit.addEventListener('click', importAlertsFromDialog);
  dom.alertsGmail.addEventListener('click', pullGmailAlerts);
  dom.alertsCancel.addEventListener('click', closeAlertsDialog);
  dom.alertsResetSeen.addEventListener('click', resetSeenHistory);
  dom.importFile.addEventListener('change', importFileChosen);
  dom.wipeButton.addEventListener('click', wipeAll);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.searchToggle.addEventListener('click', toggleSearch);
  dom.reparseView.addEventListener('click', reparseView);
  dom.search.addEventListener('input', () => {
    clearErrorBanner();
    state.filters.q = dom.search.value;
    renderSearch();
    if (searchTimer !== null) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      loadJobs();
    }, 250);
  });
  dom.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    state.searchOpen = false;
    clearSearch();
    renderSearch();
  });
  dom.stageFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.stage = dom.stageFilter.value;
    loadJobs();
  });
  dom.boardFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.board = dom.boardFilter.value;
    loadJobs();
  });
  dom.sortSelect.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.sort = dom.sortSelect.value;
    loadJobs();
  });
  dom.sponsorshipFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.sponsorship = dom.sponsorshipFilter.value;
    loadJobs();
  });
  dom.optCptFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.optCpt = dom.optCptFilter.value;
    loadJobs();
  });
  dom.hasSalary.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.hasSalary = dom.hasSalary.checked;
    loadJobs();
  });
  dom.contractOnly.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.isContract = dom.contractOnly.checked;
    state.filters.contractDuration = dom.contractOnly.checked ? '12' : '';
    loadJobs();
  });
  dom.sourceFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.source = dom.sourceFilter.value;
    loadJobs();
  });
  dom.postedWithin.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.postedWithin = dom.postedWithin.value;
    loadJobs();
  });
  dom.deadlineFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.deadline = dom.deadlineFilter.value;
    loadJobs();
  });
  dom.locationFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.locationState = dom.locationFilter.value;
    state.filters.locationCity = '';
    state.filters.location = locationFilterValue();
    renderFilters();
    loadJobs();
  });
  dom.cityFilter.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.locationCity = dom.cityFilter.value;
    state.filters.location = locationFilterValue();
    loadJobs();
  });
  dom.salaryRange.addEventListener('change', () => {
    clearErrorBanner();
    state.filters.salaryRange = dom.salaryRange.value;
    loadJobs();
  });
  dom.moreFiltersButton.addEventListener('click', () => {
    state.moreFiltersOpen = !state.moreFiltersOpen;
    renderMoreFilters();
  });
  dom.columnsToggle.addEventListener('click', () => {
    state.columnsOpen = !state.columnsOpen;
    renderViewToggle();
  });
  document.addEventListener('click', (event) => {
    if (state.menuOpen && event.target instanceof Node
      && !dom.menuDrawer.contains(event.target) && event.target !== dom.menuToggle) {
      closeMenu();
    }
    if (state.columnMenu !== null) {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null || target.closest('.col-filter') === null) closeColumnMenu();
    }
    if (!state.columnsOpen) return;
    if (event.target instanceof Node && dom.columnsMenu.contains(event.target)) return;
    state.columnsOpen = false;
    renderViewToggle();
  });
  dom.viewCards.addEventListener('click', () => setView('cards'));
  dom.viewTable.addEventListener('click', () => setView('table'));
  dom.tableWrap.addEventListener('scroll', () => closeColumnMenu());
  window.addEventListener('resize', () => closeColumnMenu());
  wireSplitter();
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (state.menuOpen) {
      closeMenu();
      return;
    }
    if (state.columnMenu !== null) {
      closeColumnMenu();
      return;
    }
    if (state.columnsOpen) {
      state.columnsOpen = false;
      renderViewToggle();
      return;
    }
    if (state.mode !== 'view') return;
    if (state.view === 'table' && state.inspectorOpen) {
      closeInspector();
      return;
    }
    state.selectedId = null;
    state.detail = null;
    state.status = null;
    state.mode = 'none';
    renderAll();
  });
}

/**
 * @param {boolean} filtered true when a filter is narrowing the list
 * @param {boolean} [archive] true in the Archive view, which explains itself instead
 * @returns {HTMLElement}
 */
function emptyStateBlock(filtered, archive = false) {
  const wrapper = el('div', { className: 'empty-block' });
  const title = filtered ? 'No matches' : (archive ? 'Nothing archived' : 'No jobs yet');
  const body = filtered
    ? 'Try a different search or clear the filters.'
    : (archive
      ? 'Jobs move here when you set their Stage to Rejected. Restore one to bring it back to the active list.'
      : "Import from your Brave 'jobs' bookmark folder, or add a job manually.");
  wrapper.appendChild(el('h3', { className: 'empty-title', text: title }));
  wrapper.appendChild(el('p', { className: 'empty-body', text: body }));
  return wrapper;
}

function renderList() {
  dom.listLoading.hidden = !state.loadingList;
  dom.jobsList.textContent = '';
  dom.listEmpty.textContent = '';
  dom.tableHead.textContent = '';
  dom.tableBody.textContent = '';
  dom.tableEmpty.textContent = '';
  renderViewToggle();

  const empty = state.jobs.length === 0 && !state.loadingList;

  if (state.view === 'table') {
    dom.jobsList.hidden = true;
    dom.listEmpty.hidden = true;
    dom.tableView.hidden = false;
    // The header is drawn even when nothing matches, so the condition menu of a
    // column that emptied the list stays one click away.
    renderTable();
    dom.tableEmpty.hidden = !empty;
    if (empty) dom.tableEmpty.appendChild(emptyStateBlock(filtersActive(), state.archiveView));
    return;
  }

  dom.tableView.hidden = true;
  dom.tableEmpty.hidden = true;
  dom.jobsList.hidden = false;

  if (state.jobs.length === 0) {
    dom.listEmpty.hidden = state.loadingList;
    if (!state.loadingList) dom.listEmpty.appendChild(emptyStateBlock(filtersActive(), state.archiveView));
    return;
  }
  dom.listEmpty.hidden = true;
  for (const job of state.jobs) dom.jobsList.appendChild(renderRow(job));
}

/**
 * Keep the Cards / Table buttons, the Columns menu, the Archive marker and the
 * layout in step with `state.view`: the menu belongs to the table and only opens
 * on a click, and the archive badge and its way back show only in the Archive.
 */
function renderViewToggle() {
  dom.viewCards.setAttribute('aria-pressed', state.view === 'cards' ? 'true' : 'false');
  dom.viewTable.setAttribute('aria-pressed', state.view === 'table' ? 'true' : 'false');
  const table = state.view === 'table';
  dom.columnsToggle.hidden = !table;
  dom.columnsToggle.setAttribute('aria-expanded', table && state.columnsOpen ? 'true' : 'false');
  dom.columnToggles.hidden = !table || !state.columnsOpen;
  dom.archiveBadge.hidden = !state.archiveView;
  dom.archiveExit.hidden = !state.archiveView;
  dom.layout.dataset.view = state.view;
  dom.layout.dataset.archive = state.archiveView ? 'true' : 'false';
}

/** @param {'cards' | 'table'} view */
function setView(view) {
  const next = view === 'table' ? 'table' : 'cards';
  if (next === state.view) return;
  state.view = next;
  state.columnsOpen = false;
  state.columnMenu = null;
  if (next === 'table') state.inspectorOpen = false;
  try {
    window.localStorage.setItem(VIEW_KEY, next);
  } catch {
    // Storage is unavailable: the choice lasts for this page view.
  }
  renderAll();
}

/** @returns {'cards' | 'table'} the view the user last chose; cards on a first load */
function readStoredView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards';
  } catch {
    return 'cards';
  }
}

/**
 * @returns {Set<string>} the column ids the user hid; `DEFAULT_HIDDEN_COLUMNS`
 *   when the key was never written, so a new table starts compact
 */
function readHiddenColumns() {
  try {
    const raw = window.localStorage.getItem(HIDDEN_COLUMNS_KEY);
    if (raw === null) return new Set(DEFAULT_HIDDEN_COLUMNS);
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set(DEFAULT_HIDDEN_COLUMNS);
  }
}

/** Persist the hidden-column choice; failures only cost the choice on reload. */
function saveHiddenColumns() {
  try {
    window.localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify([...state.hiddenColumns]));
  } catch {
    // Storage is unavailable: the choice lasts for this page view.
  }
}

/**
 * The header conditions stored by an earlier visit. Every entry is checked on
 * its own by the shared rules, so one that names a column or a rule the table
 * no longer offers is dropped instead of narrowing the list unexplained.
 * @param {string | null} raw the JSON stored under COLUMN_FILTERS_KEY
 * @returns {Record<string, { op: string, value: string | number }>}
 */
function parseColumnFilters(raw) {
  if (typeof raw !== 'string' || raw === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const kept = {};
  for (const [columnId, condition] of Object.entries(parsed)) {
    try {
      Object.assign(kept, normalizeColumnFilters({ [columnId]: condition }));
    } catch {
      // A condition this table can no longer apply is left out.
    }
  }
  return kept;
}

/** @returns {Record<string, { op: string, value: string | number }>} the header conditions to apply on load */
function readColumnFilters() {
  try {
    return parseColumnFilters(window.localStorage.getItem(COLUMN_FILTERS_KEY));
  } catch {
    return {};
  }
}

/** Persist the header conditions; failures only cost them on reload. */
function saveColumnFilters() {
  try {
    window.localStorage.setItem(COLUMN_FILTERS_KEY, JSON.stringify(state.columnFilters));
  } catch {
    // Storage is unavailable: the conditions last for this page view.
  }
}

/**
 * @param {number} value a width read from storage or a drag
 * @returns {number} the width a column can honour, clamped to 64-900 px
 */
function clampColumnWidth(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 64;
  return Math.min(900, Math.max(64, Math.round(number)));
}

/**
 * @param {string | null} raw the JSON stored under COL_WIDTHS_KEY
 * @returns {Record<string, number>} every usable `columnId -> px` pair
 */
function parseColWidths(raw) {
  if (typeof raw !== 'string' || raw === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const widths = {};
  for (const [id, value] of Object.entries(parsed)) {
    if (typeof value === 'number' && Number.isFinite(value)) widths[id] = clampColumnWidth(value);
  }
  return widths;
}

/**
 * @param {string | null} raw the ratio stored under SPLIT_KEY
 * @returns {number} the list share of the workspace, clamped to 0.2-0.8 and rounded to four decimals
 */
function parseSplitRatio(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return 0.34;
  const number = Number(raw);
  if (!Number.isFinite(number)) return 0.34;
  const clamped = Math.min(0.8, Math.max(0.2, number));
  return Math.round(clamped * 10000) / 10000;
}

/** @returns {Record<string, number>} the column widths the user dragged */
function readColWidths() {
  try {
    return parseColWidths(window.localStorage.getItem(COL_WIDTHS_KEY));
  } catch {
    return {};
  }
}

/** Persist the dragged column widths; failures only cost them on reload. */
function saveColWidths() {
  try {
    window.localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(state.colWidths));
  } catch {
    // Storage is unavailable: the widths last for this page view.
  }
}

/** @returns {number} the list share of the workspace the user last dragged */
function readSplitRatio() {
  try {
    return parseSplitRatio(window.localStorage.getItem(SPLIT_KEY));
  } catch {
    return parseSplitRatio(null);
  }
}

/** Persist the Cards-mode split; failures only cost it on reload. */
function saveSplitRatio() {
  try {
    window.localStorage.setItem(SPLIT_KEY, String(state.splitRatio));
  } catch {
    // Storage is unavailable: the split lasts for this page view.
  }
}

/** Push `state.splitRatio` into the layout's two flexible columns. */
function applySplitRatio() {
  const percent = Math.round(state.splitRatio * 100);
  dom.layout.style.setProperty('--split-list', `${percent}fr`);
  dom.layout.style.setProperty('--split-detail', `${100 - percent}fr`);
  dom.splitter.setAttribute('aria-valuenow', String(percent));
}

/**
 * @param {number} ratio the wanted list share
 * @returns {void} clamps, applies and persists the split ratio
 */
function nudgeSplit(ratio) {
  state.splitRatio = parseSplitRatio(String(ratio));
  applySplitRatio();
  saveSplitRatio();
}

/**
 * The splitter between the card list and the detail pane: drag it (or use the
 * arrow keys) to trade width between the two panes in Cards mode.
 */
function wireSplitter() {
  if (dom.splitter === null) return;
  dom.splitter.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const box = dom.layout.getBoundingClientRect();
    const styles = window.getComputedStyle(dom.layout);
    const padLeft = Number.parseFloat(styles.paddingLeft) || 0;
    const padRight = Number.parseFloat(styles.paddingRight) || 0;
    const left = box.left + padLeft;
    const width = Math.max(1, box.width - padLeft - padRight);
    if (typeof dom.splitter.setPointerCapture === 'function') {
      dom.splitter.setPointerCapture(event.pointerId);
    }
    dom.splitter.classList.add('is-dragging');
    document.body.classList.add('is-resizing');

    const move = (moveEvent) => {
      state.splitRatio = parseSplitRatio(String((moveEvent.clientX - left) / width));
      applySplitRatio();
    };
    const stop = () => {
      dom.splitter.removeEventListener('pointermove', move);
      dom.splitter.removeEventListener('pointerup', stop);
      dom.splitter.removeEventListener('pointercancel', stop);
      dom.splitter.classList.remove('is-dragging');
      document.body.classList.remove('is-resizing');
      saveSplitRatio();
    };
    dom.splitter.addEventListener('pointermove', move);
    dom.splitter.addEventListener('pointerup', stop);
    dom.splitter.addEventListener('pointercancel', stop);
  });
  dom.splitter.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') nudgeSplit(state.splitRatio - 0.02);
    else if (event.key === 'ArrowRight') nudgeSplit(state.splitRatio + 0.02);
    else if (event.key === 'Home') nudgeSplit(0.2);
    else if (event.key === 'End') nudgeSplit(0.8);
    else return;
    event.preventDefault();
  });
}

/** Build one show/hide checkbox per table column, once at boot, plus a reset. */
function renderColumnToggles() {
  dom.columnToggles.textContent = '';
  const columns = Array.isArray(state.meta.tableColumns) ? state.meta.tableColumns : [];
  for (const column of columns) {
    const label = el('label', { className: 'column-toggle' });
    const box = el('input', { attrs: { type: 'checkbox', id: `col-${column.id}` } });
    box.checked = !state.hiddenColumns.has(column.id);
    box.addEventListener('change', () => {
      if (box.checked) state.hiddenColumns.delete(column.id);
      else state.hiddenColumns.add(column.id);
      saveHiddenColumns();
      renderList();
    });
    label.appendChild(box);
    label.appendChild(el('span', { text: column.label }));
    dom.columnToggles.appendChild(label);
  }
  const reset = el('button', {
    className: 'button columns-reset',
    text: 'Show all',
    attrs: { type: 'button' },
  });
  reset.addEventListener('click', () => {
    state.hiddenColumns = new Set();
    saveHiddenColumns();
    for (const box of dom.columnToggles.querySelectorAll('input[type="checkbox"]')) box.checked = true;
    renderList();
  });
  dom.columnToggles.appendChild(reset);
}

/** @returns {{ id: string, label: string }[]} the columns to draw, in table order */
function visibleColumns() {
  const columns = Array.isArray(state.meta.tableColumns) ? state.meta.tableColumns : [];
  return columns.filter((column) => !state.hiddenColumns.has(column.id));
}

/**
 * @param {string} columnId
 * @returns {string} the sort id a click on this header would set, or "" when the header is not sortable
 */
function columnSortOf(columnId) {
  if (columnId === 'title') return 'title_asc';
  if (columnId === 'board') return 'board_asc';
  if (columnId === 'salary') return state.filters.sort === 'salary_asc' ? 'salary_asc' : 'salary_desc';
  if (columnId === 'sponsors') return state.filters.sort === 'sponsorship_asc' ? 'sponsorship_asc' : 'sponsorship_desc';
  if (columnId === 'posted') return 'posted_desc';
  if (columnId === 'deadline') return 'deadline_asc';
  return '';
}

/**
 * @param {string} columnId
 * @returns {'ascending' | 'descending' | 'none'} the aria-sort value for a header
 */
function columnSortState(columnId) {
  const sort = state.filters.sort;
  if (columnId === 'title' || columnId === 'board') return sort === columnSortOf(columnId) ? 'ascending' : 'none';
  if (columnId === 'posted') return sort === 'posted_desc' ? 'descending' : 'none';
  if (columnId === 'deadline') return sort === 'deadline_asc' ? 'ascending' : 'none';
  if (columnId === 'salary') {
    if (sort === 'salary_desc') return 'descending';
    if (sort === 'salary_asc') return 'ascending';
    return 'none';
  }
  if (columnId === 'sponsors') {
    if (sort === 'sponsorship_desc') return 'descending';
    if (sort === 'sponsorship_asc') return 'ascending';
    return 'none';
  }
  return 'none';
}

/** @param {string} columnId */
function pickColumnSort(columnId) {
  if (columnSortOf(columnId) === '') return;
  clearErrorBanner();
  if (columnId === 'salary') {
    state.filters.sort = state.filters.sort === 'salary_desc' ? 'salary_asc' : 'salary_desc';
  } else if (columnId === 'sponsors') {
    state.filters.sort = state.filters.sort === 'sponsorship_asc' ? 'sponsorship_desc' : 'sponsorship_asc';
  } else {
    state.filters.sort = columnSortOf(columnId);
  }
  renderFilters();
  loadJobs();
}

/**
 * @param {{ value: string, label: string }[]} options
 * @param {string} value the option to select
 * @param {(value: string) => void} onPick
 * @returns {HTMLElement}
 */
function cellSelect(options, value, onPick) {
  const select = el('select', { className: 'cell-select', attrs: { 'aria-label': 'Edit cell' } });
  for (const option of options) {
    const node = el('option', { text: option.label, attrs: { value: option.value } });
    if (option.value === value) node.selected = true;
    select.appendChild(node);
  }
  select.value = value;
  select.addEventListener('change', () => onPick(select.value));
  return select;
}

/**
 * Save one inline cell edit straight to browser storage, then repaint from the
 * stored truth so a rejected value never sticks. Setting the Stage cell to
 * Rejected archives the job, so the list says where it went.
 * @param {number} id
 * @param {Record<string, any>} patch
 */
function applyCellPatch(id, patch) {
  clearErrorBanner();
  let updated;
  try {
    updated = updateJob(state.data, id, patch);
  } catch (error) {
    reportError(error, 'jobs');
    loadJobs();
    return;
  }
  persist();
  if (state.selectedId === id) loadDetail(id);
  loadBoards();
  loadJobs();
  if (patch.stage === 'rejected') announceArchived(updated);
}

/** @param {any} job @returns {HTMLElement} */
function titleCell(job) {
  const wrapper = el('div', { className: 'cell-title-wrap' });
  const button = el('button', { className: 'cell-title', text: job.title, attrs: { type: 'button' } });
  button.title = job.url !== null ? job.url : job.title;
  button.addEventListener('click', () => selectJob(job.id, { focusHeading: true }));
  const inspect = el('button', {
    className: 'cell-inspect',
    text: '▸',
    attrs: { type: 'button', 'aria-label': `Inspect ${job.title}`, title: 'Open the inspector' },
  });
  inspect.addEventListener('click', () => selectJob(job.id, { focusHeading: true }));
  wrapper.appendChild(button);
  wrapper.appendChild(inspect);
  if (isNewAlert(job)) {
    wrapper.appendChild(el('span', {
      className: 'new-alert-dot',
      attrs: { role: 'img', 'aria-label': 'New alert', title: 'Pulled from a job-alert email and not opened yet' },
    }));
  }
  wrapper.appendChild(rowDeleteButton(job, 'cell-delete'));
  return wrapper;
}

/** @param {any} job @returns {HTMLElement} */
function jobLinkCell(job) {
  if (job.url === null) return el('span', { text: '—' });
  return el('a', {
    className: 'external-link',
    text: '↗',
    attrs: {
      href: job.url,
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-label': `Open the posting for ${job.title} in a new tab`,
      title: 'Open the posting',
    },
  });
}

/**
 * The wording of a row's parse report for the inspector and the tooltips: the
 * status in words and the confidence in percent, or "" when the row was never
 * parsed.
 * @param {any} job
 * @returns {string}
 */
function parseReportText(job) {
  const status = typeof job.parseStatus === 'string' ? job.parseStatus : '';
  if (status === '') return '';
  const label = PARSE_STATUS_LABELS[status] ?? status;
  const confidence = typeof job.parseConfidence === 'number' && Number.isFinite(job.parseConfidence)
    ? ` · ${Math.round(job.parseConfidence * 100)}%`
    : '';
  return `${label}${confidence}`;
}

/** @param {any} job @returns {HTMLElement} */
function boardCell(job) {
  const presets = boardPresetsOf(state.meta).filter((preset) => preset.key !== 'other');
  const current = recordBoardLabel(job);
  const manualKey = boardChoiceFromJob(job, boardPresetsOf(state.meta));
  const options = [{ value: '', label: '—' }];
  for (const preset of presets) options.push({ value: preset.key, label: shortBoardLabel(preset.label) });
  let selected = '';
  if (current !== '') {
    if (job.sourceBoardManual === true && manualKey !== '' && manualKey !== 'other') {
      selected = manualKey;
    } else {
      options.push({ value: 'current', label: shortBoardLabel(current) });
      selected = 'current';
    }
  }
  const select = cellSelect(options, selected, (value) => {
    if (value === selected) return;
    if (value === '' || value === 'current') applyCellPatch(job.id, { sourceBoard: '' });
    else applyCellPatch(job.id, { sourceBoard: value });
  });
  if (current !== '' && shortBoardLabel(current) !== current) select.title = current;
  const wrapper = el('div', { className: 'cell-board' });
  wrapper.appendChild(select);
  const url = boardUrlOf(job);
  if (url !== '') {
    wrapper.appendChild(el('a', {
      className: 'external-link',
      text: '↗',
      attrs: { href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Open board' },
    }));
  }
  return wrapper;
}

/**
 * The Salary cell: a dropdown of the $10,000 buckets from "$10k–$20k" up to
 * "$190k–$200k" plus "Unknown". A stored salary text maps into the bucket its
 * parsed amount falls in, and picking a bucket stores that bucket's label, so
 * the cell, the filter and the sorts all read the same text. No typing.
 * @param {any} job
 * @returns {HTMLElement}
 */
function salaryCell(job) {
  const bucket = salaryBucketOfText(job.salary);
  const selected = bucket === null ? '' : bucket.label;
  const options = [{ value: '', label: 'Unknown' }];
  for (const range of state.meta.salaryRanges) options.push({ value: range.label, label: range.label });
  const select = cellSelect(options, selected, (value) => {
    if (value === selected) return;
    applyCellPatch(job.id, { salary: value });
  });
  if (typeof job.salary === 'string' && job.salary !== '' && job.salary !== selected) select.title = job.salary;
  return select;
}

/**
 * The Location cell: a dropdown of "Unknown", "Remote" and the 50 states with
 * DC. A stored location picks the state it names ("Austin, TX" -> Texas), and
 * picking a state stores its name. No typing.
 * @param {any} job
 * @returns {HTMLElement}
 */
function locationCell(job) {
  const selected = locationChoiceOf(job.location);
  const select = cellSelect(US_LOCATION_CELL_OPTIONS, selected, (value) => {
    if (value === selected) return;
    applyCellPatch(job.id, { location: locationValueOf(value) });
  });
  if (typeof job.location === 'string' && job.location !== '' && locationValueOf(selected) !== job.location) {
    select.title = job.location;
  }
  return select;
}

/** @param {any} job @returns {HTMLElement} */
function stageCell(job) {
  const options = state.meta.stages.map((stage) => ({ value: stage.id, label: stage.label }));
  return cellSelect(options, job.stage, (value) => {
    if (value === job.stage) return;
    applyCellPatch(job.id, { stage: value });
  });
}

/** @param {any} job @returns {HTMLElement} */
function contractCell(job) {
  const value = job.isContract !== true ? 'no' : (job.contractDurationMonths === 12 ? '12m' : 'yes');
  const options = [
    { value: 'no', label: 'No' },
    { value: 'yes', label: 'Yes' },
    { value: '12m', label: 'Yes (12m)' },
  ];
  return cellSelect(options, value, (picked) => {
    if (picked === value) return;
    if (picked === 'no') applyCellPatch(job.id, { isContract: false, contractDurationMonths: null });
    else if (picked === '12m') applyCellPatch(job.id, { isContract: true, contractDurationMonths: 12 });
    else applyCellPatch(job.id, { isContract: true, contractDurationMonths: null });
  });
}

/** @param {any} job @returns {HTMLElement} */
function optCptCell(job) {
  const value = typeof job.optCptStatus === 'string' ? job.optCptStatus : 'unknown';
  const options = [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
    { value: 'unknown', label: 'Unknown' },
  ];
  return cellSelect(options, value, (picked) => {
    if (picked === value) return;
    applyCellPatch(job.id, { optCptStatus: picked });
  });
}

/** @param {any} job @returns {HTMLElement} */
function sponsorsCell(job) {
  const value = typeof job.sponsorshipStatus === 'string' ? job.sponsorshipStatus : 'unknown';
  return cellSelect(SPONSORSHIP_OPTIONS, value, (picked) => {
    if (picked === value) return;
    applyCellPatch(job.id, { sponsorshipStatus: picked });
  });
}

/**
 * A read-only cell of one academic field: the value the record states, or a
 * dash when it states nothing, with the full text as the tooltip so a clipped
 * cell still tells its story.
 * @param {any} job
 * @param {'pis' | 'department' | 'university' | 'expectedStartDate' | 'duration' | 'extensionRange'} field
 * @returns {HTMLElement}
 */
function academicCell(job, field) {
  const value = academicValuesOf(job)[field];
  const text = value === '' ? '—' : value;
  const span = el('span', { className: 'cell-clip', text });
  if (value === '') {
    const report = parseReportText(job);
    const snippet = typeof job.parseSnippet === 'string' ? job.parseSnippet : '';
    span.title = report === '' ? text : `${report}${snippet === '' ? '' : ` — ${snippet}`}`;
  } else {
    span.title = text;
  }
  return span;
}

/**
 * The one compact line a card prints when a record is an academic role: the
 * PI(s), the department and the university, then the term it runs for. A record
 * with no academic detail at all prints nothing.
 * @param {any} job
 * @returns {string}
 */
function academicLine(job) {
  if (!hasAcademicFields(job)) return '';
  const values = academicValuesOf(job);
  const parts = [];
  if (values.pis !== '') parts.push(values.pis);
  if (values.department !== '') parts.push(values.department);
  if (values.university !== '') parts.push(values.university);
  const term = [values.expectedStartDate, values.duration].filter((part) => part !== '').join(' · ');
  if (term !== '') parts.push(term);
  if (values.extensionRange !== '') parts.push(values.extensionRange);
  return parts.join(' · ');
}

/**
 * How long ago a job was posted, in words.
 * @param {any} job
 * @returns {string} "Today", "3d ago", or "" when the job carries no posted date
 */
function postedText(job) {
  const value = job !== null && typeof job === 'object' ? job.postedOn : null;
  const age = typeof value === 'string' && value !== '' ? daysSince(value) : null;
  if (age === null) return '';
  return age === 0 ? 'Today' : `${age}d ago`;
}

/**
 * The compact badge a deadline earns: expired, due today, or days left.
 * @param {any} job
 * @returns {{ value: string, left: number, label: string, className: string } | null}
 *   null when the job carries no deadline
 */
function deadlineInfo(job) {
  const value = job !== null && typeof job === 'object' ? job.applicationDeadline : null;
  if (typeof value !== 'string' || value === '') return null;
  const left = daysUntil(value);
  if (left === null) return null;
  if (left < 0) return { value, left, label: 'Expired', className: 'badge-deadline-expired' };
  if (left === 0) return { value, left, label: 'Due today', className: 'badge-deadline-today' };
  if (left <= 7) return { value, left, label: `${left}d left`, className: 'badge-deadline-soon' };
  return { value, left, label: `${left}d left`, className: 'badge-deadline-upcoming' };
}

/**
 * An inline date input wired to one date field of a job.
 * @param {any} job
 * @param {'postedOn' | 'applicationDeadline'} field
 * @param {string} label the accessible name of the input
 * @returns {HTMLElement}
 */
function dateCellInput(job, field, label) {
  const current = typeof job[field] === 'string' ? job[field] : '';
  const input = el('input', { className: 'cell-input cell-date', attrs: { type: 'date', 'aria-label': label } });
  input.value = current;
  input.addEventListener('change', () => {
    if (input.value === current) return;
    applyCellPatch(job.id, { [field]: input.value === '' ? null : input.value });
  });
  return input;
}

/** @param {any} job @returns {HTMLElement} */
function postedCell(job) {
  const wrapper = el('div', { className: 'cell-date-wrap' });
  wrapper.appendChild(dateCellInput(job, 'postedOn', 'Posted on'));
  const text = postedText(job);
  if (text !== '') wrapper.appendChild(el('span', { className: 'cell-note', text }));
  return wrapper;
}

/** @param {any} job @returns {HTMLElement} */
function deadlineCell(job) {
  const wrapper = el('div', { className: 'cell-date-wrap' });
  wrapper.appendChild(dateCellInput(job, 'applicationDeadline', 'Application deadline'));
  const info = deadlineInfo(job);
  if (info !== null) {
    wrapper.appendChild(el('span', { className: `badge badge-deadline ${info.className}`, text: info.label }));
  }
  return wrapper;
}

/**
 * @param {string} columnId
 * @param {any} job
 * @returns {HTMLElement}
 */
function cellFor(columnId, job) {
  if (columnId === 'title') return titleCell(job);
  if (columnId === 'board') return boardCell(job);
  if (columnId === 'jobUrl') return jobLinkCell(job);
  if (columnId === 'posted') return postedCell(job);
  if (columnId === 'deadline') return deadlineCell(job);
  if (columnId === 'salary') return salaryCell(job);
  if (columnId === 'location') return locationCell(job);
  if (columnId === 'isContract') return contractCell(job);
  if (columnId === 'optCpt') return optCptCell(job);
  if (columnId === 'sponsors') return sponsorsCell(job);
  if (columnId === 'stage') return stageCell(job);
  if (columnId === 'responsibilities') {
    const text = typeof job.responsibilities === 'string' && job.responsibilities !== ''
      ? job.responsibilities.replace(/\s+/g, ' ')
      : '—';
    const span = el('span', { className: 'cell-clip', text });
    span.title = text;
    return span;
  }
  if (columnId === 'minYearsExp') {
    return el('span', { text: job.minYearsExp === null || job.minYearsExp === undefined ? '—' : String(job.minYearsExp) });
  }
  if (columnId === 'pis') return academicCell(job, 'pis');
  if (columnId === 'department') return academicCell(job, 'department');
  if (columnId === 'university') return academicCell(job, 'university');
  if (columnId === 'expectedStartDate') return academicCell(job, 'expectedStartDate');
  if (columnId === 'duration') return academicCell(job, 'duration');
  if (columnId === 'extensionRange') return academicCell(job, 'extensionRange');
  return el('span', { text: '' });
}

/**
 * @param {string} columnId
 * @returns {number} the dragged width for a column, or its spreadsheet default
 */
function columnWidthOf(columnId) {
  const stored = state.colWidths[columnId];
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
  return COLUMN_WIDTHS[columnId] ?? FALLBACK_COLUMN_WIDTH;
}

/**
 * Size the sheet from the visible columns: every column carries its pixel width
 * (a drag, or the spreadsheet default) and the sheet itself is always 100% wide,
 * so the columns stretch in proportion to fill the pane at any viewport. Only
 * when the widths add up to more than the pane does `#table-wrap` scroll
 * sideways, which keeps a dragged column exact instead of clipping it.
 */
function applyColumnWidths() {
  for (const column of visibleColumns()) {
    const col = dom.colRefs.get(column.id);
    if (col !== undefined) col.style.width = `${columnWidthOf(column.id)}px`;
  }
}

/**
 * Rebuild the <colgroup> that carries the column widths at the front of the table.
 * @param {{ id: string, label: string }[]} columns
 */
function renderColumnGroup(columns) {
  dom.colRefs.clear();
  const group = el('colgroup');
  for (const column of columns) {
    const col = el('col');
    col.dataset.col = column.id;
    dom.colRefs.set(column.id, col);
    group.appendChild(col);
  }
  const previous = dom.table.querySelector('colgroup');
  if (previous !== null) previous.remove();
  dom.table.insertBefore(group, dom.tableHead);
  applyColumnWidths();
}

/**
 * The drag handle on a header cell's right edge: drag to set the column width,
 * double-click to return to the default. Widths live in localStorage.
 * @param {{ id: string, label: string }} column
 * @returns {HTMLElement}
 */
function columnResizer(column) {
  const handle = el('span', {
    className: 'col-resizer',
    attrs: {
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': `Resize ${column.label} column`,
    },
  });
  handle.title = 'Drag to resize · double-click to reset';
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const th = handle.parentElement;
    const startX = event.clientX;
    const startWidth = th === null ? columnWidthOf(column.id) : th.getBoundingClientRect().width;
    if (typeof handle.setPointerCapture === 'function') handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing');
    const move = (moveEvent) => {
      state.colWidths[column.id] = clampColumnWidth(startWidth + (moveEvent.clientX - startX));
      applyColumnWidths();
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      handle.classList.remove('is-dragging');
      document.body.classList.remove('is-resizing');
      saveColWidths();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  });
  handle.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    delete state.colWidths[column.id];
    saveColWidths();
    renderList();
  });
  return handle;
}

/**
 * @param {string} columnId
 * @returns {string} the header wording of a table column, or the id when the column is not listed
 */
function columnLabelOf(columnId) {
  const columns = Array.isArray(state.meta.tableColumns) ? state.meta.tableColumns : [];
  const column = columns.find((item) => item.id === columnId);
  return column !== undefined && typeof column.label === 'string' ? column.label : columnId;
}

/**
 * @param {string} columnId
 * @returns {string} the active condition in words, for the header tooltip, or "" when there is none
 */
function columnConditionText(columnId) {
  const condition = state.columnFilters[columnId];
  if (condition === undefined) return '';
  const rule = COLUMN_FILTER_OPERATOR_LABELS[condition.op] ?? condition.op;
  return condition.value === '' ? rule : `${rule} ${condition.value}`;
}

/**
 * The small button on a header that opens its condition menu. It is marked and
 * names the condition once one is active, so a narrowing rule can always be
 * seen on the column it belongs to.
 * @param {{ id: string, label: string }} column
 * @returns {HTMLElement}
 */
function columnConditionButton(column) {
  const active = state.columnFilters[column.id] !== undefined;
  const open = state.columnMenu === column.id;
  const label = columnLabelOf(column.id);
  const button = el('button', {
    className: active ? 'th-condition is-active' : 'th-condition',
    text: '▾',
    attrs: {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': open ? 'true' : 'false',
      'aria-label': active ? `Filter ${label}: ${columnConditionText(column.id)}` : `Filter ${label}`,
    },
  });
  button.title = active ? `${label} column: ${columnConditionText(column.id)}` : `Filter ${label}`;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleColumnMenu(column.id);
  });
  return button;
}

/**
 * The condition menu a header opens: the rules the column offers, a value box
 * that fits the column's kind, and Clear once a condition is set. The menu is
 * rebuilt from `state.columnFilters`, so it always shows what the list shows.
 * @param {{ id: string, label: string }} column
 * @returns {HTMLElement}
 */
function columnConditionMenu(column) {
  const condition = state.columnFilters[column.id] ?? null;
  const label = columnLabelOf(column.id);
  const kind = columnFilterKindOf(column.id);
  const menu = el('div', {
    className: 'col-filter',
    attrs: { role: 'dialog', 'aria-label': `${label} condition` },
  });

  const opSelect = el('select', {
    className: 'col-filter-op',
    attrs: { 'aria-label': `${label} rule` },
  });
  opSelect.appendChild(el('option', { text: 'No condition', attrs: { value: '' } }));
  for (const operator of columnFilterOperatorsFor(column.id)) {
    opSelect.appendChild(el('option', { text: operator.label, attrs: { value: operator.id } }));
  }
  opSelect.value = condition === null ? '' : condition.op;

  const input = el('input', {
    className: 'col-filter-value',
    attrs: {
      type: kind === 'date' ? 'date' : ((kind === 'number' || kind === 'money') ? 'number' : 'text'),
      'aria-label': `${label} value`,
    },
  });
  if (kind === 'number' || kind === 'money') input.setAttribute('step', 'any');
  input.value = condition === null ? '' : String(condition.value);

  const opRow = el('label', { className: 'col-filter-row' });
  opRow.appendChild(el('span', { text: 'Rule' }));
  opRow.appendChild(opSelect);
  const valueRow = el('label', { className: 'col-filter-row' });
  valueRow.appendChild(el('span', { text: 'Value' }));
  valueRow.appendChild(input);
  valueRow.hidden = opSelect.value === '' || !columnFilterNeedsValue(opSelect.value);
  menu.appendChild(opRow);
  menu.appendChild(valueRow);

  opSelect.addEventListener('change', () => {
    const picked = opSelect.value;
    if (picked === '') {
      removeColumnCondition(column.id);
      return;
    }
    const needsValue = columnFilterNeedsValue(picked);
    valueRow.hidden = !needsValue;
    if (!needsValue) {
      applyColumnCondition(column.id, picked, '');
      return;
    }
    if (input.value.trim() === '') input.focus();
    else applyColumnCondition(column.id, picked, input.value);
  });
  input.addEventListener('change', () => {
    if (opSelect.value === '') return;
    if (input.value.trim() === '') {
      removeColumnCondition(column.id);
      return;
    }
    applyColumnCondition(column.id, opSelect.value, input.value);
  });

  if (condition !== null) {
    const clear = el('button', {
      className: 'button col-filter-clear',
      text: 'Clear',
      attrs: { type: 'button' },
    });
    clear.addEventListener('click', (event) => {
      event.stopPropagation();
      removeColumnCondition(column.id);
    });
    menu.appendChild(clear);
  }
  return menu;
}

/**
 * Draw the open condition menu under its header button. The menu hangs off the
 * page body with a fixed position, so the scrolling box of the table can never
 * clip it and a short list still shows the whole menu.
 */
function renderColumnMenu() {
  if (dom.columnMenu !== null) {
    dom.columnMenu.remove();
    dom.columnMenu = null;
  }
  if (state.columnMenu === null) return;
  const columns = Array.isArray(state.meta.tableColumns) ? state.meta.tableColumns : [];
  const column = columns.find((item) => item.id === state.columnMenu);
  if (column === undefined) return;
  const button = dom.tableHead.querySelector(`th[data-col="${column.id}"] .th-condition`);
  if (button === null) return;
  const menu = columnConditionMenu(column);
  const box = button.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.left, window.innerWidth - 248));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(box.bottom + 4)}px`;
  document.body.appendChild(menu);
  dom.columnMenu = menu;
}

/** @param {string} columnId open that column's condition menu, or close it when it is already open */
function toggleColumnMenu(columnId) {
  state.columnMenu = state.columnMenu === columnId ? null : columnId;
  renderList();
}

/** Close the open condition menu, if there is one. */
function closeColumnMenu() {
  if (state.columnMenu === null) return;
  state.columnMenu = null;
  renderList();
}

/**
 * Put one condition into the view state and repaint the list. A value the rules
 * of the column refuse (a salary that is not an amount, a day that is not a
 * date) is reported in the banner and leaves the list as it was; an empty value
 * clears the condition.
 * @param {string} columnId
 * @param {string} op the rule the menu has selected
 * @param {string} rawValue the text of the value box
 */
function applyColumnCondition(columnId, op, rawValue) {
  clearErrorBanner();
  let condition;
  try {
    condition = normalizeColumnFilters({ [columnId]: { op, value: rawValue } })[columnId] ?? null;
  } catch {
    const hint = columnFilterValueHint(columnFilterKindOf(columnId));
    showBanner(`${columnLabelOf(columnId)} needs ${hint}.`, 'error', 'jobs');
    return;
  }
  if (condition === null) {
    removeColumnCondition(columnId);
    return;
  }
  state.columnFilters[columnId] = condition;
  saveColumnFilters();
  loadJobs();
}

/** @param {string} columnId drop the condition on that column and repaint the list */
function removeColumnCondition(columnId) {
  clearErrorBanner();
  if (!(columnId in state.columnFilters)) return;
  delete state.columnFilters[columnId];
  saveColumnFilters();
  loadJobs();
}

/**
 * The compact ✕ every row carries in both views, so one saved job can be removed
 * without opening it. It asks first, exactly like the Delete button in the
 * detail pane, and the Archive view says "permanently" in its question.
 * @param {any} job
 * @param {string} className the small button style of the view it sits in
 * @returns {HTMLElement}
 */
function rowDeleteButton(job, className) {
  const button = el('button', {
    className,
    text: '✕',
    attrs: { type: 'button', 'aria-label': `Delete ${job.title}`, title: 'Delete this job' },
  });
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    deleteJobConfirmed(job);
  });
  return button;
}

/** Draw the table for `state.jobs`: sticky headers, one row per job, cells editable. */
function renderTable() {
  const columns = visibleColumns();
  renderColumnGroup(columns);

  const headRow = el('tr');
  for (const column of columns) {
    const label = columnLabelOf(column.id);
    const th = el('th', { attrs: { scope: 'col' } });
    th.dataset.col = column.id;
    const head = el('div', { className: 'th-head' });
    if (columnSortOf(column.id) === '') {
      head.appendChild(el('span', { className: 'th-label', text: label }));
    } else {
      th.setAttribute('aria-sort', columnSortState(column.id));
      const button = el('button', { className: 'th-sort', text: label, attrs: { type: 'button' } });
      button.addEventListener('click', () => pickColumnSort(column.id));
      head.appendChild(button);
    }
    head.appendChild(columnConditionButton(column));
    th.appendChild(head);
    th.appendChild(columnResizer(column));
    headRow.appendChild(th);
  }
  dom.tableHead.appendChild(headRow);
  renderColumnMenu();

  for (const job of state.jobs) {
    const row = el('tr');
    if (isNewAlert(job)) row.classList.add('is-new-alert');
    row.dataset.tone = toneOf(job);
    for (const column of columns) {
      const td = el('td');
      td.appendChild(cellFor(column.id, job));
      row.appendChild(td);
    }
    dom.tableBody.appendChild(row);
  }
}

/** @param {any} job @returns {HTMLElement} */
function renderRow(job) {
  const item = el('li', { className: 'job-row' });
  if (isNewAlert(job)) item.classList.add('is-new-alert');
  item.dataset.tone = toneOf(job);
  const button = el('button', { className: 'row', attrs: { type: 'button' } });
  if (state.mode !== 'new' && job.id === state.selectedId) button.setAttribute('aria-current', 'true');

  const title = el('span', { className: 'row-title', text: job.title });
  if (job.url !== null) title.title = job.url;

  const line2 = el('span', { className: 'row-line2' });
  line2.appendChild(el('span', { className: 'row-company', text: rowCompany(job) }));
  line2.appendChild(stageBadge(job.stage));
  const board = recordBoardLabel(job);
  if (board !== '') line2.appendChild(boardBadge(board));
  if (isNewAlert(job)) line2.appendChild(el('span', { className: 'badge badge-new-alert', text: 'New alert' }));

  const line3 = el('span', { className: 'row-line3' });
  line3.appendChild(el('span', { className: 'row-time', text: `updated ${relativeTime(job.updatedAt)}` }));
  if (job.nextActionOn !== null) {
    const next = el('span', { className: 'row-next', text: `next: ${job.nextActionOn}` });
    if (isOverdue(job)) {
      next.classList.add('overdue');
      next.title = 'Next action is overdue';
    }
    line3.appendChild(next);
  }
  const deadline = deadlineInfo(job);
  if (deadline !== null) {
    line3.appendChild(el('span', {
      className: `badge badge-deadline ${deadline.className}`,
      text: `Deadline ${deadline.value} · ${deadline.label}`,
    }));
  }

  button.appendChild(title);
  button.appendChild(line2);
  const academic = academicLine(job);
  if (academic !== '') button.appendChild(el('span', { className: 'row-line-academic', text: academic }));
  button.appendChild(line3);
  button.addEventListener('click', (event) => {
    selectJob(job.id, { focusHeading: event.detail === 0 });
  });
  item.appendChild(button);
  item.appendChild(rowDeleteButton(job, 'row-delete'));
  return item;
}

/** @param {any} job @returns {string} */
function rowCompany(job) {
  if (job.company !== '') return job.company;
  if (job.url !== null) {
    const host = hostOf(job.url);
    if (host !== '') return host;
  }
  return 'No company';
}

/** @param {string} stageId @returns {HTMLElement} */
function stageBadge(stageId) {
  return el('span', { className: `badge badge-${stageId}`, text: stageLabel(stageId) });
}

/** @param {string} board @returns {HTMLElement} */
function boardBadge(board) {
  const label = shortBoardLabel(board);
  const badge = el('span', { className: 'badge badge-board', text: label === '' ? board : label });
  if (label !== board) badge.title = board;
  return badge;
}

/**
 * The board label of a job, or `''` when it is unknown. Tolerates an API that
 * does not send `sourceBoard` at all, so an older server can never paint an
 * empty badge or a blank detail row.
 * @param {any} job
 * @returns {string}
 */
function boardOf(job) {
  return typeof job.sourceBoard === 'string' ? job.sourceBoard : '';
}

/**
 * The preset boards the page knows about; an older payload without the list
 * yields `[]`, so the select only offers its empty option instead of crashing.
 * @param {any} meta
 * @returns {{ key: string, label: string }[]}
 */
function boardPresetsOf(meta) {
  return meta !== null && typeof meta === 'object' && Array.isArray(meta.boardPresets) ? meta.boardPresets : [];
}

/**
 * The board link of a job, only when it is a real http or https URL.
 * @param {any} job
 * @returns {string}
 */
function boardUrlOf(job) {
  const raw = job !== null && typeof job === 'object' ? job.sourceBoardUrl : '';
  const url = typeof raw === 'string' ? raw.trim() : '';
  return /^https?:\/\//i.test(url) ? url : '';
}

/**
 * The Job Board select value for a job: "" when the board was attributed
 * automatically, the preset key when the label matches a preset, else "other".
 * @param {any} job
 * @param {any[]} presets
 * @returns {string}
 */
function boardChoiceFromJob(job, presets) {
  if (job === null || typeof job !== 'object' || job.sourceBoardManual !== true) return '';
  const label = typeof job.sourceBoard === 'string' ? job.sourceBoard.toLowerCase() : '';
  const list = Array.isArray(presets) ? presets : [];
  for (const preset of list) {
    if (preset === null || typeof preset !== 'object') continue;
    if (typeof preset.key !== 'string' || typeof preset.label !== 'string') continue;
    if (preset.label.toLowerCase() === label) return preset.key;
  }
  return 'other';
}

/**
 * The board fields a save sends: nothing at all when the board part of the
 * draft did not change, so editing the notes never clears an attributed board.
 * @param {any} draft
 * @param {any} baseline
 * @returns {Record<string, string>}
 */
function boardPayload(draft, baseline) {
  const base = baseline !== null && typeof baseline === 'object' ? baseline : {};
  const unchanged = draft.boardChoice === base.boardChoice
    && draft.boardName === base.boardName
    && draft.boardUrl === base.boardUrl;
  if (unchanged) return {};
  if (draft.boardChoice === 'other') {
    return { sourceBoard: 'other', customBoardName: draft.boardName, customBoardUrl: draft.boardUrl.trim() };
  }
  if (draft.boardChoice === '') return { sourceBoard: '' };
  return { sourceBoard: draft.boardChoice };
}

/**
 * The Board value in the detail pane: the label itself is a link when the job
 * carries an http or https board URL.
 * @param {any} job
 * @param {string} board
 * @returns {HTMLElement}
 */
function boardValue(job, board) {
  const url = boardUrlOf(job);
  if (url === '') return el('span', { text: board });
  return el('a', {
    className: 'external-link',
    text: board,
    attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' },
  });
}

/**
 * True when the detail pane should be on screen. Cards mode keeps the classic
 * master-detail split; Table mode gives the whole workspace to the sheet and only
 * slides the pane in as an inspector when the user asked for it (or is typing in
 * a form, which must never be hidden).
 * @returns {boolean}
 */
function detailVisible() {
  if (state.mode === 'new' || state.mode === 'edit') return true;
  if (state.view === 'table') return state.inspectorOpen;
  return state.mode !== 'none';
}

/** The slide-over header the inspector carries in Table mode. @returns {HTMLElement} */
function inspectorBar() {
  const bar = el('div', { className: 'inspector-bar' });
  bar.appendChild(el('span', { className: 'inspector-title', text: 'Inspector' }));
  const close = el('button', {
    className: 'button inspector-close',
    text: '✕',
    attrs: { type: 'button', 'aria-label': 'Close inspector', title: 'Close the inspector' },
  });
  close.addEventListener('click', closeInspector);
  bar.appendChild(close);
  return bar;
}

/**
 * Close the Table-mode inspector: an open form is cancelled first, otherwise the
 * slide-over simply goes away and the sheet gets the full width back.
 */
function closeInspector() {
  if (state.mode === 'edit' || state.mode === 'new') {
    cancelEdit();
    return;
  }
  clearErrorBanner();
  state.inspectorOpen = false;
  state.status = null;
  renderAll();
}

function renderDetail() {
  const pane = dom.detailPane;
  pane.textContent = '';
  saveButton = null;
  const visible = detailVisible();
  pane.classList.toggle('is-collapsed', !visible);

  if (state.view === 'table') {
    if (!visible) return;
    pane.appendChild(inspectorBar());
  }

  if (state.mode === 'none') {
    if (state.jobs.length === 0 && !filtersActive()) {
      pane.appendChild(emptyStateBlock(false, state.archiveView));
    } else {
      pane.appendChild(el('p', { className: 'detail-idle', text: 'Select a job from the list.' }));
    }
    return;
  }
  if (state.mode === 'view') {
    if (state.detail === null) {
      pane.appendChild(el('p', { className: 'detail-idle', text: 'Select a job from the list.' }));
      return;
    }
    renderView(pane);
    return;
  }
  renderForm(pane);
}

/**
 * @param {HTMLElement} dl
 * @param {string} label
 * @param {HTMLElement} valueNode
 * @param {HTMLElement | null} [labelNode]
 * @returns {{ dt: HTMLElement, dd: HTMLElement }}
 */
function addRow(dl, label, valueNode, labelNode = null) {
  const dt = el('dt');
  if (labelNode === null) dt.textContent = label;
  else dt.appendChild(labelNode);
  const dd = el('dd');
  dd.appendChild(valueNode);
  dl.appendChild(dt);
  dl.appendChild(dd);
  return { dt, dd };
}

/**
 * @param {HTMLElement} dl
 * @param {string} label
 * @param {string} value
 */
function addTextRow(dl, label, value) {
  addRow(dl, label, el('span', { text: value }));
}

/** @param {string} url @returns {HTMLElement} */
function externalLink(url) {
  return el('a', {
    className: 'external-link',
    text: 'Open ↗',
    attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' },
  });
}

/** @param {string} id @param {string} value @param {boolean} disabled @returns {HTMLElement} */
function stageSelect(id, value, disabled) {
  const select = el('select', { attrs: { id } });
  select.disabled = disabled;
  for (const stage of state.meta.stages) {
    const option = el('option', { text: stage.label, attrs: { value: stage.id } });
    if (stage.id === value) option.selected = true;
    select.appendChild(option);
  }
  select.addEventListener('change', () => handleStageChange(select.value));
  return select;
}

/** @param {any} job @returns {HTMLElement} */
function nextActionValue(job) {
  const wrapper = el('div');
  if (job.nextActionOn !== null) {
    wrapper.appendChild(el('span', { text: job.nextActionOn }));
    if (isOverdue(job)) {
      wrapper.appendChild(el('p', { className: 'overdue-hint', text: `Overdue since ${job.nextActionOn}` }));
    }
  }
  return wrapper;
}

/** @param {any[]} events @returns {string} */
function historyLine(events) {
  return events.map((event) => stageLabel(event.toStage)).join(' → ');
}

/** The keys of the inspector's disclosure blocks, in the order they are drawn. */
const DISCLOSURE_KEYS = Object.freeze(['academic', 'provenance']);

/**
 * One disclosure block of the inspector: a plain button that opens a group of
 * detail on request, so the face of the pane keeps only the core rows. The open
 * state lives in `state.disclosures`, so a repaint (a save, a stage change) never
 * slams an open block shut again, and both blocks start closed.
 * @param {'academic' | 'provenance'} key
 * @param {string} label
 * @param {HTMLElement} block
 * @returns {HTMLElement}
 */
function disclosure(key, label, block) {
  const open = state.disclosures[key] === true;
  const wrapper = el('section', { className: 'detail-disclosure' });
  const toggle = el('button', {
    className: 'button disclosure-toggle',
    attrs: {
      type: 'button',
      'aria-expanded': open ? 'true' : 'false',
      'aria-controls': `disclosure-${key}`,
    },
  });
  const mark = el('span', { className: 'disclosure-mark', text: open ? '▾' : '▸' });
  toggle.appendChild(mark);
  toggle.appendChild(el('span', { className: 'disclosure-label', text: label }));
  block.id = `disclosure-${key}`;
  block.hidden = !open;
  toggle.addEventListener('click', () => {
    const next = state.disclosures[key] !== true;
    state.disclosures[key] = next;
    toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    mark.textContent = next ? '▾' : '▸';
    block.hidden = !next;
  });
  wrapper.appendChild(toggle);
  wrapper.appendChild(block);
  return wrapper;
}

/**
 * The provenance block of the inspector: where the record came from (source,
 * board, the day it was bookmarked) and the stage history. It is the detail the
 * user asks for rather than the first thing a record shows.
 * @param {any} job
 * @returns {HTMLElement}
 */
function provenanceBlock(job) {
  const dl = el('dl', { className: 'detail-fields provenance-fields' });
  addTextRow(dl, 'Source', SOURCE_LABELS[job.source] ?? job.source);
  const board = recordBoardLabel(job);
  if (board !== '') addRow(dl, 'Board', boardValue(job, shortBoardLabel(board) || board));
  if (job.bookmarkedAt !== null) addTextRow(dl, 'Bookmarked', localDateOf(job.bookmarkedAt));
  addTextRow(dl, 'History', historyLine(state.detail.events));
  return dl;
}

/**
 * The academic block of the inspector: one row per academic column, with a
 * dash where the record states nothing, and the folder the bookmark came from.
 * It is shown only for a record `hasAcademicFields` calls academic, so a plain
 * job never carries six rows of dashes.
 * @param {any} job
 * @returns {HTMLElement}
 */
function academicBlock(job) {
  const values = academicValuesOf(job);
  const dl = el('dl', { className: 'detail-fields academic-fields' });
  for (const column of ACADEMIC_COLUMNS) {
    const value = values[column.id];
    addTextRow(dl, column.label, value === '' ? '—' : value);
  }
  const folder = typeof job.sourceFolder === 'string' && job.sourceFolder !== '' ? job.sourceFolder : '—';
  addTextRow(dl, 'Folder', folder);
  const report = parseReportText(job);
  if (report !== '') {
    const value = el('div');
    value.appendChild(el('span', { text: report }));
    const snippet = typeof job.parseSnippet === 'string' ? job.parseSnippet : '';
    if (snippet !== '') value.appendChild(el('p', { className: 'field-hint', text: snippet }));
    addRow(dl, 'Parsed', value);
  }
  return dl;
}

/** @param {HTMLElement} pane */
function renderView(pane) {
  const job = state.detail.job;
  if (state.disclosureJob !== job.id) {
    state.disclosureJob = job.id;
    state.disclosures = Object.fromEntries(DISCLOSURE_KEYS.map((key) => [key, false]));
  }

  pane.appendChild(el('h2', { className: 'detail-title', text: job.title, attrs: { tabindex: '-1' } }));

  const fields = el('dl', { className: 'detail-fields' });
  addTextRow(fields, 'Company', job.company);
  addRow(fields, 'URL', job.url === null ? el('span') : externalLink(job.url));
  addRow(
    fields,
    'Stage',
    stageSelect('f-stage', job.stage, state.busy.stage),
    el('label', { text: 'Stage', attrs: { for: 'f-stage' } }),
  );
  addTextRow(fields, 'Applied on', job.appliedOn === null ? '' : job.appliedOn);
  const nextRow = addRow(fields, 'Next action', nextActionValue(job));
  if (isOverdue(job)) nextRow.dt.classList.add('overdue');
  if (typeof job.postedOn === 'string' && job.postedOn !== '') {
    const posted = postedText(job);
    addTextRow(fields, 'Posted', posted === '' ? job.postedOn : `${job.postedOn} · ${posted}`);
  }
  const deadline = deadlineInfo(job);
  if (deadline !== null) {
    const value = el('div', { className: 'deadline-value' });
    value.appendChild(el('span', { text: deadline.value }));
    value.appendChild(el('span', { className: `badge badge-deadline ${deadline.className}`, text: deadline.label }));
    addRow(fields, 'Deadline', value);
  }
  addTextRow(fields, 'Location', job.location);
  addTextRow(fields, 'Salary', job.salary);
  if (job.minYearsExp !== null && job.minYearsExp !== undefined) {
    addTextRow(fields, 'Exp (yrs)', String(job.minYearsExp));
  }
  addTextRow(fields, 'Contract', contractText(job));
  addTextRow(fields, 'OPT/CPT', OPT_CPT_LABELS[job.optCptStatus] ?? 'Unknown');
  const sponsors = el('div');
  sponsors.appendChild(el('span', { text: SPONSORSHIP_LABELS[job.sponsorshipStatus] ?? 'Unknown' }));
  if (typeof job.sponsorEvidence === 'string' && job.sponsorEvidence !== '') {
    sponsors.appendChild(el('p', { className: 'field-hint', text: job.sponsorEvidence }));
  }
  addRow(fields, 'Sponsors', sponsors);
  if (typeof job.responsibilities === 'string' && job.responsibilities !== '') {
    addTextRow(fields, 'Responsibilities', job.responsibilities);
  }
  addTextRow(fields, 'Notes', job.notes);
  pane.appendChild(fields);

  const meta = el('dl', { className: 'detail-fields' });
  if (isArchived(job)) addTextRow(meta, 'Archive', 'Archived - kept, but out of the active list until it is restored');
  if (meta.childElementCount > 0) pane.appendChild(meta);

  // Summary first, detail on demand: the academic block and the provenance block
  // sit behind two disclosure rows that start closed, so a record opens on its
  // core rows and never on a wall of dashes. A row whose posting was parsed
  // carries the report of that read, so it opens the academic block even when
  // the page named no academic field - the report says why the fields are blank.
  if (hasAcademicFields(job) || typeof job.parseStatus === 'string' && job.parseStatus !== '') {
    pane.appendChild(disclosure('academic', 'Academic details', academicBlock(job)));
  }
  pane.appendChild(disclosure('provenance', 'Provenance', provenanceBlock(job)));

  const actions = el('div', { className: 'detail-actions' });
  if (typeof job.url === 'string' && job.url !== '') {
    const reparseButton = el('button', {
      className: 'button reparse-button',
      text: state.busy.reparse ? 'Re-parsing…' : 'Re-parse',
      attrs: {
        type: 'button',
        title: 'Read the posting page again and fill in any field it states',
        'aria-label': `Re-parse ${job.title} from its posting page`,
      },
    });
    reparseButton.disabled = state.busy.reparse;
    reparseButton.addEventListener('click', () => reparseJob(job));
    actions.appendChild(reparseButton);
  }
  const editButton = el('button', { className: 'button', text: 'Edit', attrs: { type: 'button' } });
  editButton.addEventListener('click', startEdit);
  const deleteButton = el('button', {
    className: 'button danger',
    text: state.busy.delete ? 'Deleting…' : 'Delete',
    attrs: { type: 'button' },
  });
  deleteButton.disabled = state.busy.delete;
  deleteButton.addEventListener('click', deleteJob);
  if (isArchived(job)) {
    const restoreButton = el('button', {
      className: 'button primary',
      text: 'Restore',
      attrs: { type: 'button', title: 'Bring this job back to the active list' },
    });
    restoreButton.disabled = state.busy.stage;
    restoreButton.addEventListener('click', () => restoreJob(job));
    actions.appendChild(restoreButton);
  }
  actions.appendChild(editButton);
  actions.appendChild(deleteButton);
  if (state.status !== null) actions.appendChild(el('span', { className: 'status-line', text: state.status }));
  pane.appendChild(actions);
}

function emptyDraft() {
  return {
    title: '',
    company: '',
    url: '',
    stage: 'saved',
    appliedOn: '',
    nextActionOn: '',
    postedOn: '',
    applicationDeadline: '',
    location: '',
    salary: '',
    notes: '',
    boardChoice: '',
    boardName: '',
    boardUrl: '',
    minYears: '',
    isContract: false,
    contractMonths: '',
    optCpt: 'unknown',
    sponsorship: 'unknown',
    sponsorEvidence: '',
    responsibilities: '',
  };
}

/** @param {any} job */
function draftFromJob(job) {
  const boardChoice = boardChoiceFromJob(job, boardPresetsOf(state.meta));
  const custom = boardChoice === 'other';
  return {
    title: job.title,
    company: job.company,
    url: job.url === null ? '' : job.url,
    stage: job.stage,
    appliedOn: job.appliedOn === null ? '' : job.appliedOn,
    nextActionOn: job.nextActionOn === null ? '' : job.nextActionOn,
    postedOn: typeof job.postedOn === 'string' ? job.postedOn : '',
    applicationDeadline: typeof job.applicationDeadline === 'string' ? job.applicationDeadline : '',
    location: job.location,
    salary: job.salary,
    notes: job.notes,
    boardChoice,
    boardName: custom ? boardOf(job) : '',
    boardUrl: custom ? boardUrlOf(job) : '',
    minYears: job.minYearsExp === null || job.minYearsExp === undefined ? '' : String(job.minYearsExp),
    isContract: job.isContract === true,
    contractMonths: job.contractDurationMonths === null || job.contractDurationMonths === undefined
      ? ''
      : String(job.contractDurationMonths),
    optCpt: typeof job.optCptStatus === 'string' ? job.optCptStatus : 'unknown',
    sponsorship: typeof job.sponsorshipStatus === 'string' ? job.sponsorshipStatus : 'unknown',
    sponsorEvidence: typeof job.sponsorEvidence === 'string' ? job.sponsorEvidence : '',
    responsibilities: typeof job.responsibilities === 'string' ? job.responsibilities : '',
  };
}

/** @returns {boolean} true when the draft differs from the values it was loaded from */
function isDirty() {
  if (state.draft === null) return false;
  const baseline = state.mode === 'edit' && state.detail !== null ? draftFromJob(state.detail.job) : emptyDraft();
  return Object.keys(baseline).some((key) => state.draft[key] !== baseline[key]);
}

/**
 * @param {any} draft
 * @param {any} baseline the values the draft was loaded from
 * @returns {Record<string, any>} the fields a save sends; the board triple only
 *   when the board part of the draft changed
 */
function draftPayload(draft, baseline) {
  const contractMonths = Number(draft.contractMonths);
  return {
    title: draft.title,
    company: draft.company,
    url: draft.url.trim() === '' ? null : draft.url.trim(),
    stage: draft.stage,
    appliedOn: draft.appliedOn === '' ? null : draft.appliedOn,
    nextActionOn: draft.nextActionOn === '' ? null : draft.nextActionOn,
    postedOn: draft.postedOn === '' ? null : draft.postedOn,
    applicationDeadline: draft.applicationDeadline === '' ? null : draft.applicationDeadline,
    location: draft.location,
    salary: draft.salary,
    notes: draft.notes,
    minYearsExp: draft.minYears.trim() === '' ? null : Number(draft.minYears),
    isContract: draft.isContract === true,
    contractDurationMonths: draft.isContract === true && draft.contractMonths.trim() !== '' ? contractMonths : null,
    optCptStatus: draft.optCpt,
    sponsorshipStatus: draft.sponsorship,
    sponsorEvidence: draft.sponsorEvidence,
    responsibilities: draft.responsibilities,
    ...boardPayload(draft, baseline),
  };
}

function updateSaveButton() {
  if (saveButton === null) return;
  saveButton.disabled = state.busy.save || !isDirty();
  saveButton.textContent = state.busy.save ? 'Saving…' : 'Save';
}

/**
 * @param {string} name @param {string} label @param {string} type
 * @param {number} maxlength 0 for controls that have no maxlength
 * @param {boolean} wide
 * @returns {HTMLElement}
 */
function inputField(name, label, type, maxlength, wide) {
  const wrapper = el('div', { className: wide ? 'field field-wide' : 'field' });
  wrapper.appendChild(el('label', { text: label, attrs: { for: `f-${name}` } }));
  const attrs = { type, id: `f-${name}` };
  if (maxlength > 0) attrs.maxlength = String(maxlength);
  const input = el('input', { attrs });
  input.value = state.draft[name];
  input.addEventListener('input', () => {
    state.draft[name] = input.value;
    updateSaveButton();
  });
  wrapper.appendChild(input);
  return wrapper;
}

/** @returns {HTMLElement} */
function titleField() {
  const wrapper = el('div', { className: 'field field-wide' });
  wrapper.appendChild(el('label', { text: 'Title', attrs: { for: 'f-title' } }));
  const input = el('input', { attrs: { type: 'text', id: 'f-title', maxlength: '200' } });
  input.value = state.draft.title;
  if (state.titleError) input.classList.add('invalid');
  input.addEventListener('input', () => {
    state.draft.title = input.value;
    if (state.titleError && input.value.trim() !== '') {
      state.titleError = false;
      input.classList.remove('invalid');
      const error = wrapper.querySelector('.field-error');
      if (error !== null) error.remove();
    }
    updateSaveButton();
  });
  wrapper.appendChild(input);
  if (state.titleError) wrapper.appendChild(el('p', { className: 'field-error', text: 'Title is required.' }));
  return wrapper;
}

/**
 * The Location dropdown of the add/edit form: "Unknown", "Remote" and the 50
 * states with DC, the same list the Location cell of the table shows. A saved
 * location that names a state ("Austin, TX") preselects that state; picking
 * another one stores its name. No typing.
 * @returns {HTMLElement}
 */
function locationField() {
  const wrapper = el('div', { className: 'field' });
  wrapper.appendChild(el('label', { text: 'Location', attrs: { for: 'f-location' } }));
  const selected = locationChoiceOf(state.draft.location);
  const select = el('select', { attrs: { id: 'f-location' } });
  for (const option of US_LOCATION_CELL_OPTIONS) {
    const node = el('option', { text: option.label, attrs: { value: option.value } });
    if (option.value === selected) node.selected = true;
    select.appendChild(node);
  }
  select.value = selected;
  select.addEventListener('change', () => {
    state.draft.location = locationValueOf(select.value);
    updateSaveButton();
  });
  wrapper.appendChild(select);
  return wrapper;
}

/**
 * The Salary dropdown of the add/edit form: "Unknown" plus the $10,000 buckets
 * from "$10k–$20k" up to "$190k–$200k", the same list the Salary cell shows.
 * A saved salary text preselects the bucket its parsed amount falls in; picking
 * another bucket stores that bucket's label. No typing.
 * @returns {HTMLElement}
 */
function salaryField() {
  const wrapper = el('div', { className: 'field' });
  wrapper.appendChild(el('label', { text: 'Salary', attrs: { for: 'f-salary' } }));
  const bucket = salaryBucketOfText(state.draft.salary);
  const selected = bucket === null ? '' : bucket.label;
  const select = el('select', { attrs: { id: 'f-salary' } });
  select.appendChild(el('option', { text: 'Unknown', attrs: { value: '' } }));
  for (const range of state.meta.salaryRanges) {
    const node = el('option', { text: range.label, attrs: { value: range.label } });
    if (range.label === selected) node.selected = true;
    select.appendChild(node);
  }
  select.value = selected;
  select.addEventListener('change', () => {
    state.draft.salary = select.value;
    updateSaveButton();
  });
  wrapper.appendChild(select);
  return wrapper;
}

/** @returns {HTMLElement} */
function nextActionField() {
  const wrapper = inputField('nextActionOn', 'Next action', 'date', 0, false);
  const draft = state.draft;
  if (draft.nextActionOn === '') return wrapper;
  if (draft.stage === 'offer' || draft.stage === 'rejected') return wrapper;
  if (draft.nextActionOn >= todayLocalDate()) return wrapper;
  wrapper.appendChild(el('p', { className: 'overdue-hint', text: `Overdue since ${draft.nextActionOn}` }));
  return wrapper;
}

/** @returns {HTMLElement} */
function stageField() {
  const wrapper = el('div', { className: 'field' });
  wrapper.appendChild(el('label', { text: 'Stage', attrs: { for: 'f-stage' } }));
  wrapper.appendChild(stageSelect('f-stage', state.draft.stage, state.busy.stage));
  return wrapper;
}

/**
 * @param {string} name draft key, also the id suffix (`f-<name>`)
 * @param {string} label
 * @param {{ value: string, label: string }[]} options
 * @returns {HTMLElement}
 */
function selectField(name, label, options) {
  const wrapper = el('div', { className: 'field' });
  wrapper.appendChild(el('label', { text: label, attrs: { for: `f-${name}` } }));
  const select = el('select', { attrs: { id: `f-${name}` } });
  for (const option of options) {
    const node = el('option', { text: option.label, attrs: { value: option.value } });
    if (option.value === state.draft[name]) node.selected = true;
    select.appendChild(node);
  }
  select.value = state.draft[name];
  select.addEventListener('change', () => {
    state.draft[name] = select.value;
    updateSaveButton();
  });
  wrapper.appendChild(select);
  return wrapper;
}

/**
 * The Job Board group: preset select, plus the custom name and link inputs that
 * only appear when `other` is picked.
 * @returns {HTMLElement}
 */
function boardField() {
  const presets = boardPresetsOf(state.meta);
  const wrapper = el('div', { className: 'field field-wide' });
  wrapper.appendChild(el('label', { text: 'Job Board', attrs: { for: 'f-boardChoice' } }));
  const select = el('select', { attrs: { id: 'f-boardChoice' } });
  select.appendChild(el('option', { text: '— No board —', attrs: { value: '' } }));
  for (const preset of presets) {
    select.appendChild(el('option', { text: preset.label, attrs: { value: preset.key } }));
  }
  select.value = state.draft.boardChoice;

  const nameField = inputField('boardName', 'Custom board name', 'text', 80, false);
  const linkField = inputField('boardUrl', 'Custom board link', 'url', 2000, false);
  const linkInput = linkField.querySelector('input');
  if (linkInput !== null) linkInput.setAttribute('placeholder', 'https://example.com/jobs');
  const hint = el('p', { className: 'field-hint', text: "Optional. Shown as a link in the job's details." });

  const syncCustom = () => {
    const custom = state.draft.boardChoice === 'other';
    nameField.hidden = !custom;
    linkField.hidden = !custom;
    hint.hidden = !custom;
    const nameInput = nameField.querySelector('input');
    if (nameInput !== null) nameInput.required = custom;
  };

  select.addEventListener('change', () => {
    state.draft.boardChoice = select.value;
    syncCustom();
    updateSaveButton();
  });
  syncCustom();

  wrapper.appendChild(select);
  if (state.mode === 'edit' && state.detail !== null) {
    const job = state.detail.job;
    const current = recordBoardLabel(job);
    if (job.sourceBoardManual !== true && current !== '') {
      wrapper.appendChild(el('p', {
        className: 'field-hint',
        text: `Attributed automatically: ${current}. Pick a board to override it, or choose No board to clear it.`,
      }));
    }
  }
  wrapper.appendChild(nameField);
  wrapper.appendChild(linkField);
  wrapper.appendChild(hint);
  return wrapper;
}

/** @returns {HTMLElement} */
function minYearsField() {
  const wrapper = el('div', { className: 'field' });
  wrapper.appendChild(el('label', { text: 'Exp (yrs)', attrs: { for: 'f-minYears' } }));
  const input = el('input', { attrs: { type: 'number', id: 'f-minYears', min: '0', max: '40', step: '1' } });
  input.value = state.draft.minYears;
  input.addEventListener('input', () => {
    state.draft.minYears = input.value;
    updateSaveButton();
  });
  wrapper.appendChild(input);
  return wrapper;
}

/** @returns {HTMLElement} */
function contractField() {
  const wrapper = el('div', { className: 'field' });
  const label = el('label', { className: 'check-label', attrs: { for: 'f-isContract' } });
  const box = el('input', { attrs: { type: 'checkbox', id: 'f-isContract' } });
  box.checked = state.draft.isContract === true;
  box.addEventListener('change', () => {
    state.draft.isContract = box.checked;
    if (!box.checked) {
      state.draft.contractMonths = '';
      months.value = '';
    }
    updateSaveButton();
  });
  label.appendChild(box);
  label.appendChild(el('span', { text: 'Contract' }));
  wrapper.appendChild(label);

  const months = inputField('contractMonths', 'Contract length (months)', 'number', 0, false);
  const monthsInput = months.querySelector('input');
  if (monthsInput !== null) {
    monthsInput.setAttribute('min', '1');
    monthsInput.setAttribute('max', '60');
    monthsInput.setAttribute('step', '1');
  }
  wrapper.appendChild(months);
  return wrapper;
}

/** @returns {HTMLElement} */
function notesField() {
  const wrapper = el('div', { className: 'field field-wide' });
  wrapper.appendChild(el('label', { text: 'Notes', attrs: { for: 'f-notes' } }));
  const area = el('textarea', { attrs: { id: 'f-notes', rows: '6', maxlength: '5000' } });
  area.value = state.draft.notes;
  area.addEventListener('input', () => {
    state.draft.notes = area.value;
    updateSaveButton();
  });
  wrapper.appendChild(area);
  return wrapper;
}

/** @returns {HTMLElement} */
function responsibilitiesField() {
  const wrapper = el('div', { className: 'field field-wide' });
  wrapper.appendChild(el('label', { text: 'Responsibilities', attrs: { for: 'f-responsibilities' } }));
  const area = el('textarea', { attrs: { id: 'f-responsibilities', rows: '3', maxlength: '1200' } });
  area.value = state.draft.responsibilities;
  area.addEventListener('input', () => {
    state.draft.responsibilities = area.value;
    updateSaveButton();
  });
  wrapper.appendChild(area);
  return wrapper;
}

/** @param {HTMLElement} pane */
function renderForm(pane) {
  const form = el('form', { className: 'job-form', attrs: { novalidate: '' } });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitSave();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    cancelEdit();
  });

  const grid = el('div', { className: 'form-grid' });
  grid.appendChild(titleField());
  grid.appendChild(inputField('company', 'Company', 'text', 200, false));
  grid.appendChild(inputField('url', 'URL', 'url', 2000, false));
  grid.appendChild(stageField());
  grid.appendChild(boardField());
  grid.appendChild(inputField('appliedOn', 'Applied on', 'date', 0, false));
  grid.appendChild(nextActionField());
  grid.appendChild(inputField('postedOn', 'Posted on', 'date', 0, false));
  grid.appendChild(inputField('applicationDeadline', 'Application deadline', 'date', 0, false));
  grid.appendChild(locationField());
  grid.appendChild(salaryField());
  grid.appendChild(minYearsField());
  grid.appendChild(contractField());
  grid.appendChild(selectField('optCpt', 'OPT/CPT', OPT_CPT_OPTIONS));
  grid.appendChild(selectField('sponsorship', 'Sponsorship', SPONSORSHIP_OPTIONS));
  grid.appendChild(inputField('sponsorEvidence', 'Sponsor evidence', 'text', 240, false));
  grid.appendChild(responsibilitiesField());
  grid.appendChild(notesField());
  form.appendChild(grid);

  const actions = el('div', { className: 'detail-actions' });
  saveButton = el('button', { className: 'button primary', text: 'Save', attrs: { type: 'submit' } });
  const cancelButton = el('button', { className: 'button', text: 'Cancel', attrs: { type: 'button' } });
  cancelButton.addEventListener('click', cancelEdit);
  actions.appendChild(saveButton);
  actions.appendChild(cancelButton);
  form.appendChild(actions);

  updateSaveButton();
  pane.appendChild(form);
}

function focusTitle() {
  const input = dom.detailPane.querySelector('#f-title');
  if (input !== null) input.focus();
}

function startNewJob() {
  if (state.mode === 'new') return;
  clearErrorBanner();
  state.mode = 'new';
  state.inspectorOpen = true;
  state.draft = emptyDraft();
  state.titleError = false;
  state.status = null;
  renderAll();
  focusTitle();
}

function startEdit() {
  if (state.mode !== 'view' || state.detail === null) return;
  clearErrorBanner();
  state.mode = 'edit';
  state.draft = draftFromJob(state.detail.job);
  state.titleError = false;
  state.status = null;
  renderAll();
  focusTitle();
}

function cancelEdit() {
  if (state.mode !== 'edit' && state.mode !== 'new') return;
  state.draft = null;
  state.titleError = false;
  if (state.mode === 'new') {
    state.mode = 'none';
    state.selectedId = null;
    state.detail = null;
    state.inspectorOpen = false;
  } else {
    state.mode = 'view';
  }
  state.status = null;
  renderAll();
}

function clockHHMM() {
  const now = new Date();
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

function submitSave() {
  if (state.busy.save || state.draft === null) return;
  if (state.mode !== 'edit' && state.mode !== 'new') return;
  const wasNew = state.mode === 'new';
  clearErrorBanner();
  state.busy.save = true;
  state.titleError = false;
  renderDetail();

  let job;
  try {
    const baseline = state.mode === 'edit' && state.detail !== null
      ? draftFromJob(state.detail.job)
      : emptyDraft();
    const payload = draftPayload(state.draft, baseline);
    job = wasNew
      ? createJob(state.data, payload)
      : updateJob(state.data, state.detail.job.id, payload);
  } catch (error) {
    state.busy.save = false;
    if (error instanceof StoreError && error.field === 'title') state.titleError = true;
    renderDetail();
    if (state.titleError) focusTitle();
    reportError(error);
    return;
  }

  state.busy.save = false;
  state.mode = 'view';
  state.draft = null;
  state.status = `Saved ${clockHHMM()}`;
  persist();
  loadDetail(job.id);
  loadBoards();
  loadJobs();
  renderAll();
  if (job.stage === 'rejected') announceArchived(job);
}

/**
 * Ask, then delete one job. The detail pane's Delete button and the compact ✕ on
 * every card and table row all come through here, so the question and the
 * cleanup are the same everywhere. In the Archive the question says
 * "permanently": a rejected job that is deleted is gone for good.
 * @param {any} job
 */
function deleteJobConfirmed(job) {
  if (job === null || typeof job !== 'object' || state.busy.delete) return;
  const question = state.archiveView
    ? `Delete "${job.title}" permanently? This cannot be undone.`
    : `Delete "${job.title}"? This cannot be undone.`;
  if (!window.confirm(question)) return;
  removeJobById(job.id);
}

/**
 * Remove a job and its history from browser storage, repaint and say so in the
 * banner. Nothing else is touched: the seen-alert ledger still remembers the
 * posting, so a later pull does not bring it back.
 * @param {number} id
 */
function removeJobById(id) {
  clearErrorBanner();
  state.busy.delete = true;
  renderDetail();
  let title = '';
  try {
    const detail = getJob(state.data, id);
    title = detail === null ? '' : detail.job.title;
    removeStoredJob(state.data, id);
  } catch (error) {
    state.busy.delete = false;
    renderDetail();
    reportError(error);
    return;
  }
  state.busy.delete = false;
  if (state.selectedId === id) {
    state.mode = 'none';
    state.selectedId = null;
    state.detail = null;
    state.draft = null;
    state.inspectorOpen = false;
  }
  state.status = null;
  persist();
  loadBoards();
  loadJobs();
  renderAll();
  showBanner(title === '' ? 'Job deleted.' : `Deleted "${title}".`, 'info');
}

/** The detail pane's Delete button: one job, asked about like any other row. */
function deleteJob() {
  if (state.detail === null) return;
  deleteJobConfirmed(state.detail.job);
}

/**
 * Bring an archived job back to the active list. The stage it returns to comes
 * from its own history (see `restoreArchivedJob`), so a job that was rejected
 * from Interviewing goes back to Interviewing.
 * @param {any} job
 */
function restoreJob(job) {
  if (job === null || typeof job !== 'object' || state.busy.stage) return;
  clearErrorBanner();
  let restored;
  try {
    restored = restoreArchivedJob(state.data, job.id);
  } catch (error) {
    reportError(error);
    return;
  }
  persist();
  if (state.selectedId === job.id) loadDetail(job.id);
  loadBoards();
  loadJobs();
  renderAll();
  showBanner(`Restored "${restored.title}" to ${stageLabel(restored.stage)}.`, 'info');
}

/**
 * Tell the user a job just left the active list, with a one-click way into the
 * Archive where it now lives. Silent while the Archive is already on screen.
 * @param {any} job
 */
function announceArchived(job) {
  if (state.archiveView || job === null || typeof job !== 'object') return;
  showBanner(
    `Moved "${job.title}" to the Archive. Pick another Stage there to bring it back.`,
    'info',
    null,
    archiveAction(),
  );
}

/** @param {string} value the newly selected stage id */
function handleStageChange(value) {
  if (state.busy.stage) return;
  clearErrorBanner();

  if (state.mode === 'view' && state.detail !== null) {
    const job = state.detail.job;
    if (value === job.stage) return;
    state.status = null;
    let updated;
    try {
      updated = updateJob(state.data, job.id, { stage: value });
    } catch (error) {
      renderDetail();
      reportError(error);
      return;
    }
    persist();
    loadDetail(job.id);
    loadJobs();
    renderAll();
    if (value === 'rejected') announceArchived(updated);
    return;
  }

  if (state.mode === 'edit' && state.detail !== null) {
    const job = state.detail.job;
    state.draft.stage = value;
    if (value === job.stage) {
      updateSaveButton();
      return;
    }
    let updated;
    try {
      updated = updateJob(state.data, job.id, { stage: value });
    } catch (error) {
      state.draft.stage = job.stage;
      renderDetail();
      reportError(error);
      return;
    }
    if (state.draft.appliedOn === '' && job.appliedOn !== null) {
      state.draft.appliedOn = job.appliedOn;
    }
    persist();
    loadDetail(job.id);
    loadJobs();
    renderAll();
    if (value === 'rejected') announceArchived(updated);
    return;
  }

  state.draft.stage = value;
  updateSaveButton();
}

/**
 * Write the whole document to browser storage. A failed write is reported but
 * never thrown: the page keeps working for this session and the banner tells
 * the user to export a backup.
 * @returns {boolean} true when the document was written
 */
function persist() {
  try {
    saveData(window.localStorage, state.data);
    return true;
  } catch (error) {
    reportError(error, 'storage');
    return false;
  }
}

/**
 * Delete the `[image: …]` rows an older parser let through: on load, and after
 * every merge that could have brought one in. The cleanup is written out at
 * once, so the next reload has nothing left to do.
 * @returns {number} how many rows were removed
 */
function purgeBrokenRows() {
  const removed = purgePlaceholderJobs(state.data);
  if (removed > 0) persist();
  return removed;
}

/**
 * @param {string} name suggested file name
 * @param {string} text file contents
 * @param {string} type MIME type
 */
function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { attrs: { href: url, download: name } });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Run the import the drawer's format select asks for: Brave bookmarks - the
 * default, so the common path stays one click - or a JSON backup from disk.
 */
function runChosenImport() {
  if (dom.importFormat.value === 'json') {
    pickImportFile();
    return;
  }
  runImport();
}

/**
 * One short banner line for a bookmark import: the roles inserted, the alerts
 * the user has now bookmarked and that were promoted into the conference board,
 * and the duplicate alert rows dropped on the way.
 * @param {{ found: number, inserted: number, skipped: number, promoted?: number, removed?: number }} run
 * @returns {string}
 */
function bookmarkRunMessage(run) {
  const promoted = Number.isFinite(run?.promoted) ? run.promoted : 0;
  const removed = Number.isFinite(run?.removed) ? run.removed : 0;
  const parts = [
    `Imported ${run.inserted} new ${run.inserted === 1 ? 'job' : 'jobs'} from ${run.found} bookmarks (${run.skipped} skipped)`,
  ];
  if (promoted > 0) parts.push(`promoted ${promoted} bookmarked ${promoted === 1 ? 'role' : 'roles'} into conference`);
  if (removed > 0) parts.push(`removed ${removed} duplicate ${removed === 1 ? 'alert' : 'alerts'}`);
  return `${parts.join(', ')}.`;
}

async function runImport() {
  if (state.busy.import) return;
  clearErrorBanner();
  state.busy.import = true;
  renderHeader();

  let snapshot;
  try {
    snapshot = (await getJson('/api/imports/brave')).snapshot;
  } catch (error) {
    state.busy.import = false;
    const run = {
      startedAt: new Date().toISOString(), status: 'failed', found: 0, inserted: 0, skipped: 0, attributed: 0,
      promoted: 0, removed: 0,
    };
    state.data.lastImport = run;
    state.lastImport = run;
    persist();
    renderHeader();
    showBanner(`Import failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
    return;
  }

  const run = mergeBookmarks(state.data, snapshot);
  purgeBrokenRows();
  state.busy.import = false;
  state.lastImport = run;
  persist();
  if (run.inserted === 0 && Number.isFinite(run.promoted) && run.promoted === 0) {
    showBanner(`No new jobs. ${run.found} bookmarks checked, all already tracked.`, 'info');
  } else {
    showBanner(bookmarkRunMessage(run), 'info');
  }
  loadBoards();
  loadJobs();
  renderHeader();
}

/** Keep the buttons of the manual alert import dialog in step with `state.busy.alerts`. */
function renderAlertsDialog() {
  const busy = state.busy.alerts || state.busy.feed;
  dom.alertsSubmit.disabled = busy;
  dom.alertsGmail.disabled = busy;
  dom.alertsResetSeen.disabled = busy;
  dom.alertsSubmit.textContent = state.busy.alerts ? 'Importing…' : 'Import';
  dom.alertsGmail.textContent = state.busy.alerts ? 'Importing…' : 'Pull from Gmail';
}

/** Open the manual alert import dialog with an empty form. */
function openAlertsDialog() {
  clearErrorBanner();
  dom.alertsText.value = '';
  dom.alertsFile.value = '';
  renderAlertsDialog();
  if (typeof dom.alertsDialog.showModal === 'function') {
    if (!dom.alertsDialog.open) dom.alertsDialog.showModal();
  } else {
    dom.alertsDialog.setAttribute('open', '');
  }
  dom.alertsText.focus();
}

/** Close the manual alert import dialog, keeping whatever was typed. */
function closeAlertsDialog() {
  if (typeof dom.alertsDialog.close === 'function' && dom.alertsDialog.open) dom.alertsDialog.close();
  else dom.alertsDialog.removeAttribute('open');
}

/**
 * Turn the text of an `apptracker-alerts.json` feed (the file the Google Apps
 * Script bridge writes) into the same message shape a pasted alert has, so the
 * dialog's file picker can read a feed as well as `.eml` files.
 * @param {string} jsonText
 * @returns {{ text: string, from: string, subject: string, date: string }[]} empty when the text is not a feed
 */
function alertFeedMessages(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.messages)) return [];
  const messages = [];
  for (const entry of parsed.messages) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const text = typeof entry.body === 'string' ? entry.body : (typeof entry.text === 'string' ? entry.text : '');
    if (text.trim() === '') continue;
    messages.push({
      text,
      from: typeof entry.from === 'string' ? entry.from : '',
      subject: typeof entry.subject === 'string' ? entry.subject : '',
      date: typeof entry.date === 'string' ? entry.date : '',
    });
  }
  return messages;
}

/**
 * Read the dialog's pasted text and chosen files into ready-to-parse messages.
 * A `.eml` file is decoded with the same MIME reader the Gmail endpoint uses, so
 * both paths see identical text; an `apptracker-alerts.json` feed contributes
 * one message per entry in its `messages` list.
 * @returns {Promise<{ text: string, from: string, subject: string, date: string }[]>}
 */
async function alertMessagesFromDialog() {
  const messages = [];
  const pasted = dom.alertsText.value.trim();
  if (pasted !== '') messages.push({ text: pasted, from: '', subject: '', date: '' });

  const files = dom.alertsFile.files;
  for (const file of Array.from(files ?? [])) {
    let raw = '';
    try {
      raw = await file.text();
    } catch {
      raw = '';
    }
    if (raw.trim() === '') continue;
    if (/\.json$/i.test(file.name)) {
      for (const message of alertFeedMessages(raw)) messages.push(message);
      continue;
    }
    const parsed = parseEmailMessage(raw);
    if (parsed.text.trim() === '') continue;
    messages.push({ text: parsed.text, from: parsed.from, subject: parsed.subject, date: parsed.date });
  }
  return messages;
}

/**
 * Parse every message the dialog holds and merge the job links into browser
 * storage. Nothing is fetched: the text is whatever the user pasted or chose.
 */
async function importAlertsFromDialog() {
  if (state.busy.alerts) return;
  clearErrorBanner();
  const messages = await alertMessagesFromDialog();
  if (messages.length === 0) {
    showBanner('Paste a job-alert email or choose at least one .eml or alerts-feed .json file first.', 'info');
    return;
  }
  const items = [];
  for (const message of messages) {
    const parsed = parseAlertText(message.text, { from: message.from, subject: message.subject, date: message.date });
    for (const item of parsed.items) items.push(item);
  }
  if (items.length === 0) {
    showBanner('No job links were found in that alert text.', 'info');
    return;
  }
  await finishAlertImport(items);
}

/**
 * The links of the rows a merge inserted: every job link that was not in the
 * document before the merge ran.
 * @param {Set<string>} before the links present before the merge
 * @returns {string[]}
 */
function newUrlsSince(before) {
  return state.data.jobs
    .map((job) => job.url)
    .filter((url) => typeof url === 'string' && url !== '' && !before.has(url));
}

/**
 * @param {number} filled how many rows a posting page filled in
 * @returns {string} the short banner note, or '' when nothing changed
 */
function pageFillNote(filled) {
  if (!Number.isFinite(filled) || filled < 1) return '';
  return `Filled in ${filled} ${filled === 1 ? 'row' : 'rows'} from the posting pages.`;
}

/**
 * Hand posting links to POST /api/imports/job-pages in batches of at most
 * JOB_PAGE_BATCH and hand back every answer as one list. A batch the server
 * refuses, or that cannot be reached, answers nothing for its rows, and every
 * other batch still answers.
 * @param {string[]} urls the links to read, without repeats
 * @returns {Promise<any[]>} the `results` of the route, one entry per link
 */
async function readPostingPages(urls) {
  const list = Array.isArray(urls) ? urls.filter((url) => typeof url === 'string' && url !== '') : [];
  const results = [];
  for (let start = 0; start < list.length; start += JOB_PAGE_BATCH) {
    const batch = list.slice(start, start + JOB_PAGE_BATCH);
    try {
      const answer = await postJson('/api/imports/job-pages', { urls: batch });
      if (answer !== null && typeof answer === 'object' && Array.isArray(answer.results)) {
        for (const entry of answer.results) results.push(entry);
      }
    } catch {
      // the merge stands, and a page nobody could read contributes nothing
    }
  }
  return results;
}

/**
 * Read the posting pages of the rows a pull just inserted and fill in the
 * fields a row still has empty. A page that answers 403 or runs out of time,
 * or a server that cannot be reached, only leaves that row as the alert
 * described it - the merge that already happened is never undone, and the other
 * pages in the batch still answer.
 * @param {string[]} urls the links to read
 * @returns {Promise<number>} how many rows were filled in
 */
async function fillInFromPostingPages(urls) {
  const results = await readPostingPages(urls);
  if (results.length === 0) return 0;
  const updated = applyJobPageFacts(state.data, results).updated;
  if (updated > 0) {
    persist();
    loadBoards();
    loadJobs();
    renderHeader();
  }
  return updated;
}

/**
 * Re-read the posting pages of the links given and fill in what the extractor
 * can read today. The server re-parses the Markdown it already cached first, so
 * a second pass over a row costs no download, and only a link nobody has read
 * yet goes back to the network. Fields a row already states are never
 * overwritten - only a blank one is filled - and nothing is saved until a row
 * changed.
 * @param {string[]} urls the links to re-read
 * @returns {Promise<{ matched: number, filled: number, statuses: Record<string, number> }>}
 *   how many rows a result named, how many of them changed, and how many rows
 *   answered each parse status
 */
async function reparsePostingPages(urls) {
  const list = [...new Set((Array.isArray(urls) ? urls : []).filter((url) => typeof url === 'string' && url !== ''))];
  const statuses = {};
  const results = await readPostingPages(list);
  for (const entry of results) {
    const status = entry !== null && typeof entry === 'object' && typeof entry.parseStatus === 'string'
      ? entry.parseStatus
      : '';
    if (status !== '') statuses[status] = (statuses[status] ?? 0) + 1;
  }
  const outcome = applyJobPageFacts(state.data, results);
  if (outcome.updated > 0) {
    persist();
    loadBoards();
    loadJobs();
    renderHeader();
  }
  return { matched: outcome.matched, filled: outcome.updated, statuses };
}

/**
 * One short banner line for a re-parse run: how many roles were read, how many
 * gained a field, and why the rest stayed blank.
 * @param {{ matched: number, filled: number, statuses: Record<string, number> }} report
 * @returns {string}
 */
function reparseNote(report) {
  const matched = Number.isFinite(report?.matched) ? report.matched : 0;
  if (matched === 0) return 'No posting page was re-read.';
  const filled = Number.isFinite(report?.filled) ? report.filled : 0;
  const parts = [`Re-parsed ${matched} ${matched === 1 ? 'role' : 'roles'}`];
  parts.push(filled > 0 ? `filled in ${filled}` : 'nothing new to fill in');
  const reasons = Object.entries(report?.statuses ?? {})
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .map(([status, count]) => `${PARSE_STATUS_LABELS[status] ?? status} ${count}`);
  if (reasons.length > 0) parts.push(reasons.join(', '));
  return `${parts.join(' · ')}.`;
}

/**
 * The posting links of the rows on screen, without repeats, capped at
 * MAX_REPARSE_URLS so one click never asks the server for a long list.
 * @returns {string[]}
 */
function onScreenUrls() {
  const urls = [];
  for (const job of state.jobs) {
    const url = job !== null && typeof job === 'object' ? job.url : '';
    if (typeof url === 'string' && url !== '' && !urls.includes(url)) urls.push(url);
    if (urls.length >= MAX_REPARSE_URLS) break;
  }
  return urls;
}

/**
 * Re-parse every role on screen through POST /api/imports/job-pages: the links
 * go out in batches, the answers fill the blank fields of the rows and the
 * banner says what was filled and why the rest stayed blank.
 */
async function reparseView() {
  if (state.busy.reparse) return;
  clearErrorBanner();
  const urls = onScreenUrls();
  if (urls.length === 0) {
    showBanner('There is no role on screen with a posting link to re-parse.', 'info');
    return;
  }
  state.busy.reparse = true;
  renderAll();
  const report = await reparsePostingPages(urls);
  state.busy.reparse = false;
  if (state.selectedId !== null) loadDetail(state.selectedId);
  renderAll();
  showBanner(reparseNote(report), 'info');
}

/**
 * Re-parse the one role the inspector is showing, so a single blank posting
 * can be asked for again without touching the rest of the list.
 * @param {any} job the record on screen
 */
async function reparseJob(job) {
  if (state.busy.reparse) return;
  if (job === null || typeof job !== 'object' || typeof job.url !== 'string' || job.url === '') return;
  clearErrorBanner();
  state.busy.reparse = true;
  renderAll();
  const report = await reparsePostingPages([job.url]);
  state.busy.reparse = false;
  if (state.selectedId !== null) loadDetail(state.selectedId);
  renderAll();
  showBanner(reparseNote(report), 'info');
}

/**
 * Merge parsed alert items into the document, persist, repaint and report the
 * run in one short banner line naming the imported roles. The rows that were
 * just inserted then have their posting pages read, and the banner says so when
 * that filled anything in.
 * @param {Record<string, any>[]} items items from src/domain/alertParser.js
 */
async function finishAlertImport(items) {
  const before = new Set(state.data.jobs.map((job) => job.url));
  const run = mergeAlerts(state.data, { items });
  purgeBrokenRows();
  persist();
  closeAlertsDialog();
  showBanner(alertImportMessage(run), 'info', 'alerts');
  loadBoards();
  loadJobs();
  renderHeader();
  const note = pageFillNote(await fillInFromPostingPages(newUrlsSince(before)));
  if (note !== '') showBanner(`${alertImportMessage(run)} ${note}`, 'info', 'alerts');
}

/**
 * The banner's one-click way into the manual alert import dialog (paste, `.eml`
 * files or an `apptracker-alerts.json` feed). Offered by the banners of an
 * automatic pull that could not run, so the manual paths stay one click away
 * without a second header button.
 * @returns {{ label: string, onClick: () => void }}
 */
function manualAlertAction() {
  return { label: 'Import alerts manually…', onClick: openAlertsDialog };
}

/**
 * Say how fresh the alerts feed is. The Apps Script only writes the file when
 * it runs, so an old export means the list may be missing newer alerts and the
 * banner is the one place that can tell the user so.
 * @param {{ exportedAt?: unknown } | null} snapshot the /api/imports/alerts-file answer
 * @returns {string} one short sentence, or '' when the snapshot is not an object
 */
function feedFreshnessNote(snapshot) {
  if (snapshot === null || typeof snapshot !== 'object') return '';
  const raw = typeof snapshot.exportedAt === 'string' ? snapshot.exportedAt.trim() : '';
  const when = raw === '' ? null : new Date(raw);
  if (when === null || Number.isNaN(when.getTime())) return 'The feed carries no export time.';
  const minutes = Math.max(0, Math.round((Date.now() - when.getTime()) / 60000));
  if (minutes < 60) return `Feed exported ${minutes} min ago.`;
  const hours = Math.round(minutes / 60);
  if (minutes < FEED_STALE_HOURS * 60) return `Feed exported ${hours} h ago.`;
  const age = hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
  return `Feed exported ${age} ago - run the Apps Script again if newer alerts are missing.`;
}

/**
 * Pull the Google Apps Script alert feed through GET /api/imports/alerts-file
 * and merge it. Returns null when nothing was merged: a 501 (no feed
 * configured) stays silent here because the caller decides what to try next, a
 * 422 (feed unreadable) explains itself in the banner and offers the manual
 * dialog, and any other failure turns into a red error.
 * @param {{ quiet?: boolean }} [options] quiet: stay silent when nothing new arrived (page load)
 * @returns {Promise<{ run: Record<string, any> } | null>} the merge report, or null when there was no feed
 */
async function pullAlertsFeed(options = {}) {
  if (state.busy.feed) return null;
  state.busy.feed = true;
  renderAlertsDialog();
  renderHeader();

  let snapshot = null;
  try {
    snapshot = (await getJson('/api/imports/alerts-file')).snapshot;
  } catch (error) {
    state.busy.feed = false;
    renderAlertsDialog();
    renderHeader();
    if (error instanceof StoreError && error.code === 'ALERTS_FILE_NOT_CONFIGURED') {
      state.feedStatus = 'not-configured';
      return null;
    }
    state.feedStatus = 'failed';
    if (error instanceof StoreError && error.code === 'IMPORT_FAILED') {
      showBanner(error.message, 'info', 'alerts', manualAlertAction());
      return null;
    }
    reportError(error, 'alerts');
    return null;
  }

  const feedText = snapshot !== null && typeof snapshot === 'object' && typeof snapshot.feed === 'string'
    ? snapshot.feed
    : '';
  const exportedAt = snapshot !== null && typeof snapshot === 'object' && typeof snapshot.exportedAt === 'string'
    ? snapshot.exportedAt.trim()
    : '';
  state.feedExportedAt = exportedAt !== '' && !Number.isNaN(new Date(exportedAt).getTime()) ? exportedAt : '';
  const before = new Set(state.data.jobs.map((job) => job.url));
  let result;
  try {
    result = importAlertFeedJson(state.data, feedText);
  } catch (error) {
    state.busy.feed = false;
    state.feedStatus = 'failed';
    renderAlertsDialog();
    renderHeader();
    showBanner(error instanceof Error ? error.message : String(error), 'info', 'alerts', manualAlertAction());
    return null;
  }
  state.busy.feed = false;
  state.feedStatus = 'ready';
  purgeBrokenRows();
  renderAlertsDialog();
  renderHeader();
  persist();
  loadBoards();
  loadJobs();
  renderHeader();
  const filled = await fillInFromPostingPages(newUrlsSince(before));
  if (result.run.inserted > 0 || options.quiet !== true) {
    const freshness = feedFreshnessNote(snapshot);
    const message = alertImportMessage(result.run);
    const note = pageFillNote(filled);
    const parts = note === '' ? [message] : [message, note];
    if (freshness !== '') parts.push(freshness);
    showBanner(parts.join(' '), 'info', 'alerts');
  }
  return result;
}

/**
 * The header's one alerts button: one click pulls the Apps Script feed
 * (GET /api/imports/alerts-file) and merges every unseen job into browser
 * storage, and only when no feed is configured does it try Gmail
 * (GET /api/imports/gmail). It never opens a dialog or asks for input; the
 * manual paste / `.eml` / `.json` dialog is offered as a banner link when
 * neither source can run.
 */
async function pullAlerts() {
  if (state.busy.alerts || state.busy.feed) return;
  clearErrorBanner();
  const feed = await pullAlertsFeed({ quiet: false });
  if (feed !== null || state.feedStatus !== 'not-configured') return;
  await pullGmailAlerts();
}

/**
 * The calm, non-error explanation shown when no automatic alert pull is
 * available, so the manual alert dialog stays one click away in the banner.
 * @param {'not-configured' | 'auth-required'} outcome
 * @returns {string}
 */
function gmailDegradedMessage(outcome) {
  const fallback = 'You can still import alerts by hand: paste an alert, choose .eml files or load apptracker-alerts.json.';
  if (outcome === 'auth-required') return `Gmail sign-in was rejected, so Gmail pulling is unavailable right now. ${fallback}`;
  return `Gmail pulling is not switched on for this server. ${fallback}`;
}

/**
 * Ask the local server for the Gmail alert snapshot (GET /api/imports/gmail)
 * and merge it; reached from the header's Pull Alerts button when no feed is
 * configured, and from the **Pull from Gmail** button of the manual alert
 * dialog. A 501 (not configured) or a 422 `GMAIL_AUTH_FAILED` is a degraded
 * state, not a red error: the app tries the Apps Script feed once more, and the
 * banner then points at the manual dialog's paste / `.eml` / `.json` options.
 */
async function pullGmailAlerts() {
  if (state.busy.alerts || state.busy.feed) return;
  clearErrorBanner();
  state.busy.alerts = true;
  renderAlertsDialog();
  renderHeader();

  let snapshot = null;
  let outcome = 'ok';
  try {
    snapshot = (await getJson('/api/imports/gmail')).snapshot;
    state.gmailStatus = 'ready';
  } catch (error) {
    if (error instanceof StoreError && error.code === 'GMAIL_NOT_CONFIGURED') outcome = 'not-configured';
    else if (error instanceof StoreError && error.code === 'GMAIL_AUTH_FAILED') outcome = 'auth-required';
    else outcome = 'failed';
    state.busy.alerts = false;
    renderAlertsDialog();
    renderHeader();
    if (outcome === 'failed') {
      reportError(error, 'alerts');
      return;
    }
    state.gmailStatus = outcome;
    renderHeader();
    const feed = await pullAlertsFeed({ quiet: false });
    if (feed === null) showBanner(gmailDegradedMessage(outcome), 'info', 'alerts', manualAlertAction());
    return;
  }
  state.busy.alerts = false;
  renderAlertsDialog();
  renderHeader();

  const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items)
    ? snapshot.items
    : [];
  if (items.length === 0) {
    showBanner('Gmail had no job-alert links to import. Check that alert emails are in the inbox.', 'info');
    return;
  }
  await finishAlertImport(items);
}

/**
 * Forget the seen-alert ledger, so alerts that were imported, looked at or
 * deleted can be pulled again. Active jobs and their history are untouched.
 */
function resetSeenHistory() {
  clearErrorBanner();
  const ledger = state.data.seenAlerts;
  const count = ledger === undefined || ledger === null
    ? 0
    : (ledger.urls?.length ?? 0) + (ledger.fingerprints?.length ?? 0) + (ledger.messageIds?.length ?? 0);
  if (count === 0) {
    showBanner('There is no seen-alert history to reset.', 'info');
    return;
  }
  const question = `Forget the ${count} seen alert links, fingerprints and message ids? `
    + 'Alerts you already imported, reviewed or deleted can then be imported again. Your jobs are not touched.';
  if (!window.confirm(question)) return;
  resetSeenAlerts(state.data);
  persist();
  showBanner(`Seen-alert history reset (${count} entries forgotten).`, 'info');
}

/**
 * Download the export the drawer's format select asks for, reusing the three
 * export functions below unchanged.
 */
function runChosenExport() {
  const format = dom.exportFormat.value;
  if (format === 'csv') exportCsv();
  else if (format === 'pdf') exportPdf();
  else exportJson();
}

/** Download every stored job and stage event as a JSON backup. */
function exportJson() {
  downloadFile(`jobtracker-${todayLocalDate()}.json`, toJson(state.data), 'application/json');
  showBanner(`Exported ${state.data.jobs.length} jobs as JSON.`, 'info');
}

/** Download the list exactly as it is on screen (same filters and sort) as CSV. */
function exportCsv() {
  downloadFile(`jobtracker-${todayLocalDate()}.csv`, toCsv(state.jobs), 'text/csv;charset=utf-8');
  showBanner(`Exported ${state.jobs.length} jobs as CSV.`, 'info');
}

/**
 * Download the list exactly as it is on screen (same filters and sort) as the
 * landscape PDF table a professor scans: Role, PI(s), Department, University,
 * Expected start, Duration, Extension, Status and Role link, every cell
 * sanitized and every role link clickable.
 */
function exportPdf() {
  const report = buildPdfReport(state.jobs, { date: todayLocalDate() });
  downloadFile(report.fileName, report.bytes, 'application/pdf');
  if (report.rows === 0) {
    showBanner('Exported an empty PDF table: no roles match the current filters.', 'info');
    return;
  }
  showBanner(
    `Exported ${report.rows} roles as a PDF table (${report.pages} page${report.pages === 1 ? '' : 's'}).`,
    'info',
  );
}

function pickImportFile() {
  dom.importFile.value = '';
  dom.importFile.click();
}

async function importFileChosen() {
  const files = dom.importFile.files;
  const file = files !== null && files.length > 0 ? files[0] : null;
  if (file === null) return;
  clearErrorBanner();
  let incoming;
  try {
    incoming = fromJson(await file.text());
  } catch (error) {
    reportError(error, 'import-json');
    return;
  }
  const existing = state.data.jobs.length;
  if (existing > 0) {
    const question = `Replace your ${existing} jobs with the ${incoming.jobs.length} jobs in "${file.name}"?`;
    if (!window.confirm(question)) return;
  }
  adoptData(incoming, `Imported ${incoming.jobs.length} jobs from ${file.name}.`);
}

/**
 * Make `data` the live document, persist it and repaint everything from scratch.
 * @param {Record<string, any>} data
 * @param {string} message banner text, or '' for none
 */
function adoptData(data, message) {
  state.data = data;
  state.selectedId = null;
  state.detail = null;
  state.draft = null;
  state.status = null;
  state.titleError = false;
  state.mode = 'none';
  purgeBrokenRows();
  const saved = persist();
  loadLastImport();
  loadBoards();
  loadJobs();
  if (message !== '' && saved) showBanner(message, 'info');
}

/**
 * First run in this browser: if the one-time seed file is still being served
 * and the user has not wiped the app, adopt it. Deleting public/seed.json turns
 * this into a no-op.
 * @returns {Promise<boolean>} true when the seed was loaded
 */
async function loadSeedIfEmpty() {
  if (state.data.jobs.length > 0) return false;
  try {
    if (window.localStorage.getItem(SEED_DISMISSED_KEY) === '1') return false;
  } catch {
    return false;
  }
  let response;
  try {
    response = await fetch(SEED_URL, { headers: { Accept: 'application/json' } });
  } catch {
    return false;
  }
  if (!response.ok) return false;
  let incoming;
  try {
    incoming = fromJson(await response.text());
  } catch {
    return false;
  }
  if (incoming.jobs.length === 0) return false;
  const message = `Loaded ${incoming.jobs.length} jobs from seed.json into this browser. `
    + 'Delete public/seed.json when you no longer need it.';
  adoptData(incoming, message);
  return true;
}

function wipeAll() {
  const count = state.data.jobs.length;
  if (count === 0 && state.data.lastImport === null) {
    showBanner('There is nothing stored in this browser to delete.', 'info');
    return;
  }
  const question = `Delete all ${count} jobs stored in this browser? This cannot be undone - `
    + 'export a JSON backup first if you are unsure.';
  if (!window.confirm(question)) return;
  // The seen-alert ledger is not part of "your data": it is the memory of which
  // alerts were already handled, so a fresh start does not re-import them.
  // "Reset seen history" in the manual alert import dialog is the one way to clear it.
  const seen = state.data.seenAlerts;
  const keptSeen = seen !== null && typeof seen === 'object'
    ? { urls: [...(seen.urls ?? [])], fingerprints: [...(seen.fingerprints ?? [])], messageIds: [...(seen.messageIds ?? [])] }
    : null;
  clearData(window.localStorage);
  try {
    window.localStorage.setItem(SEED_DISMISSED_KEY, '1');
  } catch {
    // Storage is blocked; the wipe still empties the page for this session.
  }
  const fresh = emptyData();
  if (keptSeen !== null) fresh.seenAlerts = keptSeen;
  adoptData(fresh, `Deleted all data from this browser (${count} jobs). Seen-alert history was kept; use Reset seen history to clear it.`);
}

async function boot() {
  cacheDom();
  state.theme = currentTheme();
  state.view = readStoredView();
  state.hiddenColumns = readHiddenColumns();
  state.columnFilters = readColumnFilters();
  state.colWidths = readColWidths();
  state.splitRatio = readSplitRatio();
  wireEvents();
  applySplitRatio();
  renderColumnToggles();
  const loaded = loadData(window.localStorage);
  state.data = loaded.data;
  state.lastImport = state.data.lastImport;
  const purged = purgeBrokenRows();
  if (loaded.error !== null) showBanner(loaded.error, 'error');
  else if (purged > 0) {
    showBanner(
      `Removed ${purged} broken "[image: …]" row${purged === 1 ? '' : 's'} from this browser.`,
      'info',
    );
  }
  renderHeader();
  await loadSeedIfEmpty();
  loadBoards();
  loadJobs({ selectFirst: true });
  await pullAlertsFeed({ quiet: true });
}

boot();

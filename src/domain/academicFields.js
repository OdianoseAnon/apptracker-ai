/**
 * Academic / RA role fields: the bookmark folder a record came from and the
 * PI-facing facts a reader scans for - PI(s), department, university, expected
 * start, duration and possible extension.
 *
 * Every rule here is a reading of text a bookmark or a posting already holds,
 * and every rule may answer nothing: a field that is not stated stays empty so
 * a later enrichment pass can still fill it. Nothing is guessed when the words
 * are not there.
 *
 * Pure - no I/O, no clock - and served to the browser as
 * /src/domain/academicFields.js, so the bookmark importers, the page fetcher,
 * the data layer, the page and the PDF report all read one definition.
 */

/** The bookmark folder that holds academic RA / predoc roles, beside `jobs`. */
export const ACADEMIC_FOLDER_NAME = 'NBER';

/** Longest each academic text field may hold; anything longer is cut. */
export const MAX_ACADEMIC_TEXT = 80;

/** Longest a source folder name may hold. */
export const MAX_FOLDER_CHARS = 40;

/** Most PIs one record may list, and how long one name may be. */
export const MAX_PI_COUNT = 8;
export const MAX_PI_CHARS = 60;

/**
 * @param {unknown} value text off a bookmark, a page or a stored record
 * @returns {string} control characters dropped, runs of space collapsed, trimmed
 */
function tidy(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {unknown} value text of any length
 * @param {number} max longest the text may be
 * @returns {string} the text, cut at `max` characters and stripped of trailing punctuation
 */
export function singleLine(value, max) {
  const text = tidy(value);
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/[\s,;:.-]+$/, '').trim();
}

/**
 * The folder name as stored on a record: `NBER` stays `NBER`, a blank folder
 * stays blank, and anything longer than MAX_FOLDER_CHARS is cut.
 * @param {unknown} value a folder name off a bookmark tree or a form
 * @returns {string}
 */
export function normalizeSourceFolder(value) {
  return singleLine(value, MAX_FOLDER_CHARS);
}

/**
 * The tag the Folder filter and the exports read: the folder name in lower
 * case, everything that is not a letter or digit turned into a hyphen. `NBER`
 * becomes `nber`; a folder called `NBER 2026` becomes `nber-2026`.
 * @param {unknown} value a folder name
 * @returns {string} the tag, or "" for a blank folder
 */
export function sourceTagOf(value) {
  const folder = normalizeSourceFolder(value);
  if (folder === '') return '';
  const tag = folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return tag.slice(0, MAX_FOLDER_CHARS).replace(/-+$/, '');
}

/** Honorifics a name may carry and that are not part of the name. */
const HONORIFIC = /^(?:prof(?:essor)?|dr|mr|ms|mrs|mx)\.?\s+/i;

/** One word of a person's name: "Jane", "O'Brien", "Smith-Jones". */
const NAME_WORD = "[A-Z][a-zA-Z'\u2019-]+";

/**
 * Two or three name words: the shape a person's name takes in a posting or a
 * bookmark title.
 */
const PERSON = `${NAME_WORD}(?:\\s+(?:${NAME_WORD}|[A-Z]\\.)){1,2}`;

/** "Prof. Jane Doe", "Dr. Adithya Kulkarni". */
const HONORIFIC_NAME = new RegExp(`\\b(?:Prof(?:essor)?\\.?|Dr\\.?)\\s+(${PERSON})`, 'g');

/** The words that label a PI list: "PI: Jane Doe", "Principal Investigator - ...". */
const PI_LEAD = /\b(?:principal investigators?|P\.?I\.?s?|lead investigators?|co-?investigators?)\s*[:\u2013\u2014-]\s*([^\n.;]{2,200})/i;

/** The prose that names the PIs: "led by Prof. Jane Doe", "supervised by John Smith". */
const PI_PROSE = /\b(?:led by|supervised by|under (?:the )?(?:supervision|direction) of|working (?:with|under)|works with|in collaboration with)\s+([^\n.;]{2,200})/i;

/** What separates two names in a list. */
const LIST_SEPARATOR = /\s*(?:;|,|\band\b|&|\|)\s*/i;

/**
 * Words that turn a capitalised phrase into something that is not a person:
 * "Harvard University", "Public Health", "Research Assistant", "Economic
 * Research". A name that carries one of them is dropped.
 */
const NOT_A_NAME = /\b(?:University|College|Institute|Department|Dept|School|Bureau|Center|Centre|Research|Studies|Fellow|Fellowship|Assistant|Associate|Position|Program|Programme|Lab|Laboratory|Economics|Economic|Science|Sciences|Health|Policy|National|Faculty|Director|Office|Group|Project|Pre-?doc(?:toral)?|Predoctoral|Post-?doc(?:toral)?|Intern|Internship|Manager|Engineer|Analyst|Scientist|Data|Applied|Statistics|Professor|Advisor|Adviser|Applicants?|Candidates?)\b/i;

/**
 * Pull the person names out of a short stretch of text: each piece is read for
 * "Jane Doe" or "Prof. Jane Doe", and anything that is not a name ("Department
 * of Economics", "Summer 2026") fails the name pattern by itself.
 * @param {string} text a list or a clause that holds names
 * @returns {string[]} the names found, in reading order
 */
function namesIn(text) {
  const found = [];
  const write = (name) => {
    const cleaned = singleLine(String(name).replace(HONORIFIC, ''), MAX_PI_CHARS).replace(/[,;:]+$/, '');
    if (cleaned === '' || !cleaned.includes(' ') || !/[A-Z]/.test(cleaned)) return;
    if (NOT_A_NAME.test(cleaned)) return;
    found.push(cleaned);
  };
  for (const piece of tidy(text).split(LIST_SEPARATOR)) {
    if (piece === '') continue;
    for (const match of piece.matchAll(new RegExp(PERSON, 'g'))) write(match[0]);
  }
  for (const match of tidy(text).matchAll(HONORIFIC_NAME)) write(match[1]);
  return found;
}

/**
 * One PI name in the shape a record stores: single spaced, honorific dropped,
 * cut at MAX_PI_CHARS. A blank or a single word is not a name and becomes "".
 * @param {unknown} value
 * @returns {string}
 */
export function normalizePiName(value) {
  const text = singleLine(value, MAX_PI_CHARS).replace(HONORIFIC, '').replace(/[,;:]+$/, '').trim();
  if (text === '' || !text.includes(' ') || text.length < 3) return '';
  return text;
}

/**
 * A list of PIs in the shape a record stores: an array of names (a string is
 * split on commas, semicolons and "and"), honorifics dropped, repeats removed
 * whatever their case, capped at MAX_PI_COUNT entries and MAX_PI_CHARS each.
 * @param {unknown} raw an array of names, one string, or anything else
 * @returns {string[]} the names, in the order given, without repeats
 */
export function normalizePiList(raw) {
  let pieces = [];
  if (Array.isArray(raw)) pieces = raw.map((entry) => normalizePiName(entry));
  else if (typeof raw === 'string') pieces = raw.split(LIST_SEPARATOR).map((entry) => normalizePiName(entry));
  const kept = [];
  const seen = new Set();
  for (const name of pieces) {
    if (name === '' || NOT_A_NAME.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
    if (kept.length >= MAX_PI_COUNT) break;
  }
  return kept;
}

/** A labelled department: "Department of Economics", "School of Public Health". */
const DEPARTMENT_OF = /\b((?:Department|Dept\.?|Division|School|College|Center|Centre|Institute|Program|Group|Lab|Laboratory) of (?:[A-Z][\w&'\u2019/-]*)(?:\s+(?:of|and|for|in|the)?\s*[A-Z][\w&'\u2019/-]*){0,4})/;

/** The other order: "Economics Department", "Statistics Division". */
const DEPARTMENT_NAMED = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+(?:Department|Division))\b/;

/** "University of California", "College of Arts and Sciences", "Institute of Technology". */
const UNIVERSITY_OF = /\b((?:University|College|Institute|School|Polytechnic|Academy) of (?:[A-Z][\w&'\u2019/-]*)(?:\s+(?:of|and|for|the)?\s*[A-Z][\w&'\u2019/-]*){0,4})/;

/** "Harvard University", "Massachusetts Institute of Technology", "Boston College". */
const UNIVERSITY_NAMED = /\b([A-Z][\w&'\u2019/-]*(?:\s+[A-Z][\w&'\u2019/-]*){0,3}\s+(?:University|College|Institute of Technology|Polytechnic Institute|Institute))/;

/** The season or month a start date is written with. */
const DATE_WORDS = '(?:Spring|Summer|Fall|Autumn|Winter|January|February|March|April|May|June|July|August|September|October|November|December)';

/** One start date as a posting states it: "Summer 2026", "July 2026", "immediately". */
const DATE_TOKEN = `(${DATE_WORDS}\\s+20\\d{2}|${DATE_WORDS}\\s+\\d{1,2},?\\s+20\\d{2}|\\d{1,2}/20\\d{2}|immediately|as soon as possible|ASAP)`;

/** "Start date: Summer 2026", "beginning Fall 2026", "expected start July 2026". */
const START_LABELLED = new RegExp(`\\b(?:expected|anticipated|preferred|ideal|tentative)?\\s*(?:start|starting|begin|beginning)(?:\\s+(?:date|time))?\\s*[:\\-\u2013\u2014]?\\s+${DATE_TOKEN}`, 'i');

/** "Predoc (Summer 2026)", "RA role (start immediately)", "(Summer 2026 start)". */
const START_PAREN = new RegExp(`\\(\\s*(?:start(?:s)?\\s+)?${DATE_TOKEN}(?:\\s+start(?:s)?)?\\s*\\)`, 'i');

/** "Summer 2026 start", "Fall 2026 start date". */
const START_SUFFIX = new RegExp(`\\b${DATE_TOKEN}\\s+start(?:s)?(?:\\s+(?:date|time))?\\b`, 'i');

/** A number of years or months written in words or digits. */
const COUNT_WORDS = '(?:one|two|three|four|five|six|twelve|\\d{1,2})';

/** "1 year", "two-year", "12 months". */
const DURATION_PHRASE = new RegExp(`\\b(${COUNT_WORDS}[\\s-]*(?:year|yr|month)s?(?:\\s+(?:position|appointment|contract|term|role|predoc|predoctoral|fellowship))?)\\b`, 'i');

/** "Duration: 1 year", "Term: 12 months", "Length: two years". */
const DURATION_LABELLED = /\b(?:duration|term|length(?: of (?:the )?(?:position|appointment|role))?|appointment length)\s*[:\-\u2013\u2014]\s*([^,.;\n]{2,40})/i;

/**
 * The phrases that speak about more time after the first term. Every pattern
 * is an affirmative statement on its own: the bare word "extension" ("no
 * extension") says nothing, so it is never a match.
 */
const EXTENSION_PATTERNS = Object.freeze([
  /\bwith (?:the )?(?:possibility|option) of (?:an? )?(?:extension|renewal)(?:\s+for up to [^,.;)]{1,30})?/i,
  /\b(?:possible|potential|optional)\s+(?:extension|renewal)(?:\s+for up to [^,.;)]{1,30})?/i,
  /\b(?:extension|renewal)\s+(?:is\s+)?(?:possible|available|likely)(?:\s+for up to [^,.;)]{1,30})?/i,
  /\b(?:renewable|extendable)\b/i,
  /\b(?:may|can|could) be (?:extended|renewed)\b/i,
  /\bup to (?:one|two|three|four|\d{1,2})\s+(?:additional\s+|more\s+|extra\s+)?(?:year|month)s?\b/i,
  /\b(?:one|two|\d{1,2})\s+(?:additional|extra)\s+years?\b/i,
]);

/** The term that may follow a matched phrase: ", up to 1 additional year". */
const EXTENSION_TAIL = /^(?:\s*,\s*|\s+)((?:up to|for up to)\s+(?:one|two|three|four|\d{1,2})\s+(?:additional\s+|more\s+|extra\s+)?(?:year|month)s?)/i;

/** A phrase that says there is no extension at all is not an extension. */
const EXTENSION_DENIED = /\b(?:no|not|without|non)[\s-]*$/i;

/**
 * @param {unknown} value text in any case
 * @returns {string} the text with a capital first letter, so a phrase lifted
 *   out of the middle of a sentence still reads as a cell of its own
 */
function sentenceCase(value) {
  const text = tidy(value);
  if (text === '') return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string} the first university named, or ""
 */
function universityOf(text) {
  const named = UNIVERSITY_NAMED.exec(text);
  if (named !== null) return singleLine(named[1], MAX_ACADEMIC_TEXT);
  const of = UNIVERSITY_OF.exec(text);
  if (of !== null) return singleLine(of[1], MAX_ACADEMIC_TEXT);
  return '';
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string} the first department named, or ""
 */
function departmentOf(text) {
  const of = DEPARTMENT_OF.exec(text);
  if (of !== null) return singleLine(of[1], MAX_ACADEMIC_TEXT);
  const named = DEPARTMENT_NAMED.exec(text);
  if (named !== null) return singleLine(named[1], MAX_ACADEMIC_TEXT);
  return '';
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string} the start date as the text states it ("Summer 2026"), or ""
 */
function expectedStartOf(text) {
  for (const pattern of [START_LABELLED, START_PAREN, START_SUFFIX]) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const found = tidy(match[1]);
    if (found !== '') return singleLine(found, 40);
  }
  return '';
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string} the length of the appointment ("1 year", "12 months"), or ""
 */
function durationOf(text) {
  const labelled = DURATION_LABELLED.exec(text);
  if (labelled !== null) {
    const phrase = DURATION_PHRASE.exec(tidy(labelled[1]));
    if (phrase !== null) return singleLine(phrase[1], 40);
    const plain = singleLine(labelled[1], 40);
    if (plain !== '') return plain;
  }
  for (const match of text.matchAll(new RegExp(DURATION_PHRASE.source, 'gi'))) {
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    // "up to 1 year" and "2 additional years" are the extension, not the term,
    // and "2 years of experience" is a requirement rather than a duration.
    if (/up to\s*$/i.test(before) || /(?:additional|extra)\s*$/i.test(before)) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 18);
    if (/^\s*of\s+(?:experience|relevant|research|work)/i.test(after)) continue;
    return singleLine(match[1], 40);
  }
  return '';
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string} the possible extension ("Extension possible, up to 1 additional year"), or ""
 */
function extensionOf(text) {
  for (const pattern of EXTENSION_PATTERNS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const core = tidy(match[0]);
    if (core === '') continue;
    const before = text.slice(Math.max(0, match.index - 10), match.index);
    if (EXTENSION_DENIED.test(before)) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 48);
    const tail = EXTENSION_TAIL.exec(after);
    const phrase = tail === null ? core : `${core} ${tidy(tail[1])}`;
    return singleLine(sentenceCase(phrase).replace(/[\s,;:)\]]+$/, ''), MAX_ACADEMIC_TEXT);
  }
  return '';
}

/**
 * @param {string} text a bookmark title or a page's text
 * @returns {string[]} the PIs it names: a labelled list first, then a prose
 *   clause, then the names that carry an honorific ("Prof. Jane Doe"). Bare
 *   capitalised phrases are never read as people: only these three shapes are.
 */
function pisOf(text) {
  for (const pattern of [PI_LEAD, PI_PROSE]) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const names = normalizePiList(namesIn(match[1]));
    if (names.length > 0) return names;
  }
  const named = [];
  for (const match of text.matchAll(new RegExp(HONORIFIC_NAME.source, 'g'))) named.push(match[1]);
  return normalizePiList(named);
}

/**
 * The academic fields a stretch of text states. `title` is read before `text`,
 * so a bookmark's own wording wins over a page's, and the two sources are never
 * mixed within one field.
 * @param {{ title?: unknown, text?: unknown }} source the bookmark title and/or the readable page text
 * @returns {{ pis?: string[], department?: string, university?: string, expectedStartDate?: string,
 *   duration?: string, extensionRange?: string }} only the fields that were found
 */
export function parseAcademicFields(source) {
  const input = source !== null && typeof source === 'object' ? source : {};
  const claimed = emptyAcademicFields();
  for (const raw of [input.title, input.text]) {
    const text = tidy(raw);
    if (text === '') continue;
    if (claimed.pis.length === 0) claimed.pis = pisOf(text);
    if (claimed.department === '') claimed.department = departmentOf(text);
    if (claimed.university === '') claimed.university = universityOf(text);
    if (claimed.expectedStartDate === '') claimed.expectedStartDate = expectedStartOf(text);
    if (claimed.duration === '') claimed.duration = durationOf(text);
    if (claimed.extensionRange === '') claimed.extensionRange = extensionOf(text);
  }
  const found = {};
  for (const [key, value] of Object.entries(claimed)) {
    if (Array.isArray(value) ? value.length > 0 : value !== '') found[key] = value;
  }
  return found;
}

/**
 * The academic fields a record can hold, each in its empty shape: the default
 * a record saved before these fields existed loads with.
 * @returns {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }}
 */
export function emptyAcademicFields() {
  return { pis: [], department: '', university: '', expectedStartDate: '', duration: '', extensionRange: '' };
}

/**
 * The academic fields of a stored record, in the shape the table cells, the
 * inspector and the PDF report read: `pis` as the names joined with ", ", every
 * other field as its text, and "" for whatever the record does not know.
 * @param {unknown} job a stored record
 * @returns {{ pis: string, department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }}
 */
export function academicValuesOf(job) {
  const row = job !== null && typeof job === 'object' ? job : {};
  const text = (value) => (typeof value === 'string' ? value : '');
  return {
    pis: normalizePiList(row.pis).join(', '),
    department: text(row.department),
    university: text(row.university),
    expectedStartDate: text(row.expectedStartDate),
    duration: text(row.duration),
    extensionRange: text(row.extensionRange),
  };
}

/**
 * True when a record carries any academic detail or a source folder, which is
 * what decides whether the inspector shows the PI block and whether the card
 * row prints its academic line.
 * @param {unknown} job a stored record
 * @returns {boolean}
 */
export function hasAcademicFields(job) {
  const row = job !== null && typeof job === 'object' ? job : {};
  if (typeof row.sourceFolder === 'string' && row.sourceFolder !== '') return true;
  const values = academicValuesOf(row);
  return Object.values(values).some((value) => value !== '');
}

/**
 * The academic table columns, in the order the sheet, the column toggles and
 * the PDF report use them: the ids the columns of TABLE_COLUMNS carry and the
 * wording their headers show.
 */
export const ACADEMIC_COLUMNS = Object.freeze([
  Object.freeze({ id: 'pis', label: 'PI(s)' }),
  Object.freeze({ id: 'department', label: 'Department' }),
  Object.freeze({ id: 'university', label: 'University' }),
  Object.freeze({ id: 'expectedStartDate', label: 'Start' }),
  Object.freeze({ id: 'duration', label: 'Duration' }),
  Object.freeze({ id: 'extensionRange', label: 'Extension' }),
]);

/**
 * The label a column shows, so the inspector, the sheet and the PDF never drift
 * apart.
 * @param {string} id a column id from ACADEMIC_COLUMNS
 * @returns {string}
 */
export function academicColumnLabel(id) {
  const column = ACADEMIC_COLUMNS.find((entry) => entry.id === id);
  return column === undefined ? id : column.label;
}


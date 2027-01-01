/**
 * Multi-pass academic field extraction over Markdown text.
 *
 * One regex pass over a posting is brittle: a PI is "Professor Yunan Ji" in one
 * advert, "Professors Amanda Kowalski (Michigan) and David Chan (Berkeley)" in
 * the next, and a start date is "Spring or Summer 2027" or "between May and
 * July 2027". This module reads the Markdown a posting was normalised to (see
 * `src/import/pdfText.js`, `src/import/htmlToMarkdown.js`) in three chained
 * passes and reconciles them:
 *
 * - Pass 1 - the targeted header/label rules already shared with the bookmark
 *   importer (`parseAcademicFields`), run over the header chunks first and the
 *   whole text after, plus the explicit labels a posting writes before a name
 *   ("PI:", "Advisor:", "Supervisor:", "Contact:", "Reports to").
 * - Pass 2 - an independent pattern family over the whole text (plural
 *   "Professors ...", "between May and July 2027", "the appointment is for one
 *   year"), plus a filename hint ("Ji PreDoc Ad 2026.pdf" -> "Ji") used only as
 *   a low-confidence fallback when no pass found a PI.
 * - Pass 3 - retrieval: the Markdown is chunked by heading and paragraph and
 *   the chunks are scored with a BM25-style TF-IDF (or an external scoring
 *   endpoint when one is configured) for the words each field asks about, and
 *   the highest-scoring chunks are read again.
 *
 * Every field records which passes agreed on it, and the result carries a
 * `parseStatus` (`ok`, `unmatched`, `js-shell`), a `parseConfidence` in 0..1 and
 * a short `snippet` of the text that was read plus the highest-scoring chunk,
 * so a blank field explains itself instead of showing a silent dash.
 *
 * Pure - no I/O, no clock - except `createRetrievalAdapter().rank`, which is the
 * one place a configured external endpoint would be called and which falls back
 * to the local TF-IDF score on any failure.
 */

import { normalizePiList, parseAcademicFields, singleLine } from './academicFields.js';

/** Longest chunk one pass reads at once. */
export const MAX_CHUNK_CHARS = 900;

/** Lines a block is split into when it is a wall of text (a PDF page). */
export const CHUNK_LINES = 6;

/** Longest preview of the text that was read. */
export const MAX_SNIPPET_CHARS = 200;

/** How many highest-scoring chunks pass 3 reads for one field. */
export const DEFAULT_TOP_CHUNKS = 3;

/** The parse states a record carries; `no-text-pdf` and `fetch-failed` come from the fetcher. */
export const PARSE_STATUS_OK = 'ok';
export const PARSE_STATUS_UNMATCHED = 'unmatched';
export const PARSE_STATUS_NO_TEXT_PDF = 'no-text-pdf';
export const PARSE_STATUS_FETCH_FAILED = 'fetch-failed';
/** The page answered, but its text is a template the browser was meant to fill in. */
export const PARSE_STATUS_JS_SHELL = 'js-shell';

/** BM25 term-frequency saturation and length normalisation, the classic pair. */
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;

/** The academic fields, in the order the report and the table list them. */
export const ACADEMIC_FIELD_IDS = Object.freeze([
  'pis', 'department', 'university', 'expectedStartDate', 'duration', 'extensionRange',
]);

/**
 * The words each field asks about, for the TF-IDF chunk scoring of pass 3. Two
 * words or more is a phrase: a whole-phrase hit counts more than a loose word.
 */
export const FIELD_TERMS = Object.freeze({
  pis: Object.freeze([
    'professor', 'prof', 'principal investigator', 'advisor', 'adviser', 'supervisor',
    'reports to', 'led by', 'works with', 'faculty', 'mentor',
  ]),
  department: Object.freeze([
    'department', 'school of', 'college of', 'division of', 'institute of', 'program in',
  ]),
  university: Object.freeze(['university', 'college', 'institute of technology', 'polytechnic', 'school of']),
  expectedStartDate: Object.freeze([
    'start date', 'starting', 'start', 'begin', 'immediate', 'spring', 'summer', 'fall', 'autumn', 'winter',
  ]),
  duration: Object.freeze([
    'duration', 'term', 'appointment', 'one year', 'two years', 'months', 'full-time',
  ]),
  extensionRange: Object.freeze(['extension', 'renewable', 'renewal', 'extend', 'additional year']),
});

/** Every term of every field, for a retrieval call that ranks once. */
export const ALL_FIELD_TERMS = Object.freeze(ACADEMIC_FIELD_IDS.flatMap((field) => [...FIELD_TERMS[field]]));

/**
 * @param {unknown} value text off a posting
 * @returns {string} control characters dropped, runs of space collapsed, trimmed
 */
function tidy(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {unknown} value Markdown text
 * @returns {string} the text with tidy lines and no more than one blank line in a row
 */
function tidyMarkdown(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * @returns {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }} every field present, empty
 */
function emptyFields() {
  return {
    pis: [], department: '', university: '', expectedStartDate: '', duration: '', extensionRange: '',
  };
}

/**
 * @param {unknown} partial the fields a pass found, as `parseAcademicFields` returns them
 * @returns {{ pis: string[], department: string, university: string, expectedStartDate: string,
 *   duration: string, extensionRange: string }} every field present
 */
function toFields(partial) {
  const source = partial !== null && typeof partial === 'object' ? partial : {};
  const fields = emptyFields();
  fields.pis = normalizePiList(source.pis);
  for (const field of ACADEMIC_FIELD_IDS) {
    if (field === 'pis') continue;
    fields[field] = typeof source[field] === 'string' ? source[field] : '';
  }
  return fields;
}

/**
 * @param {ReturnType<typeof emptyFields>} fields
 * @returns {Record<string, string | string[]>} only the fields that hold something
 */
function presentOnly(fields) {
  const found = {};
  for (const field of ACADEMIC_FIELD_IDS) {
    const value = fields[field];
    if (Array.isArray(value) ? value.length > 0 : value !== '') found[field] = value;
  }
  return found;
}

/** A Markdown heading line: "## Qualifications", "### The lab". */
const HEADING_LINE = /^#{1,6}\s+\S/;

/**
 * The Markdown as the chunks the passes read. A blank line ends a block, and a
 * Markdown heading starts a new one, so a heading and the lines it introduces
 * stay together as the section they are; a block taller than CHUNK_LINES is cut
 * into fixed-height pieces (a PDF page arrives as one long run of lines), and a
 * piece over MAX_CHUNK_CHARS is cut at a sentence end.
 * @param {unknown} markdown the normalised text of a posting
 * @returns {{ index: number, text: string, heading: string }[]} the chunks, in reading order
 */
export function chunkMarkdown(markdown) {
  const text = tidyMarkdown(markdown);
  if (text === '') return [];
  const blocks = [];
  /** @type {string[]} */
  let current = [];
  const flush = () => {
    const block = current.join('\n').trim();
    if (block !== '') blocks.push(block);
    current = [];
  };
  for (const block of text.split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      if (HEADING_LINE.test(line.trim())) flush();
      current.push(line);
    }
    flush();
  }
  const pieces = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    if (lines.length <= CHUNK_LINES) {
      pieces.push(block);
      continue;
    }
    for (let start = 0; start < lines.length; start += CHUNK_LINES) {
      pieces.push(lines.slice(start, start + CHUNK_LINES).join('\n'));
    }
  }
  const chunks = [];
  for (const piece of pieces) {
    let rest = piece;
    while (rest.length > MAX_CHUNK_CHARS) {
      const cut = rest.lastIndexOf('. ', MAX_CHUNK_CHARS);
      const at = cut > MAX_CHUNK_CHARS / 2 ? cut + 1 : MAX_CHUNK_CHARS;
      const head = rest.slice(0, at).trim();
      if (head !== '') chunks.push(head);
      rest = rest.slice(at).trim();
    }
    if (rest !== '') chunks.push(rest);
  }
  return chunks.map((piece, index) => ({
    index,
    text: piece,
    heading: /^#{1,6}\s+(.+)$/.exec(piece.split('\n')[0] ?? '')?.[1]?.trim() ?? '',
  }));
}

/**
 * BM25-style scores for one set of chunks: a term's rare word is worth more
 * than one every chunk carries, a word repeated inside a chunk saturates
 * instead of climbing forever, a short chunk is worth more than a long one that
 * mentions the word once, and a whole-phrase hit counts most of all. Deterministic
 * - the same text and terms always give the same numbers.
 * @param {{ index?: number, text: string }[]} chunks
 * @param {readonly string[]} terms
 * @returns {number[]} one score per chunk, in chunk order
 */
export function scoreChunks(chunks, terms) {
  const list = Array.isArray(chunks) ? chunks : [];
  const wanted = (Array.isArray(terms) ? terms : [])
    .map((term) => String(term ?? '').toLowerCase().trim())
    .filter((term) => term !== '');
  const texts = list.map((chunk) => String(chunk?.text ?? '').toLowerCase());
  const tokens = texts.map((text) => text.match(/[a-z][a-z'-]{1,}/g) ?? []);
  /** @type {Map<string, number>} */
  const documentFreq = new Map();
  for (const words of tokens) {
    for (const word of new Set(words)) documentFreq.set(word, (documentFreq.get(word) ?? 0) + 1);
  }
  const total = Math.max(1, texts.length);
  const totalWords = tokens.reduce((sum, words) => sum + words.length, 0);
  const averageLength = totalWords > 0 ? totalWords / total : 1;
  const idf = (word) => Math.log(1 + (total - (documentFreq.get(word) ?? 0) + 0.5) / ((documentFreq.get(word) ?? 0) + 0.5));
  return texts.map((text, index) => {
    const words = tokens[index];
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    const norm = 1 - BM25_B + BM25_B * (words.length / averageLength);
    let score = 0;
    for (const term of wanted) {
      const parts = term.match(/[a-z][a-z'-]{1,}/g) ?? [];
      if (parts.length === 0) continue;
      if (parts.length > 1 && text.includes(term)) score += 2 * idf(parts[0]) + 1;
      for (const word of new Set(parts)) {
        const hits = counts.get(word) ?? 0;
        if (hits === 0) continue;
        score += ((hits * (BM25_K1 + 1)) / (hits + BM25_K1 * norm)) * idf(word);
      }
    }
    return Math.round(score * 1000) / 1000;
  });
}

/**
 * The highest-scoring chunks for a set of terms, in score order.
 * @param {{ index?: number, text: string }[]} chunks
 * @param {readonly string[]} terms
 * @param {number} [limit]
 * @returns {{ index?: number, text: string }[]}
 */
export function topChunksOf(chunks, terms, limit = DEFAULT_TOP_CHUNKS) {
  const list = Array.isArray(chunks) ? chunks : [];
  const wanted = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_TOP_CHUNKS;
  const scores = scoreChunks(list, terms);
  return list
    .map((chunk, index) => ({ chunk, score: scores[index], order: index }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.order - b.order))
    .slice(0, wanted)
    .map((entry) => entry.chunk);
}

/**
 * The retrieval adapter pass 3 reads through. Its default is the local TF-IDF
 * score above, which needs nothing but the Markdown. When `apiUrl` is set - the
 * optional `JOBTRACKER_EXTRACT_API_URL` hook, unset by default - `rank` posts the
 * chunks and the terms to that endpoint and reads back the indexes it chose; any
 * failure (unreachable, a bad status, a body without a `chunks` list) falls back
 * to the local score, so the pipeline never depends on the endpoint answering.
 *
 * The endpoint contract is one JSON POST: `{ terms: string[], chunks: [{ index,
 * text }] }` answered with `{ chunks: number[] }`, the indexes in the order the
 * caller should read them.
 * @param {{ apiUrl?: string, apiKey?: string, fetch?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {{ mode: 'tfidf' | 'external', score: typeof scoreChunks, retrieve: typeof topChunksOf,
 *   rank: (chunks: any[], terms: readonly string[], limit?: number) => Promise<any[]> }}
 */
export function createRetrievalAdapter(options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {};
  const apiUrl = typeof settings.apiUrl === 'string' && settings.apiUrl.trim() !== '' ? settings.apiUrl.trim() : '';
  const apiKey = typeof settings.apiKey === 'string' ? settings.apiKey : '';
  const fetchImpl = typeof settings.fetch === 'function'
    ? settings.fetch
    : (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  const timeoutMs = Number.isInteger(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : 8000;
  return {
    mode: apiUrl === '' ? 'tfidf' : 'external',
    score: scoreChunks,
    retrieve: topChunksOf,
    async rank(chunks, terms, limit = DEFAULT_TOP_CHUNKS) {
      const local = topChunksOf(chunks, terms, limit);
      if (apiUrl === '' || fetchImpl === null) return local;
      const list = Array.isArray(chunks) ? chunks : [];
      const wanted = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_TOP_CHUNKS;
      try {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (apiKey !== '') headers.Authorization = `Bearer ${apiKey}`;
        const body = JSON.stringify({
          terms: (Array.isArray(terms) ? terms : []).map((term) => String(term)),
          chunks: list.map((chunk) => ({ index: chunk.index, text: String(chunk.text ?? '').slice(0, 1200) })),
        });
        const response = await fetchImpl(apiUrl, {
          method: 'POST',
          headers,
          body,
          signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(timeoutMs)
            : undefined,
        });
        if (response === null || typeof response !== 'object' || response.ok !== true) return local;
        const data = await response.json();
        const indexes = data !== null && typeof data === 'object' && Array.isArray(data.chunks) ? data.chunks : [];
        const picked = indexes
          .filter((value) => Number.isInteger(value))
          .map((value) => list.find((chunk) => chunk.index === value))
          .filter((chunk) => chunk !== undefined)
          .slice(0, wanted);
        return picked.length > 0 ? picked : local;
      } catch {
        return local;
      }
    },
  };
}

/** The default adapter: local TF-IDF, no endpoint configured. */
export const LOCAL_RETRIEVAL_ADAPTER = createRetrievalAdapter();

/** One word of a person's name: "Yunan", "O'Brien", "Kowalski". */
const NAME_WORD = "[A-Z][a-zA-Z'\u2019-]+";

/** Two or three name words on one line: the shape a person's name takes in a posting. */
const PERSON = `${NAME_WORD}(?:[ \\t]+(?:[A-Z]\\.|${NAME_WORD})){1,2}`;

/** An honorific in front of a name, singular or plural: "Professors", "Prof.", "Dr.". */
const HONORIFIC_ANY = /^(?:professors?|profs?\.?|dr\.?|mr\.?|ms\.?|mrs\.?|mx\.?)\s+/i;

/** Longest clause one label rule reads after its label. */
const MAX_CLAUSE_CHARS = 200;

/**
 * The person names inside one clause: "Amanda Kowalski (Michigan) and David
 * Chan (Berkeley)" answers both names, "Harvard University" answers none
 * because the shared name rules refuse a phrase that names an institution or a
 * role.
 * @param {unknown} clause the text after a label such as "Professors" or "PI:"
 * @returns {string[]} the names, in reading order, without repeats
 */
export function personsIn(clause) {
  const found = [];
  for (const match of tidy(clause).matchAll(new RegExp(PERSON, 'g'))) {
    const cleaned = match[0].replace(HONORIFIC_ANY, '').trim();
    for (const name of normalizePiList([cleaned])) found.push(name);
  }
  return normalizePiList(found);
}

/** The explicit labels a posting writes before the people who run the role. */
const PI_LABELS = new RegExp(
  '\\b(?:principal\\s+investigators?|p\\.?i\\.?s?|advisors?|advisers?|supervisors?|contacts?|mentors?|'
  + 'faculty(?:\\s+sponsor)?|reports?(?:\\s+directly)?\\s+to|supervised\\s+by|led\\s+by|'
  + `works?\\s+(?:directly\\s+)?with|collaborates?\\s+with)\\s*[:\\-\\u2013\\u2014]?\\s*([^\\n.;]{2,${MAX_CLAUSE_CHARS}})`,
  'i',
);

/** Most lines the per-line reading looks at, so a long page stays cheap. */
const MAX_LINE_READINGS = 80;

/**
 * Pass 1: the shared label rules of `parseAcademicFields`, read over the
 * bookmark title, every line of the text one by one, the header chunks and the
 * whole text in that order, plus the explicit "PI:" / "Advisor:" / "Contact:" /
 * "Reports to" labels. Reading line by line matters because those rules were
 * written for a bookmark title: run over a page whose lines were joined,
 * "Georgetown University" at the end of one line and "Georgetown University's"
 * at the start of the next would read as one doubled name, and "PI: Jane Doe"
 * at the end of a line would swallow the words of the line after it.
 * @param {string} headerText the first chunks of the Markdown
 * @param {string} wholeText every chunk joined
 * @param {string} title the bookmark title, when there is one
 * @returns {ReturnType<typeof emptyFields>}
 */
function passOne(headerText, wholeText, title) {
  const lines = wholeText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, MAX_LINE_READINGS);
  const readings = [
    toFields(parseAcademicFields({ title })),
    ...lines.map((line) => toFields(parseAcademicFields({ text: line }))),
    toFields(parseAcademicFields({ text: headerText })),
    toFields(parseAcademicFields({ text: wholeText })),
  ];
  const fields = emptyFields();
  for (const field of ACADEMIC_FIELD_IDS) {
    for (const source of readings) {
      const value = source[field];
      if (Array.isArray(value) ? value.length > 0 : value !== '') {
        fields[field] = value;
        break;
      }
    }
  }
  if (fields.pis.length === 0) {
    const labelled = PI_LABELS.exec(`${title}\n${wholeText}`);
    if (labelled !== null) fields.pis = personsIn(labelled[1]);
  }
  return fields;
}

/** A capitalised word: "Business", "Michigan", "Technology". */
const CAP_WORD = "[A-Z][\\w&'\u2019/.-]*";

/** Up to five capitalised words, the small words between them allowed. */
const CAP_RUN = `${CAP_WORD}(?:\\s+(?:of|and|for|in|the|at)?\\s*${CAP_WORD}){0,4}`;

const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const SEASON = '(?:Spring|Summer|Fall|Autumn|Winter)';
const COUNT = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2})';
const TERM = `(${COUNT}[\\s-]*(?:year|yr|month)s?)`;

/** Pass 2's PI shapes: a plural honorific, a role label, a mentorship clause. */
const PASS_TWO_PI = Object.freeze([
  /\bProfessors?\s+([^\n.;]{2,200})/,
  /\b(?:principal investigators?|p\.?i\.?s?|advisors?|advisers?|supervisors?|reports?\s+(?:directly\s+)?to|mentored\s+by|supervised\s+by|led\s+by|works?\s+(?:directly\s+)?with)\s*[:\-\u2013\u2014]?\s*([^\n.;]{2,200})/i,
  /\b(?:direct\s+)?mentorship\s+from\s+(?:Professors?|Prof\.?|Dr\.?)\s+([^\n.;,]{2,80})/i,
]);

/** Pass 2's department shapes. */
const PASS_TWO_DEPARTMENT = Object.freeze([
  new RegExp(`\\b((?:Department|Dept\\.?|Division|School|College|Center|Centre|Institute|Program|Group|Lab(?:oratory)?)\\s+of\\s+${CAP_RUN})`),
  /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+(?:Department|Division))\b/,
]);

/** Two to four capitalised words on one line: "Georgetown", "Boston". */
const NAME_RUN = `${CAP_WORD}(?:[ \\t]+${CAP_WORD}){0,3}`;

/**
 * Pass 2's university shapes: "Georgetown University" first (a plain name run on
 * one line, so "Economics ... at Georgetown University" cannot swallow the
 * sentence and a wrapped line cannot double the name), then "University of ...".
 */
const PASS_TWO_UNIVERSITY = Object.freeze([
  new RegExp(`\\b(${NAME_RUN}[ \\t]+(?:University|College|Institute of Technology|Polytechnic Institute|Institute))`),
  new RegExp(`\\b((?:University|College|Institute|Polytechnic|Academy)\\s+of\\s+${CAP_RUN})`),
]);

/** Pass 2's start-date shapes: "start date of Spring or Summer 2027", "by July 2027". */
const PASS_TWO_START = Object.freeze([
  new RegExp(`\\bstart(?:ing)?(?:\\s+date)?\\s*(?:of|:|\\-|\u2013|\u2014)?\\s*(${SEASON}(?:\\s+(?:or|and)\\s+${SEASON})?\\s+20\\d{2})`, 'i'),
  new RegExp(`\\bbetween\\s+(${MONTH})\\s+(?:and|to|-)\\s+(${MONTH}\\s+20\\d{2})`, 'i'),
  new RegExp(`\\bby\\s+(${MONTH}\\s+\\d{1,2},?\\s+20\\d{2})`, 'i'),
]);

/** "immediate start", "start as soon as possible". */
const IMMEDIATE_START = /\b(?:immediate|as soon as possible|ASAP)\s+start\b/i;

/** Pass 2's duration shapes. */
const PASS_TWO_DURATION = Object.freeze([
  new RegExp(`\\b(?:appointment|position|term|role|contract)\\s+is\\s+for\\s+${TERM}`, 'i'),
  new RegExp(`\\bfor\\s+${TERM}\\s+(?:appointment|position|term|role|predoc)`, 'i'),
  new RegExp(`\\b${TERM}\\s+(?:position|appointment|contract|term|role)`, 'i'),
]);

/** Pass 2's extension shapes. */
const PASS_TWO_EXTENSION = Object.freeze([
  new RegExp(`\\b(?:extension|renewal)\\s+(?:for|of)\\s+(?:up to\\s+)?${TERM}`, 'i'),
  /\b(?:renewable|extendable)\s+(?:for|up to)\s+([^,.;\n]{2,30})/i,
  /\b(?:possible|option|opportunity)\s+(?:for|of)\s+(?:the\s+)?(?:position|appointment|role)?\s*to\s+be\s+(?:extended|renewed)\b/i,
]);

/**
 * The first matching pattern's first capture group, or "" when none matches.
 * @param {readonly RegExp[]} patterns
 * @param {string} text
 * @returns {string}
 */
function firstMatch(patterns, text) {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match !== null && typeof match[1] === 'string' && match[1].trim() !== '') return match[1].trim();
  }
  return '';
}

/**
 * Pass 2: an independent pattern family read over the whole text, so a wording
 * pass 1 does not know ("Professors A and B", "between May and July 2027",
 * "the appointment is for one year") is still read, and a wording both passes
 * know is agreed on.
 * @param {string} text every chunk joined
 * @returns {ReturnType<typeof emptyFields>}
 */
function passTwo(text) {
  const fields = emptyFields();
  for (const pattern of PASS_TWO_PI) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const names = personsIn(match[1]);
    if (names.length > 0) {
      fields.pis = names;
      break;
    }
  }
  fields.department = singleLine(firstMatch(PASS_TWO_DEPARTMENT, text), 80);
  fields.university = singleLine(firstMatch(PASS_TWO_UNIVERSITY, text), 80);

  const pieces = [];
  if (IMMEDIATE_START.test(text)) pieces.push('Immediate');
  const range = PASS_TWO_START[1].exec(text);
  if (range !== null) pieces.push(`${range[1]}\u2013${range[2]}`);
  else {
    const dated = PASS_TWO_START[0].exec(text) ?? PASS_TWO_START[2].exec(text);
    if (dated !== null) pieces.push(dated[1]);
  }
  if (pieces.length > 0) fields.expectedStartDate = singleLine(pieces.join(' or '), 40);

  fields.duration = singleLine(firstMatch(PASS_TWO_DURATION, text), 40);

  for (const pattern of PASS_TWO_EXTENSION) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const phrase = tidy(match[0]).replace(/[\s,;:)\]]+$/, '');
    if (phrase === '') continue;
    fields.extensionRange = singleLine(phrase.charAt(0).toUpperCase() + phrase.slice(1), 80);
    break;
  }
  return fields;
}

/**
 * Pass 3: retrieval. For each field the chunks that score highest for that
 * field's words are read again with both earlier rule families. The ranking is
 * the local TF-IDF score unless the caller hands in the chunks a configured
 * retrieval endpoint chose.
 * @param {{ index: number, text: string }[]} chunks
 * @param {{ score: typeof scoreChunks } | null} adapter the retrieval adapter, local by default
 * @param {any[] | null} ranked chunks the external endpoint ranked first, when it answered
 * @returns {ReturnType<typeof emptyFields>}
 */
function passThree(chunks, adapter, ranked) {
  const fields = emptyFields();
  if (!Array.isArray(chunks) || chunks.length === 0) return fields;
  const external = Array.isArray(ranked) && ranked.length > 0 ? ranked : null;
  const retrieve = adapter !== null && typeof adapter === 'object' && typeof adapter.retrieve === 'function'
    ? adapter.retrieve
    : topChunksOf;
  for (const field of ACADEMIC_FIELD_IDS) {
    const picked = external ?? retrieve(chunks, FIELD_TERMS[field], DEFAULT_TOP_CHUNKS);
    const text = picked.map((chunk) => String(chunk?.text ?? '')).join('\n');
    if (text.trim() === '') continue;
    const first = passOne(text, text, '');
    const second = passTwo(text);
    for (const source of [first, second]) {
      const value = source[field];
      if (Array.isArray(value) ? value.length > 0 : value !== '') {
        fields[field] = value;
        break;
      }
    }
  }
  return fields;
}

/** Words a posting's filename carries that name the document, not a person. */
const FILENAME_STOP = new Set([
  'ad', 'ads', 'advert', 'advertisement', 'posting', 'job', 'jobs', 'position', 'positions', 'ra',
  'predoc', 'predoctoral', 'postdoc', 'postdoctoral', 'latest', 'final', 'updated', 'new', 'copy',
  'application', 'apply', 'form', 'full', 'time', 'part', 'pdf', 'doc', 'docx', 'the',
]);

/**
 * The surname a posting's PDF filename hints at: "Ji PreDoc Ad 2026 (1).pdf" ->
 * "Ji", "Kowalski.Latest.RA.Posting.pdf" -> "Kowalski". Only a PDF filename is
 * read, and the hint is a low-confidence fallback used when no pass found a PI
 * in the text.
 * @param {unknown} url the posting link
 * @returns {string} the hinted surname, or "" when the filename names none
 */
export function filenameHintOf(url) {
  const raw = String(url ?? '').split(/[?#]/)[0];
  const base = raw.split('/').pop() ?? '';
  let name = base;
  try {
    name = decodeURIComponent(base);
  } catch {
    name = base;
  }
  if (!/\.pdf$/i.test(name)) return '';
  const words = name.replace(/\.pdf$/i, '').split(/[^A-Za-z]+/).filter((word) => word.length > 1);
  const candidates = words.filter((word) => /^[A-Z][a-z'’-]+$/.test(word) && !FILENAME_STOP.has(word.toLowerCase()));
  return candidates.length > 0 ? candidates[0] : '';
}

/** How much one pass's vote counts when the passes are reconciled. */
const PASS_WEIGHT = Object.freeze({ pass1: 3, pass2: 3, pass3: 2 });

/** The order a tie between passes is broken in. */
const PASS_ORDER = Object.freeze(['pass1', 'pass2', 'pass3']);

/**
 * @param {string} field
 * @param {unknown} value a field value from one pass
 * @returns {string} the comparable form of the value, for agreement
 */
function canonicalOf(field, value) {
  if (Array.isArray(value)) return value.map((name) => String(name).toLowerCase()).sort().join('|');
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Reconcile the passes: every field goes to the value the heaviest set of
 * agreeing passes named, ties broken pass 1 before pass 2 before pass 3, and
 * each field records which passes named it.
 * @param {{ pass1: any, pass2: any, pass3: any }} passes
 * @returns {{ fields: Record<string, string | string[]>, provenance: Record<string, { source: string, passes: string[], agreed: boolean }> }}
 */
function reconcile(passes) {
  const fields = {};
  const provenance = {};
  for (const field of ACADEMIC_FIELD_IDS) {
    /** @type {{ weight: number, names: string[], value: unknown, first: string }[]} */
    const groups = [];
    for (const name of PASS_ORDER) {
      const value = passes[name][field];
      const present = Array.isArray(value) ? value.length > 0 : (typeof value === 'string' && value !== '');
      if (!present) continue;
      const key = canonicalOf(field, value);
      const group = groups.find((entry) => entry.key === key);
      if (group === undefined) groups.push({ key, weight: PASS_WEIGHT[name], names: [name], value, first: name });
      else {
        group.weight += PASS_WEIGHT[name];
        group.names.push(name);
      }
    }
    if (groups.length === 0) continue;
    const best = [...groups].sort((a, b) => (b.weight - a.weight)
      || (PASS_ORDER.indexOf(a.first) - PASS_ORDER.indexOf(b.first))
      || (groups.indexOf(a) - groups.indexOf(b)))[0];
    fields[field] = best.value;
    provenance[field] = {
      source: best.names.length > 1 ? 'agreed' : best.first,
      passes: best.names,
      agreed: best.names.length > 1,
    };
  }
  return { fields, provenance };
}

/**
 * @param {string} value an organisation name read off a posting
 * @returns {string} the name without a trailing place phrase ("University of Michigan in Ann Arbor" -> "University of Michigan")
 */
function trimPlaceTail(value) {
  return singleLine(String(value ?? '').replace(/\s+(?:in|at|near|based in|located in)\s+[A-Z][\s\S]*$/, ''), 80);
}

/**
 * How much the passes trust the result they gave, in 0..1: a field two passes
 * agreed on is worth a full mark, a field one pass named is worth 0.6, a name
 * that came from a filename hint is worth 0.25, and the average is taken over
 * every field the record can hold, so a blank field lowers the number.
 * @param {Record<string, { source: string, agreed: boolean }>} provenance
 * @returns {number} 0 when nothing was found, else 0..1 rounded to two places
 */
function confidenceOf(provenance) {
  let earned = 0;
  for (const field of ACADEMIC_FIELD_IDS) {
    const mark = provenance[field];
    if (mark === undefined) continue;
    if (mark.source === 'hint') earned += 0.25;
    else earned += mark.agreed ? 1 : 0.6;
  }
  return Math.round((earned / ACADEMIC_FIELD_IDS.length) * 100) / 100;
}

/**
 * The first part of the text that was read, single spaced: the preview the
 * inspector shows beside the parse status, so an empty field can be explained.
 * @param {string} markdown the normalised text
 * @returns {string}
 */
function snippetOf(markdown) {
  return tidy(markdown).slice(0, MAX_SNIPPET_CHARS).trim();
}

/**
 * What a page that is only a template looks like once the markup is gone: the
 * bindings the browser was meant to fill in (an Interfolio `{{$ctrl}}` page, a
 * PeopleSoft shell that answered an error), a notice asking for JavaScript, or
 * nothing but a spinner word. Reading such a page tells nobody anything, so a
 * row that names no field is labelled `js-shell` instead of `unmatched`.
 */
const JS_SHELL_PATTERNS = Object.freeze([
  /\{\{\s*\$?ctrl\b/i,
  /\{\{[^{}\n]{0,80}\}\}/,
  /\b(?:please\s+)?enable\s+(?:javascript|js)\b/i,
  /\bjavascript\s+(?:is\s+)?(?:required|disabled|must be enabled)\b/i,
  /^\s*loading[.…\s]*$/i,
  // A PeopleSoft page that answered with nothing but its error line.
  /^\s*an error has occurred\.?\s*$/i,
]);

/** Words a shell page prints around its template and nothing more. */
const SHELL_FILLER = /\b(?:loading|please wait|redirecting|sign in|log in|search|home|menu)\b/gi;

/**
 * True when the text a posting was normalised to is a shell the browser was
 * meant to fill in, rather than a page that simply names no PI: a template
 * binding, a JavaScript notice, or a handful of filler words around one.
 * @param {unknown} markdown the normalised text of a posting
 * @returns {boolean}
 */
export function looksLikeJsShell(markdown) {
  const text = tidy(markdown);
  if (text === '') return false;
  if (JS_SHELL_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (!/\b(?:loading|please wait|redirecting)\b/i.test(text)) return false;
  const rest = text.replace(SHELL_FILLER, '').replace(/[^a-z]/gi, '');
  return rest === '';
}

/**
 * The chunk pass 3 ranks first for the words every field asks about, cut to the
 * preview length: the stretch of the posting the extractor actually leaned on,
 * so a row can show what was read instead of the page's first line of chrome.
 * @param {{ index?: number, text: string }[]} chunks
 * @returns {string} the chunk's text, or "" when there is nothing to show
 */
function retrievedChunkOf(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) return '';
  const top = topChunksOf(chunks, ALL_FIELD_TERMS, 1);
  const text = top.length > 0 ? String(top[0]?.text ?? '') : '';
  return tidy(text).slice(0, MAX_SNIPPET_CHARS).trim();
}

/**
 * Read the PI-facing fields off the Markdown a posting was normalised to, in
 * three chained passes, and report how sure the reading is.
 * @param {{ markdown?: unknown, text?: unknown, title?: unknown, url?: unknown }} source
 *   the Markdown text (`markdown` or `text`), the bookmark title and the posting link
 * @param {{ adapter?: { retrieve?: Function, score?: Function } | null, ranked?: any[] | null }} [options]
 *   `adapter` is the retrieval adapter (local TF-IDF by default) and `ranked` is
 *   the chunk list a configured external endpoint chose, when it answered
 * @returns {{
 *   fields: Record<string, string | string[]>,
 *   parseStatus: string,
 *   parseConfidence: number,
 *   snippet: string,
 *   chunkSnippet: string,
 *   passes: { pass1: Record<string, string | string[]>, pass2: Record<string, string | string[]>,
 *     pass3: Record<string, string | string[]>, hint: string },
 *   provenance: Record<string, { source: string, passes: string[], agreed: boolean }>,
 * }} `fields` holds only what was found; `parseStatus` is `ok`, `unmatched` or `js-shell`
 */
export function extractAcademicFields(source, options = {}) {
  const input = source !== null && typeof source === 'object' ? source : {};
  const markdown = tidyMarkdown(input.markdown ?? input.text ?? '');
  const title = typeof input.title === 'string' ? input.title : '';
  const url = typeof input.url === 'string' ? input.url : '';
  const settings = options !== null && typeof options === 'object' ? options : {};
  const adapter = settings.adapter !== undefined && settings.adapter !== null
    ? settings.adapter
    : LOCAL_RETRIEVAL_ADAPTER;

  const chunks = chunkMarkdown(markdown);
  const wholeText = chunks.map((chunk) => chunk.text).join('\n');
  const headerText = chunks.slice(0, 2).map((chunk) => chunk.text).join('\n');

  const pass1 = passOne(headerText, wholeText, title);
  const pass2 = passTwo(wholeText);
  const pass3 = passThree(chunks, adapter, settings.ranked ?? null);
  const { fields, provenance } = reconcile({ pass1, pass2, pass3 });

  let hint = '';
  const hasPis = Array.isArray(fields.pis) && fields.pis.length > 0;
  if (!hasPis) {
    const surname = filenameHintOf(url);
    if (surname !== '') {
      hint = surname;
      fields.pis = [`${surname} (filename)`];
      provenance.pis = { source: 'hint', passes: ['hint'], agreed: false };
    }
  }
  if (typeof fields.department === 'string') fields.department = trimPlaceTail(fields.department);
  if (typeof fields.university === 'string') fields.university = trimPlaceTail(fields.university);

  const found = {};
  for (const field of ACADEMIC_FIELD_IDS) {
    const value = fields[field];
    if (Array.isArray(value) ? value.length > 0 : (typeof value === 'string' && value !== '')) found[field] = value;
  }

  let parseStatus = Object.keys(found).length > 0 ? PARSE_STATUS_OK : PARSE_STATUS_UNMATCHED;
  if (parseStatus === PARSE_STATUS_UNMATCHED && looksLikeJsShell(markdown)) parseStatus = PARSE_STATUS_JS_SHELL;

  return {
    fields: found,
    parseStatus,
    parseConfidence: confidenceOf(provenance),
    snippet: snippetOf(markdown),
    chunkSnippet: retrievedChunkOf(chunks),
    passes: {
      pass1: presentOnly(pass1),
      pass2: presentOnly(pass2),
      pass3: presentOnly(pass3),
      hint,
    },
    provenance,
  };
}

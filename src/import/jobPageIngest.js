/**
 * Phase 3 ingestion: read one job posting, keep the facts worth storing, and
 * throw the page away.
 *
 * Text first, fields second. A link is fetched into memory, then normalised to
 * Markdown before anything parses it: an HTML page is stripped of scripts,
 * styles and navigation and converted to Markdown-ish text, and a PDF (an NBER
 * advert, a professor's RA posting) has its content streams inflated and its
 * drawn text read out (see `pdfText.js`). That Markdown is kept in the
 * in-memory Markdown cache so a re-parse is a read, not a second download, and
 * a blank field can be explained from the text the parser actually saw.
 *
 * The rules the rest of the app already lives by hold here too:
 *   - the page is fetched into memory only; neither the HTML nor the PDF bytes
 *     are written to disk, kept or handed back to a caller (the text is derived
 *     and the markup dropped inside the same function);
 *   - nothing bulky is stored: no duties paragraph, no whole description. A job
 *     keeps its direct link (`Open ↗`) and, from here, the short salary range
 *     (`$120K–$150K`, `$45/hr`), the sentence(s) that speak about sponsorship or
 *     work authorization, the PI-facing academic fields and a short preview of
 *     the text with the parse status;
 *   - a sentence is only offered when it reads like prose: fragments, nav
 *     chrome, cookie notices and anything carrying a URL are rejected.
 *
 * The one caller is the Pull Alerts flow: once the alert merge has stored its new
 * rows, the browser posts their links to POST /api/imports/job-pages and this
 * module reads them a few pages at a time. A page that answers 403, that runs
 * out of time or that is neither HTML nor a PDF contributes nothing, so the row
 * keeps exactly what the alert said about it, and its result is flagged
 * `fetch-failed`. It is Node-side code (it needs `fetch`), so the server never
 * serves it to the browser, and it writes nothing anywhere.
 */

import { pathToFileURL } from 'node:url';
import { detectBoardFromUrl } from '../domain/alertParser.js';
import {
  ALL_FIELD_TERMS,
  DEFAULT_TOP_CHUNKS,
  LOCAL_RETRIEVAL_ADAPTER,
  PARSE_STATUS_FETCH_FAILED,
  PARSE_STATUS_NO_TEXT_PDF,
  chunkMarkdown,
  extractAcademicFields,
} from '../domain/academicExtract.js';
import { nowIso } from '../domain/dates.js';
import { MAX_SALARY_BOUND, annualSalaryOf } from '../domain/salary.js';
import { normalizeJobUrl } from '../domain/url.js';
import { htmlToMarkdown } from './htmlToMarkdown.js';
import { cachedMarkdownOf, rememberMarkdown } from './markdownCache.js';
import { MAX_PDF_BYTES, extractPdfText } from './pdfText.js';

/** Pages bigger than this are cut before parsing; a posting's facts sit early. */
export const MAX_PAGE_CHARS = 2_000_000;

/** How many authorization sentences one posting may contribute. */
export const MAX_SENTENCES = 3;

/** Longest sentence kept: anything longer is a paragraph, not a quote. */
export const MAX_SENTENCE_CHARS = 240;

/** Shortest sentence kept: below this it is a label, not a statement. */
export const MIN_SENTENCE_CHARS = 25;

/** How long one page may take before the fetch is abandoned. */
export const FETCH_TIMEOUT_MS = 15_000;

/** Most posting links one request carries; the route refuses anything longer. */
export const MAX_BATCH_URLS = 12;

/** The ceiling on how many pages are read at the same time. */
export const MAX_CONCURRENT_PAGES = 4;

/** How many pages a batch reads at once when the caller does not say. */
export const DEFAULT_CONCURRENT_PAGES = 3;

/**
 * Words a posting uses when it talks about hiring an international candidate.
 * Matched as whole words, so "optional" is not an OPT and "adoption" is not a
 * CPT. A phrase with a space ("work authorization") is just another keyword.
 */
export const AUTHORIZATION_WORDS = Object.freeze([
  'sponsor', 'sponsorship', 'f-1', 'opt', 'cpt', 'visa', 'h-1b', 'authorization', 'work authorization',
]);

/** Plausible yearly pay a posting can state; anything outside is noise. */
const MIN_PLAUSIBLE_ANNUAL = 15000;
const MAX_PLAUSIBLE_ANNUAL = 1_000_000;

/** Nav and legal chrome that contains the right words but says nothing. */
const BOILERPLATE = /(?:\bcookies?\b|\bprivacy (?:policy|notice)\b|\bterms of (?:use|service)\b|\bsign in\b|\bsign up\b|\blog in\b|\bcreate an account\b|\bnewsletter\b|\bunsubscribe\b|\ball rights reserved\b|©)/i;

/** One money amount on its own: "$120,000", "$109K", "$45". */
const AMOUNT = '\\$\\s?\\d[\\d,.]*\\s?[kKmM]?';

/** A period suffix: "/yr", "per year", "annually". */
const PERIOD_SUFFIX = '(?:\\s*(?:\\/\\s*(?:hr|hour|yr|year|mo|month)|per\\s+(?:hour|year|annum|month)|annually|hourly|yearly|monthly))';

/**
 * One money amount with an optional range and an optional period on each side,
 * so both "$120,000 - $150,000 per year" and "$109K/yr - $214K/yr" are one match.
 */
const SALARY_PATTERN = new RegExp(
  `${AMOUNT}(?:${PERIOD_SUFFIX})?(?:\\s*(?:-|–|—|to)\\s*${AMOUNT}(?:${PERIOD_SUFFIX})?)?`,
);

/** One `$` amount inside a matched salary text. */
const MONEY_TOKEN = /\$\s?(\d[\d,.]*)\s?([kKmM])?/g;

/** A period suffix that turns a rate into a yearly amount. */
const PERIOD = /(?:\/\s*(hr|hour|yr|year|mo|month)\b|per\s+(hour|year|annum|month)\b|(annually|hourly|yearly|monthly)\b)/i;

/** Words a sentence needs before it is worth quoting. */
const MIN_WORDS = 5;

/**
 * @param {unknown} value text straight off a page
 * @returns {string} single-spaced, control characters dropped
 */
function tidy(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} text a page's readable text
 * @returns {string[]} every sentence-ish stretch, in reading order
 */
function splitSentences(text) {
  const sentences = [];
  for (const block of text.split(/\n+/)) {
    const line = tidy(block).replace(/^[\s\-–—•*·|]+/, '');
    if (line === '') continue;
    for (const part of line.split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(])/)) {
      const sentence = tidy(part);
      if (sentence !== '') sentences.push(sentence);
    }
  }
  return sentences;
}

/**
 * True when a sentence reads like a statement from the posting rather than a
 * fragment, a menu item or a cookie banner.
 * @param {string} sentence
 * @returns {boolean}
 */
export function looksLikeProse(sentence) {
  const text = tidy(sentence);
  if (text.length < MIN_SENTENCE_CHARS || text.length > MAX_SENTENCE_CHARS) return false;
  if (BOILERPLATE.test(text)) return false;
  if (/https?:\/\//i.test(text)) return false;
  const words = text.split(' ').filter((word) => word !== '');
  if (words.length < MIN_WORDS) return false;
  const letters = (text.match(/[A-Za-z]/g) ?? []).length;
  if (letters < text.length * 0.5) return false;
  return /[a-z]{3,}/.test(text);
}

/**
 * @param {string} word a keyword from `AUTHORIZATION_WORDS`
 * @returns {RegExp} the whole-word pattern that finds it, tolerant of "F1"/"F-1"
 */
function keywordPattern(word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('-', '[-\\s]?');
  return new RegExp(`\\b${escaped}\\b`, 'i');
}

const AUTHORIZATION_PATTERNS = Object.freeze(AUTHORIZATION_WORDS.map(keywordPattern));

/**
 * @param {string} sentence one sentence of the posting
 * @returns {boolean} true when it talks about sponsorship or work authorization
 */
function mentionsAuthorization(sentence) {
  return AUTHORIZATION_PATTERNS.some((pattern) => pattern.test(sentence));
}

/**
 * The sentence(s) a posting devotes to sponsorship or work authorization, and
 * nothing else: the keywords are searched for in the readable text, the whole
 * sentence around each match is kept, and anything that fails the prose check
 * (or repeats a sentence already kept) is dropped.
 * @param {unknown} text the readable text of a job page
 * @param {{ max?: number }} [options]
 * @returns {string[]} up to `max` sentences, in reading order
 */
export function authorizationSentences(text, options = {}) {
  if (typeof text !== 'string' || text.trim() === '') return [];
  const wanted = options !== null && typeof options === 'object' ? options.max : 0;
  const limit = Number.isInteger(wanted) && wanted > 0 ? wanted : MAX_SENTENCES;
  const kept = [];
  const seen = new Set();
  for (const sentence of splitSentences(text)) {
    if (kept.length >= limit) break;
    if (!mentionsAuthorization(sentence) || !looksLikeProse(sentence)) continue;
    const key = sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(sentence);
  }
  return kept;
}

/**
 * @param {string} digits a number as written in the posting: "120,000", "109"
 * @param {string} suffix "k", "m" or ""
 * @returns {number} the amount in whole currency units, or NaN
 */
function amountOf(digits, suffix) {
  const value = Number(String(digits).replace(/,/g, ''));
  if (!Number.isFinite(value) || value <= 0) return Number.NaN;
  const scale = String(suffix ?? '').toLowerCase();
  if (scale === 'k') return value * 1000;
  if (scale === 'm') return value * 1000000;
  return value;
}

/**
 * @param {number} amount a whole amount on the yearly scale
 * @returns {string} "$120K" for thousands, "$45" below: short enough for one cell
 */
function shortMoney(amount) {
  if (amount >= 1000) return `$${Math.round(amount / 1000)}K`;
  return `$${Math.round(amount)}`;
}

/**
 * The salary a posting states, as the short text one cell can hold
 * ("$120K–$150K", "$45/hr") and as the two yearly bounds behind it. The first
 * figure that passes the plausibility rules wins, so a page that mentions a
 * bonus before its pay range is read by the pay range. Each bound is capped at
 * MAX_SALARY_BOUND, the ceiling the Salary filter stops at: one odd number on a
 * page cannot stretch a bracket. A page that states no plausible pay yields "".
 * @param {unknown} text the readable text of a job page
 * @returns {{ salaryRange: string, salaryMin: number | null, salaryMax: number | null }}
 */
export function salaryFactsOf(text) {
  const none = { salaryRange: '', salaryMin: null, salaryMax: null };
  if (typeof text !== 'string' || text === '') return none;
  for (const match of text.matchAll(new RegExp(SALARY_PATTERN.source, 'g'))) {
    const candidate = tidy(match[0]);
    const amounts = [...candidate.matchAll(new RegExp(MONEY_TOKEN.source, 'g'))]
      .map((token) => amountOf(token[1], token[2] ?? ''))
      .filter((amount) => Number.isFinite(amount) && amount > 0);
    if (amounts.length === 0) continue;

    const period = PERIOD.exec(candidate.slice(candidate.indexOf('$')));
    const hourly = period !== null && /^(?:hr|hour|hourly)$/i.test(period[1] ?? period[2] ?? period[3] ?? '');
    const low = amounts[0];
    const high = amounts.length > 1 ? amounts[1] : null;

    const annual = annualSalaryOf(candidate);
    if (annual === null || annual < MIN_PLAUSIBLE_ANNUAL || annual > MAX_PLAUSIBLE_ANNUAL) continue;

    // Both figures of a range share one period, so the top bound is the yearly
    // amount scaled by the ratio the page itself states.
    const top = high === null ? annual : Math.round(annual * (high / low));
    const salaryMin = Math.min(annual, MAX_SALARY_BOUND);
    const salaryMax = Math.min(Math.max(top, annual), MAX_SALARY_BOUND);
    const rate = (value) => `$${Number(value.toFixed(2))}/hr`;
    let salaryRange;
    if (hourly) salaryRange = high === null ? rate(low) : `${rate(low)}–${rate(high)}`;
    else salaryRange = high === null ? shortMoney(low) : `${shortMoney(low)}–${shortMoney(high)}`;
    return { salaryRange, salaryMin, salaryMax };
  }
  return none;
}

/**
 * The short salary range alone: "$120K–$150K" for a yearly range, "$45/hr" for
 * an hourly one, "" when the page names no plausible pay. Never a paragraph,
 * and never a number nobody would offer.
 * @param {unknown} text the readable text of a job page
 * @returns {string}
 */
export function shortSalaryOf(text) {
  return salaryFactsOf(text).salaryRange;
}

/**
 * Everything a posting is allowed to contribute to a job row: the short salary
 * range with its yearly bounds, the authorization sentence(s), the PI-facing
 * academic facts read by the multi-pass extractor (PI(s), department,
 * university, expected start, duration, extension) and the parse report - the
 * status, the confidence in 0..1 and the short preview of the text that was
 * read. Pure, so a test can feed it Markdown.
 * @param {unknown} text the Markdown of a posting
 * @param {{ title?: string, url?: string, adapter?: any, ranked?: any[] | null }} [options]
 * @returns {{ salaryRange: string, salaryMin: number | null, salaryMax: number | null,
 *   authorization: string[], academic: Record<string, string | string[]>,
 *   parseStatus: string, parseConfidence: number, snippet: string }}
 */
export function parseJobPageText(text, options = {}) {
  const markdown = typeof text === 'string' ? text : '';
  const settings = options !== null && typeof options === 'object' ? options : {};
  const extraction = extractAcademicFields(
    { markdown, title: settings.title ?? '', url: settings.url ?? '' },
    { adapter: settings.adapter ?? LOCAL_RETRIEVAL_ADAPTER, ranked: settings.ranked ?? null },
  );
  return {
    ...salaryFactsOf(markdown),
    authorization: authorizationSentences(markdown),
    academic: extraction.fields,
    parseStatus: extraction.parseStatus,
    parseConfidence: extraction.parseConfidence,
    snippet: extraction.chunkSnippet !== '' ? extraction.chunkSnippet : extraction.snippet,
  };
}


/** The media types a job posting may arrive as; anything else is no page to read. */
const HTML_TYPE = /^(?:text\/html|application\/xhtml\+xml)$/i;

/** The media type a PDF posting arrives as. */
const PDF_TYPE = 'application/pdf';

/** A `.pdf` path is a PDF even when the server names no media type. */
const PDF_PATH = /\.pdf$/i;

/**
 * @param {unknown} response a fetch response
 * @returns {string} the media type alone ("text/html"), or "" when the response does not name one
 */
function contentTypeOf(response) {
  const headers = response !== null && typeof response === 'object' ? response.headers : null;
  if (headers === null || headers === undefined || typeof headers.get !== 'function') return '';
  const raw = headers.get('content-type');
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

/**
 * The answer for a page that contributes nothing: the link is reported back
 * with the short reason and the `fetch-failed` parse status, so the caller can
 * leave the row exactly as the alert described it and say why it is empty.
 * @param {string} url the normalized link, or "" when the link itself was unusable
 * @param {string} reason why the page contributed nothing
 * @returns {{ url: string, ok: boolean, reason: string, board: string, salaryRange: string,
 *   salaryMin: number | null, salaryMax: number | null, authorization: string[],
 *   academic: Record<string, string | string[]>, parseStatus: string, parseConfidence: number,
 *   snippet: string, source: string, markdownChars: number, fromCache: boolean }}
 */
function unreadable(url, reason) {
  return {
    url, ok: false, reason, board: '', salaryRange: '', salaryMin: null, salaryMax: null,
    authorization: [], academic: {}, parseStatus: PARSE_STATUS_FETCH_FAILED, parseConfidence: 0,
    snippet: '', source: '', markdownChars: 0, fromCache: false,
  };
}

/**
 * The answer for a posting whose bytes were fetched but hold no readable text:
 * the link is fine and the row keeps what it had, and the status says it was
 * the PDF that said nothing.
 * @param {string} url the normalized link
 * @param {string} board the board the link's host names, or ""
 * @returns {ReturnType<typeof unreadable>}
 */
function emptyPdf(url, board) {
  return { ...unreadable(url, ''), ok: true, board, parseStatus: PARSE_STATUS_NO_TEXT_PDF, source: 'pdf' };
}

/**
 * Fetch one posting, normalise it to Markdown, keep its facts and let the page
 * go. The posting is read into memory, turned into Markdown text first, and the
 * markup (or the PDF bytes) is dropped inside this function: nothing is written
 * to disk and nothing bulky is returned. The Markdown itself stays in the
 * in-memory cache so a re-parse of the same link is a read, not a download: with
 * `preferCache` set (the re-parse route does) a link this server run has already
 * normalised is read straight from the cache, and only a link nobody has read
 * yet goes back to the network. There is no duties field on purpose - a job
 * keeps its link (`Open ↗`).
 * @param {unknown} rawUrl the posting link
 * @param {{
 *   fetch?: typeof fetch, timeoutMs?: number, signal?: AbortSignal,
 *   adapter?: { mode?: string, rank?: Function, retrieve?: Function } | null,
 *   preferCache?: boolean,
 * }} [options] `fetch` is injectable, so a test never touches the network;
 *   `adapter` is the retrieval adapter (local BM25 unless an endpoint is
 *   configured); `preferCache` reads the in-memory Markdown cache before it
 *   fetches anything
 * @returns {Promise<{
 *   url: string, ok: boolean, reason: string, board: string, salaryRange: string,
 *   salaryMin: number | null, salaryMax: number | null, authorization: string[],
 *   academic: Record<string, string | string[]>, parseStatus: string, parseConfidence: number,
 *   snippet: string, source: string, markdownChars: number, fromCache: boolean,
 * }>} `ok: false` with a short `reason` when the posting could not be read;
 *   `fromCache` is true when the text came out of the Markdown cache
 */
export async function ingestJobPage(rawUrl, options = {}) {
  const url = normalizeJobUrl(rawUrl);
  if (url === null) return unreadable('', 'the link is not an http or https URL');

  const settings = options !== null && typeof options === 'object' ? options : {};
  const fetchImpl = typeof settings.fetch === 'function' ? settings.fetch : globalThis.fetch;
  const preferCache = settings.preferCache === true;
  const board = detectBoardFromUrl(url);

  let markdown = '';
  let source = 'html';
  let fromCache = false;
  if (preferCache) {
    const cached = cachedMarkdownOf(url);
    if (cached !== null && cached.markdown !== '') {
      markdown = cached.markdown;
      source = cached.source !== '' ? cached.source : 'html';
      fromCache = true;
    }
  }

  if (!fromCache) {
    if (typeof fetchImpl !== 'function') return unreadable(url, 'no fetch is available in this runtime');
    const timeoutMs = Number.isInteger(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : FETCH_TIMEOUT_MS;
    const signal = settings.signal ?? (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined);
    let html = '';
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal,
        headers: { Accept: 'text/html,application/xhtml+xml,application/pdf' },
      });
      if (response === null || typeof response !== 'object' || response.ok !== true) {
        const status = response !== null && typeof response === 'object' ? response.status : 0;
        return unreadable(url, `the page answered ${status}`);
      }
      const type = contentTypeOf(response);
      const wantsPdf = type === PDF_TYPE || (type === '' && PDF_PATH.test(new URL(url).pathname));
      if (wantsPdf) {
        source = 'pdf';
        const bytes = typeof response.arrayBuffer === 'function'
          ? new Uint8Array(await response.arrayBuffer())
          : Buffer.from(await response.text(), 'latin1');
        if (bytes.length > MAX_PDF_BYTES) {
          return unreadable(url, `the PDF is larger than ${Math.round(MAX_PDF_BYTES / 1024 / 1024)} MB`);
        }
        markdown = extractPdfText(bytes);
        if (markdown === '') return emptyPdf(url, board);
      } else {
        if (type !== '' && !HTML_TYPE.test(type)) return unreadable(url, `the page is not HTML (${type})`);
        html = await response.text();
        markdown = htmlToMarkdown(html.slice(0, MAX_PAGE_CHARS));
        html = ''; // the markup is dropped here: it is never stored, returned or written
        if (markdown === '') return unreadable(url, 'the page holds no readable text');
      }
    } catch (error) {
      const name = error instanceof Error && error.name !== '' ? error.name : 'Error';
      const timedOut = name === 'TimeoutError' || name === 'AbortError';
      return unreadable(url, timedOut
        ? `the page took longer than ${Math.round(timeoutMs / 1000)} s`
        : `the page could not be read (${name})`);
    }
  }

  // Pass 3 retrieval: with an external scoring endpoint configured the chunks it
  // ranks first are handed to the extractor; the local BM25 score is used when
  // no endpoint is set or the call fails.
  const adapter = settings.adapter !== undefined && settings.adapter !== null
    ? settings.adapter
    : LOCAL_RETRIEVAL_ADAPTER;
  let ranked = null;
  if (adapter.mode === 'external' && typeof adapter.rank === 'function') {
    try {
      ranked = await adapter.rank(chunkMarkdown(markdown), ALL_FIELD_TERMS, DEFAULT_TOP_CHUNKS);
    } catch {
      ranked = null;
    }
  }

  const facts = parseJobPageText(markdown, { url, adapter, ranked });
  if (!fromCache) rememberMarkdown(url, { markdown, source, fetchedAt: nowIso(), parseStatus: facts.parseStatus });
  return { url, ok: true, reason: '', board, ...facts, source, markdownChars: markdown.length, fromCache };
}

/**
 * Read a batch of links a few pages at a time, so a caller can enrich the rows
 * an alert merge just stored. The answers come back in the order the links were
 * given, and one page can never sink the batch: a link that answers 403, that
 * runs out of time, that is not HTML or that throws is reported as `ok: false`
 * with its short reason while every other page still answers. Nothing is kept
 * between pages.
 * @param {string[]} urls
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, signal?: AbortSignal, concurrency?: number,
 *   preferCache?: boolean, adapter?: any }} [options]
 *   `concurrency` is clamped to 1..MAX_CONCURRENT_PAGES; every option is handed
 *   to `ingestJobPage`, so `preferCache` serves a re-parse out of the Markdown
 *   cache instead of the network
 * @returns {Promise<{ url: string, ok: boolean, reason: string, board: string, salaryRange: string,
 *   salaryMin: number | null, salaryMax: number | null, authorization: string[],
 *   academic: Record<string, string | string[]>, parseStatus: string, parseConfidence: number,
 *   snippet: string, source: string, markdownChars: number, fromCache: boolean }[]>}
 */
export async function ingestJobPages(urls, options = {}) {
  const list = Array.isArray(urls) ? urls.filter((url) => typeof url === 'string' && url.trim() !== '') : [];
  if (list.length === 0) return [];
  const wanted = options !== null && typeof options === 'object' ? options.concurrency : 0;
  const asked = Number.isInteger(wanted) && wanted > 0 ? wanted : DEFAULT_CONCURRENT_PAGES;
  const limit = Math.max(1, Math.min(asked, MAX_CONCURRENT_PAGES));

  const results = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await ingestJobPage(list[index], options);
      } catch (error) {
        const name = error instanceof Error && error.name !== '' ? error.name : 'error';
        results[index] = unreadable(list[index], `the page could not be read (${name})`);
      }
    }
  };

  const workers = Array.from({ length: Math.min(limit, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * The module's command line: `node src/import/jobPageIngest.js <url> [<url> …]`
 * prints what each page would contribute. Nothing is saved anywhere.
 */
async function main() {
  const urls = process.argv.slice(2);
  if (urls.length === 0) {
    console.error('usage: node src/import/jobPageIngest.js <job-posting-url> [more urls]');
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(await ingestJobPages(urls), null, 2));
}

const invokedDirectly = typeof process.argv[1] === 'string'
  && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) await main();


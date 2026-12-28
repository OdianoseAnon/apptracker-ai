/**
 * Phase 3 ingestion: read one job posting page, keep the two or three facts
 * worth storing, and throw the page away.
 *
 * The rules the rest of the app already lives by hold here too:
 *   - the page is fetched into memory only; the HTML is never written to disk,
 *     never kept and never handed back to a caller (the text is derived and the
 *     markup dropped inside the same function);
 *   - nothing bulky is stored: no responsibilities paragraph, no whole
 *     description. A job keeps its direct link (`Open ↗`) and, from here, the
 *     short salary range (`$120K–$150K`, `$45/hr`) and the sentence(s) that
 *     speak about sponsorship or work authorization;
 *   - a sentence is only offered when it reads like prose: fragments, nav
 *     chrome, cookie notices and anything carrying a URL are rejected.
 *
 * The module is a stub for now - the app does not call it yet. Wiring it onto
 * the Pull Alerts flow is the next step, one `ingestJobPage(url)` per new row.
 * It is Node-side code (it needs `fetch`), so the server never serves it to the
 * browser, and it writes nothing anywhere.
 */

import { pathToFileURL } from 'node:url';
import { htmlToText } from '../domain/emailMessage.js';
import { annualSalaryOf } from '../domain/salary.js';
import { normalizeJobUrl } from '../domain/url.js';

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
 * The short salary range a posting states: "$120K–$150K" for a yearly range,
 * "$45/hr" for an hourly one, "" when the page names no plausible pay. Never a
 * paragraph, and never a number nobody would offer.
 * @param {unknown} text the readable text of a job page
 * @returns {string}
 */
export function shortSalaryOf(text) {
  if (typeof text !== 'string' || text === '') return '';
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

    if (hourly) {
      const rate = (value) => `$${Number(value.toFixed(2))}/hr`;
      return high === null ? rate(low) : `${rate(low)}–${rate(high)}`;
    }
    return high === null ? shortMoney(low) : `${shortMoney(low)}–${shortMoney(high)}`;
  }
  return '';
}

/**
 * Everything a page is allowed to contribute to a job row: the short salary
 * range and the authorization sentence(s). Pure, so a test can feed it text.
 * @param {unknown} text the readable text of a job page
 * @returns {{ salaryRange: string, authorization: string[] }}
 */
export function parseJobPageText(text) {
  return {
    salaryRange: shortSalaryOf(text),
    authorization: authorizationSentences(text),
  };
}


/**
 * Fetch one posting, keep its facts and let the HTML go. The page is read into
 * memory, turned into readable text, and the markup is dropped inside this
 * function: nothing is written to disk and nothing bulky is returned. There is
 * no responsibilities field on purpose - a job keeps its link (`Open ↗`).
 * @param {unknown} rawUrl the posting link
 * @param {{
 *   fetch?: typeof fetch, timeoutMs?: number, signal?: AbortSignal,
 * }} [options] `fetch` is injectable, so a test never touches the network
 * @returns {Promise<{
 *   url: string, ok: boolean, reason: string, salaryRange: string, authorization: string[],
 * }>} `ok: false` with a short `reason` when the page could not be read
 */
export async function ingestJobPage(rawUrl, options = {}) {
  const empty = { salaryRange: '', authorization: [] };
  const url = normalizeJobUrl(rawUrl);
  if (url === null) return { url: '', ok: false, reason: 'the link is not an http or https URL', ...empty };

  const fetchImpl = typeof options.fetch === 'function' ? options.fetch : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { url, ok: false, reason: 'no fetch is available in this runtime', ...empty };
  }

  const timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : FETCH_TIMEOUT_MS;
  const signal = options.signal ?? (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined);

  let html = '';
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    if (response === null || typeof response !== 'object' || response.ok !== true) {
      const status = response !== null && typeof response === 'object' ? response.status : 0;
      return { url, ok: false, reason: `the page answered ${status}`, ...empty };
    }
    html = await response.text();
  } catch (error) {
    const name = error instanceof Error && error.name !== '' ? error.name : 'error';
    return { url, ok: false, reason: `the page could not be read (${name})`, ...empty };
  }

  const text = htmlToText(html.slice(0, MAX_PAGE_CHARS));
  html = ''; // the markup is dropped here: it is never stored, returned or written
  return { url, ok: true, reason: '', ...parseJobPageText(text) };
}

/**
 * Ingest a list of links one after another, so a caller can enrich a batch of
 * freshly pulled rows. Each answer is reported, failures included, and nothing
 * is kept between pages.
 * @param {string[]} urls
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ url: string, ok: boolean, reason: string, salaryRange: string, authorization: string[] }[]>}
 */
export async function ingestJobPages(urls, options = {}) {
  const list = Array.isArray(urls) ? urls.filter((url) => typeof url === 'string' && url.trim() !== '') : [];
  const results = [];
  for (const url of list) {
    results.push(await ingestJobPage(url, options));
  }
  return results;
}

/**
 * The stub's command line: `node src/import/jobPageIngest.js <url> [<url> …]`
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


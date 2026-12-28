/**
 * Job-alert parsing: turn the text of a LinkedIn, ZipRecruiter, MigrateMate,
 * RealAnalystJobs, Handshake or Jobright alert into candidate jobs.
 *
 * Pure - no fs, no network - and shared by the browser (the manual alert
 * import dialog and the feed merge) and the Node Gmail reader, so the same email always yields the same
 * rows. Relative dates ("2 days ago", "posted today") are resolved against the
 * email's Date header (`options.date`), then an explicit `options.today`, and
 * only then the machine's date. Nothing here opens a job page or contacts a board.
 */

import { normalizeJobUrl } from './url.js';
import { presetBoardLabel } from './boards.js';
import { decodeHtmlEntities, htmlToText } from './emailMessage.js';
import { addDays, daysUntil, isoDateOnly, isValidDateOnly, todayLocalDate } from './dates.js';

/** Caps on what is taken from one alert message. */
const MAX_TITLE = 200;
const MAX_COMPANY = 120;
const MAX_LOCATION = 160;
const MAX_SALARY = 120;
const MAX_SNIPPET = 600;
const MAX_EVIDENCE = 240;
const MAX_ITEMS = 50;
const MAX_YEARS_EXP = 40;
const MAX_CONTRACT_MONTHS = 60;

/**
 * The boards an alert email can come from. `pattern` matches the sender or the
 * subject, `host` the hostname of a link and `key` is the board preset key in
 * src/domain/boards.js (its label is what a job's `sourceBoard` stores).
 */
export const ALERT_BOARDS = Object.freeze([
  Object.freeze({ key: 'linkedin', pattern: /\blinkedin\b/i, host: /(?:^|\.)linkedin\.com$/ }),
  Object.freeze({ key: 'ziprecruiter', pattern: /\bziprecruiter\b/i, host: /(?:^|\.)ziprecruiter\.com$/ }),
  Object.freeze({ key: 'migratemate', pattern: /\bmigratemate\b/i, host: /(?:^|\.)migratemate\./ }),
  Object.freeze({ key: 'realanalystjobs', pattern: /\breal\s*analyst\s*jobs\b/i, host: /(?:^|\.)realanalystjobs\./ }),
  Object.freeze({ key: 'handshake', pattern: /\bhandshake\b/i, host: /(?:^|\.)joinhandshake\.com$/ }),
  Object.freeze({ key: 'jobright.ai', pattern: /\bjobright(?:\.ai)?\b/i, host: /(?:^|\.)jobright\.ai$/ }),
]);

/**
 * @param {{ from?: string, subject?: string }} [meta] the sender and subject of the email
 * @returns {string} the preset board key the alert came from, or "" when it is unknown
 */
export function detectAlertBoard(meta = {}) {
  const from = typeof meta.from === 'string' ? meta.from : '';
  const subject = typeof meta.subject === 'string' ? meta.subject : '';
  for (const field of [from, subject]) {
    for (const board of ALERT_BOARDS) {
      if (board.pattern.test(field)) return board.key;
    }
  }
  return '';
}

/**
 * @param {string} hostname a host
 * @returns {string} the preset board key of a link host, or "" when it is not a known board
 */
function boardOfHostname(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/\.$/, '');
  for (const board of ALERT_BOARDS) {
    if (board.host.test(host)) return board.key;
  }
  return '';
}

/**
 * @param {string} boardKey a preset board key
 * @returns {string} the label stored in `sourceBoard`, or "" for an unknown board
 */
function boardLabelOf(boardKey) {
  return boardKey === '' ? '' : presetBoardLabel(boardKey);
}

/**
 * The board a posting link belongs to, read from its host. It goes through the
 * same `ALERT_BOARDS` table `detectAlertBoard` uses for the sender, so the label
 * a page ingestion fills in and the board tint in the page always agree.
 * @param {unknown} url a posting link
 * @returns {string} the preset board label of the link, or "" when its host is no known board
 */
export function detectBoardFromUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return '';
  let hostname = '';
  try {
    hostname = new URL(url.trim()).hostname;
  } catch {
    return '';
  }
  return boardLabelOf(boardOfHostname(hostname));
}

/** Query parameters that only exist to attribute a click. */
const TRACKING_PARAMS = new Set([
  'trk', 'trkinfo', 'refid', 'ref', 'trackingid', 'lipi', 'lici', 'midtoken', 'midsig', 'ebp',
  'currentjobid', 'originalsubdomain', 'lvk', 'gclid', 'fbclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid',
  // LinkedIn stamps every emailed job link with the campaign id and a per-recipient token.
  'eid', 'otptoken',
  // Jobright numbers each impression of a listing.
  'imp_id',
]);

/**
 * Drop the click-tracking parameters (`utm_*`, `trk`, `refId`, ...) from a link
 * and normalize what is left, so the same posting pasted from two alerts is
 * one URL. The remaining query parameters are sorted, so their order never
 * splits a duplicate either.
 * @param {unknown} raw a URL found in an alert
 * @returns {string | null} the normalized URL, or null when it is not http(s)
 */
export function stripTrackingParams(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  // LinkedIn routes emailed links through `/comm/…` before the real path, so
  // `linkedin.com/comm/jobs/view/123` is the same posting as
  // `linkedin.com/jobs/view/123` and is stored that way.
  if (/^\/comm\//i.test(parsed.pathname) && boardOfHostname(parsed.hostname) === 'linkedin') {
    parsed.pathname = parsed.pathname.replace(/^\/comm\//i, '/');
  }

  const kept = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) continue;
    kept.push([key, value]);
  }
  kept.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : (a[0] < b[0] ? -1 : 1)));
  parsed.search = '';
  for (const [key, value] of kept) parsed.searchParams.append(key, value);
  parsed.hash = '';
  return normalizeJobUrl(parsed.toString());
}

/** Hosts that never carry a job posting. */
const NOISE_HOSTS = Object.freeze([
  'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com', 'youtu.be', 'tiktok.com',
  'pinterest.com', 'google.com', 'googleusercontent.com', 'gstatic.com', 'doubleclick.net', 'apple.com',
  'microsoft.com', 'sendgrid.net', 'list-manage.com', 'mailchimp.com', 'hubspotlinks.com', 'bit.ly',
  'tinyurl.com',
]);

/** Path segments that are navigation, legal or opt-out links rather than a job. */
const NOISE_PATH = /\/(?:unsubscribe|preferences?|opt-?out|privacy|terms|legal|help|support|login|sign-?in|sign-?up|register|password|account|settings|about|contact|blog|news|community|emails?|comm|track|open)(?:\/|$)/i;

/** Board pages that list jobs rather than describe one. */
const NOISE_JOB_PATH = /\/(?:jobs?|careers?)\/(?:search|collections?|alerts?|saved|recommend(?:ed|ations?)?|nearby)\b/i;

/** Path or query that marks a link as a job posting on a host that is not a known board. */
const JOB_HINT = /\/(?:jobs?|careers?|positions?|openings?|open-?positions?|vacanc(?:y|ies)|roles?|postings?)(?:\/|[-_]|$)|[?&](?:jobid|job_id|gh_jid|reqid|requisitionid)=/i;

/**
 * True when a URL looks like one job posting: known boards match their posting
 * paths, other hosts need a job-ish path or query, and footers, social links
 * and click trackers are always rejected.
 * @param {string} url a normalized URL
 * @returns {boolean}
 */
export function isJobLink(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (NOISE_HOSTS.some((noise) => host === noise || host.endsWith(`.${noise}`))) return false;
  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  if (NOISE_PATH.test(parsed.pathname) || NOISE_JOB_PATH.test(pathAndQuery)) return false;

  const board = boardOfHostname(host);
  if (board === 'linkedin') return /^\/jobs\/view\//i.test(parsed.pathname);
  if (board === 'ziprecruiter') return /\/(?:c|job)\/|\/jobs\/[^/]+/i.test(parsed.pathname);
  return JOB_HINT.test(pathAndQuery);
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '>']);

/**
 * @param {string} raw a URL as it appears in the text
 * @returns {string} the URL without the punctuation that ended its sentence
 */
function trimUrl(raw) {
  let url = String(raw);
  while (url.length > 0 && TRAILING_PUNCTUATION.has(url[url.length - 1])) url = url.slice(0, -1);
  return url;
}

/**
 * @param {unknown} value a value lifted out of an alert
 * @returns {string} the value without bullets, separators and repeated spaces
 */
function cleanValue(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—•*·|]+/, '')
    .replace(/[\s\-–—•*·|]+$/, '')
    .trim();
}

/** A "Company · Location" (or "Company | Location") line from a digest row. */
const META_LINE = /^(.{1,80}?)\s*[·•|]\s*(.{1,80})$/;

/** Lines an alert uses for buttons and chrome, never for a job title. */
const BOILERPLATE_LINE = /^(?:view(?: job)?|apply(?: now| here| today)?|easy apply|see (?:job|more|details)|learn more|details|job details|full description|click here|open(?: in app)?|save(?: job)?|share|unsubscribe.*|manage (?:alerts?|preferences|subscriptions?).*|why (?:did|am) i.*|this email was sent.*|reply.*|new!?|recommended for you)$/i;

/**
 * @param {string} text the right-hand side of a meta line
 * @returns {boolean} true when it reads like a place rather than a company
 */
function looksLikeLocation(text) {
  const value = String(text ?? '');
  if (value.includes(',')) return true;
  return /\b(?:remote|hybrid|on-?site|united states|usa|canada|india|united kingdom|uk|germany|australia|singapore)\b/i.test(value);
}

/** Gmail's plain-text rendering of an inline image: `[image: Alt text]`. Never a job title. */
const IMAGE_ALT_LINE = /^\[image:[^\]]*\]$/i;

/** The same image stand-in inside a longer line: `[image: logo] Software Engineer`. */
const IMAGE_PLACEHOLDER = /\[image:[^\]]*\]/i;

/** Every stand-in in one line, so the caption can be cut out before the line is read. */
const IMAGE_PLACEHOLDER_ALL = /\[image:[^\]]*\]/gi;

/**
 * Cut every `[image: …]` caption out of the alert text, and drop the lines that
 * held nothing else. Gmail prints a logo as `[image: Jobright.ai Job Icon]` on
 * its own line and puts the role on the same line as often as not, so the
 * caption is removed before any title is lifted - otherwise the logo becomes
 * the job, or hides the role that shares its line.
 * @param {string} text the decoded alert body
 * @returns {string} the text without image captions and without empty lines
 */
function withoutImagePlaceholders(text) {
  return text
    .split('\n')
    .map((line) => line.replace(IMAGE_PLACEHOLDER_ALL, ' ').replace(/[ \t\u00a0]{2,}/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/**
 * True for a title that is nothing at all, an image stand-in or still carries
 * one: the row a template leaves behind when its logo sat where the role
 * belongs. Such a row is never stored and never rendered.
 * @param {unknown} value a title from an alert item, a feed or a stored job
 * @returns {boolean}
 */
export function isPlaceholderTitle(value) {
  const text = cleanValue(value);
  return text === '' || /^\[image:/i.test(text) || IMAGE_PLACEHOLDER.test(text);
}

/**
 * Account-security mail rather than a job alert: sign-in codes, new-device
 * notices, password resets. Boards reuse their alert template for these (logo,
 * footer and app links included), so the whole message is skipped before a
 * single link is read. Only the subject - or, for a plain paste with no
 * subject, the opening lines - is checked, so a real posting that hires for
 * security work is never mistaken for one.
 */
const SECURITY_NOTICE = /\b(?:(?:verification|security|sign[- ]?in|login|confirmation|one[- ]time)\s+(?:code|passcode|link)|new device|password\s+(?:reset|changed|change)|reset your password|verify your (?:email|account|identity)|unusual (?:sign[- ]?in|login|activity)|two[- ]factor|2fa)\b/i;

/** How much of a subjectless paste is looked at for the security wording. */
const SECURITY_HEAD_CHARS = 300;

/**
 * @param {unknown} subject the email's subject, when the caller has one
 * @param {string} text the decoded body
 * @returns {boolean} true when the message is an account-security notice
 */
function isSecurityNotice(subject, text) {
  if (typeof subject === 'string' && subject.trim() !== '') return SECURITY_NOTICE.test(subject);
  return SECURITY_NOTICE.test(text.slice(0, SECURITY_HEAD_CHARS));
}

/** Template chrome that sits next to a listing: badges, social proof, calls to action. */
const CHROME_LINE = /^(?:apply with resume(?: & profile)?|always be the first to apply|be an early applicant|this company is actively hiring|jobright instant alert|expand your search|recommendations? based on your activity|more (?:great )?(?:matches|opportunities|jobs)\b.*|[^.!?]{0,28}\bjobs)\.?$/i;

/**
 * The sentence a digest opens with rather than a listing: "Hi Odianose,",
 * "Netflix is hiring for a Data Engineer (L5) role.", "Jobs similar to …".
 */
function isIntroLine(value) {
  const text = String(value ?? '').trim();
  if (text === '') return false;
  if (/^(?:hi|hello|hey)\b/i.test(text) || /\bis hiring for\b/i.test(text)) return true;
  if (/^(?:your )?job (?:matches|alerts?)\b|^jobs? similar to\b/i.test(text)) return true;
  return text.length > 140;
}

/** Social proof wording: "5 company alumni", "12 connections", "1 company alum". */
const SOCIAL_PROOF_LINE = /^[\d,]+\+?\s+(?:company\s+|school\s+)?(?:alum(?:ni|n|s)?|connections?|applicants?|followers?|employees?)\b/i;

/** Lines that announce a link instead of naming a job: "View job: <url>", "See all jobs…". */
const LINK_INTRO_LINE = /^(?:view|see all|see more|browse)\s+(?:all\s+|more\s+)?(?:jobs?|opportunities|postings)\s*:?/i;

/** A work arrangement, country or US state as a line of its own. */
const PLACE_LINE = new RegExp(`^(?:remote|hybrid|on-?site|united states(?: of america)?|usa|u\\.s\\.?|canada|india|united kingdom|uk|germany|australia|singapore|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)$`, 'i');

/** US state abbreviations a "City, ST" line ends with. */
const STATE_CODES = new Set(['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC']);

/** Words that keep "Acme, Inc." a company line rather than a "City, ST" place. */
const COMPANY_SUFFIX = /(?:^|\s|\()(?:inc|llc|l\.l\.c|ltd|corp|corporation|co|company|gmbh|plc|group|holdings|technologies|solutions|labs|systems|services|partners|bank|university|health|consulting)(?:\.|\)|,|$)/i;

/** A pay tag on a line of its own: "$100/hr", "$70K/yr - $93K/yr". */
const SALARY_ONLY_LINE = /^\$\s?\d[\d.,]*\s*[kKmM]?(?:\s*(?:-|\u2013|\u2014|to)\s*\$?\s?\d[\d.,]*\s*[kKmM]?)?(?:\s*\/\s*(?:hr|hour|yr|year|mo|month))?$/;

/**
 * @param {unknown} value one line of an alert
 * @returns {boolean} true when the whole line is a place ("Remote", "United
 *   States", "Somerset, NJ") - a role that merely mentions "(Remote)" is not
 */
function isLocationLine(value) {
  const text = cleanValue(value);
  if (text === '' || text.includes('·')) return false;
  if (PLACE_LINE.test(text)) return true;
  const comma = text.lastIndexOf(',');
  if (comma < 0 || COMPANY_SUFFIX.test(text)) return false;
  const right = text.slice(comma + 1).trim().replace(/\.$/, '');
  return STATE_CODES.has(right.toUpperCase()) || PLACE_LINE.test(right);
}

/* Labelled values stay on their own line: a bare "Job title:" with its caption
   already cut out must not borrow the next line (or the link below it). */
const TITLE_LABEL = /\b(?:job title|position|role|title)[ \t]*[:\-][ \t]*([^\n|]{2,120})/i;
const COMPANY_LABEL = /\b(?:company|employer|organization)[ \t]*[:\-][ \t]*([^\n|·]{1,80})/i;
const LOCATION_LABEL = /\b(?:location|work location|based in|city)[ \t]*[:\-][ \t]*([^\n|]{2,80})/i;
const SALARY_LABEL = /\b(?:salary|pay range|salary range|compensation|pay|rate)[ \t]*[:\-][ \t]*(\$[^\n|;]{1,80})/i;

/** A money amount, optionally a range, optionally with a period suffix. */
const SALARY_AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?\s*[kKmM]?(?:\s*(?:-|–|—|to)\s*\$?\s?\d[\d,]*(?:\.\d+)?\s*[kKmM]?)?(?:\s*(?:\/\s*(?:hr|hour|yr|year|mo|month)|per\s+(?:hour|year|annum|month)|annually|hourly|yearly|monthly))?/;

/** Ways a posting states the years of experience it expects. */
const EXPERIENCE_PATTERNS = Object.freeze([
  /\b(\d{1,2})\s*\+\s*(?:-\s*\d{1,2}\s*\+?\s*)?years?\b/i,
  /\b(\d{1,2})\s*(?:-|–|—|to)\s*\d{1,2}\+?\s*years?\b/i,
  /\b(?:minimum(?: of)?|min\.?|at least)\s*(\d{1,2})\s*\+?\s*years?\b/i,
  /\b(\d{1,2})\s*\+?\s*years?(?:\s+of)?\s+(?:relevant\s+|professional\s+|hands-on\s+|related\s+)?experience\b/i,
]);

/** Words that make a posting a contract role. */
const CONTRACT_WORD = /\b(?:contract|contractor|contract-to-hire|w2|1099|c2c|corp[- ]to[- ]corp)\b/i;

/** Ways a posting states how long a contract runs. */
const CONTRACT_DURATION_PROBES = Object.freeze([
  { pattern: /\b(\d{1,2})\s*[- ]?\s*(?:months?|mos?)\s+(?:contract|contract-to-hire|engagement|assignment)\b/i, unit: 'months' },
  { pattern: /\b(?:contract|contract-to-hire|engagement|assignment)[^.\n]{0,24}?\b(\d{1,2})\s*[- ]?\s*(?:months?|mos?)\b/i, unit: 'months' },
  { pattern: /\b(\d{1,2})\s*[- ]?\s*years?\s+(?:contract|contract-to-hire|engagement|assignment)\b/i, unit: 'years' },
  { pattern: /\b(?:contract|contract-to-hire|engagement|assignment)[^.\n]{0,24}?\b(1|one)\s*[- ]?\s*year\b/i, unit: 'years' },
]);

/**
 * @param {string} text
 * @param {number} index position inside the text
 * @returns {{ start: number, end: number }} the bounds of the line holding the index
 */
function lineBoundsAt(text, index) {
  const start = index <= 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
  const nextBreak = text.indexOf('\n', index);
  return { start, end: nextBreak < 0 ? text.length : nextBreak };
}

/**
 * The lines around one link: up to three lines above it (where a digest prints
 * the title and the company line) and two below it, plus a window for the
 * regex lookups.
 * @param {string} text the cleaned alert text
 * @param {number} index where the URL starts
 * @param {number} length how long the URL is
 * @returns {{ previous: string[], following: string[], window: string, snippet: string,
 *   block: { title: string, company: string } | null, taggedCompany: string }}
 */
function contextOf(text, index, length) {
  const line = lineBoundsAt(text, index);

  const previous = [];
  let cursor = line.start;
  for (let step = 0; step < 3 && cursor > 0; step += 1) {
    const end = cursor - 1;
    const start = end === 0 ? 0 : text.lastIndexOf('\n', end - 1) + 1;
    previous.push(text.slice(start, end).trim());
    cursor = start;
  }

  const following = [];
  let afterEnd = line.end;
  for (let step = 0; step < 2 && afterEnd < text.length; step += 1) {
    const start = afterEnd + 1;
    const nextBreak = text.indexOf('\n', start);
    const end = nextBreak < 0 ? text.length : nextBreak;
    following.push(text.slice(start, end).trim());
    afterEnd = end;
  }

  const window = text.slice(Math.max(0, index - 500), Math.min(text.length, index + length + 300));
  return {
    previous,
    following,
    window,
    snippet: window.replace(/\s+/g, ' ').trim().slice(0, MAX_SNIPPET),
    block: viewJobBlockOf(text, index) ?? similarJobsIntroOf(text, index),
    taggedCompany: companyAboveTagLineOf(text, index),
  };
}

/**
 * Lines that are never a job title: chrome, social proof, image placeholders
 * and the wording that introduces a link.
 * @param {string} line one line of an alert
 * @returns {boolean}
 */
function isChromeLine(line) {
  return BOILERPLATE_LINE.test(line) || CHROME_LINE.test(line) || SOCIAL_PROOF_LINE.test(line)
    || IMAGE_ALT_LINE.test(line) || LINK_INTRO_LINE.test(line);
}

/**
 * @param {unknown} title a candidate title lifted out of an alert
 * @returns {boolean} true when it names a role rather than repeating an image
 *   placeholder or the template's chrome
 */
function titleIsReal(title) {
  const value = cleanValue(title);
  return value !== '' && !isChromeLine(value) && !IMAGE_PLACEHOLDER.test(value);
}

/**
 * @param {{ previous: string[], window: string }} context
 * @returns {string} the job title, or "" when the alert gives none
 */
function titleOf(context) {
  const labeled = TITLE_LABEL.exec(context.window);
  if (labeled !== null) return cleanValue(labeled[1]);
  for (const line of context.previous) {
    if (line === '' || /^<?https?:\/\//i.test(line)) continue;
    if (isChromeLine(line)) continue;
    if (META_LINE.test(line) && looksLikeLocation(META_LINE.exec(line)[2])) continue;
    if (line.length > 140 || line.endsWith(':')) continue;
    return cleanValue(line);
  }
  return '';
}

/**
 * LinkedIn's plain-text alerts print one listing per block - the title, an
 * optional "Remote"/pay tag, the company and the place - then a chrome line
 * ("5 company alumni") and finally `View job: <link>`. The lines right above
 * that link are chrome, so the block is read instead: walking up to the
 * separator or the link that starts the block, the first line left is the
 * title and the second the company. Any other wording returns null and the
 * general look-up applies.
 * @param {string} text the cleaned alert text
 * @param {number} index where the URL starts
 * @returns {{ title: string, company: string } | null}
 */
function viewJobBlockOf(text, index) {
  const line = lineBoundsAt(text, index);
  if (!/^view job\s*:/i.test(text.slice(line.start, line.end).trim())) return null;
  const picked = [];
  let cursor = line.start;
  for (let step = 0; step < 10 && cursor > 0 && picked.length < 6; step += 1) {
    const end = cursor - 1;
    const start = end === 0 ? 0 : text.lastIndexOf('\n', end - 1) + 1;
    const value = text.slice(start, end).trim();
    cursor = start;
    // A separator, a link on its own line or an earlier "View job:" line ends this block.
    if (/^-{5,}$/.test(value) || /^<?https?:\/\/\S+>?$/i.test(value)) break;
    if (/^(?:view|see all)\b.*\b(?:jobs?|postings)\b/i.test(value)) break;
    if (value === '' || isChromeLine(value) || isLocationLine(value) || SALARY_ONLY_LINE.test(value)) continue;
    if (isIntroLine(value)) break;
    picked.push(cleanValue(value));
  }
  picked.reverse();
  if (picked.length < 2) return null;
  return { title: picked[0], company: picked[1] };
}

/**
 * A digest that opens with `Jobs similar to <Title> at <Company> <link>` links
 * the role the reader searched from, and nothing else in the message names it.
 * @param {string} text the cleaned alert text
 * @param {number} index where the URL starts
 * @returns {{ title: string, company: string } | null}
 */
function similarJobsIntroOf(text, index) {
  const line = lineBoundsAt(text, index);
  const phrase = /^(?:new\s+)?jobs similar to\s+(.{2,120}?)\s+at\s+(.{1,80}?)\s*<?https?:\/\//i.exec(text.slice(line.start, line.end).trim());
  if (phrase === null) return null;
  const title = cleanValue(phrase[1]);
  const company = cleanValue(phrase[2]);
  return title === '' || company === '' ? null : { title, company };
}

/**
 * Some boards print a listing as the company, a "Industry · Company type" tag,
 * the match score, then the title and the link. When that "·" line says what
 * kind of company it is rather than where the job is, the line above it names
 * the company.
 * @param {string} text the cleaned alert text
 * @param {number} index where the URL starts
 * @returns {string} the company name, or "" when the block does not have that shape
 */
function companyAboveTagLineOf(text, index) {
  const line = lineBoundsAt(text, index);
  let cursor = line.start;
  let tagSeen = false;
  for (let step = 0; step < 12 && cursor > 0; step += 1) {
    const end = cursor - 1;
    const start = end === 0 ? 0 : text.lastIndexOf('\n', end - 1) + 1;
    const value = text.slice(start, end).trim();
    cursor = start;
    if (/^-{5,}$/.test(value) || /^<?https?:\/\/\S+>?$/i.test(value) || LINK_INTRO_LINE.test(value)) return '';
    const meta = META_LINE.exec(value);
    if (meta !== null) {
      if (tagSeen || looksLikeLocation(meta[2])) return '';
      tagSeen = true;
      continue;
    }
    if (!tagSeen || value === '') continue;
    if (isChromeLine(value) || isLocationLine(value) || SALARY_ONLY_LINE.test(value)) return '';
    return cleanValue(value);
  }
  return '';
}

/**
 * @param {{ previous: string[], following: string[] }} context
 * @returns {{ company: string, location: string }} what a "Company · Location" line says
 */
function metaLineOf(context) {
  for (const line of [...context.previous, ...context.following]) {
    const match = META_LINE.exec(line);
    if (match === null) continue;
    const company = cleanValue(match[1]);
    const location = cleanValue(match[2]);
    if (company === '' || location === '' || !looksLikeLocation(location)) continue;
    if (BOILERPLATE_LINE.test(company)) continue;
    return { company, location };
  }
  return { company: '', location: '' };
}

/**
 * @param {{ window: string }} context
 * @param {string} title
 * @param {{ company: string }} meta
 * @returns {string} the company name, or "" when the alert gives none
 */
function companyOf(context, title, meta) {
  const labeled = COMPANY_LABEL.exec(context.window);
  if (labeled !== null) return cleanValue(labeled[1]);
  if (meta.company !== '') return meta.company;
  const at = /\bat\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})/.exec(title);
  return at === null ? '' : cleanValue(at[1]);
}

/**
 * @param {{ window: string }} context
 * @param {{ location: string }} meta
 * @returns {string} the location text, or "" when the alert gives none
 */
function locationOf(context, meta) {
  const labeled = LOCATION_LABEL.exec(context.window);
  if (labeled !== null) return cleanValue(labeled[1]);
  if (meta.location !== '') return meta.location;
  const remote = /\b(remote|hybrid|on-?site)\b/i.exec(context.window);
  if (remote === null) return '';
  const word = remote[1].toLowerCase();
  return word === 'remote' ? 'Remote' : (word === 'hybrid' ? 'Hybrid' : 'On-site');
}

/**
 * @param {{ window: string }} context
 * @returns {string} the salary text exactly as the alert wrote it, or ""
 */
function salaryOf(context) {
  const labeled = SALARY_LABEL.exec(context.window);
  if (labeled !== null) return cleanValue(labeled[1]).replace(/[.,;]+$/, '');
  const amount = SALARY_AMOUNT.exec(context.window);
  if (amount === null) return '';
  return cleanValue(amount[0]).replace(/[.,;]+$/, '');
}

/**
 * @param {{ window: string }} context
 * @returns {number | null} the minimum years of experience the alert states
 */
function minYearsOf(context) {
  for (const pattern of EXPERIENCE_PATTERNS) {
    const match = pattern.exec(context.window);
    if (match === null) continue;
    const years = Number(match[1]);
    if (Number.isInteger(years) && years >= 0 && years <= MAX_YEARS_EXP) return years;
  }
  return null;
}

/**
 * @param {{ window: string }} context
 * @returns {{ isContract: boolean, contractDurationMonths: number | null }}
 */
function contractOf(context) {
  let months = null;
  for (const probe of CONTRACT_DURATION_PROBES) {
    const match = probe.pattern.exec(context.window);
    if (match === null) continue;
    const word = match[1].toLowerCase();
    const count = word === 'one' ? 1 : Number(match[1]);
    if (!Number.isInteger(count) || count < 1) continue;
    const total = probe.unit === 'years' ? count * 12 : count;
    if (total < 1 || total > MAX_CONTRACT_MONTHS) continue;
    months = total;
    break;
  }
  const isContract = CONTRACT_WORD.test(context.window) || months !== null;
  return { isContract, contractDurationMonths: isContract ? months : null };
}

/** Ways an alert says OPT/CPT is not accepted. */
const OPT_CPT_NEGATIVE = /\b(?:no|not|never|cannot|can't|unable to|does not|doesn't|won't|will not|do not|don't)\b[^.\n]{0,30}\b(?:opt|cpt)\b|\b(?:opt|cpt)(?:\s*\/\s*(?:opt|cpt))?\s*[:\-]\s*(?:no|not accepted|unavailable|not available)\b/i;

/** Ways an alert says OPT/CPT is accepted. */
const OPT_CPT_POSITIVE = /\b(?:opt|cpt)(?:\s*\/\s*(?:opt|cpt))?\s*[:\-]?\s*(?:yes|accepted|accepting|friendly|welcome[sd]?|available|eligible|supported|ok)\b|\b(?:accepts?|accepting|friendly|welcomes?|supports?|eligible|open to|consider(?:s|ing)?)\b[^.\n]{0,30}\b(?:opt|cpt)\b/i;

/**
 * @param {string} window the text around one job link
 * @returns {'yes' | 'no' | 'unknown'} what the alert says about OPT/CPT
 */
function optCptOf(window) {
  if (OPT_CPT_NEGATIVE.test(window)) return 'no';
  if (OPT_CPT_POSITIVE.test(window)) return 'yes';
  return 'unknown';
}

/** Exact phrases that say the employer will not sponsor. */
const SPONSOR_NEGATIVE_PHRASES = Object.freeze([
  'we do not sponsor', "we don't sponsor", 'we do not offer sponsorship', 'do not offer sponsorship',
  'does not offer sponsorship', 'not offering sponsorship', 'no sponsorship', 'no visa sponsorship',
  'no h-1b sponsorship', 'no sponsorship available', 'no sponsorship provided', 'not able to sponsor',
  'cannot sponsor', "can't sponsor", 'unable to sponsor', 'will not sponsor', "won't sponsor",
  'do not sponsor', 'does not sponsor', 'without sponsorship',
]);

/** Exact phrases that say the employer does sponsor. */
const SPONSOR_POSITIVE_PHRASES = Object.freeze([
  'sponsorship available', 'visa sponsorship available', 'h-1b sponsorship', 'h1b sponsorship',
  'sponsorship provided', 'provides sponsorship', 'sponsorship offered', 'offers sponsorship',
  'we sponsor', 'will sponsor', 'sponsors visas',
]);

/**
 * @param {string} original the text as written
 * @param {string} lower the same text lowercased
 * @param {readonly string[]} phrases lowercase phrases to look for
 * @returns {string} the earliest matching phrase as it was written, or ""
 */
function firstPhrase(original, lower, phrases) {
  let best = null;
  for (const phrase of phrases) {
    const index = lower.indexOf(phrase);
    if (index < 0) continue;
    if (best === null || index < best.index || (index === best.index && phrase.length > best.phrase.length)) {
      best = { index, phrase };
    }
  }
  if (best === null) return '';
  return original.slice(best.index, best.index + best.phrase.length).replace(/\s+/g, ' ').trim().slice(0, MAX_EVIDENCE);
}

/**
 * Read the sponsorship position out of the text around one job link. A
 * negative statement always wins over a positive one, and the exact phrase
 * that decided it is kept as the evidence for the Sponsors column.
 * @param {string} window the text around one job link
 * @returns {{ sponsorshipStatus: 'confirmed' | 'likely' | 'unknown' | 'unlikely', sponsorEvidence: string }}
 */
function sponsorshipOf(window) {
  const lower = window.toLowerCase();
  const negative = firstPhrase(window, lower, SPONSOR_NEGATIVE_PHRASES);
  if (negative !== '') return { sponsorshipStatus: 'unlikely', sponsorEvidence: negative };
  const positive = firstPhrase(window, lower, SPONSOR_POSITIVE_PHRASES);
  if (positive !== '') return { sponsorshipStatus: 'likely', sponsorEvidence: positive };
  return { sponsorshipStatus: 'unknown', sponsorEvidence: '' };
}

/** Month names an alert may use, spelled out or abbreviated, lowercased. */
const MONTH_NUMBERS = Object.freeze({
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
});

const ISO_DATE_AT = /^(\d{4})-(\d{1,2})-(\d{1,2})\b/;
const SLASH_DATE_AT = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/;
const MONTH_FIRST_AT = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/;
const DAY_FIRST_AT = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?(?:,?\s+(\d{4}))?\b/;

/** "2 days ago", "3 weeks ago", "5 hours ago": a relative age. */
const RELATIVE_AGO_AT = /^(\d{1,3})\s*\+?\s*(minutes?|hours?|days?|weeks?|months?)\s+ago\b/i;

/** "today", "just now", "yesterday": a day named without a number. */
const RELATIVE_DAY_AT = /^(today|just\s+now|yesterday)\b/i;

/** "in 5 days", "in 2 weeks": a relative deadline. */
const RELATIVE_IN_AT = /^in\s+(\d{1,3})\s*(days?|weeks?)\b/i;

/** A bare "2 days ago" with no label in front of it. */
const BARE_AGO = /\b(\d{1,3})\s*(days?|weeks?)\s+ago\b/i;

/** Wording that introduces the date a job was posted. */
const POSTED_LABEL = /\b(?:date\s+posted|posted|published|listed)\b\s*(?:on|:|-)?\s*/gi;

/** Wording that introduces the date applications close. */
const DEADLINE_LABEL = /\b(?:application\s+deadline|deadline|apply\s+by|apply\s+before|last\s+day\s+to\s+apply|applications?\s+close[sd]?|applications?\s+closing|closes?\s+on|closing\s+date)\b\s*(?:is|on|by|:|-)?\s*/gi;

/**
 * @param {number} year
 * @param {number} month 1-12
 * @param {number} day 1-31
 * @returns {string | null} `YYYY-MM-DD` when it is a real calendar date
 */
function dateOnlyOf(year, month, day) {
  const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidDateOnly(value) ? value : null;
}

/**
 * Decide the year of a date written without one: `past` picks the most recent
 * such day on or before the reference day, `future` the next one after it.
 * @param {number} month
 * @param {number} day
 * @param {string | undefined} yearText the year as written, when there is one
 * @param {string} reference `YYYY-MM-DD`
 * @param {'past' | 'future'} bias
 * @returns {string | null}
 */
function resolveYear(month, day, yearText, reference, bias) {
  if (yearText !== undefined) return dateOnlyOf(Number(yearText), month, day);
  const referenceYear = Number(reference.slice(0, 4));
  const sameYear = dateOnlyOf(referenceYear, month, day);
  if (sameYear === null) return null;
  if (bias === 'past' && sameYear > reference) return dateOnlyOf(referenceYear - 1, month, day);
  if (bias === 'future' && daysUntil(sameYear, reference) < -60) return dateOnlyOf(referenceYear + 1, month, day);
  return sameYear;
}

/**
 * Read an absolute date from the start of a piece of text.
 * @param {string} text
 * @param {string} reference `YYYY-MM-DD` reference day
 * @param {'past' | 'future'} bias which way a year-less date leans
 * @returns {string | null} the date, or null when the text does not start with one
 */
function dateAt(text, reference, bias) {
  const iso = ISO_DATE_AT.exec(text);
  if (iso !== null) {
    const value = dateOnlyOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (value !== null) return value;
  }
  const slash = SLASH_DATE_AT.exec(text);
  if (slash !== null) {
    const year = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
    const value = dateOnlyOf(year, Number(slash[1]), Number(slash[2]));
    if (value !== null) return value;
  }
  const monthFirst = MONTH_FIRST_AT.exec(text);
  if (monthFirst !== null) {
    const month = MONTH_NUMBERS[monthFirst[1].toLowerCase()];
    if (month !== undefined) {
      const value = resolveYear(month, Number(monthFirst[2]), monthFirst[3], reference, bias);
      if (value !== null) return value;
    }
  }
  const dayFirst = DAY_FIRST_AT.exec(text);
  if (dayFirst !== null) {
    const month = MONTH_NUMBERS[dayFirst[2].toLowerCase()];
    if (month !== undefined) {
      const value = resolveYear(month, Number(dayFirst[1]), dayFirst[3], reference, bias);
      if (value !== null) return value;
    }
  }
  return null;
}

/**
 * @param {string} unit minutes | hours | days | weeks | months, as written
 * @param {number} count
 * @returns {number} that age in whole days
 */
function ageInDays(unit, count) {
  const lower = unit.toLowerCase();
  if (lower.startsWith('minute') || lower.startsWith('hour')) return 0;
  if (lower.startsWith('day')) return count;
  if (lower.startsWith('week')) return count * 7;
  return count * 30;
}

/**
 * Read a date from relative wording at the start of the text.
 * @param {string} text
 * @param {string} reference `YYYY-MM-DD`
 * @param {'past' | 'future'} bias which way the wording points
 * @returns {string | null}
 */
function relativeDateAt(text, reference, bias) {
  const ago = RELATIVE_AGO_AT.exec(text);
  if (ago !== null && bias === 'past') return addDays(reference, -ageInDays(ago[2], Number(ago[1])));
  const day = RELATIVE_DAY_AT.exec(text);
  if (day !== null) {
    const isYesterday = day[1].toLowerCase() === 'yesterday';
    return isYesterday && bias === 'past' ? addDays(reference, -1) : reference;
  }
  const ahead = RELATIVE_IN_AT.exec(text);
  if (ahead !== null && bias === 'future') {
    const count = Number(ahead[1]);
    return addDays(reference, ahead[2].toLowerCase().startsWith('week') ? count * 7 : count);
  }
  return null;
}

/**
 * @param {string} window the text around one job link
 * @param {RegExp} label a global pattern whose match ends where the date begins
 * @param {string} reference `YYYY-MM-DD`
 * @param {'past' | 'future'} bias
 * @returns {string | null} the first date the label introduces, or null
 */
function labelledDate(window, label, reference, bias) {
  label.lastIndex = 0;
  for (let match = label.exec(window); match !== null; match = label.exec(window)) {
    const rest = window.slice(match.index + match[0].length);
    const value = relativeDateAt(rest, reference, bias) ?? dateAt(rest, reference, bias);
    if (value !== null) return value;
    if (label.lastIndex === match.index) label.lastIndex += 1;
  }
  return null;
}

/**
 * The two dates an alert may state: when the job was posted and when
 * applications close. Both are `YYYY-MM-DD` or null; nothing is guessed from a
 * number that is not attached to a date or a "posted" / "deadline" phrase.
 * @param {string} window the text around one job link
 * @param {string} reference `YYYY-MM-DD` the day relative wording resolves against
 * @returns {{ postedOn: string | null, applicationDeadline: string | null }}
 */
function datesOf(window, reference) {
  let postedOn = labelledDate(window, POSTED_LABEL, reference, 'past');
  if (postedOn === null) {
    const bare = BARE_AGO.exec(window);
    if (bare !== null) postedOn = addDays(reference, -ageInDays(bare[2], Number(bare[1])));
  }
  const applicationDeadline = labelledDate(window, DEADLINE_LABEL, reference, 'future');
  return { postedOn, applicationDeadline };
}

/**
 * The day relative wording is resolved against: the email's Date header when
 * the alert came with one, then an explicit `today`, then the machine's date.
 * @param {{ date?: string, today?: string }} settings
 * @returns {string} `YYYY-MM-DD`
 */
function referenceDateOf(settings) {
  const fromEmail = isoDateOnly(settings.date);
  if (fromEmail !== null) return fromEmail;
  if (isValidDateOnly(settings.today)) return settings.today;
  return todayLocalDate();
}

/**
 * Build one candidate job from its link and the text around it.
 * @param {string} url the normalized link
 * @param {ReturnType<typeof contextOf>} context
 * @param {string} messageBoard the board the email came from, or ""
 * @param {string} reference `YYYY-MM-DD` the day relative dates resolve against
 * @returns {Record<string, any>}
 */
function itemOf(url, context, messageBoard, reference) {
  const boardKey = messageBoard !== '' ? messageBoard : boardOfHostname(new URL(url).hostname);
  const title = context.block === null ? titleOf(context) : context.block.title;
  const meta = metaLineOf(context);
  const contract = contractOf(context);
  const sponsorship = sponsorshipOf(context.window);
  const dates = datesOf(context.window, reference);
  const company = context.block === null
    ? (companyOf(context, title, meta) || context.taggedCompany)
    : context.block.company;
  return {
    url,
    title: title.slice(0, MAX_TITLE),
    company: company.slice(0, MAX_COMPANY),
    location: locationOf(context, meta).slice(0, MAX_LOCATION),
    salaryText: salaryOf(context).slice(0, MAX_SALARY),
    minYearsExp: minYearsOf(context),
    isContract: contract.isContract,
    contractDurationMonths: contract.contractDurationMonths,
    optCptStatus: optCptOf(context.window),
    sponsorshipStatus: sponsorship.sponsorshipStatus,
    sponsorEvidence: sponsorship.sponsorEvidence,
    postedOn: dates.postedOn,
    applicationDeadline: dates.applicationDeadline,
    sourceBoard: boardLabelOf(boardKey),
    snippet: context.snippet,
  };
}

/**
 * Parse one alert email into job candidates: every job-looking link becomes an
 * item, tracking parameters are dropped before de-duplication, and the fields
 * the alert states are filled in. Nothing is guessed beyond the text.
 *
 * A link is only a job when the text around it names one: `[image: …]` captions
 * are cut out before any title is read, and a row whose title is blank, is an
 * image stand-in or is template wording is dropped instead of being stored.
 * @param {unknown} input the plain text (or HTML body) of a job-alert email
 * @param {{
 *   from?: string, subject?: string, date?: string, today?: string, maxItems?: number,
 * }} [options] the email metadata, so the board can be detected when the body does
 *   not link to it, and `date` (the email's Date header) or `today` (a `YYYY-MM-DD`
 *   day) so "2 days ago" and "posted today" resolve to a real date
 * @returns {{ board: string, items: Record<string, any>[] }} `board` is the preset
 *   key the message came from ("" when unknown)
 */
export function parseAlertText(input, options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {};
  const messageBoard = detectAlertBoard({ from: settings.from, subject: settings.subject });
  if (typeof input !== 'string' || input.trim() === '') return { board: messageBoard, items: [] };

  const looksLikeHtml = /<\/?(?:html|body|table|div|p|a|br|span|tr|td)\b/i.test(input);
  const decoded = looksLikeHtml ? htmlToText(input) : decodeHtmlEntities(input.replace(/\r\n?/g, '\n'));
  const text = withoutImagePlaceholders(decoded);
  if (text === '') return { board: messageBoard, items: [] };
  if (isSecurityNotice(settings.subject, text)) return { board: messageBoard, items: [] };
  const limit = Number.isInteger(settings.maxItems) && settings.maxItems > 0 ? settings.maxItems : MAX_ITEMS;
  const reference = referenceDateOf(settings);

  const seen = new Map();
  const items = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    const raw = trimUrl(match[0]);
    const url = stripTrackingParams(raw);
    if (url === null || !isJobLink(url)) continue;
    const item = itemOf(url, contextOf(text, index, match[0].length), messageBoard, reference);
    // A row with no title, an image stand-in or template wording is a broken
    // row, never a job: drop the link entirely rather than store a nameless one.
    if (isPlaceholderTitle(item.title) || !titleIsReal(item.title)) continue;
    const at = seen.get(url);
    if (at === undefined) {
      if (items.length >= limit) continue;
      seen.set(url, items.length);
      items.push(item);
      continue;
    }
    // Templates repeat the link on an icon, the title, the button and the
    // footer; the occurrence that carries a real title replaces the earlier one.
    if (titleIsReal(item.title) && !titleIsReal(items[at].title)) items[at] = item;
  }
  return { board: messageBoard, items };
}

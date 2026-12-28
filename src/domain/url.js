/**
 * URL helpers. `normalizeJobUrl` produces the value stored in `jobs.url` and used
 * for de-duplication; `deriveCompany` is a display guess derived from the host.
 */

/**
 * Normalize a raw bookmark or user-supplied URL.
 * Only http/https survive; the fragment is dropped, query and path are kept.
 * @param {unknown} raw
 * @returns {string | null} normalized URL or null when the value is unusable
 */
export function normalizeJobUrl(raw) {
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
  parsed.hash = '';
  return parsed.toString();
}

/**
 * Guess a company name from a URL host: the hostname with one leading `www.`
 * removed. Never re-derived once stored.
 * @param {unknown} url
 * @returns {string} company guess, or "" when the value is not a URL
 */
export function deriveCompany(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed === '') return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  const host = parsed.hostname;
  if (host === '') return '';
  return host.startsWith('www.') ? host.slice(4) : host;
}

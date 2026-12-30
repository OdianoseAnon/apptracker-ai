/**
 * The Markdown a bookmark was turned into, kept in memory for one server run.
 *
 * Fetching and normalising a posting is the slow half of the pipeline: a PDF
 * has to be downloaded and inflated, an HTML page has to be stripped and
 * converted. Once that text exists it is worth keeping, so a second pass over
 * the same bookmark (a re-parse, a diagnostics run) reads the Markdown instead
 * of the network. The cache lives in this process only - nothing is written to
 * disk, no database is involved - and it is inspectable through
 * `GET /api/imports/markdown-cache`, which is what makes a blank field easy to
 * explain: the text the parser saw is right there.
 */

/** Most bookmarks one process keeps; the oldest entry is dropped first. */
export const MAX_CACHED_MARKDOWN = 120;

/** Longest Markdown text kept for one bookmark. */
export const MAX_CACHED_CHARS = 400_000;

/** @type {Map<string, { url: string, source: string, markdown: string, chars: number, fetchedAt: string, parseStatus: string }>} */
const entries = new Map();

/**
 * @param {unknown} url
 * @returns {string} the key an entry is stored under
 */
function keyOf(url) {
  return typeof url === 'string' ? url.trim() : '';
}

/**
 * Keep the Markdown one bookmark was turned into. A second call for the same
 * link replaces the entry, so a re-fetch is what the cache then serves.
 * @param {string} url the posting link
 * @param {{ markdown: string, source?: string, fetchedAt?: string, parseStatus?: string }} entry
 * @returns {boolean} true when the entry was kept
 */
export function rememberMarkdown(url, entry) {
  const key = keyOf(url);
  const markdown = entry !== null && typeof entry === 'object' && typeof entry.markdown === 'string'
    ? entry.markdown
    : '';
  if (key === '' || markdown === '') return false;
  const kept = markdown.length > MAX_CACHED_CHARS ? markdown.slice(0, MAX_CACHED_CHARS) : markdown;
  if (entries.has(key)) entries.delete(key);
  entries.set(key, {
    url: key,
    source: typeof entry.source === 'string' ? entry.source : '',
    markdown: kept,
    chars: kept.length,
    fetchedAt: typeof entry.fetchedAt === 'string' ? entry.fetchedAt : '',
    parseStatus: typeof entry.parseStatus === 'string' ? entry.parseStatus : '',
  });
  while (entries.size > MAX_CACHED_MARKDOWN) {
    const oldest = entries.keys().next();
    if (oldest.done === true) break;
    entries.delete(oldest.value);
  }
  return true;
}

/**
 * @param {unknown} url the posting link
 * @returns {{ url: string, source: string, markdown: string, chars: number, fetchedAt: string, parseStatus: string } | null}
 *   the cached entry, or null when that link was never read in this run
 */
export function cachedMarkdownOf(url) {
  return entries.get(keyOf(url)) ?? null;
}

/**
 * The cache as plain JSON for the inspection route: one summary per bookmark
 * and the first part of its Markdown, never the whole page.
 * @param {{ preview?: number }} [options]
 * @returns {{ entries: { url: string, source: string, chars: number, fetchedAt: string, parseStatus: string, preview: string }[], size: number }}
 */
export function markdownCacheSnapshot(options = {}) {
  const wanted = options !== null && typeof options === 'object' ? options.preview : 0;
  const preview = Number.isInteger(wanted) && wanted > 0 ? wanted : 200;
  return {
    size: entries.size,
    entries: [...entries.values()].map((entry) => ({
      url: entry.url,
      source: entry.source,
      chars: entry.chars,
      fetchedAt: entry.fetchedAt,
      parseStatus: entry.parseStatus,
      preview: entry.markdown.replace(/\s+/g, ' ').slice(0, preview),
    })),
  };
}

/** Drop every cached entry. The route never calls this; tests do. */
export function clearMarkdownCache() {
  entries.clear();
}

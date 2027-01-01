/**
 * The import endpoints. All of them answer plain JSON and leave the merging to
 * the browser, which owns `localStorage`:
 *
 * - GET /api/imports/brave  reads the Brave bookmarks file.
 * - GET /api/imports/gmail  reads the job-alert emails from Gmail, and only
 *   when GMAIL_USER and GMAIL_APP_PASSWORD are configured; without them it
 *   answers 501 GMAIL_NOT_CONFIGURED so the rest of the app is unaffected. A
 *   rejected login answers 422 GMAIL_AUTH_FAILED with `authRequired: true`, so
 *   the browser can degrade to the other alert paths without a red error.
 * - GET /api/imports/alerts-file  reads the `apptracker-alerts.json` feed that
 *   the optional Google Apps Script bridge produces, from JOBTRACKER_ALERTS_URL
 *   (the web app's `/exec` address, one plain GET) or from JOBTRACKER_ALERTS_FILE
 *   (a local synced copy; the URL wins when both are set). With neither set it
 *   answers 501. Both sources are read-only.
 * - POST /api/imports/job-pages  reads the posting pages of the rows the last
 *   alert merge inserted - and, when the user asks for a re-parse, of any rows
 *   already tracked - and answers one result per link: the board its host
 *   belongs to, the short salary range with its bounds, the sponsorship
 *   sentence(s), the PI-facing academic fields and the parse report (status,
 *   confidence, retrieved chunk preview). A link this server run has already
 *   normalised is read out of the in-memory Markdown cache instead of the
 *   network, so a re-parse costs no round trip. Nothing is stored here - the
 *   browser fills in the empty fields of its own rows, and a page that cannot
 *   be read simply contributes nothing.
 * - GET /api/imports/markdown-cache  answers what the Markdown cache holds for
 *   this server run: one summary per posting with the first part of its text,
 *   so a blank field can be checked against the text the parser actually saw.
 *   Nothing secret is in it, nothing is written anywhere, and `?preview=<n>`
 *   sets how much of each text is shown (200 characters by default).
 *
 * No run history, no database, nothing written anywhere.
 */

import { createRetrievalAdapter } from '../../domain/academicExtract.js';
import { AppError, ImportError } from '../../domain/errors.js';
import {
  ALERTS_FEED_FILE_NAME,
  isAlertsFeedConfigured,
  isAlertsFeedUrlConfigured,
  readAlertFeedSnapshot,
  readAlertFeedUrlSnapshot,
} from '../../import/alertFeedFile.js';
import { readBraveSnapshot } from '../../import/braveSnapshot.js';
import { isGmailConfigured, readGmailAlerts } from '../../import/gmailImap.js';
import { MAX_BATCH_URLS, ingestJobPages } from '../../import/jobPageIngest.js';
import { markdownCacheSnapshot } from '../../import/markdownCache.js';
import { sendJson } from '../router.js';

/** The message the browser shows when the optional Gmail reader is not set up. */
const GMAIL_NOT_CONFIGURED_MESSAGE = 'Gmail import is not configured. Add GMAIL_USER and GMAIL_APP_PASSWORD to a .env file in the project folder and restart the server.';

/** The message the browser shows when neither feed source is configured. */
const ALERTS_FILE_NOT_CONFIGURED_MESSAGE = `No alerts feed is configured. Set JOBTRACKER_ALERTS_URL to the Apps Script web app /exec address, or JOBTRACKER_ALERTS_FILE to a local ${ALERTS_FEED_FILE_NAME}, in .env and restart the server - or import alerts by hand.`;

/** Biggest posting-page request body read; a batch of links is a few kilobytes. */
const MAX_JOB_PAGE_BODY_BYTES = 16 * 1024;

/** Longest text preview the cache route answers, for one entry. */
const MAX_PREVIEW_CHARS = 4000;

/**
 * Read a request body into text. A body over `maxBytes`, or one that breaks
 * off, comes back as null so the route can answer a validation error.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @returns {Promise<string | null>}
 */
function readRequestBody(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => finish(null));
  });
}

/**
 * @param {import('../router.js').Router} router
 * @param {{ config: {
 *   bookmarksPath: string | null, folderPath: string,
 *   alertsFeedPath?: string | null, alertsFeedUrl?: string | null, alertsFeedToken?: string | null,
 *   extract?: { apiUrl: string | null, apiKey: string },
 *   gmail?: { user: string, appPassword: string, query?: string },
 * } }} deps
 * @returns {void}
 */
export function registerImportRoutes(router, { config }) {
  // The pass-3 retrieval adapter: TF-IDF over the Markdown by default, the
  // configured endpoint when JOBTRACKER_EXTRACT_API_URL is set.
  const adapter = createRetrievalAdapter({
    apiUrl: config.extract?.apiUrl ?? '',
    apiKey: config.extract?.apiKey ?? '',
  });

  router.add('GET', '/api/imports/markdown-cache', (ctx) => {
    const raw = ctx.url.searchParams.get('preview');
    const asked = raw === null ? 0 : Number.parseInt(raw, 10);
    const preview = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_PREVIEW_CHARS) : 0;
    sendJson(ctx.res, 200, { snapshot: markdownCacheSnapshot({ preview }) });
  });

  router.add('GET', '/api/imports/brave', (ctx) => {
    try {
      const snapshot = readBraveSnapshot({
        bookmarksPath: config.bookmarksPath,
        folderPath: config.folderPath,
      });
      sendJson(ctx.res, 200, { snapshot });
    } catch (err) {
      if (err instanceof ImportError) {
        sendJson(ctx.res, 422, { error: { code: 'IMPORT_FAILED', message: err.message } });
        return;
      }
      throw err;
    }
  });

  router.add('GET', '/api/imports/gmail', async (ctx) => {
    const gmail = config.gmail ?? null;
    if (!isGmailConfigured(gmail)) {
      sendJson(ctx.res, 501, {
        error: { code: 'GMAIL_NOT_CONFIGURED', message: GMAIL_NOT_CONFIGURED_MESSAGE },
      });
      return;
    }
    try {
      const snapshot = await readGmailAlerts({ gmail });
      sendJson(ctx.res, 200, { snapshot });
    } catch (err) {
      if (err instanceof ImportError) {
        if (err.code === 'GMAIL_AUTH_FAILED') {
          sendJson(ctx.res, 422, {
            error: { code: 'GMAIL_AUTH_FAILED', message: err.message, authRequired: true },
          });
          return;
        }
        sendJson(ctx.res, 422, { error: { code: 'IMPORT_FAILED', message: err.message } });
        return;
      }
      throw err;
    }
  });

  router.add('GET', '/api/imports/alerts-file', async (ctx) => {
    const feedPath = config.alertsFeedPath ?? null;
    const feedUrl = config.alertsFeedUrl ?? null;
    const useUrl = isAlertsFeedUrlConfigured(feedUrl);
    if (!useUrl && !isAlertsFeedConfigured(feedPath)) {
      sendJson(ctx.res, 501, {
        error: { code: 'ALERTS_FILE_NOT_CONFIGURED', message: ALERTS_FILE_NOT_CONFIGURED_MESSAGE },
      });
      return;
    }
    try {
      // The web app URL wins when both are configured: it is the bridge's latest export.
      const snapshot = useUrl
        ? await readAlertFeedUrlSnapshot({ feedUrl, token: config.alertsFeedToken ?? null })
        : readAlertFeedSnapshot({ feedPath });
      sendJson(ctx.res, 200, { snapshot });
    } catch (err) {
      if (err instanceof ImportError) {
        sendJson(ctx.res, 422, { error: { code: 'IMPORT_FAILED', message: err.message } });
        return;
      }
      throw err;
    }
  });

  router.add('POST', '/api/imports/job-pages', async (ctx) => {
    const raw = await readRequestBody(ctx.req, MAX_JOB_PAGE_BODY_BYTES);
    let body = null;
    try {
      body = raw === null ? null : JSON.parse(raw);
    } catch {
      body = null;
    }
    const urls = body !== null && typeof body === 'object' && Array.isArray(body.urls) ? body.urls : null;
    if (urls === null) {
      throw new AppError(
        'VALIDATION_ERROR',
        'POST /api/imports/job-pages expects a JSON body of the shape { "urls": ["https://example.com/job/1"] }.',
        { status: 400, field: 'urls' },
      );
    }
    if (urls.length > MAX_BATCH_URLS) {
      throw new AppError(
        'VALIDATION_ERROR',
        `At most ${MAX_BATCH_URLS} posting links are read in one request.`,
        { status: 400, field: 'urls' },
      );
    }
    const results = await ingestJobPages(urls, { adapter, preferCache: true });
    sendJson(ctx.res, 200, { results });
  });
}


/**
 * Builds the unlistened HTTP server. The server is stateless: it serves the
 * files in public/ plus the pure rule modules from src/domain/ that the browser
 * imports, and answers two read-only JSON endpoints. No database, no writes,
 * nothing stored on disk.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './domain/errors.js';
import { Router, sendError, sendText } from './http/router.js';
import { registerHealthRoutes } from './http/routes/health.js';
import { registerImportRoutes } from './http/routes/imports.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const DOMAIN_DIR = path.join(REPO_ROOT, 'src', 'domain');

const HTML_TYPE = 'text/html; charset=utf-8';
const JS_TYPE = 'text/javascript; charset=utf-8';
const CSS_TYPE = 'text/css; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';
const SVG_TYPE = 'image/svg+xml';

/**
 * The complete list of files this server will ever send. A request path is
 * never joined onto the filesystem: it either matches a key here or gets a 404.
 */
const STATIC_FILES = new Map([
  ['/', { file: path.join(PUBLIC_DIR, 'index.html'), type: HTML_TYPE }],
  ['/favicon.svg', { file: path.join(PUBLIC_DIR, 'favicon.svg'), type: SVG_TYPE }],
  ['/app.js', { file: path.join(PUBLIC_DIR, 'app.js'), type: JS_TYPE }],
  ['/storage.js', { file: path.join(PUBLIC_DIR, 'storage.js'), type: JS_TYPE }],
  ['/styles.css', { file: path.join(PUBLIC_DIR, 'styles.css'), type: CSS_TYPE }],
  ['/seed.json', { file: path.join(PUBLIC_DIR, 'seed.json'), type: JSON_TYPE }],
  ['/src/domain/boards.js', { file: path.join(DOMAIN_DIR, 'boards.js'), type: JS_TYPE }],
  ['/src/domain/boardLabels.js', { file: path.join(DOMAIN_DIR, 'boardLabels.js'), type: JS_TYPE }],
  ['/src/domain/url.js', { file: path.join(DOMAIN_DIR, 'url.js'), type: JS_TYPE }],
  ['/src/domain/dates.js', { file: path.join(DOMAIN_DIR, 'dates.js'), type: JS_TYPE }],
  ['/src/domain/stages.js', { file: path.join(DOMAIN_DIR, 'stages.js'), type: JS_TYPE }],
  ['/src/domain/salary.js', { file: path.join(DOMAIN_DIR, 'salary.js'), type: JS_TYPE }],
  ['/src/domain/columnFilters.js', { file: path.join(DOMAIN_DIR, 'columnFilters.js'), type: JS_TYPE }],
  ['/src/domain/usLocations.js', { file: path.join(DOMAIN_DIR, 'usLocations.js'), type: JS_TYPE }],
  ['/src/domain/emailMessage.js', { file: path.join(DOMAIN_DIR, 'emailMessage.js'), type: JS_TYPE }],
  ['/src/domain/alertParser.js', { file: path.join(DOMAIN_DIR, 'alertParser.js'), type: JS_TYPE }],
  ['/src/domain/academicFields.js', { file: path.join(DOMAIN_DIR, 'academicFields.js'), type: JS_TYPE }],
  ['/src/domain/pdfReport.js', { file: path.join(DOMAIN_DIR, 'pdfReport.js'), type: JS_TYPE }],
]);

/**
 * @param {import('node:http').ServerResponse} res
 * @param {string} pathname
 * @returns {void}
 */
function serveStatic(res, pathname) {
  const entry = STATIC_FILES.get(pathname);
  if (entry === undefined) {
    sendText(res, 404, 'Not found');
    return;
  }
  let body;
  try {
    body = fs.readFileSync(entry.file);
  } catch {
    sendText(res, 404, 'Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': entry.type,
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {Router} router
 * @returns {Promise<void>}
 */
async function handleRequest(req, res, router) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;
  const isApi = pathname === '/api' || pathname.startsWith('/api/');

  if (isApi) {
    res.setHeader('Cache-Control', 'no-store');
    const route = router.match(req.method, pathname);
    if (route === null) {
      sendError(res, new AppError('NOT_FOUND', `no route matches ${req.method} ${pathname}`, { status: 404 }));
      return;
    }
    await route.handler({ req, res, url, params: route.params });
    return;
  }

  if (req.method !== 'GET') {
    sendText(res, 404, 'Not found');
    return;
  }
  serveStatic(res, pathname);
}

/**
 * @param {{ config: { host: string, port: number, bookmarksPath: string | null, folderPath: string } }} deps
 * @returns {import('node:http').Server} an unlistened server
 */
export function createServer({ config }) {
  const router = new Router();
  registerHealthRoutes(router);
  registerImportRoutes(router, { config });

  return http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    handleRequest(req, res, router).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendError(res, err);
    });
  });
}

/**
 * GET /api/health - the one endpoint that describes the process itself.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendJson } from '../router.js';

const PACKAGE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'package.json');
const APP_VERSION = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8')).version;

/**
 * @param {import('../router.js').Router} router
 * @returns {void}
 */
export function registerHealthRoutes(router) {
  router.add('GET', '/api/health', (ctx) => {
    sendJson(ctx.res, 200, { status: 'ok', version: APP_VERSION });
  });
}

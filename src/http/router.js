/**
 * A route table plus the small response helpers every route shares.
 * Handlers are `(ctx) => void | Promise<void>` with ctx = { req, res, url, params }.
 */

import { AppError } from '../domain/errors.js';

const JSON_TYPE = 'application/json; charset=utf-8';

export class Router {
  constructor() {
    /** @type {{ method: string, segments: string[], handler: Function }[]} */
    this.routes = [];
  }

  /**
   * @param {string} method HTTP method
   * @param {string} pattern e.g. "/api/items/:id"
   * @param {Function} handler
   * @returns {Router} this router, for chaining
   */
  add(method, pattern, handler) {
    this.routes.push({
      method,
      segments: pattern.split('/').filter((segment) => segment !== ''),
      handler,
    });
    return this;
  }

  /**
   * @param {string} method
   * @param {string} pathname
   * @returns {{ handler: Function, params: Record<string, string> } | null}
   */
  match(method, pathname) {
    const parts = pathname.split('/').filter((segment) => segment !== '');
    for (const route of this.routes) {
      if (route.method !== method) continue;
      if (route.segments.length !== parts.length) continue;
      const params = {};
      let matched = true;
      for (let index = 0; index < parts.length; index += 1) {
        const expected = route.segments[index];
        if (expected.startsWith(':')) {
          let value;
          try {
            value = decodeURIComponent(parts[index]);
          } catch {
            matched = false;
            break;
          }
          params[expected.slice(1)] = value;
        } else if (expected !== parts[index]) {
          matched = false;
          break;
        }
      }
      if (matched) return { handler: route.handler, params };
    }
    return null;
  }
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} payload
 * @returns {void}
 */
export function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, { 'Content-Type': JSON_TYPE, 'Content-Length': body.length });
  res.end(body);
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string} text
 * @returns {void}
 */
export function sendText(res, status, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

/**
 * Write the JSON error envelope. `AppError` keeps its status, code and optional
 * field; anything else becomes an opaque 500.
 * @param {import('node:http').ServerResponse} res
 * @param {unknown} err
 * @returns {void}
 */
export function sendError(res, err) {
  if (err instanceof AppError) {
    const error = { code: err.code, message: err.message };
    if (typeof err.field === 'string' && err.field !== '') error.field = err.field;
    sendJson(res, err.status, { error });
    return;
  }
  sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'the server hit an unexpected error' } });
}

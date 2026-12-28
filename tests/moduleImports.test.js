/**
 * The browser loads /app.js as a module, so a name it imports that its target
 * does not export is a fatal error before a single line of the page runs: the
 * page stays an empty shell. Node never notices, because the tests import
 * public/storage.js and src/domain/*.js directly and never app.js. This file
 * closes that gap by resolving every named import of the two page modules and
 * comparing it with the exports the target really has.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

/** The modules the page itself loads: the entry script and the data layer. */
const PAGE_MODULES = ['public/app.js', 'public/storage.js'];

const IMPORT_BLOCK = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'\s*;/g;

/**
 * Resolve a specifier the way the browser does from these two files. The page is
 * served from `/`, so /app.js asking for `./src/domain/x.js` lands on the repo's
 * src/domain/x.js - the server maps /src to that folder - while `./storage.js`
 * and `../src/domain/x.js` sit next to the file that imports them.
 * @param {string} fromRelative the importing file, relative to the repo root
 * @param {string} spec the specifier as written in the source
 * @returns {string} absolute path of the target file
 */
function targetOf(fromRelative, spec) {
  if (spec.startsWith('./src/')) return path.join(ROOT, spec.slice(2));
  return path.join(ROOT, path.dirname(fromRelative), spec);
}

/**
 * @param {string} relativePath
 * @returns {{ spec: string, target: string, names: string[] }[]} one entry per import statement
 */
function importsOf(relativePath) {
  const source = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
  const found = [];
  for (const match of source.matchAll(IMPORT_BLOCK)) {
    const names = match[1]
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .map((part) => part.split(/\s+as\s+/)[0].trim());
    const spec = match[2];
    found.push({ spec, target: targetOf(relativePath, spec), names });
  }
  return found;
}

test('every name the page modules import is exported by the module they name', async () => {
  let checked = 0;
  for (const relativePath of PAGE_MODULES) {
    const statements = importsOf(relativePath);
    assert.ok(statements.length > 0, `${relativePath} must still import its dependencies with named imports`);
    for (const statement of statements) {
      const target = await import(pathToFileURL(statement.target).href);
      for (const name of statement.names) {
        checked += 1;
        assert.ok(
          name in target,
          `${relativePath} imports ${name} from '${statement.spec}', which does not export it`,
        );
      }
    }
  }
  assert.ok(checked >= 50, `expected the whole page import graph to be checked, saw ${checked} names`);
});

test('the page modules only ask for files the repository really has', () => {
  for (const relativePath of PAGE_MODULES) {
    for (const statement of importsOf(relativePath)) {
      assert.ok(
        fs.existsSync(statement.target),
        `${relativePath} imports '${statement.spec}', which resolves to ${statement.target} - a 404 in the browser`,
      );
    }
  }
});

/**
 * READ-ONLY access to Brave's bookmarks file.
 *
 * This is the only module allowed to know where that file lives, and the only
 * filesystem calls it makes are `statSync` and `readFileSync`: the file belongs
 * to Brave and is never modified, moved, copied, or stored anywhere. Parsed
 * data exists in memory for the duration of one snapshot only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ImportError } from '../domain/errors.js';
import { webkitMicrosToIso } from '../domain/dates.js';
import { normalizeJobUrl } from '../domain/url.js';
import {
  BOARD_FOLDER_NAME,
  normalizeBoardLabel,
  registrableHost,
} from '../domain/boards.js';
import { ACADEMIC_FOLDER_NAME, normalizeSourceFolder } from '../domain/academicFields.js';

const PROFILE_SEGMENTS = ['BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Bookmarks'];

const ROOT_ALIASES = new Map([
  ['bookmarks bar', 'bookmark_bar'],
  ['other bookmarks', 'other'],
  ['other', 'other'],
  ['mobile bookmarks', 'synced'],
  ['synced', 'synced'],
]);

const ROOT_HINTS = 'Bookmarks bar, Other bookmarks, Mobile bookmarks';

/**
 * Default location of the bookmarks file, derived from LOCALAPPDATA.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | null} path, or null when LOCALAPPDATA is not set
 */
export function defaultBookmarksPath(env = process.env) {
  const base = env.LOCALAPPDATA;
  if (typeof base !== 'string' || base.trim() === '') return null;
  return path.join(base, ...PROFILE_SEGMENTS);
}

/**
 * @param {unknown} err
 * @param {string} bookmarksPath
 * @returns {ImportError}
 */
function toImportError(err, bookmarksPath) {
  const code = err && typeof err === 'object' ? err.code : null;
  if (code === 'ENOENT') {
    return new ImportError(
      'BOOKMARKS_NOT_FOUND',
      `The Brave bookmarks file was not found at ${bookmarksPath}. Start Brave once so it creates the file, or set JOBTRACKER_BOOKMARKS_PATH.`,
    );
  }
  const detail = code || (err instanceof Error ? err.message : 'unknown error');
  return new ImportError(
    'BOOKMARKS_UNREADABLE',
    `The Brave bookmarks file could not be read (${detail}). Close Brave and try again, or check JOBTRACKER_BOOKMARKS_PATH.`,
  );
}

/**
 * Read and parse the bookmarks file. Nothing is written.
 * @param {string | null} bookmarksPath
 * @returns {any} parsed Chromium bookmarks document
 */
export function readBookmarksFile(bookmarksPath) {
  if (typeof bookmarksPath !== 'string' || bookmarksPath.trim() === '') {
    throw new ImportError(
      'BOOKMARKS_NOT_FOUND',
      'No Brave bookmarks file is configured. Set JOBTRACKER_BOOKMARKS_PATH, or run on Windows 11 where LOCALAPPDATA is defined.',
    );
  }

  let stats;
  try {
    stats = fs.statSync(bookmarksPath);
  } catch (err) {
    throw toImportError(err, bookmarksPath);
  }
  if (!stats.isFile()) {
    throw new ImportError(
      'BOOKMARKS_UNREADABLE',
      `The Brave bookmarks path is not a file: ${bookmarksPath}. Check JOBTRACKER_BOOKMARKS_PATH.`,
    );
  }

  let raw;
  try {
    raw = fs.readFileSync(bookmarksPath, 'utf8');
  } catch (err) {
    throw toImportError(err, bookmarksPath);
  }

  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw new ImportError(
      'BOOKMARKS_UNREADABLE',
      `The Brave bookmarks file is not valid JSON (${bookmarksPath}). Brave may be writing it right now - try the import again in a moment.`,
    );
  }

  if (!doc || typeof doc !== 'object' || !doc.roots || typeof doc.roots !== 'object'
    || !doc.roots.bookmark_bar || typeof doc.roots.bookmark_bar !== 'object') {
    throw new ImportError(
      'BOOKMARKS_BAD_SHAPE',
      `The Brave bookmarks file has no "Bookmarks bar" folder, so it does not look like a Chromium bookmarks file (${bookmarksPath}).`,
    );
  }

  return doc;
}

/**
 * @param {any} node
 * @returns {any[]} the node's children, tolerating a missing or non-array `children`
 */
function childrenOf(node) {
  return node && Array.isArray(node.children) ? node.children : [];
}

/**
 * @param {any} node
 * @returns {string} comma-separated direct child folder names, or "(none)"
 */
function childFolderNames(node) {
  const names = childrenOf(node)
    .filter((child) => child && child.type === 'folder' && typeof child.name === 'string')
    .map((child) => child.name.trim())
    .filter((name) => name !== '');
  return names.length > 0 ? names.join(', ') : '(none)';
}

/**
 * Resolve a `/`-separated folder path inside the parsed bookmarks document.
 * The first segment names a root; every later segment must match a direct child
 * folder, case-insensitively.
 * @param {any} doc parsed bookmarks document
 * @param {string} folderPath e.g. "Bookmarks bar/jobs"
 * @returns {any} the resolved folder node
 */
export function findFolder(doc, folderPath) {
  const segments = String(folderPath ?? '')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');

  if (segments.length === 0) {
    throw new ImportError(
      'FOLDER_NOT_FOUND',
      `The bookmarks folder setting is empty. Set JOBTRACKER_BOOKMARKS_FOLDER, for example "Bookmarks bar/jobs".`,
    );
  }

  const rootKey = ROOT_ALIASES.get(segments[0].toLowerCase());
  if (!rootKey) {
    throw new ImportError(
      'FOLDER_NOT_FOUND',
      `Bookmarks folder "${segments[0]}" was not found. The first segment must be one of: ${ROOT_HINTS}.`,
    );
  }

  const roots = doc && typeof doc === 'object' && doc.roots && typeof doc.roots === 'object' ? doc.roots : {};
  let node = roots[rootKey];
  if (!node || typeof node !== 'object') {
    throw new ImportError(
      'FOLDER_NOT_FOUND',
      `The Brave bookmarks file has no "${segments[0]}" root folder. The first segment must be one of: ${ROOT_HINTS}.`,
    );
  }

  for (const segment of segments.slice(1)) {
    const wanted = segment.toLowerCase();
    const child = childrenOf(node).find(
      (candidate) => candidate && candidate.type === 'folder'
        && typeof candidate.name === 'string'
        && candidate.name.trim().toLowerCase() === wanted,
    );
    if (!child) {
      const parentName = typeof node.name === 'string' && node.name.trim() !== '' ? node.name.trim() : 'that folder';
      throw new ImportError(
        'FOLDER_NOT_FOUND',
        `Bookmarks folder "${segment}" was not found inside "${parentName}". Folders there: ${childFolderNames(node)}.`,
      );
    }
    node = child;
  }

  if (node.type !== 'folder') {
    throw new ImportError(
      'FOLDER_NOT_FOUND',
      `"${segments[segments.length - 1]}" is not a folder in the Brave bookmarks file.`,
    );
  }

  return node;
}

/**
 * Collect every URL bookmark below a folder, depth-first, sub-folders included.
 * Non-URL nodes are ignored and a node with no `children` array is treated as empty.
 * A node whose URL cannot be used is still returned, with `url: null`, so that the
 * caller can count it in `found` and `skipped`.
 * @param {any} folder a folder node from findFolder
 * @returns {{ title: string, url: string | null, bookmarkedAt: string | null }[]}
 */
export function flattenFolder(folder) {
  const items = [];
  const walk = (node) => {
    for (const child of childrenOf(node)) {
      if (!child || typeof child !== 'object') continue;
      if (child.type === 'folder') {
        walk(child);
        continue;
      }
      if (child.type !== 'url') continue;
      items.push({
        title: typeof child.name === 'string' ? child.name.trim() : '',
        url: normalizeJobUrl(child.url),
        bookmarkedAt: webkitMicrosToIso(child.date_added),
      });
    }
  };
  if (folder && typeof folder === 'object') walk(folder);
  return items;
}

/**
 * Split the configured jobs folder path into its parent segments and the name
 * of the boards folder that is expected to sit next to it.
 * @param {string} folderPath e.g. "Bookmarks bar/jobs"
 * @param {string} name sibling folder name
 * @returns {{ parent: string[], boardsPath: string } | null} null when the jobs
 *   folder is a root itself and therefore has no sibling to look in
 */
export function boardsFolderOf(folderPath, name = BOARD_FOLDER_NAME) {
  const segments = String(folderPath ?? '')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  if (segments.length < 2) return null;
  const parent = segments.slice(0, -1);
  return { parent, boardsPath: [...parent, name].join('/') };
}

/**
 * Resolve the `boards` folder that sits in the same parent as the jobs folder.
 * A missing boards folder is not an error: the import simply attributes nothing.
 * @param {any} doc parsed bookmarks document
 * @param {string} folderPath the configured jobs folder path
 * @param {string} [name] sibling folder name, default "boards"
 * @returns {{ folder: any, boardsPath: string } | null} the folder node and its path
 */
export function findBoardsFolder(doc, folderPath, name = BOARD_FOLDER_NAME) {
  const sibling = boardsFolderOf(folderPath, name);
  if (sibling === null) return null;
  try {
    return { folder: findFolder(doc, sibling.boardsPath), boardsPath: sibling.boardsPath };
  } catch (err) {
    if (err instanceof ImportError) return null;
    throw err;
  }
}

/**
 * Collect the board bookmarks below the `boards` folder, depth-first.
 * Each entry is one board: the bookmark's own name, else the name of the nearest
 * sub-folder below `boards`, else the registrable host of its URL. Bookmarks
 * whose URL is unusable are skipped - they could not attribute anything.
 * @param {any} folder the folder node from findBoardsFolder
 * @param {string} [folderPath] path shown in `board_sources`, e.g. "Bookmarks bar/boards"
 * @returns {{ board: string, url: string, folderPath: string }[]}
 */
export function flattenBoards(folder, folderPath = '') {
  const base = String(folderPath ?? '');
  const items = [];

  const walk = (node, nearestName, currentPath) => {
    for (const child of childrenOf(node)) {
      if (!child || typeof child !== 'object') continue;
      if (child.type === 'folder') {
        const name = typeof child.name === 'string' ? child.name.trim() : '';
        const nextPath = name === ''
          ? currentPath
          : (currentPath === '' ? name : `${currentPath}/${name}`);
        walk(child, name === '' ? nearestName : name, nextPath);
        continue;
      }
      if (child.type !== 'url') continue;
      const url = normalizeJobUrl(child.url);
      if (url === null) continue;
      const own = typeof child.name === 'string' ? child.name.trim() : '';
      const fallback = nearestName !== '' ? nearestName : registrableHost(url);
      const board = normalizeBoardLabel(own !== '' ? own : fallback);
      if (board === '') continue;
      items.push({ board, url, folderPath: currentPath });
    }
  };

  if (folder && typeof folder === 'object') walk(folder, '', base);
  return items;
}

/**
 * Resolve the academic-roles folder (`NBER`) that sits next to the jobs folder,
 * the same way the `boards` folder does. A missing folder is not an error: the
 * import simply carries no academic roles, so a user who keeps no such folder
 * sees no change at all.
 * @param {any} doc parsed bookmarks document
 * @param {string} folderPath the configured jobs folder path
 * @param {string} [name] sibling folder name, default "NBER"
 * @returns {{ folder: any, folderPath: string } | null} the folder node and its path
 */
export function findAcademicFolder(doc, folderPath, name = ACADEMIC_FOLDER_NAME) {
  const sibling = boardsFolderOf(folderPath, name);
  if (sibling === null) return null;
  try {
    return { folder: findFolder(doc, sibling.boardsPath), folderPath: sibling.boardsPath };
  } catch (err) {
    if (err instanceof ImportError) return null;
    throw err;
  }
}

/**
 * Collect the academic-role bookmarks below the academic folder, depth-first,
 * sub-folders included. Every item carries `sourceFolder`, the name of the
 * folder the bookmark was filed in, so the Folder filter and the exports can
 * name it; a bookmark whose URL is unusable is still returned with
 * `url: null`, so the caller counts it as skipped like any other bookmark.
 * @param {any} folder the folder node from findAcademicFolder
 * @param {string} [folderName] the folder name stored on each item
 * @returns {{ title: string, url: string | null, bookmarkedAt: string | null, sourceFolder: string }[]}
 */
export function flattenAcademicFolder(folder, folderName = ACADEMIC_FOLDER_NAME) {
  const name = normalizeSourceFolder(folderName);
  return flattenFolder(folder).map((item) => ({ ...item, sourceFolder: name }));
}

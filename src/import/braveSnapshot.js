/**
 * One read-only pass over Brave's bookmarks: the configured jobs folder plus the
 * sibling `boards` folder, returned as plain JSON for the browser to merge into
 * its own storage. Nothing is written anywhere - this module has no database
 * and no output file.
 */

import { nowIso } from '../domain/dates.js';
import { attributeBoard, buildBoardIndex } from '../domain/boards.js';
import {
  readBookmarksFile,
  findFolder,
  findBoardsFolder,
  flattenFolder,
  flattenBoards,
} from './braveBookmarks.js';

/**
 * @param {{ bookmarksPath: string | null, folderPath: string }} options
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {{
 *   sourcePath: string,
 *   folderPath: string,
 *   readAt: string,
 *   items: { title: string, url: string | null, bookmarkedAt: string | null, board: string }[],
 *   boards: { board: string, url: string, folderPath: string }[],
 * }} the snapshot; `items` keeps unusable URLs (with `url: null`) so the caller
 *   can count them as skipped
 * @throws {import('../domain/errors.js').ImportError} when the bookmarks file or folder is unusable
 */
export function readBraveSnapshot({ bookmarksPath, folderPath }, now = nowIso()) {
  const doc = readBookmarksFile(bookmarksPath);
  const folder = findFolder(doc, folderPath);
  const boardsFolder = findBoardsFolder(doc, folderPath);
  const boardEntries = boardsFolder === null ? [] : flattenBoards(boardsFolder.folder, boardsFolder.boardsPath);
  const index = buildBoardIndex(boardEntries);

  const items = flattenFolder(folder).map((item) => ({
    ...item,
    board: item.url === null ? '' : attributeBoard(item.url, index),
  }));

  return {
    sourcePath: typeof bookmarksPath === 'string' ? bookmarksPath : '',
    folderPath: typeof folderPath === 'string' ? folderPath : '',
    readAt: now,
    items,
    boards: index.entries.map((entry) => ({
      board: entry.board,
      url: entry.url,
      folderPath: entry.folderPath,
    })),
  };
}

/**
 * One read-only pass over Brave's bookmarks: the configured jobs folder, the
 * sibling `boards` folder and the sibling academic-roles folder (`NBER`),
 * returned as plain JSON for the browser to merge into its own storage. Nothing
 * is written anywhere - this module has no database and no output file.
 */

import { nowIso } from '../domain/dates.js';
import { attributeBoard, buildBoardIndex } from '../domain/boards.js';
import {
  ACADEMIC_FOLDER_NAME,
  parseAcademicFields,
  sourceTagOf,
} from '../domain/academicFields.js';
import {
  readBookmarksFile,
  findFolder,
  findBoardsFolder,
  findAcademicFolder,
  flattenFolder,
  flattenBoards,
  flattenAcademicFolder,
} from './braveBookmarks.js';

/**
 * @param {{ bookmarksPath: string | null, folderPath: string }} options
 * @param {string} [now] ISO timestamp, injectable for tests
 * @returns {{
 *   sourcePath: string,
 *   folderPath: string,
 *   readAt: string,
 *   items: {
 *     title: string, url: string | null, bookmarkedAt: string | null, board: string,
 *     sourceFolder: string, sourceTag: string, pis?: string[], department?: string,
 *     university?: string, expectedStartDate?: string, duration?: string, extensionRange?: string,
 *   }[],
 *   boards: { board: string, url: string, folderPath: string }[],
 * }} the snapshot; `items` keeps unusable URLs (with `url: null`) so the caller
 *   can count them as skipped, and every bookmark of the academic folder carries
 *   the folder it came from plus whatever its own title states about the role
 * @throws {import('../domain/errors.js').ImportError} when the bookmarks file or folder is unusable
 */
export function readBraveSnapshot({ bookmarksPath, folderPath }, now = nowIso()) {
  const doc = readBookmarksFile(bookmarksPath);
  const folder = findFolder(doc, folderPath);
  const boardsFolder = findBoardsFolder(doc, folderPath);
  const boardEntries = boardsFolder === null ? [] : flattenBoards(boardsFolder.folder, boardsFolder.boardsPath);
  const index = buildBoardIndex(boardEntries);

  const jobItems = flattenFolder(folder).map((item) => ({
    ...item,
    board: item.url === null ? '' : attributeBoard(item.url, index),
    sourceFolder: '',
    sourceTag: '',
  }));

  const academicFolder = findAcademicFolder(doc, folderPath);
  const academicItems = academicFolder === null
    ? []
    : flattenAcademicFolder(academicFolder.folder, ACADEMIC_FOLDER_NAME).map((item) => ({
      ...item,
      board: item.url === null ? '' : attributeBoard(item.url, index),
      sourceTag: sourceTagOf(item.sourceFolder),
      ...parseAcademicFields({ title: item.title }),
    }));

  return {
    sourcePath: typeof bookmarksPath === 'string' ? bookmarksPath : '',
    folderPath: typeof folderPath === 'string' ? folderPath : '',
    readAt: now,
    items: [...jobItems, ...academicItems],
    boards: index.entries.map((entry) => ({
      board: entry.board,
      url: entry.url,
      folderPath: entry.folderPath,
    })),
  };
}

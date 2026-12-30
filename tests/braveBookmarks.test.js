import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFolder, flattenFolder, readBookmarksFile } from '../src/import/braveBookmarks.js';
import { boardsFolderOf, findBoardsFolder, flattenBoards } from '../src/import/braveBookmarks.js';
import { findAcademicFolder, flattenAcademicFolder } from '../src/import/braveBookmarks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.sample.json');

/** @returns {any} a fresh copy of the parsed fixture */
function fixture() {
  return JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
}

/**
 * @param {() => any} fn
 * @param {string} code expected ImportError code
 * @returns {Error} the thrown error
 */
function expectImportError(fn, code) {
  try {
    fn();
  } catch (err) {
    assert.equal(err.name, 'ImportError');
    assert.equal(err.code, code);
    assert.ok(typeof err.message === 'string' && err.message.length > 0, 'message must not be empty');
    return err;
  }
  assert.fail(`expected ImportError ${code}`);
}

test('findFolder resolves "Bookmarks bar/jobs" case-insensitively', () => {
  const folder = findFolder(fixture(), 'Bookmarks bar/jobs');
  const lower = findFolder(fixture(), 'bookmarks bar/JOBS');
  assert.equal(folder.type, 'folder');
  assert.equal(folder.name, 'jobs');
  assert.equal(folder.id, '6');
  assert.deepEqual(lower, folder);
});

test('findFolder resolves a root on its own and the other roots by alias', () => {
  const doc = fixture();
  assert.equal(findFolder(doc, 'Bookmarks bar').name, 'Bookmarks bar');
  assert.equal(findFolder(doc, 'Other bookmarks').name, 'Other bookmarks');
  assert.equal(findFolder(doc, 'other').name, 'Other bookmarks');
  assert.equal(findFolder(doc, 'Mobile bookmarks').name, 'Mobile bookmarks');
  assert.equal(findFolder(doc, 'synced').name, 'Mobile bookmarks');
});

test('findFolder resolves sub-folders and an empty folder', () => {
  const doc = fixture();
  const archive = findFolder(doc, 'Bookmarks bar/jobs/archive');
  assert.equal(archive.name, 'archive');
  assert.equal(archive.children.length, 2);
  const empty = findFolder(doc, 'Bookmarks bar/jobs/empty');
  assert.equal(empty.name, 'empty');
  assert.deepEqual(empty.children, []);
});

test('findFolder resolves a nested path of several segments', () => {
  const doc = {
    roots: {
      bookmark_bar: {
        type: 'folder', name: 'Bookmarks bar', children: [
          {
            type: 'folder', name: 'jobs', children: [
              { type: 'folder', name: '2026', children: [{ type: 'folder', name: 'q1', children: [] }] },
            ],
          },
        ],
      },
    },
  };
  assert.equal(findFolder(doc, 'Bookmarks bar/jobs/2026/q1').name, 'q1');
  expectImportError(() => findFolder(doc, 'Bookmarks bar/jobs/2026/q2'), 'FOLDER_NOT_FOUND');
});

test('findFolder rejects an unknown root and lists the three roots', () => {
  const err = expectImportError(() => findFolder(fixture(), 'Favorites/jobs'), 'FOLDER_NOT_FOUND');
  assert.match(err.message, /Favorites/);
  assert.match(err.message, /Bookmarks bar, Other bookmarks, Mobile bookmarks/);
});

test('findFolder rejects an unknown segment and names it', () => {
  const err = expectImportError(() => findFolder(fixture(), 'Bookmarks bar/jobs/2026/q1'), 'FOLDER_NOT_FOUND');
  assert.match(err.message, /"2026"/);
  assert.match(err.message, /nochildren/);
});

test('findFolder rejects a bookmark where a folder is expected', () => {
  const err = expectImportError(
    () => findFolder(fixture(), 'Bookmarks bar/jobs/Backend Engineer'),
    'FOLDER_NOT_FOUND',
  );
  assert.match(err.message, /Backend Engineer/);
});

test('findFolder rejects an empty folder path', () => {
  expectImportError(() => findFolder(fixture(), ''), 'FOLDER_NOT_FOUND');
  expectImportError(() => findFolder(fixture(), '  /  '), 'FOLDER_NOT_FOUND');
});

test('flattenFolder collects the fixture folder depth-first', () => {
  const folder = findFolder(fixture(), 'Bookmarks bar/jobs');
  const items = flattenFolder(folder);
  assert.equal(items.length, 7);
  assert.deepEqual(items.slice(0, 4), [
    {
      title: 'Careers | Northwind',
      url: 'https://www.northwind.example/careers/',
      bookmarkedAt: '2026-12-23T02:09:59.389Z',
    },
    {
      title: 'Backend Engineer',
      url: 'https://jobs.contoso.example/p/123',
      bookmarkedAt: '2026-12-23T02:09:59.389Z',
    },
    {
      title: 'Data Analyst',
      url: 'https://careers.fabrikam.example/roles?gh_jid=42',
      bookmarkedAt: '2026-12-23T02:09:59.389Z',
    },
    {
      title: '',
      url: 'https://www.litware.example/jobs/qa',
      bookmarkedAt: '2026-12-23T02:09:59.389Z',
    },
  ]);
  assert.equal(items[4].title, 'Duplicate backend');
  assert.equal(items[4].url, 'https://jobs.contoso.example/p/123');
});

test('flattenFolder keeps unusable URLs in the list with url null', () => {
  const items = flattenFolder(findFolder(fixture(), 'Bookmarks bar/jobs'));
  assert.deepEqual(items.slice(5), [
    { title: 'Bookmarklet', url: null, bookmarkedAt: '2026-12-23T02:09:59.389Z' },
    { title: 'Local file', url: null, bookmarkedAt: '2026-12-23T02:09:59.389Z' },
  ]);
  assert.equal(items.filter((item) => item.url !== null).length, 5);
});

test('flattenFolder ignores non-url nodes and tolerates missing children and dates', () => {
  const folder = {
    type: 'folder',
    name: 'jobs',
    children: [
      { type: 'separator' },
      { type: 'folder', name: 'nochildren' },
      { type: 'folder', name: 'deep', children: [{ type: 'url', name: 'x', url: 'https://a.example/' }] },
      { type: 'url', name: '  spaced  ', url: 'https://b.example/role#frag', date_added: '13442465399389775' },
    ],
  };
  assert.deepEqual(flattenFolder(folder), [
    { title: 'x', url: 'https://a.example/', bookmarkedAt: null },
    { title: 'spaced', url: 'https://b.example/role', bookmarkedAt: '2026-12-23T02:09:59.389Z' },
  ]);
  assert.deepEqual(flattenFolder({ type: 'folder', name: 'nochildren' }), []);
});

test('readBookmarksFile reads the fixture and reports unusable files', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-bb-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const doc = readBookmarksFile(FIXTURE_PATH);
  assert.equal(doc.roots.bookmark_bar.name, 'Bookmarks bar');

  expectImportError(() => readBookmarksFile(path.join(dir, 'missing', 'Bookmarks')), 'BOOKMARKS_NOT_FOUND');
  expectImportError(() => readBookmarksFile(null), 'BOOKMARKS_NOT_FOUND');
  expectImportError(() => readBookmarksFile('   '), 'BOOKMARKS_NOT_FOUND');
  expectImportError(() => readBookmarksFile(dir), 'BOOKMARKS_UNREADABLE');

  const badJson = path.join(dir, 'bad.json');
  fs.writeFileSync(badJson, '{ not json', 'utf8');
  expectImportError(() => readBookmarksFile(badJson), 'BOOKMARKS_UNREADABLE');

  const noBar = path.join(dir, 'nobar.json');
  fs.writeFileSync(noBar, JSON.stringify({ roots: { other: { type: 'folder', name: 'Other' } } }), 'utf8');
  expectImportError(() => readBookmarksFile(noBar), 'BOOKMARKS_BAD_SHAPE');
});

test('boardsFolderOf names the sibling folder next to the jobs folder', () => {
  assert.deepEqual(boardsFolderOf('Bookmarks bar/jobs'), {
    parent: ['Bookmarks bar'],
    boardsPath: 'Bookmarks bar/boards',
  });
  assert.deepEqual(boardsFolderOf('Bookmarks bar/jobs/2026'), {
    parent: ['Bookmarks bar', 'jobs'],
    boardsPath: 'Bookmarks bar/jobs/boards',
  });
  assert.equal(boardsFolderOf('Bookmarks bar'), null);
  assert.equal(boardsFolderOf(''), null);
  assert.equal(boardsFolderOf('   /  '), null);
});

test('findBoardsFolder resolves the sibling boards folder case-insensitively', () => {
  const doc = fixture();
  const found = findBoardsFolder(doc, 'Bookmarks bar/jobs');
  assert.equal(found.boardsPath, 'Bookmarks bar/boards');
  assert.equal(found.folder.type, 'folder');
  assert.equal(found.folder.name, 'boards');
  assert.equal(found.folder.id, '20');

  const upper = fixture();
  upper.roots.bookmark_bar.children.find((child) => child.name === 'boards').name = 'Boards';
  assert.equal(findBoardsFolder(upper, 'Bookmarks bar/jobs').folder.name, 'Boards');
});

test('findBoardsFolder returns null when the boards folder or the parent is missing', () => {
  const doc = fixture();
  doc.roots.bookmark_bar.children = doc.roots.bookmark_bar.children
    .filter((child) => child.name !== 'boards');
  assert.equal(findBoardsFolder(doc, 'Bookmarks bar/jobs'), null);

  const bookmark = fixture();
  bookmark.roots.bookmark_bar.children = bookmark.roots.bookmark_bar.children.map((child) => (
    child.name === 'boards' ? { type: 'url', name: 'boards', url: 'https://x.example/' } : child
  ));
  assert.equal(findBoardsFolder(bookmark, 'Bookmarks bar/jobs'), null);

  assert.equal(findBoardsFolder(fixture(), 'Bookmarks bar'), null);
  assert.equal(findBoardsFolder(fixture(), ''), null);
});

test('flattenBoards reads bookmark names, sub-folders and skips unusable urls', () => {
  const doc = fixture();
  const found = findBoardsFolder(doc, 'Bookmarks bar/jobs');
  assert.deepEqual(flattenBoards(found.folder, found.boardsPath), [
    {
      board: 'Northwind',
      url: 'https://www.northwind.example/careers/',
      folderPath: 'Bookmarks bar/boards',
    },
    {
      board: 'Contoso Careers',
      url: 'https://www.contoso.example/jobs',
      folderPath: 'Bookmarks bar/boards',
    },
    {
      board: 'LinkedIn',
      url: 'https://www.linkedin.com/jobs/',
      folderPath: 'Bookmarks bar/boards/LinkedIn',
    },
  ]);
  assert.deepEqual(flattenBoards({ type: 'folder', name: 'boards' }), []);
});

test('flattenBoards falls back to the registrable host when a bookmark has no name', () => {
  const folder = {
    type: 'folder',
    name: 'boards',
    children: [
      { type: 'url', name: '   ', url: 'https://www.indeed.com/viewjob?jk=1' },
      { type: 'url', name: '', url: 'javascript:void(0)' },
      {
        type: 'folder',
        name: 'Nested',
        children: [{ type: 'url', name: '', url: 'https://www.linkedin.com/jobs/' }],
      },
      { type: 'url', name: '', url: 'https://www.stepstone.example/jobs/1' },
    ],
  };
  assert.deepEqual(flattenBoards(folder, 'Bookmarks bar/boards'), [
    { board: 'indeed.com', url: 'https://www.indeed.com/viewjob?jk=1', folderPath: 'Bookmarks bar/boards' },
    {
      board: 'Nested',
      url: 'https://www.linkedin.com/jobs/',
      folderPath: 'Bookmarks bar/boards/Nested',
    },
    {
      board: 'stepstone.example',
      url: 'https://www.stepstone.example/jobs/1',
      folderPath: 'Bookmarks bar/boards',
    },
  ]);
});

test('findAcademicFolder resolves the NBER folder next to the jobs folder, or null when it is absent', () => {
  assert.equal(findAcademicFolder(fixture(), 'Bookmarks bar/jobs'), null,
    'the sample fixture keeps no NBER folder, and that is not an error');

  const doc = fixture();
  doc.roots.bookmark_bar.children.push({
    type: 'folder', name: 'NBER', id: '90', children: [
      { type: 'url', name: 'Predoc', url: 'https://www.nber.org/job-openings/1' },
    ],
  });
  const found = findAcademicFolder(doc, 'Bookmarks bar/jobs');
  assert.equal(found.folderPath, 'Bookmarks bar/NBER');
  assert.equal(found.folder.name, 'NBER');
  assert.equal(found.folder.id, '90');

  const lower = fixture();
  lower.roots.bookmark_bar.children.push({ type: 'folder', name: 'nber', id: '91', children: [] });
  assert.equal(findAcademicFolder(lower, 'bookmarks bar/JOBS').folder.name, 'nber',
    'the folder path is matched case-insensitively');

  const bookmark = fixture();
  bookmark.roots.bookmark_bar.children.push({ type: 'url', name: 'NBER', url: 'https://www.nber.org/' });
  assert.equal(findAcademicFolder(bookmark, 'Bookmarks bar/jobs'), null, 'a bookmark is not a folder');

  assert.equal(findAcademicFolder(fixture(), 'Bookmarks bar'), null, 'a root jobs folder has no sibling');
  assert.equal(findAcademicFolder(fixture(), ''), null);
});

test('flattenAcademicFolder tags every bookmark with the folder it came from', () => {
  const doc = fixture();
  doc.roots.bookmark_bar.children.push({
    type: 'folder', name: 'NBER', id: '90', children: [
      {
        type: 'url', name: 'Predoc', url: 'https://www.nber.org/job-openings/1',
        date_added: '13442465399389775',
      },
      {
        type: 'folder', name: '2026', children: [
          { type: 'url', name: 'RA (Summer 2026)', url: 'https://www.nber.org/job-openings/2' },
          { type: 'url', name: 'Bookmarklet', url: 'javascript:void(0)' },
        ],
      },
    ],
  });
  const found = findAcademicFolder(doc, 'Bookmarks bar/jobs');
  assert.deepEqual(flattenAcademicFolder(found.folder, 'NBER'), [
    {
      title: 'Predoc', url: 'https://www.nber.org/job-openings/1',
      bookmarkedAt: '2026-12-23T02:09:59.389Z', sourceFolder: 'NBER',
    },
    {
      title: 'RA (Summer 2026)', url: 'https://www.nber.org/job-openings/2',
      bookmarkedAt: null, sourceFolder: 'NBER',
    },
    { title: 'Bookmarklet', url: null, bookmarkedAt: null, sourceFolder: 'NBER' },
  ]);
  assert.deepEqual(flattenAcademicFolder({ type: 'folder', name: 'NBER' }), []);
  assert.deepEqual(flattenAcademicFolder(null), []);
});


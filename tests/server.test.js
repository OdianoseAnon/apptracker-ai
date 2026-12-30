import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.join(HERE, 'fixtures', 'bookmarks.sample.json');
const FOLDER = 'Bookmarks bar/jobs';

/**
 * Start the real server on an ephemeral loopback port with a temp copy of the
 * fixture as the bookmarks file, run `body` against it, then close it.
 * @param {(base: string) => Promise<void>} body
 */
async function withServer(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-srv-'));
  const bookmarksCopy = path.join(dir, 'Bookmarks');
  fs.copyFileSync(FIXTURE_PATH, bookmarksCopy);
  const server = createServer({
    config: { host: '127.0.0.1', port: 0, bookmarksPath: bookmarksCopy, folderPath: FOLDER },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await body(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Start the real AppTracker server with the given config overrides (no
 * bookmarks file), run `body` against it, then close it.
 * @param {Record<string, unknown>} overrides extra config fields
 * @param {(base: string) => Promise<void>} body
 */
async function withAlertsServer(overrides, body) {
  const server = createServer({
    config: { host: '127.0.0.1', port: 0, bookmarksPath: null, folderPath: FOLDER, ...overrides },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await body(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/**
 * Start a stand-in for the Apps Script web app. `handler` answers each request;
 * every request URL is recorded in `seen` so a test can check what was sent.
 * @param {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void} handler
 * @param {(stub: { origin: string, seen: URL[] }) => Promise<void>} body
 */
async function withFeedStub(handler, body) {
  const seen = [];
  const stub = http.createServer((req, res) => {
    seen.push(new URL(req.url ?? '/', 'http://127.0.0.1'));
    handler(req, res);
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const { port } = stub.address();
  try {
    await body({ origin: `http://127.0.0.1:${port}`, seen });
  } finally {
    await new Promise((resolve) => stub.close(resolve));
  }
}

/** One parsed alert message in the feed shape the Apps Script bridge writes. */
const FEED_MESSAGES = [
  {
    id: 'msg-1',
    from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
    subject: 'Data Analyst at Acme Corp',
    date: '2026-02-01T08:00:00.000Z',
    body: 'Data Analyst - Acme Corp - https://www.linkedin.com/jobs/view/3928123456/',
  },
  {
    id: 'msg-2',
    from: 'ZipRecruiter <alerts@ziprecruiter.com>',
    subject: 'BI Developer at Northwind',
    date: '2026-02-01T09:00:00.000Z',
    body: 'BI Developer - Northwind - https://www.ziprecruiter.com/jobs/abc123',
  },
];

test('the page, its modules and the shared rule modules are served with the right types', async () => {
  await withServer(async (base) => {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((await page.text()).includes('<script type="module" src="/app.js">'));

    for (const file of [
      '/app.js',
      '/storage.js',
      '/src/domain/boards.js',
      '/src/domain/boardLabels.js',
      '/src/domain/url.js',
      '/src/domain/dates.js',
      '/src/domain/stages.js',
      '/src/domain/salary.js',
      '/src/domain/columnFilters.js',
      '/src/domain/usLocations.js',
      '/src/domain/emailMessage.js',
      '/src/domain/alertParser.js',
      '/src/domain/academicFields.js',
      '/src/domain/pdfReport.js',
    ]) {
      const response = await fetch(`${base}${file}`);
      assert.equal(response.status, 200, `${file} must be served`);
      assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8', file);
      await response.arrayBuffer();
    }

    const css = await fetch(`${base}/styles.css`);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
    await css.arrayBuffer();

    const seed = await fetch(`${base}/seed.json`);
    if (seed.status === 200) {
      assert.equal(seed.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(Array.isArray((await seed.json()).jobs), true);
    } else {
      assert.equal(seed.status, 404, 'the seed is optional: deleting public/seed.json is allowed');
    }
  });
});

test('the tab icon is served as an SVG and the page names it in the head', async () => {
  await withServer(async (base) => {
    const page = await (await fetch(`${base}/`)).text();
    assert.ok(
      page.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg">'),
      'the page must declare the icon so the browser never falls back to /favicon.ico',
    );
    assert.ok(
      page.indexOf('<link rel="icon"') < page.indexOf('</head>'),
      'the icon link belongs in the head',
    );

    const icon = await fetch(`${base}/favicon.svg`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
    assert.equal(icon.headers.get('x-content-type-options'), 'nosniff');
    const svg = await icon.text();
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32"/);
    assert.equal(svg.trimEnd().endsWith('</svg>'), true, 'the icon must be a complete document');

    const ico = await fetch(`${base}/favicon.ico`);
    assert.equal(ico.status, 404, 'only the declared SVG is served: the head link keeps the .ico request away');
    await ico.arrayBuffer();
  });
});

test('anything outside the whitelist is a plain 404, traversal included', async () => {
  await withServer(async (base) => {
    for (const url of [
      '/package.json',
      '/src/server.js',
      '/src/main.js',
      '/main.js',
      '/data/jobs.db',
      '/%2e%2e/package.json',
      '/storage.js.map',
    ]) {
      const response = await fetch(`${base}${url}`);
      assert.equal(response.status, 404, `${url} must not be served`);
      assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8', url);
      await response.arrayBuffer();
    }
  });
});

test('GET /api/health answers and the old job routes are gone', async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'ok');

    const gone = [
      ['GET', '/api/jobs'],
      ['POST', '/api/jobs'],
      ['GET', '/api/jobs/1'],
      ['PATCH', '/api/jobs/1'],
      ['DELETE', '/api/jobs/1'],
      ['GET', '/api/boards'],
      ['GET', '/api/meta'],
      ['GET', '/api/imports'],
      ['POST', '/api/imports/brave'],
      ['POST', '/api/imports/gmail'],
    ];
    for (const [method, url] of gone) {
      const response = await fetch(`${base}${url}`, {
        method,
        body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      });
      assert.equal(response.status, 404, `${method} ${url} must be gone`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await response.json()).error.code, 'NOT_FOUND');
    }
  });
});

test('GET /api/imports/brave returns the read-only snapshot of the fixture', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/imports/brave`);
    assert.equal(response.status, 200);
    const { snapshot } = await response.json();
    assert.equal(snapshot.folderPath, FOLDER);
    assert.equal(snapshot.items.length, 7);
    assert.equal(snapshot.boards.length, 3);
    assert.equal(snapshot.items[0].board, 'Northwind');
    assert.equal(snapshot.items.some((item) => item.url === null), true);
  });
});

test('GET /api/imports/gmail answers 501 until Gmail is configured', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/imports/gmail`);
    assert.equal(response.status, 501);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.error.code, 'GMAIL_NOT_CONFIGURED');
    assert.match(body.error.message, /GMAIL_USER/);
    assert.match(body.error.message, /GMAIL_APP_PASSWORD/);
    assert.equal(JSON.stringify(body).includes('appPassword'), false, 'no credential field in the answer');
  });
});

test('GET /api/imports/alerts-file answers 501 until a feed URL or file path is configured', async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/imports/alerts-file`);
    assert.equal(response.status, 501);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.error.code, 'ALERTS_FILE_NOT_CONFIGURED');
    assert.match(body.error.message, /JOBTRACKER_ALERTS_URL/);
    assert.match(body.error.message, /JOBTRACKER_ALERTS_FILE/);
    assert.match(body.error.message, /apptracker-alerts\.json/);
  });
});

test('POST /api/imports/job-pages checks the batch before it reads a single page', async () => {
  await withAlertsServer({}, async (base) => {
    const post = (body) => fetch(`${base}/api/imports/job-pages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

    for (const payload of [{ links: ['https://acme.example/jobs/1'] }, 'urls=1', '', { urls: 'https://acme.example/jobs/1' }]) {
      const rejected = await post(payload);
      assert.equal(rejected.status, 400, `a body that is not { urls: [] } is refused: ${JSON.stringify(payload)}`);
      assert.equal(rejected.headers.get('cache-control'), 'no-store');
      const { error } = await rejected.json();
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.equal(error.field, 'urls');
    }

    const tooMany = await post({
      urls: Array.from({ length: 13 }, (_, index) => `https://acme.example/jobs/${index}`),
    });
    assert.equal(tooMany.status, 400);
    const overBody = await tooMany.json();
    assert.equal(overBody.error.code, 'VALIDATION_ERROR');
    assert.match(overBody.error.message, /12 posting links/);

    const empty = await post({ urls: [] });
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await empty.json(), { results: [] });

    const blanks = await post({ urls: ['', '   '] });
    assert.equal(blanks.status, 200, 'blank links never leave the server to fetch anything');
    assert.deepEqual((await blanks.json()).results, []);

    const wrongMethod = await fetch(`${base}/api/imports/job-pages`);
    assert.equal(wrongMethod.status, 404, 'the route reads pages on POST only');
  });
});

test('GET /api/imports/markdown-cache reports what this server run has normalised', async () => {
  await withAlertsServer({}, async (base) => {
    const response = await fetch(`${base}/api/imports/markdown-cache?preview=40`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(Array.isArray(body.snapshot.entries), true);
    assert.equal(typeof body.snapshot.size, 'number');
    for (const entry of body.snapshot.entries) {
      assert.equal(entry.preview.length <= 40, true, 'the preview respects the requested length');
      assert.equal('markdown' in entry, false, 'the whole text is never handed out');
    }
    assert.equal(JSON.stringify(body).includes('<'), false, 'the answer carries no markup');
  });
});

test('GET /api/imports/alerts-file hands back the feed text and leaves the file untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-feed-'));
  const feedPath = path.join(dir, 'apptracker-alerts.json');
  const feed = JSON.stringify({
    exportedAt: '2026-01-01T09:00:00.000Z',
    messages: [{
      id: 'msg-1',
      from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
      subject: 'Data Analyst at Acme Corp',
      date: '2026-01-01T08:00:00.000Z',
      body: 'Data Analyst - Acme Corp - https://www.linkedin.com/jobs/view/3928123456/',
    }],
  });
  fs.writeFileSync(feedPath, feed, 'utf8');
  const beforeStat = fs.statSync(feedPath);

  const server = createServer({
    config: {
      host: '127.0.0.1', port: 0, bookmarksPath: null, folderPath: FOLDER, alertsFeedPath: feedPath,
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/imports/alerts-file`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { snapshot } = await response.json();
    assert.equal(snapshot.source, 'alerts_file');
    assert.equal(snapshot.fileName, 'apptracker-alerts.json');
    assert.equal(snapshot.exportedAt, '2026-01-01T09:00:00.000Z');
    assert.equal(snapshot.messageCount, 1);
    assert.equal(snapshot.feed, feed, 'the raw feed text is passed through untouched');

    const afterStat = fs.statSync(feedPath);
    assert.equal(fs.readFileSync(feedPath, 'utf8'), feed);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs, 'reading the feed never touches the file');
    assert.deepEqual(fs.readdirSync(dir), ['apptracker-alerts.json'], 'no temp file is created next to the feed');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /api/imports/alerts-file answers 422 IMPORT_FAILED for a missing or malformed feed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-feed-bad-'));
  const malformed = path.join(dir, 'apptracker-alerts.json');
  fs.writeFileSync(malformed, '{"messages": 3}', 'utf8');

  for (const [feedPath, pattern] of [
    [path.join(dir, 'missing.json'), /was not found/],
    [malformed, /has no "messages" list/],
  ]) {
    const server = createServer({
      config: {
        host: '127.0.0.1', port: 0, bookmarksPath: null, folderPath: FOLDER, alertsFeedPath: feedPath,
      },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/imports/alerts-file`);
      assert.equal(response.status, 422);
      const body = await response.json();
      assert.equal(body.error.code, 'IMPORT_FAILED');
      assert.match(body.error.message, pattern);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('GET /api/imports/alerts-file tolerates a UTF-8 byte-order mark on the feed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-feed-bom-'));
  const feedPath = path.join(dir, 'apptracker-alerts.json');
  const feed = JSON.stringify({ exportedAt: '2026-01-01T09:00:00.000Z', messages: [] });
  fs.writeFileSync(feedPath, `\uFEFF${feed}`, 'utf8');

  const server = createServer({
    config: {
      host: '127.0.0.1', port: 0, bookmarksPath: null, folderPath: FOLDER, alertsFeedPath: feedPath,
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/imports/alerts-file`);
    assert.equal(response.status, 200, 'a BOM written by Notepad or a sync tool must not break the feed');
    const { snapshot } = await response.json();
    assert.equal(snapshot.feed, feed, 'the BOM is stripped before the browser parses the text');
    assert.equal(snapshot.messageCount, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GET /api/imports/alerts-file pulls the feed from the Apps Script web app URL', async () => {
  const feed = JSON.stringify({ exportedAt: '2026-02-01T09:30:00.000Z', query: 'from:linkedin', messages: FEED_MESSAGES });
  await withFeedStub((req, res) => {
    if ((req.url ?? '').startsWith('/macros/s/deploy-1/exec')) {
      // Apps Script answers with a redirect to script.googleusercontent.com; the
      // server has to follow it the same way.
      res.writeHead(302, { Location: '/echo' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(feed);
  }, async ({ origin, seen }) => {
    await withAlertsServer({
      alertsFeedUrl: `${origin}/macros/s/deploy-1/exec`,
      alertsFeedToken: 's3cret',
      // Configured too, but the URL wins because it always reads the latest export.
      alertsFeedPath: path.join(os.tmpdir(), 'jobtracker-no-such-feed', 'apptracker-alerts.json'),
    }, async (base) => {
      const response = await fetch(`${base}/api/imports/alerts-file`);
      assert.equal(response.status, 200, 'the web app URL wins over a stale file path');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const raw = await response.text();
      const { snapshot } = JSON.parse(raw);
      assert.equal(snapshot.source, 'alerts_url');
      assert.equal(snapshot.urlHost, origin.replace('http://', ''), 'the snapshot names the host only');
      assert.equal(snapshot.exportedAt, '2026-02-01T09:30:00.000Z');
      assert.equal(snapshot.messageCount, 2);
      assert.equal(snapshot.feed, feed, 'the raw feed text is passed through untouched');
      assert.equal(raw.includes('s3cret'), false, 'the token never travels back to the browser');
      assert.equal(raw.includes('deploy-1'), false, 'the deployment path never travels back to the browser');
    });
    assert.equal(seen.length, 2, 'the redirect is followed exactly once');
    assert.equal(seen[0].pathname, '/macros/s/deploy-1/exec');
    assert.equal(seen[0].searchParams.get('token'), 's3cret', 'JOBTRACKER_ALERTS_TOKEN is sent as ?token=');
    assert.equal(seen[1].pathname, '/echo', 'the redirect target carries no token of its own');
  });
});

test('GET /api/imports/alerts-file answers 422 IMPORT_FAILED when the web app cannot serve the feed', async () => {
  const cases = [
    ['a sign-in page (access "Only myself")',
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>Sign in - Google Accounts</body></html>');
      },
      /Who has access/],
    ['a web app deployed from an older Code.gs without doGet',
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><head><title>Error</title></head><body><div>Script function not found: doGet</div></body></html>');
      },
      /Script function not found: doGet[\s\S]*Version: New version/],
    ['some other Google HTML page',
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>Error</title></head><body>Something went wrong</body></html>');
      },
      /a new version of Code\.gs/],
    ['a token refusal',
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'forbidden' }));
      },
      /CONFIG\.TOKEN/],
    ['an HTTP 500',
      (req, res) => {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('boom');
      },
      /HTTP 500/],
  ];
  for (const [label, handler, pattern] of cases) {
    await withFeedStub(handler, async ({ origin }) => {
      await withAlertsServer({ alertsFeedUrl: `${origin}/macros/s/deploy-1/exec` }, async (base) => {
        const response = await fetch(`${base}/api/imports/alerts-file`);
        assert.equal(response.status, 422, label);
        const body = await response.json();
        assert.equal(body.error.code, 'IMPORT_FAILED', label);
        assert.match(body.error.message, pattern, label);
        assert.equal(body.error.message.includes('deploy-1'), false, `${label}: the message names no deployment path`);
      });
    });
  }

  // A port nothing listens on: the answer says so instead of hanging.
  const closed = http.createServer((req, res) => res.end());
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const closedPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  await withAlertsServer({ alertsFeedUrl: `http://127.0.0.1:${closedPort}/exec` }, async (base) => {
    const response = await fetch(`${base}/api/imports/alerts-file`);
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.equal(body.error.code, 'IMPORT_FAILED');
    assert.match(body.error.message, /could not be reached/);
    assert.match(body.error.message, /JOBTRACKER_ALERTS_URL/);
  });
});

test('a missing bookmarks file answers 422 IMPORT_FAILED', async () => {
  const server = createServer({
    config: {
      host: '127.0.0.1',
      port: 0,
      bookmarksPath: path.join(os.tmpdir(), 'jobtracker-missing', 'Bookmarks'),
      folderPath: FOLDER,
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/imports/brave`);
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.equal(body.error.code, 'IMPORT_FAILED');
    assert.match(body.error.message, /was not found/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

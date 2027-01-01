import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_GMAIL_QUERY, loadConfig, parseEnvFile } from '../src/config.js';

test('parseEnvFile keeps only known keys and strips export, quotes and comments', () => {
  const parsed = parseEnvFile([
    '# a comment',
    'GMAIL_USER="me@example.com"',
    "GMAIL_APP_PASSWORD='abcd efgh ijkl mnop'",
    'export JOBTRACKER_PORT=5000',
    'JOBTRACKER_BOOKMARKS_FOLDER=Bookmarks bar/jobs # my folder',
    'SOME_OTHER_KEY=1',
    'not a pair',
    '',
  ].join('\n'));
  assert.deepEqual(parsed, {
    GMAIL_USER: 'me@example.com',
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
    JOBTRACKER_PORT: '5000',
    JOBTRACKER_BOOKMARKS_FOLDER: 'Bookmarks bar/jobs',
  });
  assert.deepEqual(parseEnvFile(null), {});
});

test('loadConfig reads the optional .env file, lets real env win and defaults gmail to unset', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-env-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, [
    'GMAIL_USER=file@example.com',
    'GMAIL_APP_PASSWORD=abcd efgh ijkl mnop',
    'JOBTRACKER_PORT=4400',
  ].join('\n'), 'utf8');
  try {
    const fromFile = loadConfig({}, { envFile });
    assert.equal(fromFile.port, 4400);
    assert.deepEqual(fromFile.gmail, {
      user: 'file@example.com',
      appPassword: 'abcdefghijklmnop',
      query: DEFAULT_GMAIL_QUERY,
    });

    const fromEnv = loadConfig({ GMAIL_USER: 'env@example.com', JOBTRACKER_PORT: '4401' }, { envFile });
    assert.equal(fromEnv.gmail.user, 'env@example.com', 'the real environment wins over the file');
    assert.equal(fromEnv.gmail.appPassword, 'abcdefghijklmnop', 'values only in the file still apply');
    assert.equal(fromEnv.port, 4401);

    const bare = loadConfig({}, { envFile: null });
    assert.equal(bare.host, '127.0.0.1');
    assert.equal(bare.port, 4317);
    assert.equal(bare.bookmarksPath, null);
    assert.equal(bare.folderPath, 'Bookmarks bar/jobs');
    assert.deepEqual(bare.gmail, { user: '', appPassword: '', query: DEFAULT_GMAIL_QUERY });

    const custom = loadConfig({ JOBTRACKER_GMAIL_QUERY: ' from:linkedin newer_than:1d ' }, { envFile: null });
    assert.equal(custom.gmail.query, 'from:linkedin newer_than:1d');

    const missing = loadConfig({}, { envFile: path.join(dir, 'missing.env') });
    assert.equal(missing.gmail.user, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadConfig still refuses a non-loopback host and a bad port', () => {
  assert.throws(() => loadConfig({ JOBTRACKER_HOST: '0.0.0.0' }, { envFile: null }), /loopback/);
  assert.throws(() => loadConfig({ JOBTRACKER_PORT: 'abc' }, { envFile: null }), /JOBTRACKER_PORT/);
});

test('JOBTRACKER_ALERTS_FILE is optional, read from .env, and %VAR% / ~ are expanded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-alerts-env-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, 'JOBTRACKER_ALERTS_FILE="%LOCALAPPDATA%\\AppTracker\\apptracker-alerts.json"\n', 'utf8');
  try {
    const bare = loadConfig({}, { envFile: null });
    assert.equal(bare.alertsFeedPath, null, 'no feed configured means the endpoint answers 501');

    const blank = loadConfig({ JOBTRACKER_ALERTS_FILE: '   ' }, { envFile: null });
    assert.equal(blank.alertsFeedPath, null);

    const fromFile = loadConfig({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, { envFile });
    assert.equal(fromFile.alertsFeedPath, 'C:\\Users\\me\\AppData\\Local\\AppTracker\\apptracker-alerts.json');

    const fromEnv = loadConfig(
      { JOBTRACKER_ALERTS_FILE: '~\\Drive\\apptracker-alerts.json', USERPROFILE: 'C:\\Users\\me' },
      { envFile: null },
    );
    assert.equal(fromEnv.alertsFeedPath, path.join('C:\\Users\\me', 'Drive\\apptracker-alerts.json'));

    assert.equal(parseEnvFile(fs.readFileSync(envFile, 'utf8')).JOBTRACKER_ALERTS_FILE,
      '%LOCALAPPDATA%\\AppTracker\\apptracker-alerts.json', 'the key is allowed in a .env file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JOBTRACKER_ALERTS_URL is optional, validated, and both web-app keys are allowed in .env', () => {
  const bare = loadConfig({}, { envFile: null });
  assert.equal(bare.alertsFeedUrl, null, 'no feed URL means the file path or 501 applies');
  assert.equal(bare.alertsFeedToken, null);

  const blank = loadConfig({ JOBTRACKER_ALERTS_URL: '   ', JOBTRACKER_ALERTS_TOKEN: '  ' }, { envFile: null });
  assert.equal(blank.alertsFeedUrl, null);
  assert.equal(blank.alertsFeedToken, null);

  const url = 'https://script.google.com/macros/s/AKfycb-test-deployment/exec';
  const fromEnv = loadConfig(
    { JOBTRACKER_ALERTS_URL: ` ${url} `, JOBTRACKER_ALERTS_TOKEN: ' s3cret ' },
    { envFile: null },
  );
  assert.equal(fromEnv.alertsFeedUrl, url, 'surrounding whitespace is trimmed');
  assert.equal(fromEnv.alertsFeedToken, 's3cret');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobtracker-alerts-url-env-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, [
    `JOBTRACKER_ALERTS_URL=${url}`,
    'JOBTRACKER_ALERTS_TOKEN=from-file',
  ].join('\n'), 'utf8');
  try {
    const fromFile = loadConfig({}, { envFile });
    assert.equal(fromFile.alertsFeedUrl, url);
    assert.equal(fromFile.alertsFeedToken, 'from-file');
    assert.equal(parseEnvFile(fs.readFileSync(envFile, 'utf8')).JOBTRACKER_ALERTS_URL, url,
      'the key is allowed in a .env file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  assert.throws(
    () => loadConfig({ JOBTRACKER_ALERTS_URL: 'script.google.com/macros/s/x/exec' }, { envFile: null }),
    /JOBTRACKER_ALERTS_URL/,
    'a URL without a scheme is refused at startup',
  );
  assert.throws(
    () => loadConfig({ JOBTRACKER_ALERTS_URL: 'ftp://example.com/feed' }, { envFile: null }),
    /JOBTRACKER_ALERTS_URL/,
  );
  assert.throws(
    () => loadConfig({ JOBTRACKER_ALERTS_URL: 'not a url?token=leak-me' }, { envFile: null }),
    (err) => !String(err.message).includes('leak-me'),
    'the startup error never echoes a token that sat in the query string',
  );
});

test('the extraction retrieval endpoint is off unless JOBTRACKER_EXTRACT_API_URL is set', () => {
  const bare = loadConfig({}, { envFile: null });
  assert.deepEqual(bare.extract, { apiUrl: null, apiKey: '', }, 'the bundled TF-IDF score is the default');

  const set = loadConfig({
    JOBTRACKER_EXTRACT_API_URL: 'https://extract.example/rank',
    JOBTRACKER_EXTRACT_API_KEY: 'secret',
  }, { envFile: null });
  assert.equal(set.extract.apiUrl, 'https://extract.example/rank');
  assert.equal(set.extract.apiKey, 'secret');

  assert.throws(
    () => loadConfig({ JOBTRACKER_EXTRACT_API_URL: 'ftp://extract.example/rank' }, { envFile: null }),
    /JOBTRACKER_EXTRACT_API_URL/,
  );
});

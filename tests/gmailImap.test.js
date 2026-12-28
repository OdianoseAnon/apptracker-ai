import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { isGmailConfigured, quoteImap, readGmailAlerts } from '../src/import/gmailImap.js';
import { ImportError } from '../src/domain/errors.js';

const NOW = '2026-01-05T09:00:00.000Z';
const USER = 'jobseeker@example.com';
const PASSWORD = 'app-password';

const MESSAGE_ONE = [
  'From: LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
  'Subject: 2 new jobs for you',
  'Date: Mon, 5 Jan 2026 08:00:00 +0000',
  'Content-Type: text/plain; charset="UTF-8"',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Data Analyst',
  'https://www.linkedin.com/jobs/view/3928123456/?trk=3Dalert&refId=3Dx',
  'Acme Corp =C2=B7 New York, NY',
  'Salary: $120,000 - $150,000',
  'We do not sponsor visas.',
].join('\r\n');

const MESSAGE_TWO = [
  'From: ZipRecruiter <alerts@ziprecruiter.com>',
  'Subject: New jobs for you',
  'Date: Mon, 5 Jan 2026 08:30:00 +0000',
  'Content-Type: text/plain; charset="UTF-8"',
  '',
  'Reporting Analyst',
  'https://www.ziprecruiter.com/c/Litware/Job/Reporting-Analyst/-in-Remote?lvk=1',
  'Company: Litware',
  'Location: Remote',
  'Visa sponsorship available',
].join('\r\n');

const MESSAGE_DUPLICATE = MESSAGE_ONE.replace('trk=3Dalert', 'trk=3Dother&utm_source=3Ddigest');

/**
 * A tiny IMAP server that speaks just enough of the protocol for the reader:
 * greeting, LOGIN, EXAMINE, UID SEARCH, UID FETCH with a literal and LOGOUT.
 * Every command line the client sends is recorded in `received`.
 * @param {{ messages?: { uid: string, raw: string }[], silent?: boolean }} [options]
 */
async function startFakeGmail({ messages = [{ uid: '101', raw: MESSAGE_ONE }], silent = false } = {}) {
  const received = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    if (silent) return;
    socket.write('* OK [CAPABILITY IMAP4rev1] fake Gmail ready\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        handle(socket, line);
      }
    });
    socket.on('error', () => {});
  });

  /** @param {import('node:net').Socket} socket @param {string} line */
  function handle(socket, line) {
    received.push(line);
    const space = line.indexOf(' ');
    const tag = line.slice(0, space);
    const command = line.slice(space + 1);

    if (/^LOGIN\b/i.test(command)) {
      const ok = command === `LOGIN "${USER}" "${PASSWORD}"`;
      socket.write(ok ? `${tag} OK logged in\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
      return;
    }
    if (/^EXAMINE\b/i.test(command)) {
      socket.write(`* ${messages.length} EXISTS\r\n`);
      socket.write(`${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
      return;
    }
    if (/^UID SEARCH\b/i.test(command)) {
      socket.write(`* SEARCH ${messages.map((message) => message.uid).join(' ')}\r\n`);
      socket.write(`${tag} OK SEARCH completed\r\n`);
      return;
    }
    if (/^UID FETCH\b/i.test(command)) {
      const wanted = (command.split(' ')[2] ?? '').split(',');
      let sequence = 0;
      for (const message of messages) {
        if (!wanted.includes(message.uid)) continue;
        sequence += 1;
        socket.write(`* ${sequence} FETCH (UID ${message.uid} BODY[] {${Buffer.byteLength(message.raw, 'utf8')}}\r\n`);
        socket.write(message.raw);
        socket.write(')\r\n');
      }
      socket.write(`${tag} OK FETCH completed\r\n`);
      return;
    }
    if (/^LOGOUT\b/i.test(command)) {
      socket.write('* BYE goodbye\r\n');
      socket.write(`${tag} OK LOGOUT completed\r\n`);
      socket.end();
      return;
    }
    socket.write(`${tag} BAD unknown command\r\n`);
  }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    received,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
    }),
  };
}

/**
 * @param {number} port
 * @param {Record<string, any>} [gmail]
 * @param {{ timeoutMs?: number }} [extra]
 */
function reader(port, gmail = { user: USER, appPassword: PASSWORD }, extra = {}) {
  return readGmailAlerts({
    gmail,
    host: '127.0.0.1',
    port,
    secure: false,
    connect: (options) => net.connect({ host: options.host, port: options.port }),
    now: NOW,
    ...extra,
  });
}

test('isGmailConfigured needs both values and quoteImap escapes IMAP strings', () => {
  assert.equal(isGmailConfigured({ user: 'a@b.c', appPassword: 'x' }), true);
  assert.equal(isGmailConfigured({ user: 'a@b.c', appPassword: '   ' }), false);
  assert.equal(isGmailConfigured({ user: '', appPassword: 'x' }), false);
  assert.equal(isGmailConfigured(null), false);
  assert.equal(quoteImap('a "b" \\c'), '"a \\"b\\" \\\\c"');
  assert.equal(quoteImap('line\r\nbreak'), '"line break"');
});

test('readGmailAlerts reads the inbox through a fake IMAP server and parses the alert', async () => {
  const fake = await startFakeGmail();
  try {
    const snapshot = await reader(fake.port);

    assert.equal(snapshot.source, 'gmail');
    assert.equal(snapshot.mailbox, 'INBOX');
    assert.equal(snapshot.readAt, NOW);
    assert.equal(snapshot.messageCount, 1);
    assert.equal(snapshot.messages[0].subject, '2 new jobs for you');
    assert.equal(snapshot.messages[0].board, 'linkedin');
    assert.equal(snapshot.items.length, 1);

    const [item] = snapshot.items;
    assert.equal(item.url, 'https://www.linkedin.com/jobs/view/3928123456/');
    assert.equal(item.title, 'Data Analyst');
    assert.equal(item.company, 'Acme Corp');
    assert.equal(item.location, 'New York, NY');
    assert.equal(item.salaryText, '$120,000 - $150,000');
    assert.equal(item.sponsorshipStatus, 'unlikely');
    assert.equal(item.sponsorEvidence, 'We do not sponsor');
    assert.equal(item.sourceBoard, 'linkedin');

    const commands = fake.received.map((line) => line.slice(line.indexOf(' ') + 1));
    assert.equal(commands[0], `LOGIN "${USER}" "${PASSWORD}"`);
    assert.equal(commands.includes('EXAMINE "INBOX"'), true, 'the mailbox is opened read-only');
    assert.equal(commands.some((command) => command.includes('BODY.PEEK[]')), true, 'messages are peeked, not marked as read');
    assert.equal(commands.some((command) => /X-GM-RAW/.test(command) && /newer_than:7d/.test(command)), true, 'the default alert search runs');
    for (const command of commands) {
      assert.equal(/\b(?:STORE|APPEND|EXPUNGE|COPY|MOVE|DELETE|SELECT)\b/i.test(command), false, `no writing command: ${command}`);
    }
  } finally {
    await fake.close();
  }
});

test('the snapshot never carries the credentials', async () => {
  const fake = await startFakeGmail();
  try {
    const snapshot = await reader(fake.port, { user: USER, appPassword: 'app-password', query: 'from:linkedin newer_than:1d' });
    const text = JSON.stringify(snapshot);
    assert.equal(text.includes(PASSWORD), false, 'the app password is not in the answer');
    assert.equal(text.includes(USER), false, 'the mailbox address is not in the answer');
    assert.equal(snapshot.query, 'from:linkedin newer_than:1d');
    const search = fake.received.find((line) => /UID SEARCH/.test(line));
    assert.equal(search.includes('X-GM-RAW "from:linkedin newer_than:1d"'), true);
  } finally {
    await fake.close();
  }
});

test('several messages are fetched, deduplicated across messages and capped by maxMessages', async () => {
  const fake = await startFakeGmail({
    messages: [
      { uid: '101', raw: MESSAGE_ONE },
      { uid: '102', raw: MESSAGE_DUPLICATE },
      { uid: '103', raw: MESSAGE_TWO },
    ],
  });
  try {
    const snapshot = await reader(fake.port, { user: USER, appPassword: PASSWORD });
    assert.equal(snapshot.messageCount, 3);
    assert.deepEqual(snapshot.items.map((item) => item.url), [
      'https://www.linkedin.com/jobs/view/3928123456/',
      'https://www.ziprecruiter.com/c/Litware/Job/Reporting-Analyst/-in-Remote',
    ]);
    assert.equal(snapshot.messages[1].items.length, 0, 'the repeated job is not imported twice');
    assert.equal(snapshot.items[1].company, 'Litware');
    assert.equal(snapshot.items[1].sponsorshipStatus, 'likely');

    const capped = await reader(fake.port, { user: USER, appPassword: PASSWORD }, { maxMessages: 1 });
    assert.equal(capped.messageCount, 1);
    const fetches = fake.received.filter((line) => /UID FETCH/.test(line));
    assert.equal(fetches[fetches.length - 1].includes('UID FETCH 103 (BODY.PEEK[])'), true, 'only the newest alert is fetched');
  } finally {
    await fake.close();
  }
});

test('a spaced app password is accepted and a wrong one fails without leaking it', async () => {
  const fake = await startFakeGmail();
  try {
    const spaced = await reader(fake.port, { user: USER, appPassword: ' app- password ' });
    assert.equal(spaced.items.length, 1, 'spaces pasted with the app password are ignored');

    const wrongPassword = 'wrong-secret-value';
    await assert.rejects(
      reader(fake.port, { user: USER, appPassword: wrongPassword }),
      (error) => {
        assert.ok(error instanceof ImportError);
        assert.equal(error.code, 'GMAIL_AUTH_FAILED', 'a rejected login is its own code so the route can answer authRequired');
        assert.match(error.message, /rejected the login/);
        assert.equal(error.message.includes(wrongPassword), false, 'the password never appears in an error');
        return true;
      },
    );
  } finally {
    await fake.close();
  }
});

test('the reader answers GMAIL_NOT_CONFIGURED without a user or password, and times out cleanly', async () => {
  await assert.rejects(
    readGmailAlerts({ gmail: { user: '', appPassword: '' } }),
    (error) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'GMAIL_NOT_CONFIGURED');
      return true;
    },
  );

  const silent = await startFakeGmail({ silent: true });
  try {
    await assert.rejects(reader(silent.port, undefined, { timeoutMs: 150 }), (error) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'IMPORT_FAILED');
      assert.match(error.message, /did not answer|closed/i);
      return true;
    });
  } finally {
    await silent.close();
  }
});


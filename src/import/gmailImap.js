/**
 * Optional Gmail reader: fetch the job-alert emails from an inbox and hand
 * them back as the same parsed snapshot the browser already knows how to merge.
 *
 * This is a hand-rolled, read-only IMAP client on top of `node:tls` - no npm
 * dependency, no OAuth dance, no database. It opens the mailbox with EXAMINE
 * (read-only), reads messages with `BODY.PEEK[]` so nothing is marked as read,
 * and never sends STORE, APPEND, EXPUNGE or any other writing command.
 *
 * The app password is used for the LOGIN command and nowhere else: it is never
 * logged, never returned in the snapshot and never written to disk.
 */

import net from 'node:net';
import tls from 'node:tls';
import { nowIso } from '../domain/dates.js';
import { parseEmailMessage } from '../domain/emailMessage.js';
import { parseAlertText } from '../domain/alertParser.js';
import { ImportError } from '../domain/errors.js';

export const GMAIL_HOST = 'imap.gmail.com';
export const GMAIL_PORT = 993;
export const DEFAULT_GMAIL_QUERY = '(from:linkedin OR from:ziprecruiter OR from:migratemate OR from:realanalystjobs OR from:handshake OR from:jobright.ai) newer_than:7d';

/** Newest alerts read in one request; a week of alerts fits easily. */
const MAX_MESSAGES = 25;
const TIMEOUT_MS = 20000;
const NOT_CONFIGURED_MESSAGE = 'Set GMAIL_USER and GMAIL_APP_PASSWORD in .env (or the environment) to pull job alerts from Gmail.';

/**
 * @param {unknown} gmail the `gmail` part of the configuration
 * @returns {boolean} true when both the user and the app password are set
 */
export function isGmailConfigured(gmail) {
  if (gmail === null || typeof gmail !== 'object') return false;
  const user = typeof gmail.user === 'string' ? gmail.user.trim() : '';
  const password = typeof gmail.appPassword === 'string' ? gmail.appPassword.replace(/\s+/g, '') : '';
  return user !== '' && password !== '';
}

/**
 * Quote one IMAP string argument (an IMAP quoted string, not a literal).
 * @param {string} value
 * @returns {string} the argument with backslashes and quotes escaped
 */
export function quoteImap(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
}

/**
 * @param {{ host: string, port: number, secure: boolean }} options
 * @returns {import('node:net').Socket} a TLS socket to Gmail, or a plain one for tests
 */
export function defaultConnect({ host, port, secure }) {
  return secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
}

/**
 * The byte-level reader: turns socket chunks into `line` and `literal` events.
 * IMAP announces a literal by ending a line with `{123}`; the next 123 bytes
 * are the literal, so lengths are counted in bytes rather than characters.
 */
class ImapChannel {
  /**
   * @param {import('node:net').Socket} socket
   * @param {number} timeoutMs
   */
  constructor(socket, timeoutMs) {
    this.socket = socket;
    this.events = [];
    this.readers = [];
    this.failure = null;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on('error', () => this.fail(new Error('the Gmail connection failed')));
    socket.on('close', () => this.fail(new Error('Gmail closed the connection')));
    socket.on('timeout', () => this.fail(new Error('Gmail did not answer in time')));
    if (typeof socket.setTimeout === 'function') socket.setTimeout(timeoutMs);
  }

  /** @param {string} text one command line, CRLF included */
  write(text) {
    this.socket.write(text);
  }

  /** @param {Error} error */
  fail(error) {
    if (this.failure !== null) return;
    this.failure = error;
    this.wake();
    try {
      this.socket.destroy();
    } catch {
      // The socket is already gone.
    }
  }

  wake() {
    while (this.readers.length > 0 && (this.events.length > 0 || this.failure !== null)) {
      const reader = this.readers.shift();
      if (this.events.length > 0) reader.resolve(this.events.shift());
      else reader.reject(this.failure);
    }
  }

  drain() {
    this.parseEvents();
    this.wake();
  }

  parseEvents() {
    for (;;) {
      if (this.buffer.length === 0) return;
      const text = this.buffer.toString('latin1');
      const end = text.indexOf('\r\n');
      if (end < 0) return;
      const line = text.slice(0, end);
      const literal = /\{(\d+)\}$/.exec(line);
      if (literal !== null) {
        const size = Number(literal[1]);
        const start = end + 2;
        if (this.buffer.length < start + size) return;
        this.events.push({ type: 'line', text: line });
        this.events.push({ type: 'literal', data: Buffer.from(this.buffer.subarray(start, start + size)) });
        this.buffer = this.buffer.subarray(start + size);
        continue;
      }
      this.events.push({ type: 'line', text: line });
      this.buffer = this.buffer.subarray(end + 2);
    }
  }

  /** @returns {Promise<{ type: 'line', text: string } | { type: 'literal', data: Buffer }>} */
  next() {
    if (this.events.length > 0) return Promise.resolve(this.events.shift());
    if (this.failure !== null) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.readers.push({ resolve, reject });
    });
  }
}

/** One tagged IMAP command at a time, resolved when its own tag answers. */
class ImapSession {
  /** @param {ImapChannel} channel */
  constructor(channel) {
    this.channel = channel;
    this.counter = 0;
  }

  /**
   * @param {string} text the command without its tag (no CRLF)
   * @returns {Promise<{ status: string, events: { type: string, text?: string, data?: Buffer }[] }>}
   */
  async command(text) {
    this.counter += 1;
    const tag = `A${this.counter}`;
    this.channel.write(`${tag} ${text}\r\n`);
    const events = [];
    for (;;) {
      const event = await this.channel.next();
      if (event.type === 'line' && event.text.startsWith(`${tag} `)) {
        return { status: event.text.slice(tag.length + 1).trim(), events };
      }
      events.push(event);
    }
  }
}

/** @param {{ type: string, text?: string }[]} events @returns {string[]} the untagged lines */
function lineTextsOf(events) {
  return events.filter((event) => event.type === 'line').map((event) => event.text ?? '');
}

/**
 * @param {string[]} lines the untagged lines of a `UID SEARCH` answer
 * @returns {string[]} the message ids, in server order
 */
function uidsOf(lines) {
  const uids = [];
  for (const line of lines) {
    if (!/^\* SEARCH\b/i.test(line)) continue;
    for (const token of line.replace(/^\* SEARCH\b/i, '').trim().split(/\s+/)) {
      if (/^\d+$/.test(token)) uids.push(token);
    }
  }
  return uids;
}

/** A FETCH response line that names the message it is about. */
const FETCH_UID_LINE = /^\* \d+ FETCH \(.*\bUID (\d+)\b/i;

/**
 * Pair every fetched body with the UID printed on the line that announced it.
 * @param {{ type: string, text?: string, data?: Buffer }[]} events
 * @returns {{ uid: string, raw: Buffer }[]}
 */
function rawMessagesOf(events) {
  const messages = [];
  let pendingUid = null;
  for (const event of events) {
    if (event.type === 'line') {
      const match = FETCH_UID_LINE.exec(event.text ?? '');
      if (match !== null) pendingUid = match[1];
      continue;
    }
    if (pendingUid !== null && event.data !== undefined) messages.push({ uid: pendingUid, raw: event.data });
    pendingUid = null;
  }
  return messages;
}

/**
 * Read the job-alert emails from Gmail and parse them with the same parser the
 * browser uses for pasted alerts.
 *
 * The connection is read-only end to end: `EXAMINE` opens the mailbox without
 * write permission, `BODY.PEEK[]` leaves the `\Seen` flag alone, and no
 * mailbox-changing command is ever sent.
 * @param {{
 *   gmail: { user: string, appPassword: string, query?: string },
 *   host?: string, port?: number, secure?: boolean, connect?: Function,
 *   timeoutMs?: number, maxMessages?: number, now?: string,
 * }} options
 * @returns {Promise<{
 *   source: 'gmail', mailbox: string, query: string, readAt: string, messageCount: number,
 *   messages: { uid: string, from: string, subject: string, date: string, board: string, items: Record<string, any>[] }[],
 *   items: Record<string, any>[],
 * }>} the snapshot the browser merges; it never contains the credentials
 * @throws {ImportError} GMAIL_NOT_CONFIGURED (unused by the route, which answers 501),
 *   GMAIL_AUTH_FAILED when the login is rejected (the route answers 422 with
 *   `authRequired: true` so the browser can degrade quietly), or IMPORT_FAILED when
 *   the search or the connection fails
 */
export async function readGmailAlerts(options = {}) {
  const settings = options !== null && typeof options === 'object' ? options : {};
  const gmail = settings.gmail !== null && typeof settings.gmail === 'object' ? settings.gmail : null;
  if (!isGmailConfigured(gmail)) {
    throw new ImportError('GMAIL_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
  }

  const host = typeof settings.host === 'string' && settings.host !== '' ? settings.host : GMAIL_HOST;
  const port = Number.isInteger(settings.port) ? settings.port : GMAIL_PORT;
  const secure = settings.secure !== false;
  const connect = typeof settings.connect === 'function' ? settings.connect : defaultConnect;
  const timeoutMs = Number.isInteger(settings.timeoutMs) && settings.timeoutMs > 0 ? settings.timeoutMs : TIMEOUT_MS;
  const maxMessages = Number.isInteger(settings.maxMessages) && settings.maxMessages > 0 ? settings.maxMessages : MAX_MESSAGES;
  const query = typeof gmail.query === 'string' && gmail.query.trim() !== '' ? gmail.query.trim() : DEFAULT_GMAIL_QUERY;
  const now = typeof settings.now === 'string' && settings.now !== '' ? settings.now : nowIso();
  const user = gmail.user.trim();
  const appPassword = gmail.appPassword.replace(/\s+/g, '');

  let socket;
  try {
    socket = connect({ host, port, secure });
  } catch {
    throw new ImportError('IMPORT_FAILED', 'Could not open a Gmail connection. Check your internet connection and try again.');
  }

  const channel = new ImapChannel(socket, timeoutMs);
  const session = new ImapSession(channel);
  try {
    await channel.next();
    const login = await session.command(`LOGIN ${quoteImap(user)} ${quoteImap(appPassword)}`);
    if (!/^OK\b/i.test(login.status)) {
      throw new ImportError('GMAIL_AUTH_FAILED', 'Gmail rejected the login. Check GMAIL_USER and the app password in .env.');
    }

    const selected = await session.command('EXAMINE "INBOX"');
    if (!/^OK\b/i.test(selected.status)) {
      throw new ImportError('IMPORT_FAILED', 'Gmail would not open the inbox for reading.');
    }

    const search = await session.command(`UID SEARCH X-GM-RAW ${quoteImap(query)}`);
    if (!/^OK\b/i.test(search.status)) {
      throw new ImportError('IMPORT_FAILED', 'Gmail refused the job-alert search.');
    }

    const uids = uidsOf(lineTextsOf(search.events)).slice(-maxMessages);
    let rawMessages = [];
    if (uids.length > 0) {
      const fetched = await session.command(`UID FETCH ${uids.join(',')} (BODY.PEEK[])`);
      if (!/^OK\b/i.test(fetched.status)) {
        throw new ImportError('IMPORT_FAILED', 'Gmail refused to send the alert messages.');
      }
      rawMessages = rawMessagesOf(fetched.events);
    }

    try {
      await session.command('LOGOUT');
    } catch {
      // The reader is finished either way.
    }

    const items = [];
    const seen = new Set();
    const messages = [];
    for (const message of rawMessages) {
      const parsed = parseEmailMessage(message.raw.toString('utf8'));
      if (parsed.text.trim() === '') continue;
      const alert = parseAlertText(parsed.text, { from: parsed.from, subject: parsed.subject, date: parsed.date });
      const kept = [];
      for (const item of alert.items) {
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        kept.push(item);
        items.push(item);
      }
      messages.push({
        uid: message.uid,
        from: parsed.from,
        subject: parsed.subject,
        date: parsed.date,
        board: alert.board,
        items: kept,
      });
    }

    return {
      source: 'gmail',
      mailbox: 'INBOX',
      query,
      readAt: now,
      messageCount: messages.length,
      messages,
      items,
    };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    const detail = error instanceof Error ? error.message : 'unknown error';
    throw new ImportError('IMPORT_FAILED', `The Gmail reader failed: ${detail}`);
  } finally {
    try {
      socket.destroy();
    } catch {
      // Already closed.
    }
  }
}

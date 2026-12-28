/**
 * Raw email decoding: headers, encoded words, quoted-printable, base64, MIME
 * multipart bodies and HTML-to-text.
 *
 * Everything here is pure string and byte work - no fs, no network, no clock -
 * because the same module runs in the browser (dropped `.eml` files) and in
 * Node (the optional Gmail reader). Nothing here fetches anything.
 */

/** Longest message that gets decoded; anything past this is ignored. */
const MAX_MESSAGE_CHARS = 512 * 1024;

/** Header values kept after decoding (subjects and senders are short). */
const MAX_HEADER_CHARS = 300;

/** Charsets whose bytes match JavaScript code units, so no TextDecoder is needed. */
const UTF8_LABELS = new Set(['utf-8', 'utf8', 'us-ascii', 'ascii', '']);

/**
 * @param {string} binary a string of one character per byte (atob output)
 * @returns {Uint8Array} the bytes
 */
function bytesFromBinary(binary) {
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index) & 0xff;
  return bytes;
}

/**
 * @param {Uint8Array} bytes raw bytes
 * @param {string} [charset] the charset named by the message
 * @returns {string} the decoded text; invalid bytes become U+FFFD
 */
function decodeBytes(bytes, charset) {
  const label = typeof charset === 'string' ? charset.trim().toLowerCase() : '';
  try {
    return new TextDecoder(label === '' ? 'utf-8' : label).decode(bytes);
  } catch {
    try {
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      return '';
    }
  }
}

/**
 * @param {unknown} text base64 text, line breaks allowed
 * @returns {Uint8Array | null} the bytes, or null when the text is not base64
 */
export function decodeBase64Bytes(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    return bytesFromBinary(atob(padded));
  } catch {
    return null;
  }
}

/**
 * @param {unknown} text quoted-printable text; soft line breaks are dropped
 * @returns {Uint8Array} the bytes it describes
 */
export function decodeQuotedPrintableBytes(text) {
  const source = String(text).replace(/=\r?\n/g, '');
  const bytes = [];
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '=' && index + 2 < source.length) {
      const hex = source.slice(index + 1, index + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        index += 2;
        continue;
      }
    }
    bytes.push(source.charCodeAt(index) & 0xff);
  }
  return new Uint8Array(bytes);
}

/**
 * RFC 2047 encoded words (`=?utf-8?B?...?=` and `=?utf-8?Q?...?=`), decoded.
 * Anything that is not an encoded word is left exactly as it was.
 * @param {unknown} value
 * @returns {string}
 */
export function decodeEncodedWords(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (match, charset, encoding, text) => {
    const bytes = encoding.toLowerCase() === 'b'
      ? decodeBase64Bytes(text)
      : decodeQuotedPrintableBytes(text.replace(/_/g, ' '));
    if (bytes === null) return match;
    return decodeBytes(bytes, charset);
  });
}

/**
 * Parse one header block. Continuation lines are unfolded, names are
 * lowercased and the first occurrence of a name wins.
 * @param {string} block everything before the first blank line
 * @returns {Record<string, string>}
 */
export function parseHeaderBlock(block) {
  const headers = {};
  const unfolded = String(block).replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name === '' || Object.hasOwn(headers, name)) continue;
    headers[name] = line.slice(colon + 1).trim();
  }
  return headers;
}

/**
 * @param {unknown} value a Content-Type header value
 * @returns {{ type: string, params: Record<string, string> }} the lowercased type and its parameters
 */
function parseContentType(value) {
  const parts = String(value ?? 'text/plain').split(';');
  const type = parts[0].trim().toLowerCase() || 'text/plain';
  const params = {};
  for (const part of parts.slice(1)) {
    const equals = part.indexOf('=');
    if (equals <= 0) continue;
    const key = part.slice(0, equals).trim().toLowerCase();
    let val = part.slice(equals + 1).trim();
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  return { type, params };
}

/**
 * @param {string} body a multipart body
 * @param {string} boundary the boundary parameter without the leading dashes
 * @returns {string[]} the raw parts, markers removed
 */
function splitMultipart(body, boundary) {
  const marker = `--${boundary}`;
  const parts = [];
  let current = null;
  for (const line of String(body).split(/\r?\n/)) {
    if (line.startsWith(marker)) {
      if (current !== null) parts.push(current.join('\r\n'));
      if (line.startsWith(`${marker}--`)) {
        current = null;
        break;
      }
      current = [];
      continue;
    }
    if (current !== null) current.push(line);
  }
  if (current !== null) parts.push(current.join('\r\n'));
  return parts;
}

/**
 * @param {string} raw one MIME part or a whole message
 * @returns {{ headers: Record<string, string>, body: string }}
 */
function splitPart(raw) {
  const text = String(raw);
  const blank = /\r?\n\r?\n/.exec(text);
  if (blank === null) return { headers: parseHeaderBlock(''), body: text };
  return {
    headers: parseHeaderBlock(text.slice(0, blank.index)),
    body: text.slice(blank.index + blank[0].length),
  };
}

/**
 * Decode one part (recursing into multiparts) down to its text bodies.
 * Attachments are ignored: a receipt attached to an alert adds nothing.
 * @param {Record<string, string>} headers
 * @param {string} body
 * @returns {{ plain: string, html: string }}
 */
function bodyPartOf(headers, body) {
  const contentType = parseContentType(headers['content-type']);
  const encoding = String(headers['content-transfer-encoding'] ?? '').trim().toLowerCase();
  const disposition = String(headers['content-disposition'] ?? '').trim().toLowerCase();

  if (
    contentType.type.startsWith('multipart/')
    && typeof contentType.params.boundary === 'string'
    && contentType.params.boundary !== ''
  ) {
    const decoded = splitMultipart(body, contentType.params.boundary)
      .map((raw) => splitPart(raw))
      .map((part) => bodyPartOf(part.headers, part.body));
    const plain = decoded.find((part) => part.plain.trim() !== '');
    const html = decoded.find((part) => part.html.trim() !== '');
    return { plain: plain === undefined ? '' : plain.plain, html: html === undefined ? '' : html.html };
  }

  if (disposition.startsWith('attachment')) return { plain: '', html: '' };

  const charset = typeof contentType.params.charset === 'string' ? contentType.params.charset : '';
  let text;
  if (encoding === 'base64') {
    const bytes = decodeBase64Bytes(body);
    text = bytes === null ? '' : decodeBytes(bytes, charset);
  } else if (encoding === 'quoted-printable') {
    text = decodeBytes(decodeQuotedPrintableBytes(body), charset);
  } else if (UTF8_LABELS.has(charset.trim().toLowerCase())) {
    text = body;
  } else {
    text = decodeBytes(bytesFromBinary(body), charset);
  }

  if (contentType.type === 'text/html') return { plain: '', html: text };
  if (contentType.type === 'text/plain') return { plain: text, html: '' };
  return { plain: '', html: '' };
}

/** Named entities worth knowing; numeric entities are handled separately. */
const NAMED_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '-', mdash: '-', hellip: '...', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"',
  copy: '(c)', reg: '(r)', trade: '(tm)', bull: '-', middot: '-',
});

/**
 * @param {string} text text that may contain HTML entities
 * @returns {string} the text with entities decoded
 */
export function decodeHtmlEntities(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? match : named;
  });
}

/**
 * @param {string} attrs the attribute text of an anchor tag
 * @returns {string} the decoded href, or "" when there is none
 */
function hrefOf(attrs) {
  const match = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(String(attrs));
  if (match === null) return '';
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
}

/** Tags that end a line of text. */
const BLOCK_TAGS = 'p|div|tr|li|h[1-6]|table|section|article|header|footer|ul|ol|blockquote';

/**
 * Turn an HTML email body into plain text. Every anchor becomes its label on
 * one line and its href on the next line, so a job link keeps the title the
 * alert gave it; block tags become line breaks; scripts, styles, comments and
 * the head are dropped.
 * @param {unknown} html
 * @returns {string} text with one trimmed, non-empty line per line
 */
export function htmlToText(html) {
  if (typeof html !== 'string' || html === '') return '';
  let text = html.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  text = text.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (match, attrs, inner) => {
    const href = hrefOf(attrs);
    const label = decodeHtmlEntities(String(inner).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (href === '') return label;
    return label === '' ? `\n${href}\n` : `\n${label}\n${href}\n`;
  });
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(new RegExp(`</(?:${BLOCK_TAGS})\\s*>`, 'gi'), '\n');
  text = text.replace(new RegExp(`<(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n');
  text = text.replace(/<\/?(?:td|th)\b[^>]*>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/**
 * Decode a raw RFC 5322 message (an `.eml` file or an IMAP `BODY[]` literal).
 * @param {unknown} raw the whole message as text
 * @returns {{ from: string, subject: string, date: string, text: string }} the
 *   decoded headers and the plain-text body (HTML converted when there is no
 *   plain-text part)
 */
export function parseEmailMessage(raw) {
  const empty = { from: '', subject: '', date: '', text: '' };
  if (typeof raw !== 'string' || raw.trim() === '') return empty;
  const input = raw.length > MAX_MESSAGE_CHARS ? raw.slice(0, MAX_MESSAGE_CHARS) : raw;

  const blank = /\r?\n\r?\n/.exec(input);
  const headers = blank === null ? {} : parseHeaderBlock(input.slice(0, blank.index));
  const body = blank === null ? input : input.slice(blank.index + blank[0].length);

  const part = bodyPartOf(headers, body);
  const text = part.plain.trim() !== '' ? part.plain : htmlToText(part.html);
  const cleanHeader = (value) => decodeEncodedWords(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_HEADER_CHARS);

  return {
    from: cleanHeader(headers.from),
    subject: cleanHeader(headers.subject),
    date: String(headers.date ?? '').trim().slice(0, 100),
    text,
  };
}

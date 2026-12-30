/**
 * Read the text out of a PDF, with nothing but Node's own `zlib`.
 *
 * A posting saved as a PDF (an NBER advert, a professor's RA posting) is the one
 * bookmark a plain HTML reader cannot touch: the bytes are a binary container,
 * and the words sit inside Flate-compressed content streams as text-showing
 * operators. This module inflates those streams, walks the operators and hands
 * back the text the page shows, one line per text line, so the extraction pass
 * downstream reads a posting exactly as it reads an HTML page turned into
 * Markdown. No dependency, no browser, no PDF renderer: `zlib` is the only
 * import, and nothing is written anywhere.
 *
 * What it does not do is rebuild odd fonts: a string drawn with an embedded
 * subset font whose glyphs are not plain ASCII is skipped rather than guessed,
 * because a wrong letter in a PI's name is worse than no letter at all. A PDF
 * that holds no readable text answers "" and the caller reports it as
 * `no-text-pdf`.
 */

import zlib from 'node:zlib';

/** A PDF bigger than this is not a posting; its bytes are refused outright. */
export const MAX_PDF_BYTES = 8 * 1024 * 1024;

/** The magic every PDF starts with. */
const PDF_MAGIC = '%PDF-';

/** Bytes 0x80-0x9F of PDFDocEncoding, which matches Windows-1252. */
const CP1252_HIGH = Object.freeze({
  0x80: '\u20ac', 0x82: '\u201a', 0x83: '\u0192', 0x84: '\u201e', 0x85: '\u2026',
  0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02c6', 0x89: '\u2030', 0x8a: '\u0160',
  0x8b: '\u2039', 0x8c: '\u0152', 0x8e: '\u017d', 0x91: '\u2018', 0x92: '\u2019',
  0x93: '\u201c', 0x94: '\u201d', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02dc', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203a', 0x9c: '\u0153',
  0x9e: '\u017e', 0x9f: '\u0178',
});

/** Operators whose operands this reader does not use. */
const NOISE_OPERATORS = new Set([
  'BT', 'ET', 'Tc', 'Tw', 'Tz', 'TL', 'Ts', 'Tr', 'Tf', 'g', 'G', 'rg', 'RG', 'k', 'K',
  'cm', 'cs', 'CS', 'sc', 'SC', 'scn', 'SCN', 'gs', 'q', 'Q', 're', 'w', 'J', 'j', 'M',
  'd', 'ri', 'i', 'BDC', 'BMC', 'EMC', 'DP', 'MP', 'Do', 'BI', 'EI', 'sh', 'W', 'W*',
  'n', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'm', 'l', 'c', 'v', 'y', 'h',
]);

/**
 * @param {unknown} bytes a Buffer, a Uint8Array or an ArrayBuffer
 * @returns {Buffer | null} the bytes as a Buffer, or null for anything else
 */
function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  return null;
}

/**
 * @param {unknown} bytes the downloaded body
 * @returns {boolean} true when the bytes start with the PDF magic
 */
export function isPdfBytes(bytes) {
  const buffer = toBuffer(bytes);
  if (buffer === null || buffer.length < PDF_MAGIC.length) return false;
  return buffer.subarray(0, PDF_MAGIC.length).toString('latin1') === PDF_MAGIC;
}

/**
 * @param {number} code a byte of a literal string
 * @returns {string} the character PDFDocEncoding gives it
 */
function decodeByte(code) {
  if (code >= 0x20 && code <= 0x7e) return String.fromCharCode(code);
  if (code >= 0xa0) return String.fromCharCode(code);
  if (code === 0x09 || code === 0x0a || code === 0x0d) return ' ';
  return CP1252_HIGH[code] ?? '';
}

/**
 * Decode one PDF literal string body (the text between the parentheses, with
 * escapes still in place).
 * @param {string} body latin1 text inside `(...)`
 * @returns {string}
 */
function decodeLiteral(body) {
  let text = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char !== '\\') {
      text += decodeByte(body.charCodeAt(index) & 0xff);
      continue;
    }
    index += 1;
    if (index >= body.length) break;
    const next = body[index];
    if (next === 'n' || next === 'r' || next === 't' || next === 'b' || next === 'f') {
      text += ' ';
      continue;
    }
    if (next === '\n' || next === '\r') {
      if (next === '\r' && body[index + 1] === '\n') index += 1;
      continue;
    }
    if (next >= '0' && next <= '7') {
      let octal = next;
      while (octal.length < 3 && body[index + 1] >= '0' && body[index + 1] <= '7') {
        index += 1;
        octal += body[index];
      }
      text += decodeByte(parseInt(octal, 8) & 0xff);
      continue;
    }
    text += next;
  }
  return text;
}

/**
 * A hex string is only read when its bytes are plain ASCII: that is a real text
 * run. A two-byte CID (`<0093>`) is a glyph index in an embedded font, and
 * guessing a letter for it would put a wrong name in the record.
 * @param {string} hex the hex digits between `<>`
 * @returns {string}
 */
function decodeHexString(hex) {
  const digits = hex.replace(/[^0-9a-fA-F]/g, '');
  if (digits.length === 0 || digits.length % 2 !== 0) return '';
  let text = '';
  for (let index = 0; index < digits.length; index += 2) {
    const code = parseInt(digits.slice(index, index + 2), 16);
    if (code < 0x20 || code > 0x7e) return '';
    text += String.fromCharCode(code);
  }
  return text;
}

/**
 * The text of one decoded content stream, one line per line the operators move
 * to. `Td`/`TD` with a vertical move and `Tm` with a new baseline break the
 * line; a horizontal move alone keeps the pieces of one word together, which is
 * how kerning-fragmented text ("Ec on omi cs") is reassembled.
 * @param {string} content the inflated stream, as latin1 text
 * @returns {string[]} the lines it draws, in reading order
 */
function linesOfContentStream(content) {
  const lines = [];
  let line = '';
  /** @type {{ kind: string, value?: any, items?: any[] }[]} */
  let stack = [];
  /** @type {any[] | null} */
  let arrayItems = null;
  let baseline = null;

  const flushLine = () => {
    const tidy = line.replace(/[\u00a0\s]+/g, ' ').trim();
    if (tidy !== '') lines.push(tidy);
    line = '';
  };
  const append = (text) => {
    if (text !== '') line += text;
  };
  const pushOperand = (item) => {
    if (arrayItems !== null) arrayItems.push(item);
    else stack.push(item);
  };

  let index = 0;
  while (index < content.length) {
    const char = content[index];

    if (char === '(') {
      let depth = 1;
      let cursor = index + 1;
      let body = '';
      while (cursor < content.length && depth > 0) {
        const current = content[cursor];
        if (current === '\\') {
          body += current + (content[cursor + 1] ?? '');
          cursor += 2;
          continue;
        }
        if (current === '(') depth += 1;
        if (current === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
        body += current;
        cursor += 1;
      }
      pushOperand({ kind: 'string', value: decodeLiteral(body) });
      index = cursor + 1;
      continue;
    }

    if (char === '<') {
      if (content[index + 1] === '<') {
        const end = content.indexOf('>>', index + 2);
        index = end < 0 ? content.length : end + 2;
        continue;
      }
      const end = content.indexOf('>', index + 1);
      const hex = end < 0 ? '' : content.slice(index + 1, end);
      pushOperand({ kind: 'string', value: decodeHexString(hex) });
      index = end < 0 ? content.length : end + 1;
      continue;
    }

    if (char === '[') {
      arrayItems = [];
      index += 1;
      continue;
    }
    if (char === ']') {
      const items = arrayItems ?? [];
      arrayItems = null;
      stack.push({ kind: 'array', items });
      index += 1;
      continue;
    }

    if (/\s/.test(char) || char === '\0') {
      index += 1;
      continue;
    }

    // A number, a name or an operator runs up to the next delimiter.
    let cursor = index;
    while (cursor < content.length && !/[\s()<>[\]{}/%]/.test(content[cursor])) cursor += 1;
    const token = content.slice(index, cursor);
    if (token === '') {
      // A lone delimiter this reader does not model (a stray ')' or '/').
      index = cursor + 1;
      continue;
    }
    index = cursor;

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      pushOperand({ kind: 'number', value: Number(token) });
      continue;
    }

    if (token.startsWith('/')) {
      pushOperand({ kind: 'name', value: token });
      continue;
    }

    if (token === 'Td' || token === 'TD') {
      const last = stack.length > 0 ? stack[stack.length - 1] : undefined;
      const ty = last !== undefined && last.kind === 'number' ? Number(last.value) : 0;
      if (Math.abs(ty) > 0.01) flushLine();
      stack = [];
      continue;
    }
    if (token === 'Tm') {
      const numbers = stack.filter((item) => item.kind === 'number');
      if (numbers.length >= 6) {
        const y = Number(numbers[numbers.length - 1].value);
        if (baseline !== null && Math.abs(y - baseline) > 0.5) flushLine();
        baseline = y;
      }
      stack = [];
      continue;
    }
    if (token === 'T*') {
      flushLine();
      stack = [];
      continue;
    }
    if (token === "'" || token === '"') {
      flushLine();
      const strings = stack.filter((item) => item.kind === 'string');
      if (strings.length > 0) append(strings[strings.length - 1].value);
      stack = [];
      continue;
    }
    if (token === 'Tj') {
      const last = stack[stack.length - 1];
      if (last !== undefined && last.kind === 'string') append(last.value);
      stack = [];
      continue;
    }
    if (token === 'TJ') {
      const last = stack[stack.length - 1];
      if (last !== undefined && last.kind === 'array') {
        for (const item of last.items) {
          if (item.kind === 'string') append(item.value);
          // A wide negative kern is the gap between two words.
          else if (item.kind === 'number' && item.value <= -180 && !line.endsWith(' ')) append(' ');
        }
      }
      stack = [];
      continue;
    }
    if (NOISE_OPERATORS.has(token)) {
      stack = [];
      continue;
    }
    // Any other operator clears its operands, so the stack never grows unbounded.
    stack = [];
  }
  flushLine();
  return lines;
}

/**
 * Inflate one stream body, or return null when it is not a text stream this
 * reader can use.
 * @param {Buffer} buffer the whole PDF
 * @param {number} start index just after `stream`
 * @param {number} end index of `endstream`
 * @param {string} dictionary the object dictionary just before the stream
 * @returns {string | null} the inflated content, as latin1 text
 */
function inflateStream(buffer, start, end, dictionary) {
  if (/\/Subtype\s*\/Image/i.test(dictionary)) return null;
  if (/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode|\/JBIG2Decode/i.test(dictionary)) return null;
  let raw = buffer.subarray(start, end);
  if (/\/FlateDecode/.test(dictionary)) {
    try {
      raw = zlib.inflateSync(raw);
    } catch {
      try {
        raw = zlib.inflateRawSync(raw);
      } catch {
        return null;
      }
    }
  }
  const content = raw.toString('latin1');
  // Some PDFs split one page into one content stream per marked-content block,
  // so a stream may start in the middle of a text block with no `BT` of its
  // own. A text operator is what decides: a font program, a CMap or an object
  // stream carries none.
  if (!/T[jJ]\b/.test(content)) return null;
  return content;
}

/**
 * The readable text of a PDF, one line per drawn line, pages separated by a
 * blank line. Anything that is not a PDF, or a PDF that draws no readable text,
 * answers "" - never a guess.
 * @param {unknown} bytes the PDF bytes (Buffer, Uint8Array or ArrayBuffer)
 * @returns {string}
 */
export function extractPdfText(bytes) {
  const buffer = toBuffer(bytes);
  if (buffer === null || !isPdfBytes(buffer)) return '';
  if (buffer.length > MAX_PDF_BYTES) return '';
  const raw = buffer.toString('latin1');
  const pages = [];
  const streamStart = /[^A-Za-z]stream\r?\n/g;
  let match;
  while ((match = streamStart.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    // The dictionary sits between the last `<<` (or `obj`) and the stream
    // keyword; 600 characters covers the biggest one a text stream carries.
    const dictionary = raw.slice(Math.max(0, match.index - 600), match.index);
    const content = inflateStream(buffer, start, end, dictionary);
    streamStart.lastIndex = end;
    if (content === null) continue;
    const lines = linesOfContentStream(content);
    if (lines.length > 0) pages.push(lines.join('\n'));
  }
  return pages.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

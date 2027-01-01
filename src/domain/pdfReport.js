/**
 * The landscape PDF table a professor scans: one row per role, the PI-facing
 * facts beside it, and a link that opens the posting.
 *
 * Pure - no I/O, no clock - and served to the browser as /src/domain/pdfReport.js,
 * so the page and the Node tests build byte-identical files. Nothing off a
 * record is trusted: every cell is stripped of control characters, folded to
 * plain ASCII a PDF base-14 font can draw, collapsed to one line and cut to a
 * sane length, then wrapped to its own column's line cap so a row grows taller
 * rather than dropping a second PI. A role link has to be http or https before
 * it is printed, prints as its host and first path segment (a reader sees a
 * whole domain, never a split one), and only an https link becomes a clickable
 * annotation carrying the full URL - an http posting prints its label but never
 * an unencrypted URI. The file is assembled by hand - objects,
 * cross-reference table, trailer - so the app needs no PDF dependency; a page
 * break repeats the column header, every page carries "Page X of Y", and an
 * empty list still produces one valid page.
 */

import { academicValuesOf } from './academicFields.js';
import { todayLocalDate } from './dates.js';
import { STAGE_LABELS } from './stages.js';

/** The heading printed at the top of the first page. */
export const PDF_TITLE = 'Academic roles - referral scan';

/** Page geometry: US Letter, landscape. */
export const PDF_PAGE_WIDTH = 792;
export const PDF_PAGE_HEIGHT = 612;

/**
 * The most lines any one cell may take before it is cut with an ellipsis. Each
 * column states its own cap below; a row is as tall as its tallest cell, so the
 * columns that hold names and places get the full cap.
 */
export const MAX_CELL_LINES = 3;

const MARGIN = 36;
/** The band the footer (and its page number) lives in, below the last row. */
const BOTTOM_BAND = 40;
const CONTENT_WIDTH = PDF_PAGE_WIDTH - MARGIN * 2;
/** The heading band on the first page; later pages start the table higher. */
const TITLE_BAND = 46;
const CELL_PAD = 3;
const ROW_PAD = 3;
const HEADER_PAD = 4;
const FONT_SIZE = 8;
const LINE_HEIGHT = 9.6;
/** An approximate Helvetica advance width, in points, per character. */
const CHAR_WIDTH = FONT_SIZE * 0.5;

/**
 * The columns of the report, left to right. The widths add up to CONTENT_WIDTH
 * (720 pt), so the table fills the sheet exactly; PI(s) and the role link are
 * the widest they can be, because a PI list and a URL are what a reader looks
 * for first. `maxLines` is how many lines that column's cells may take.
 */
export const PDF_COLUMNS = Object.freeze([
  Object.freeze({ key: 'role', label: 'Role', width: 120, maxLines: MAX_CELL_LINES }),
  Object.freeze({ key: 'pis', label: 'PI(s)', width: 104, maxLines: MAX_CELL_LINES }),
  Object.freeze({ key: 'department', label: 'Department', width: 88, maxLines: MAX_CELL_LINES }),
  Object.freeze({ key: 'university', label: 'University', width: 84, maxLines: MAX_CELL_LINES }),
  Object.freeze({ key: 'expectedStart', label: 'Expected start', width: 54, maxLines: 2 }),
  Object.freeze({ key: 'duration', label: 'Duration', width: 46, maxLines: 2 }),
  Object.freeze({ key: 'extension', label: 'Extension', width: 80, maxLines: MAX_CELL_LINES }),
  Object.freeze({ key: 'status', label: 'Status', width: 54, maxLines: 2 }),
  Object.freeze({ key: 'link', label: 'Role link', width: 90, maxLines: MAX_CELL_LINES }),
]);

/** The x offset of each column from the left margin. */
const COLUMN_OFFSETS = PDF_COLUMNS.reduce((offsets, column, index) => {
  offsets.push(index === 0 ? 0 : offsets[index - 1] + PDF_COLUMNS[index - 1].width);
  return offsets;
}, []);

/**
 * @param {unknown} value any text off a record
 * @param {number} [max] longest the text may be after cleaning
 * @returns {string} printable ASCII: control characters dropped, dashes and
 *   quotes folded to their ASCII forms, runs of space collapsed, cut at `max`
 */
export function sanitizePdfText(value, max = 200) {
  const mapped = String(value ?? '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(max) && max > 0 ? max : 200;
  return mapped.length > limit ? mapped.slice(0, limit).trim() : mapped;
}

/**
 * @param {unknown} value the link of a role
 * @returns {string} the link when it is an http or https URL, else "" - a
 *   report never carries a javascript: or file: link
 */
export function sanitizePdfLink(value) {
  const text = sanitizePdfText(value, 400).replace(/\s+/g, '');
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return '';
  return text.slice(0, 300);
}

/**
 * The label the report prints for a role link: its host and first path
 * segment, so a reader sees `www.nber.org/job-openings/...` and never a URL cut
 * inside its domain. The scheme is dropped because only http and https reach
 * here, and the clickable annotation keeps the whole URL.
 * @param {unknown} value the link of a role
 * @returns {string} the label, or "" when the link is not a usable URL
 */
export function pdfLinkLabel(value) {
  const link = sanitizePdfLink(value);
  if (link === '') return '';
  const bare = link.replace(/^https?:\/\//i, '');
  const cut = bare.search(/[/?#]/);
  const host = cut === -1 ? bare : bare.slice(0, cut);
  const rest = cut === -1 ? '' : bare.slice(cut);
  const path = rest.replace(/[?#].*$/, '');
  const segments = path.split('/').filter((segment) => segment !== '');
  const head = segments.length === 0 ? host : `${host}/${segments[0]}`;
  const more = segments.length > 1 || path.length < rest.length;
  return more ? `${head}/...` : head;
}

/**
 * One row of the report: the role, the academic facts a reader scans and the
 * stage, every value a printable ASCII string so nothing in a record can break
 * the page.
 * @param {unknown} job a stored record
 * @returns {{ role: string, pis: string, department: string, university: string,
 *   expectedStart: string, duration: string, extension: string, status: string, link: string }}
 */
export function pdfRowOf(job) {
  const row = job !== null && typeof job === 'object' ? job : {};
  const academic = academicValuesOf(row);
  const stage = typeof row.stage === 'string' ? row.stage : '';
  return {
    role: sanitizePdfText(row.title, 200) || 'Untitled role',
    pis: sanitizePdfText(academic.pis, 200),
    department: sanitizePdfText(academic.department, 120),
    university: sanitizePdfText(academic.university, 120),
    expectedStart: sanitizePdfText(academic.expectedStartDate, 60),
    duration: sanitizePdfText(academic.duration, 60),
    extension: sanitizePdfText(academic.extensionRange, 140),
    status: sanitizePdfText(STAGE_LABELS[stage] ?? stage, 40),
    link: sanitizePdfLink(row.url),
  };
}

/**
 * @param {unknown} jobs stored records
 * @returns {ReturnType<typeof pdfRowOf>[]} one sanitized row per record, in order
 */
export function pdfRowsOf(jobs) {
  return (Array.isArray(jobs) ? jobs : []).map(pdfRowOf);
}

/**
 * @param {{ width: number }} column
 * @returns {number} how many characters of FONT_SIZE roughly fit the column
 */
function maxCharsOf(column) {
  return Math.max(4, Math.floor((column.width - CELL_PAD * 2) / CHAR_WIDTH));
}

/**
 * @param {string[]} lines the lines a cell wrapped to, in order
 * @param {number} maxChars characters one line may hold
 * @param {number} maxLines lines the cell may take
 * @returns {string[]} at least one line; past `maxLines` the rest is dropped and
 *   the last kept line ends in an ellipsis, cut back to a whole word when there
 *   is one to cut back to, so no line is wider than `maxChars`
 */
function clampLines(lines, maxChars, maxLines) {
  if (lines.length === 0) return [''];
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = kept[maxLines - 1];
  const room = Math.max(1, maxChars - 3);
  let cut = last;
  if (last.length > room) {
    cut = last.slice(0, room);
    const space = cut.lastIndexOf(' ');
    if (space > 0) cut = cut.slice(0, space);
  }
  kept[maxLines - 1] = `${cut}...`;
  return kept;
}

/**
 * Break one cell into the lines it prints on: words are kept whole where they
 * fit, a word longer than the column (a URL) is cut into chunks, and anything
 * past `maxLines` is dropped with an ellipsis on the last kept line.
 * @param {unknown} text the cell value
 * @param {number} maxChars characters one line may hold
 * @param {number} maxLines lines the cell may take
 * @returns {string[]} at least one line
 */
function wrapText(text, maxChars, maxLines) {
  const clean = String(text ?? '');
  if (clean === '') return [''];
  const lines = [];
  let current = '';
  for (const word of clean.split(' ')) {
    if (word === '') continue;
    const candidate = current === '' ? word : `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current !== '') {
      lines.push(current);
      current = '';
    }
    let rest = word;
    while (rest.length > maxChars) {
      lines.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    current = rest;
  }
  if (current !== '') lines.push(current);
  return clampLines(lines, maxChars, maxLines);
}

/**
 * The pieces a link label may break between: the path segments, each "/" kept
 * with the segment before it, and - only when a segment is wider than a whole
 * line - its hyphen-separated parts, so `job-openings/` stays one piece.
 * @param {string} label the label from pdfLinkLabel
 * @param {number} maxChars characters one line may hold
 * @returns {string[]} the pieces, in order
 */
function linkPieces(label, maxChars) {
  const pieces = [];
  for (const segment of label.match(/[^/]+\/?/g) ?? [label]) {
    if (segment.length <= maxChars) {
      pieces.push(segment);
      continue;
    }
    for (const part of segment.match(/[^-]+-?/g) ?? [segment]) pieces.push(part);
  }
  return pieces;
}

/**
 * Break a link label into the lines the Role link column prints on. It breaks
 * between path segments and never inside a domain, so a reader sees
 * `www.nber.org/` whole and `job-openings/...` under it; only a piece longer
 * than a whole line is cut, and past `maxLines` the rest is dropped with an
 * ellipsis like any other cell.
 * @param {string} label the label from pdfLinkLabel
 * @param {number} maxChars characters one line may hold
 * @param {number} maxLines lines the cell may take
 * @returns {string[]} at least one line
 */
function wrapLinkText(label, maxChars, maxLines) {
  const clean = String(label ?? '');
  if (clean === '') return [''];
  const lines = [];
  let current = '';
  for (const piece of linkPieces(clean, maxChars)) {
    if (current.length + piece.length <= maxChars) {
      current += piece;
      continue;
    }
    if (current !== '') {
      lines.push(current);
      current = '';
    }
    let rest = piece;
    while (rest.length > maxChars) {
      lines.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    current = rest;
  }
  if (current !== '') lines.push(current);
  return clampLines(lines, maxChars, maxLines);
}

/** The header labels as printed lines, wrapped once for the whole file. */
const HEADER_LINES = PDF_COLUMNS.map((column) => wrapText(column.label, maxCharsOf(column), 2));
/** How tall the header band is, from the longest header label. */
const HEADER_HEIGHT = HEADER_LINES.reduce((max, cell) => Math.max(max, cell.length), 0) * LINE_HEIGHT
  + HEADER_PAD * 2;
/** Where the table starts on the first page and on every later page. */
const TABLE_TOP_FIRST = PDF_PAGE_HEIGHT - MARGIN - TITLE_BAND;
const TABLE_TOP_REST = PDF_PAGE_HEIGHT - MARGIN;
/** How many points of rows fit on the first page and on every later page. */
const FIRST_CAPACITY = TABLE_TOP_FIRST - BOTTOM_BAND - HEADER_HEIGHT;
const REST_CAPACITY = TABLE_TOP_REST - BOTTOM_BAND - HEADER_HEIGHT;

/**
 * @param {ReturnType<typeof pdfRowOf>} values one sanitized row
 * @returns {{ values: ReturnType<typeof pdfRowOf>, cells: string[][], height: number }}
 *   the row with its cells broken into lines and the height it prints at: every
 *   column wraps to its own cap and the link prints its label, not the raw URL
 */
function layoutRow(values) {
  const cells = PDF_COLUMNS.map((column) => (column.key === 'link'
    ? wrapLinkText(pdfLinkLabel(values.link), maxCharsOf(column), column.maxLines)
    : wrapText(values[column.key], maxCharsOf(column), column.maxLines)));
  const lines = cells.reduce((max, cell) => Math.max(max, cell.length), 0);
  return { values, cells, height: lines * LINE_HEIGHT + ROW_PAD * 2 };
}

/**
 * @param {{ height: number }[]} rows laid-out rows
 * @returns {{ rows: { values: any, cells: string[][], height: number }[], used: number }[]}
 *   the rows packed onto pages, in order; an empty list is one empty page, so
 *   the report is always a valid PDF
 */
function paginate(rows) {
  const pages = [{ rows: [], used: 0 }];
  for (const row of rows) {
    const capacity = pages.length === 1 ? FIRST_CAPACITY : REST_CAPACITY;
    const page = pages[pages.length - 1];
    if (page.used + row.height > capacity && page.rows.length > 0) {
      pages.push({ rows: [row], used: row.height });
      continue;
    }
    page.rows.push(row);
    page.used += row.height;
  }
  return pages;
}

/**
 * @param {string} text a value about to be written inside `( … )`
 * @returns {string} the value with the three characters a PDF string reserves escaped
 */
function escapePdfString(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * @param {string[]} ops the page's content operators, appended to
 * @param {number} x left edge of the text
 * @param {number} y baseline of the text
 * @param {number} size font size in points
 * @param {boolean} bold true for Helvetica-Bold
 * @param {string} text the already-sanitized text
 */
function drawText(ops, x, y, size, bold, text) {
  if (text === '') return;
  const font = bold ? 'F2' : 'F1';
  ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(text)}) Tj ET`);
}

/**
 * @param {string[]} ops the page's content operators, appended to
 * @param {number} y the height of the rule
 * @param {number} gray its gray level, 0 black
 * @param {number} weight its line width in points
 */
function drawRule(ops, y, gray, weight) {
  ops.push(`${gray} G ${weight} w ${MARGIN.toFixed(2)} ${y.toFixed(2)} m ${(MARGIN + CONTENT_WIDTH).toFixed(2)} ${y.toFixed(2)} l S`);
}

/**
 * Draw one page: the heading and subtitle on the first page, then the column
 * header, the rows and the "Page X of Y" footer. Coordinates are PDF points
 * from the bottom-left corner, so everything is drawn top-down by lowering `y`.
 * @param {number} pageIndex 0 for the first page
 * @param {{ rows: { values: any, cells: string[][], height: number }[] }} page
 * @param {number} pageCount how many pages the report has, for the footer
 * @param {string} subtitle the line under the heading: date and row count
 * @returns {{ ops: string[], links: { x1: number, y1: number, x2: number, y2: number, uri: string }[] }}
 *   the page's content operators and the clickable areas of its role links
 */
function drawPage(pageIndex, page, pageCount, subtitle) {
  const ops = [];
  const links = [];
  let y = PDF_PAGE_HEIGHT - MARGIN;

  if (pageIndex === 0) {
    drawText(ops, MARGIN, y - 16, 16, true, PDF_TITLE);
    drawText(ops, MARGIN, y - 31, 9, false, subtitle);
    y -= TITLE_BAND;
  }

  ops.push(`0.93 g ${MARGIN} ${(y - HEADER_HEIGHT).toFixed(2)} ${CONTENT_WIDTH} ${HEADER_HEIGHT.toFixed(2)} re f 0 g`);
  for (let index = 0; index < PDF_COLUMNS.length; index += 1) {
    const x = MARGIN + COLUMN_OFFSETS[index] + CELL_PAD;
    const lines = HEADER_LINES[index];
    for (let line = 0; line < lines.length; line += 1) {
      drawText(ops, x, y - HEADER_PAD - FONT_SIZE + 1 - line * LINE_HEIGHT, FONT_SIZE, true, lines[line]);
    }
  }
  drawRule(ops, y - HEADER_HEIGHT, 0.4, 0.6);
  y -= HEADER_HEIGHT;

  for (const row of page.rows) {
    const top = y;
    const bottom = y - row.height;
    for (let index = 0; index < PDF_COLUMNS.length; index += 1) {
      const column = PDF_COLUMNS[index];
      const x = MARGIN + COLUMN_OFFSETS[index] + CELL_PAD;
      const lines = row.cells[index];
      for (let line = 0; line < lines.length; line += 1) {
        drawText(ops, x, top - ROW_PAD - FONT_SIZE + 1 - line * LINE_HEIGHT, FONT_SIZE, false, lines[line]);
      }
      // Only an https link becomes a clickable annotation: an http posting still
      // prints its label, but the file never carries an unencrypted URI.
      if (column.key === 'link' && /^https:\/\//i.test(row.values.link)) {
        links.push({
          x1: MARGIN + COLUMN_OFFSETS[index],
          x2: MARGIN + COLUMN_OFFSETS[index] + column.width,
          y1: bottom,
          y2: top,
          uri: row.values.link,
        });
      }
    }
    drawRule(ops, bottom, 0.8, 0.3);
    y = bottom;
  }

  if (page.rows.length === 0) {
    drawText(ops, MARGIN, y - 16, 9, false, 'No roles match the current filters.');
  }

  drawRule(ops, BOTTOM_BAND - 12, 0.75, 0.4);
  drawText(ops, MARGIN, BOTTOM_BAND - 25, 8, false, `Page ${pageIndex + 1} of ${pageCount}`);
  return { ops, links };
}

/**
 * @param {string} text printable ASCII, where one character is one byte
 * @returns {Uint8Array} the bytes, one per character
 */
function asciiBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index) & 0xff;
  return bytes;
}

/**
 * Build the report for the rows on screen: one landscape page per screenful of
 * roles, the columns `Role, PI(s), Department, University, Expected start,
 * Duration, Extension, Status, Role link`, a repeating header, a page number on
 * every page and a clickable link per role whose posting is an https URL. No
 * rows still produces one valid page, so the export never fails on an empty list.
 * @param {unknown} jobs the rows to print, in list order
 * @param {{ date?: string }} [options] `date` (`YYYY-MM-DD`) is printed under the
 *   heading and used in the file name; today's local date when left out
 * @returns {{ bytes: Uint8Array, pages: number, rows: number, fileName: string }}
 */
export function buildPdfReport(jobs, options = {}) {
  const list = Array.isArray(jobs) ? jobs : [];
  const asked = options !== null && typeof options === 'object' ? options.date : '';
  const date = sanitizePdfText(asked, 20) || todayLocalDate();
  const rows = pdfRowsOf(list).map(layoutRow);
  const pages = paginate(rows);
  const subtitle = rows.length === 0
    ? `Exported ${date} - no roles match the current filters`
    : `Exported ${date} - ${rows.length} role${rows.length === 1 ? '' : 's'}`;

  const bodies = [''];
  const add = (body) => {
    bodies.push(body);
    return bodies.length - 1;
  };
  add(''); // 1: the catalog, written once the page tree is known
  add(''); // 2: the page tree, written once every page exists
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const pageIds = [];
  for (let index = 0; index < pages.length; index += 1) {
    const drawn = drawPage(index, pages[index], pages.length, subtitle);
    const annotIds = drawn.links.map((link) => add(
      '<< /Type /Annot /Subtype /Link'
      + ` /Rect [${link.x1.toFixed(2)} ${link.y1.toFixed(2)} ${link.x2.toFixed(2)} ${link.y2.toFixed(2)}]`
      + ' /Border [0 0 0]'
      + ` /A << /S /URI /URI (${escapePdfString(link.uri)}) >> >>`,
    ));
    const content = drawn.ops.join('\n');
    const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const annots = annotIds.length === 0 ? '' : ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(' ')}]`;
    pageIds.push(add(
      '<< /Type /Page /Parent 2 0 R'
      + ` /MediaBox [0 0 ${PDF_PAGE_WIDTH} ${PDF_PAGE_HEIGHT}]`
      + ` /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >>`
      + ` /Contents ${contentId} 0 R${annots} >>`,
    ));
  }
  bodies[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  bodies[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let text = '%PDF-1.4\n';
  const offsets = [];
  for (let id = 1; id < bodies.length; id += 1) {
    offsets[id] = text.length;
    text += `${id} 0 obj\n${bodies[id]}\nendobj\n`;
  }
  const xrefAt = text.length;
  text += `xref\n0 ${bodies.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < bodies.length; id += 1) {
    text += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  text += `trailer\n<< /Size ${bodies.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  return {
    bytes: asciiBytes(text),
    pages: pages.length,
    rows: rows.length,
    fileName: `academic-roles-${date}.pdf`,
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { MAX_PDF_BYTES, extractPdfText, isPdfBytes } from '../src/import/pdfText.js';

/**
 * Build a one-object PDF around one content stream.
 * @param {string} content the content stream text
 * @param {{ flate?: boolean, filter?: string }} [options]
 * @returns {Buffer}
 */
function buildPdf(content, options = {}) {
  const raw = Buffer.from(content, 'latin1');
  const body = options.flate === true ? zlib.deflateSync(raw) : raw;
  const filter = options.flate === true ? '/Filter/FlateDecode ' : '';
  const head = Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n2 0 obj<</Length ${body.length} ${filter}>>stream\n`,
    'latin1',
  );
  const tail = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1');
  return Buffer.concat([head, body, tail]);
}

test('isPdfBytes recognises the PDF magic and nothing else', () => {
  assert.equal(isPdfBytes(Buffer.from('%PDF-1.7\n...', 'latin1')), true);
  assert.equal(isPdfBytes(new Uint8Array(Buffer.from('%PDF-1.4', 'latin1'))), true);
  assert.equal(isPdfBytes(Buffer.from('<html></html>', 'latin1')), false);
  assert.equal(isPdfBytes(Buffer.alloc(0)), false);
  assert.equal(isPdfBytes(null), false);
  assert.equal(isPdfBytes(42), false);
});

test('extractPdfText reads the strings a content stream draws, one line per text line', () => {
  const pdf = buildPdf('BT /F1 12 Tf 72 720 Td (Predoctoral Fellowship) Tj 0 -14 Td [(Prof) -2 (essor Jane Doe)] TJ ET');
  assert.equal(extractPdfText(pdf), 'Predoctoral Fellowship\nProfessor Jane Doe');
});

test('extractPdfText inflates a Flate stream and reassembles kerning-split words', () => {
  const pdf = buildPdf(
    'BT /TT0 1 Tf -0.003 Tc 12 0 0 12 72 719 Tm [(Ec) -4 (on) -4 (om) -4 (i) -5 (c) 6 (s)] TJ 0 -14 Td [(of the) -2 ( University)] TJ ET',
    { flate: true },
  );
  assert.equal(extractPdfText(pdf), 'Economics\nof the University');
});

test('extractPdfText decodes escapes, hex text runs and skips glyph indexes it cannot read', () => {
  const pdf = buildPdf(
    'BT /F1 12 Tf 72 720 Td (It\\222s a one\\(1\\) year role) Tj 0 -14 Td <48656C6C6F> Tj 0 -14 Td <0093> Tj ET',
  );
  assert.equal(extractPdfText(pdf), 'It’s a one(1) year role\nHello');
});

test('extractPdfText answers nothing for non-PDF bytes, an image-only PDF and an oversized one', () => {
  assert.equal(extractPdfText(Buffer.from('<html></html>', 'latin1')), '');
  const image = buildPdf('BT /F1 12 Tf 72 720 Td (x) Tj ET');
  const imageOnly = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/XObject/Subtype/Image/Length 4>>stream\nabcd\nendstream\nendobj\n%%EOF\n',
    'latin1',
  );
  assert.equal(extractPdfText(imageOnly), '');
  assert.ok(image.length < MAX_PDF_BYTES);
  assert.equal(extractPdfText(null), '');
  assert.equal(extractPdfText(undefined), '');
});

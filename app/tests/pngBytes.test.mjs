// Unit tests for src/lib/pngBytes.ts (CONTROLLERS-SPEC section 9.8): PNG text chunks, export file names, and the
// export scale limit.  The PNG is built here from raw pixels with node:zlib, so the test needs no image files.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { MAX_EXPORT_PIXELS, addPngText, exportFileName, fitScale, pngChunkCrc, pngChunks } from '../src/lib/pngBytes.ts';

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A 2 x 2 RGBA PNG (red, green, blue, white). */
function samplePng() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255]);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return { png: new Uint8Array(png), raw };
}

function readChunks(bytes) {
  const buf = Buffer.from(bytes);
  return pngChunks(bytes).map((c) => {
    const data = buf.subarray(c.start, c.start + c.length);
    return { type: c.type, data, crc: buf.readUInt32BE(c.start + c.length) };
  });
}

test('addPngText: tEXt chunks before IEND with valid CRCs; the image data is untouched', () => {
  const { png, raw } = samplePng();
  const out = addPngText(png, { Title: 'Driver TeleOp controls', 'Creation Time': 'Tue, 01 Dec 2026 12:00:00 GMT' });
  const chunks = readChunks(out);
  assert.deepEqual(
    chunks.map((c) => c.type),
    ['IHDR', 'IDAT', 'tEXt', 'tEXt', 'tEXt', 'IEND'],
  );
  for (const c of chunks) {
    assert.equal(c.crc, crc32(Buffer.concat([Buffer.from(c.type, 'latin1'), c.data])), `${c.type} CRC`);
    assert.equal(c.crc, pngChunkCrc(c.type, new Uint8Array(c.data)), `${c.type} pngChunkCrc`);
  }
  const texts = Object.fromEntries(
    chunks
      .filter((c) => c.type === 'tEXt')
      .map((c) => {
        const i = c.data.indexOf(0);
        return [c.data.subarray(0, i).toString('latin1'), c.data.subarray(i + 1).toString('latin1')];
      }),
  );
  assert.deepEqual(texts, { Software: 'Kinetic', Title: 'Driver TeleOp controls', 'Creation Time': 'Tue, 01 Dec 2026 12:00:00 GMT' });
  // the pixels still decode to the same bytes, and the original prefix is unchanged
  const idat = chunks.find((c) => c.type === 'IDAT').data;
  assert.deepEqual(inflateSync(idat), raw);
  assert.deepEqual(Buffer.from(out.subarray(0, png.length - 12)), Buffer.from(png.subarray(0, png.length - 12)));
  assert.equal(out.length, png.length + chunks.filter((c) => c.type === 'tEXt').reduce((n, c) => n + 12 + c.data.length, 0));
});

test('addPngText: text outside Latin-1 goes in an iTXt chunk as UTF-8; empty values are skipped', () => {
  const { png } = samplePng();
  const out = addPngText(png, { Title: 'Équipe 本 Robots', Author: '' });
  const chunks = readChunks(out);
  const itxt = chunks.find((c) => c.type === 'iTXt');
  assert.ok(itxt, 'iTXt chunk');
  const kwEnd = itxt.data.indexOf(0);
  assert.equal(itxt.data.subarray(0, kwEnd).toString('latin1'), 'Title');
  assert.deepEqual([...itxt.data.subarray(kwEnd, kwEnd + 5)], [0, 0, 0, 0, 0]);
  assert.equal(itxt.data.subarray(kwEnd + 5).toString('utf8'), 'Équipe 本 Robots');
  assert.equal(chunks.filter((c) => c.type === 'tEXt').length, 1, 'only Software as tEXt');
  assert.equal(chunks[chunks.length - 1].type, 'IEND');
});

test('addPngText: refuses bytes that are not a PNG', () => {
  assert.throws(() => addPngText(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), {}), /Not a PNG/);
  const { png } = samplePng();
  assert.throws(() => addPngText(png.subarray(0, png.length - 12), {}), /IEND/);
});

test('exportFileName: sanitized, joined with " - ", Windows-safe, and at most 120 characters', () => {
  assert.equal(exportFileName(['Driver TeleOp controls', 'Team 12345'], 'png'), 'Driver TeleOp controls - Team 12345.png');
  assert.equal(exportFileName(['Red: left/right?', '', '  '], 'png'), 'Red left right.png');
  assert.equal(exportFileName(['..', '../../etc/passwd'], 'png'), 'etc passwd.png');
  assert.equal(exportFileName(['a..b...c'], 'csv'), 'a.b.c.csv');
  assert.equal(exportFileName(['tab\there', 'line\nbreak'], 'json'), 'tab here - line break.json');
  assert.equal(exportFileName(['name. '], 'png'), 'name.png');
  for (const dev of ['CON', 'nul', 'Com1', 'LPT9', 'aux', 'PRN']) {
    const name = exportFileName([dev], 'png');
    assert.notEqual(name.toLowerCase(), `${dev.toLowerCase()}.png`, dev);
    assert.equal(name, `${dev} export.png`);
  }
  assert.equal(exportFileName([], 'png'), 'Kinetic export.png');
  assert.equal(exportFileName(['<>|'], 'png'), 'Kinetic export.png');
  const long = exportFileName(['x'.repeat(300)], 'png');
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.png'));
  const words = exportFileName(['word '.repeat(60)], 'png');
  assert.ok(words.length <= 120 && !/\s\.png$/.test(words), words);
  // never splits a surrogate pair
  const emoji = exportFileName(['🤖'.repeat(100)], 'png');
  assert.ok(emoji.length <= 120);
  assert.ok(!/[\uD800-\uDBFF]\.png$/.test(emoji));
  // the cut stops at the first character that does not fit (no later, shorter character is pulled in)
  assert.equal(exportFileName(['a'.repeat(115) + '🤖' + 'bcd'], 'png'), 'a'.repeat(115) + '.png');
  for (const n of [long, words, emoji, exportFileName(['a/b\\c:d*e?f"g<h>i|j'], 'png')]) assert.ok(!/[<>:"/\\|?*]/.test(n), n);
});

test('fitScale: lowers 3 to 2 to 1 to stay under MAX_EXPORT_PIXELS', () => {
  assert.equal(MAX_EXPORT_PIXELS, 40_000_000);
  assert.equal(fitScale(1400, 1000, 3), 3); // 12.6 MP
  assert.equal(fitScale(2700, 1800, 3), 2); // 43.7 MP at 3x, 19.4 MP at 2x
  assert.equal(fitScale(2700, 1800, 2), 2);
  assert.equal(fitScale(5000, 4000, 3), 1); // 80 MP at 2x
  assert.equal(fitScale(9000, 9000, 2), 1); // never below 1
  assert.equal(fitScale(1, 1, 1), 1);
  assert.equal(fitScale(0, 0, 3), 3);
  // exactly at the limit is allowed
  assert.equal(fitScale(4000, 1250, 2), 2);
});

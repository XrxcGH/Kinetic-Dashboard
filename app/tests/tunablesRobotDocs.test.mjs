// Field docs from the robot's source zip (src/pages/tunables/robotDocs.ts, T6 of the 2026-12-18 UI audit): the browser
// and the desktop app without a project folder read the Javadoc of each tunable class from /api/source.zip with the
// same reader as the desktop's project scan.  Stored and deflate entries, the three zip layouts the robot may send
// (TeamCode/, src/main/, java/), the fallback for a class whose file has another name, and a zip with no Java.
// robotDocs.ts imports javaSource.ts and '@shared' types, so it is bundled with esbuild into a fresh OS temp folder.
// Run: npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let R;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-robot-docs-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  const entry = path.join(APP, 'src/pages/tunables/robotDocs.ts').replace(/\\/g, '/');
  await build({
    stdin: { contents: `export * from ${JSON.stringify(entry)};`, resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    alias: { '@shared': path.join(APP, 'shared') },
  });
  R = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A zip archive of { name: text } entries; `deflate` picks the method per entry (default: deflate). */
function zip(files, deflate = () => true) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const packed = deflate(name) ? zlib.deflateRawSync(raw) : raw;
    const method = deflate(name) ? 8 : 0;
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, dir, end]));
}

const CONSTANTS = `package org.firstinspires.ftc.teamcode;

public class Constants {
    public static class Drive {
        /** TUNE: Top speed on the field, in inches per second. */
        public static double MAX_SPEED_IN_S = 60;
        public static double MAX_ACCEL_IN_S2 = 40;

        // FIXED (CAD): Track width, wheel center to wheel center.
        public static double TRACK_WIDTH_IN = 14.2;
    }
}
`;

const HIDDEN = `package org.firstinspires.ftc.teamcode.arm;

class ArmTuning {
    /** VERIFY: Arm hold power. */
    public static double HOLD = 0.12;
}
`;

const C = (s) => `org.firstinspires.ftc.teamcode.${s}`;

test('docs from a TeamCode/ zip: markers, the shared comment, and a // block', async () => {
  const bytes = zip({
    'build.json': '{}',
    'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Constants.java': CONSTANTS,
    'TeamCode/src/main/res/values/strings.xml': '<resources/>',
  });
  const docs = await R.fieldDocsFromZip(bytes, [C('Constants$Drive')]);
  const by = Object.fromEntries(docs.map((d) => [d.field, d]));
  assert.equal(by.MAX_SPEED_IN_S.marker, 'TUNE');
  assert.equal(by.MAX_SPEED_IN_S.doc, 'TUNE: Top speed on the field, in inches per second.');
  assert.equal(by.MAX_ACCEL_IN_S2.doc, by.MAX_SPEED_IN_S.doc, 'the next line shares the comment');
  assert.equal(by.TRACK_WIDTH_IN.marker, 'FIXED');
  assert.equal(by.MAX_SPEED_IN_S.file, 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Constants.java');
  assert.equal(by.MAX_SPEED_IN_S.className, C('Constants$Drive'));
});

test('stored entries, the src/main/ and java/ layouts, and a class in a file with another name', async () => {
  const stored = zip({ 'src/main/java/org/firstinspires/ftc/teamcode/Constants.java': CONSTANTS }, () => false);
  assert.equal((await R.fieldDocsFromZip(stored, [C('Constants$Drive')])).length, 3);
  const flat = zip({
    'java/org/firstinspires/ftc/teamcode/Constants.java': CONSTANTS,
    'java/org/firstinspires/ftc/teamcode/arm/Tuning.java': HIDDEN,
  });
  const docs = await R.fieldDocsFromZip(flat, [C('Constants$Drive'), C('arm.ArmTuning'), C('Missing')]);
  assert.deepEqual(
    docs.map((d) => d.field),
    ['MAX_SPEED_IN_S', 'MAX_ACCEL_IN_S2', 'TRACK_WIDTH_IN', 'HOLD'],
  );
  assert.equal(docs[3].marker, 'VERIFY');
});

test('not a zip, or a zip without Java: no docs', async () => {
  assert.deepEqual(await R.fieldDocsFromZip(new Uint8Array([1, 2, 3]), [C('Constants')]), []);
  assert.deepEqual(await R.fieldDocsFromZip(zip({ 'build.json': '{}' }), [C('Constants')]), []);
  assert.deepEqual(R.javaEntries(zip({ 'a.txt': 'x', 'B.java': 'class B {}' })).map((e) => e.name), ['B.java']);
});

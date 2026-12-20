// The mechanism codegen backend registry (FRC plan P10): the FTC Kinetic backend writes exactly what path B has always
// written (byte for byte, and the checked-in golden files), and the registry lookups behave.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FOLDER, DEFAULT_PACKAGE, generateMechanism } from '../../src/mechanisms/codegen.ts';
import { CODEGEN_BACKENDS, DEFAULT_BACKEND_ID, backendsFor, codegenBackend } from '../../src/mechanisms/backends/index.ts';
import { EXAMPLES, GOLDEN_DATE } from './codegenExamples.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = path.resolve(HERE, '..', '..', '..', 'robot', 'examples', 'mechanisms');
const mask = (text) => text.replace(/\r\n/g, '\n').replace(/ on \d{4}-\d{2}-\d{2} /g, ' on YYYY-MM-DD ');

test('the default backend is the FTC Kinetic library backend, with path B folder and package', () => {
  const b = codegenBackend(DEFAULT_BACKEND_ID);
  assert.ok(b);
  assert.equal(b.id, 'kinetic-ftc');
  assert.deepEqual([...b.programs], ['ftc']);
  assert.equal(b.language, 'java');
  assert.equal(b.defaultFolder, DEFAULT_FOLDER);
  assert.equal(b.defaultPackage, DEFAULT_PACKAGE);
});

for (const [name, make] of Object.entries(EXAMPLES)) {
  test(`the kinetic-ftc backend writes the ${name} example byte for byte as generateMechanism and the golden file`, () => {
    const b = codegenBackend('kinetic-ftc');
    const viaBackend = b.generate(name, make(), { date: GOLDEN_DATE });
    const direct = generateMechanism(name, make(), { date: GOLDEN_DATE });
    assert.ok(viaBackend.ok && direct.ok);
    assert.equal(viaBackend.text, direct.text);
    assert.equal(viaBackend.fileName, direct.fileName);
    assert.deepEqual(viaBackend.values, direct.values);
    const golden = fs.readFileSync(path.join(GOLDEN_DIR, viaBackend.fileName), 'utf8');
    assert.equal(mask(viaBackend.text), mask(golden));
  });
}

test('the backend passes options and errors through unchanged', () => {
  const b = codegenBackend('kinetic-ftc');
  const pkg = b.generate('Lift', EXAMPLES.Lift(), { date: GOLDEN_DATE, packageName: 'org.example.robot' });
  assert.ok(pkg.ok);
  assert.match(pkg.text, /^package org\.example\.robot;\n/);
  const bad = b.generate('Lift', EXAMPLES.Lift(), { date: GOLDEN_DATE, packageName: 'not a package' });
  assert.deepEqual(bad, generateMechanism('Lift', EXAMPLES.Lift(), { date: GOLDEN_DATE, packageName: 'not a package' }));
  assert.equal(bad.ok, false);
});

test('registry lookups: unknown ids, per-program lists, and unique ids', () => {
  assert.equal(codegenBackend('no-such-backend'), null);
  assert.deepEqual(backendsFor('ftc').map((b) => b.id), ['kinetic-ftc']);
  assert.deepEqual(backendsFor('frc'), [], 'FRC backends arrive with FRC plan S48');
  const ids = CODEGEN_BACKENDS.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const b of CODEGEN_BACKENDS) {
    assert.match(b.label, /^\p{Lu}/u, `${b.id} label starts with a capital`);
    assert.ok(b.programs.length > 0, `${b.id} names a program`);
    assert.match(b.defaultFolder, /\/$/, `${b.id} folder ends with a slash`);
  }
});

// Scoped settings keys and the program types (plan item 12 prerequisites P5 and P9; src/lib/appSettings.ts and
// shared/program/types.ts): programKey and platformKey are the identity on FTC and the FTC Robot Controller, scope only
// the listed keys for another program or platform, every listed key still exists in the code that owns it, and the
// reserved settings and type lists are what FRC-SPEC §3.1 names.  The app settings module is bundled with esbuild into an
// OS temp folder (it reads `window` on load); nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  CAPABILITIES,
  DEFAULT_PLATFORM,
  DEFAULT_PROGRAM,
  FTC_RC_CAPABILITIES,
  PLATFORM_IDS,
  PLATFORM_SETTING_KEY,
  PROGRAM_IDS,
  PROGRAM_SETTING_KEY,
  isPlatformId,
  isProgramId,
} from '../shared/program/types.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-scoped-keys-'));
  const out = path.join(tmp, 'bundle.cjs');
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  await build({
    stdin: {
      contents: `export * from ${JSON.stringify(path.join(APP, 'src/lib/appSettings.ts').replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'scoped-keys.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    nodePaths: [path.join(APP, 'node_modules')],
    logLevel: 'error',
    absWorkingDir: APP,
  });
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('the program and platform types and the reserved settings (FRC-SPEC §3.1)', () => {
  assert.deepEqual([...PROGRAM_IDS], ['ftc', 'frc']);
  assert.deepEqual([...PLATFORM_IDS], ['ftc-rc', 'roborio', 'systemcore']);
  assert.equal(DEFAULT_PROGRAM, 'ftc');
  assert.equal(DEFAULT_PLATFORM, 'ftc-rc');
  assert.equal(PROGRAM_SETTING_KEY, 'program');
  assert.equal(PLATFORM_SETTING_KEY, 'platform');
  assert.equal(M.PROGRAM_SETTING_KEY, 'program');
  assert.equal(M.PLATFORM_SETTING_KEY, 'platform');
  assert.ok(isProgramId('frc') && !isProgramId('FRC') && !isProgramId(undefined));
  assert.ok(isPlatformId('systemcore') && !isPlatformId('rio'));
  assert.deepEqual([...CAPABILITIES], ['kineticCommands', 'opModeControl', 'gamepadInjection', 'kineticServer', 'nt4', 'robotFiles']);
  assert.ok(!FTC_RC_CAPABILITIES.includes('nt4'));
});

test('programKey and platformKey are the identity on FTC and the FTC Robot Controller', () => {
  for (const k of [...M.PROGRAM_SCOPED_KEYS, ...M.PLATFORM_SCOPED_KEYS, 'kinetic.layout.Default', 'theme', 'uiScale', 'anything']) {
    assert.equal(M.programKey(k), k);
    assert.equal(M.programKey(k, 'ftc'), k);
    assert.equal(M.platformKey(k), k);
    assert.equal(M.platformKey(k, 'ftc-rc'), k);
  }
});

test('another program or platform scopes only the listed keys', () => {
  assert.equal(M.programKey('projectDir', 'frc'), 'frc:projectDir');
  assert.equal(M.programKey('season.active', 'frc'), 'frc:season.active');
  assert.equal(M.programKey('kinetic.layout.Default', 'frc'), 'frc:kinetic.layout.Default');
  assert.equal(M.programKey('kinetic.layout.', 'frc'), 'kinetic.layout.', 'a bare prefix is not a key');
  assert.equal(M.programKey('cornerRadius', 'frc'), 'cornerRadius', 'shared: appearance');
  assert.equal(M.programKey('kinetic.connection', 'frc'), 'kinetic.connection', 'platform keys are not program keys');
  assert.equal(M.platformKey('kinetic.connection', 'systemcore'), 'systemcore:kinetic.connection');
  assert.equal(M.platformKey('deployTarget', 'roborio'), 'roborio:deployTarget');
  assert.equal(M.platformKey('projectDir', 'roborio'), 'projectDir');
  for (const k of M.PROGRAM_SCOPED_KEYS) assert.ok(!M.PLATFORM_SCOPED_KEYS.includes(k), `${k} is in both lists`);
});

/** Every .ts and .tsx source file under src, as text. */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name)) out.push({ p, text: fs.readFileSync(p, 'utf8') });
    }
  };
  walk(path.join(APP, 'src'));
  walk(path.join(APP, 'shared'));
  return out;
}

test('every listed key still exists in the code that owns it', () => {
  // appSettings.ts owns some keys itself; its scoped-key lists do not count as owners.
  const files = sources().map((f) =>
    f.p.endsWith(path.join('lib', 'appSettings.ts'))
      ? { ...f, text: f.text.slice(0, f.text.indexOf('export const PROGRAM_SCOPED_KEYS')) + f.text.slice(f.text.indexOf('/** true for a key each program keeps')) }
      : f,
  );
  for (const k of [...M.PROGRAM_SCOPED_KEYS, ...M.PLATFORM_SCOPED_KEYS, ...M.PROGRAM_SCOPED_PREFIXES]) {
    const lit = new RegExp(`['"\`]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
    assert.ok(files.some((f) => lit.test(f.text)), `no source file defines '${k}'`);
  }
  // DIAG_SETTINGS (in appSettings.ts itself) is the source of the three diag keys.
  assert.deepEqual(Object.values(M.DIAG_SETTINGS).sort(), M.PROGRAM_SCOPED_KEYS.filter((k) => k.startsWith('diag.')).sort());
});

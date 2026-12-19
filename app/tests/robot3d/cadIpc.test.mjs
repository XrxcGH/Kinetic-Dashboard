// Tests for the cad IPC (item 8 S9): electron/ipc/cad.ts builds the eleven cad channels of shared/ipc.ts (none left in
// electron/ipc/pending.ts), electron/ipc/index.ts spreads its handlers before the pending stubs, every job goes to a
// utility process with progress through broadcast and no file bytes in the main process, and the path rules
// (electron/cad/cadCache.ts checkImportFile and checkExportFolder) hold against a temp folder. cad.ts imports electron,
// so its text is read here; the rules it calls are node-only and run for real.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkExportFolder, checkImportFile } from '../../electron/cad/cadCache.ts';
import { PENDING_HANDLERS } from '../../electron/ipc/pending.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const CAD_CHANNELS = [
  'cad.import', 'cad.reprocess', 'cad.export', 'cad.cancel', 'cad.cacheInfo', 'cad.cacheClear',
  'cad.importOfficialField', 'cad.officialFieldInfo', 'cad.officialFieldClear',
  'cad.importAdvantageScope', 'cad.exportAdvantageScope',
];

/** The methods of the cad block of KineticNativeApi in shared/ipc.ts. */
function contractCadChannels() {
  const src = read('shared/ipc.ts');
  const start = src.indexOf('\n  cad: {\n');
  assert.ok(start >= 0, 'the cad block of KineticNativeApi');
  const end = src.indexOf('\n  };\n', start);
  return [...src.slice(start, end).matchAll(/^ {4}(\w+)\s*\(/gm)].map((m) => `cad.${m[1]}`);
}

test('the eleven cad channels of the contract are real handlers in electron/ipc/cad.ts', () => {
  assert.deepEqual(contractCadChannels().sort(), [...CAD_CHANNELS].sort());
  const src = read('electron/ipc/cad.ts');
  // The same quoted-key form app/tests/ipcPending.test.mjs's realChannels reads.
  const keys = [...src.matchAll(/^\s*'(\w+\.\w+)'\s*:/gm)].map((m) => m[1]);
  assert.deepEqual(keys.sort(), [...CAD_CHANNELS].sort());
  assert.match(src, /export const cadHandlers = \{/);
});

test('no cad channel is pending any more', () => {
  const pendingCad = Object.keys(PENDING_HANDLERS).filter((ch) => ch.startsWith('cad.'));
  assert.deepEqual(pendingCad, []);
  assert.ok(!/^\s*\/\/ --- cad ---$/m.test(read('electron/ipc/pending.ts')), 'the cad header line is gone too');
});

test('electron/ipc/index.ts imports cadHandlers and spreads them before the pending stubs', () => {
  const index = read('electron/ipc/index.ts');
  assert.match(index, /^import \{ cadHandlers \} from '\.\/cad';$/m);
  const spread = index.search(/^\s*\.\.\.cadHandlers,$/m);
  const pending = index.search(/^\s*\.\.\.PENDING_HANDLERS,/m);
  assert.ok(spread > 0, 'the spread line');
  assert.ok(pending > spread, 'before ...PENDING_HANDLERS');
  assert.equal(index.match(/cadHandlers/g).length, 2, 'one import and one spread');
});

test('jobs run in a utility process, progress goes through broadcast, and bytes never cross IPC', () => {
  const src = read('electron/ipc/cad.ts');
  assert.match(src, /utilityProcess\.fork\(/);
  assert.match(src, /cadWorker\.js/);
  assert.match(src, /broadcast\('cad\.progress'/);
  assert.match(src, /\.kill\(\)/, 'cancel kills the process');
  assert.ok(!/readFile|writeFile|createReadStream|writeAtomic/.test(src), 'the main process neither reads the model nor writes the export');
  assert.match(src, /checkImportFile\(/);
  assert.match(src, /checkExportFolder\(/);
  // scripts/build-main.mjs bundles the worker to the file cad.ts forks.
  assert.match(read('scripts/build-main.mjs'), /outfile:\s*'dist-electron\/cadWorker\.js'/);
});

test('cad.import takes an existing file only, and cad.export an existing folder only', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-cadipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'robot.stl');
  fs.writeFileSync(file, 'solid x\nendsolid x\n');

  assert.equal(checkImportFile(file), path.normalize(file));
  assert.throws(() => checkImportFile(dir), /not a file/);
  assert.throws(() => checkImportFile(path.join(dir, 'missing.step')), /not found/);
  assert.throws(() => checkImportFile('robot.stl'), /not a full path/);
  assert.throws(() => checkImportFile(`${file}\0.step`), /not a full path/);
  assert.throws(() => checkImportFile(42), /not a full path/);

  assert.equal(checkExportFolder(dir), path.normalize(dir));
  assert.throws(() => checkExportFolder(file), /not a folder/);
  assert.throws(() => checkExportFolder(path.join(dir, 'nope')), /not found/);
  assert.throws(() => checkExportFolder('export'), /not a full path/);
  assert.throws(() => checkExportFolder(undefined), /not a full path/);
});

// Unit tests for robotCommandSources (src/autobuilder/derived.ts): the library badge of each robot command from the
// parallel topics Kinetic/Auto/Commands and Kinetic/Auto/CommandSources (item 10 S12, C7).
// Run: npm test
//
// derived.ts imports React, the robot store, and the editor store (JSX among them), which plain Node cannot load.  So
// esbuild bundles derived.ts on its own: '@shared/protocol' is the real module, and every other import is a stub, which
// the helper does not touch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const stubs = {
  name: 'stub-imports',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === 'entry-point') return undefined;
      if (args.path === '@shared/protocol') return { path: join(APP, 'shared', 'protocol.ts') };
      // protocol.ts reads its FTC values from shared/program and shared/platform (item 12 plan P3): real modules too
      if (args.importer.startsWith(join(APP, 'shared')) && args.path.startsWith('./')) return { path: join(dirname(args.importer), args.path) };
      return { path: args.path, namespace: 'stub' };
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = {};', loader: 'js' }));
  },
};
const out = await build({
  entryPoints: [join(APP, 'src', 'autobuilder', 'derived.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [stubs],
});
const code = out.outputFiles[0].text;
const { robotCommandSources } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

test('parallel arrays give one badge per foreign command and none for Kinetic commands', () => {
  const m = robotCommandSources(['arm', 'intake', 'park', 'score', 'shoot'], ['nextftc1', 'ftclib', 'ivy', 'kinetic', 'solverslib']);
  assert.deepEqual(
    [...m.entries()],
    [
      ['arm', 'NextFTC 1'],
      ['intake', 'FTCLib'],
      ['park', 'Ivy'],
      ['shoot', 'SolversLib'],
    ],
  );
  assert.equal(m.has('score'), false);
});

test('a missing sources topic means every command is Kinetic', () => {
  assert.equal(robotCommandSources(['intake', 'score'], undefined).size, 0);
  assert.equal(robotCommandSources(['intake', 'score'], null).size, 0);
  assert.equal(robotCommandSources(['intake'], 'ftclib').size, 0);
  assert.equal(robotCommandSources(undefined, ['ftclib']).size, 0);
  assert.equal(robotCommandSources([], []).size, 0);
});

test('a short sources array badges only the names it covers', () => {
  const m = robotCommandSources(['a', 'b', 'c'], ['ftclib']);
  assert.deepEqual([...m.entries()], [['a', 'FTCLib']]);
  const longer = robotCommandSources(['a'], ['ivy', 'ftclib']);
  assert.deepEqual([...longer.entries()], [['a', 'Ivy']]);
});

test('unknown values show as is; empty, blank, and non-string entries are skipped', () => {
  const m = robotCommandSources(['a', 'b', 'c', 'd', 7, ''], ['roadrunner', '', '  ', 3, 'ftclib', 'ftclib']);
  assert.deepEqual([...m.entries()], [['a', 'roadrunner']]);
  // names of Object.prototype members are unknown values too, not inherited labels
  const proto = robotCommandSources(['a', 'b'], ['constructor', 'toString']);
  assert.deepEqual([...proto.entries()], [['a', 'constructor'], ['b', 'toString']]);
});

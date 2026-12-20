// Widget bindings by robot profile (plan item 12 prerequisite P20; src/dashboard/roleBind.ts): a 1.x card's bindings
// are the default profile's (the same object comes back, so nothing renders differently), another profile's choices win
// for that profile only, the one-time migration moves choices saved under "default" into the card's keys and a second
// run changes nothing, role binding still fills empty keys after a profile is applied, and loading a layout
// (dashboard/layoutPersistence.ts validateLayout) runs the migration on every card.  Generic topic names.  The layout
// module is bundled with esbuild into an OS temp folder; nothing is written inside the repository.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  DEFAULT_ROBOT_PROFILE,
  PROFILE_BINDINGS_KEY,
  configForProfile,
  configTopics,
  effectiveConfig,
  migrateProfileBindings,
  setProfileBinding,
} from '../src/dashboard/roleBind.ts';

const card = () => ({ topic: 'Shooter/Velocity', series: [{ topic: 'Drive/Speed' }, { topic: '' }], label: 'Speed' });

test('a 1.x card is the default profile: the same object, for the default and for a profile with no choices', () => {
  const c = card();
  assert.equal(DEFAULT_ROBOT_PROFILE, 'default');
  assert.equal(configForProfile(c), c);
  assert.equal(configForProfile(c, 'default'), c);
  assert.equal(configForProfile(c, 'practice-robot'), c);
  assert.equal(migrateProfileBindings(c), c);
  assert.deepEqual(c, card(), 'never changed');
});

test("another profile's choices win for that profile only", () => {
  let c = setProfileBinding(card(), 'robot-b', 'topic', 'Flywheel/Rpm');
  c = setProfileBinding(c, 'robot-b', 'series.1.topic', 'Drive/Heading');
  c = setProfileBinding(c, 'robot-b', 'binding', { kind: 'tunable', id: 'Shooter.kP' });
  assert.deepEqual(c[PROFILE_BINDINGS_KEY], {
    'robot-b': { topic: 'Flywheel/Rpm', 'series.1.topic': 'Drive/Heading', binding: { kind: 'tunable', id: 'Shooter.kP' } },
  });
  // the default profile still sees the card's own keys
  assert.deepEqual(configTopics(configForProfile(c)), ['Shooter/Velocity', 'Drive/Speed']);
  const b = configForProfile(c, 'robot-b');
  assert.equal(b.topic, 'Flywheel/Rpm');
  assert.deepEqual(b.series, [{ topic: 'Drive/Speed' }, { topic: 'Drive/Heading' }]);
  assert.deepEqual(b.binding, { kind: 'tunable', id: 'Shooter.kP' });
  assert.equal(c.topic, 'Shooter/Velocity', 'the input is not changed');
  // an empty value removes the profile's choice, and the last one removes the map
  c = setProfileBinding(c, 'robot-b', 'binding', { kind: 'topic', name: '' });
  c = setProfileBinding(c, 'robot-b', 'series.1.topic', '');
  c = setProfileBinding(c, 'robot-b', 'topic', '  ');
  assert.equal(PROFILE_BINDINGS_KEY in c, false);
});

test('setting the default profile writes the card key', () => {
  const c = setProfileBinding(card(), 'default', 'series.1.topic', 'Arm/Angle');
  assert.deepEqual(c.series, [{ topic: 'Drive/Speed' }, { topic: 'Arm/Angle' }]);
  assert.equal(PROFILE_BINDINGS_KEY in c, false);
});

test('the migration moves choices saved under "default" into the card keys once; a second run is a no-op', () => {
  const saved = {
    ...card(),
    [PROFILE_BINDINGS_KEY]: { default: { 'series.1.topic': 'Arm/Angle' }, 'robot-b': { topic: 'Flywheel/Rpm' }, bad: 3, '': { topic: 'x' } },
  };
  const once = migrateProfileBindings(saved);
  assert.deepEqual(once.series, [{ topic: 'Drive/Speed' }, { topic: 'Arm/Angle' }]);
  assert.deepEqual(once[PROFILE_BINDINGS_KEY], { 'robot-b': { topic: 'Flywheel/Rpm' } });
  assert.deepEqual(migrateProfileBindings(once), once);
  // unreadable profileBindings are dropped
  assert.equal(PROFILE_BINDINGS_KEY in migrateProfileBindings({ topic: 'a', [PROFILE_BINDINGS_KEY]: 'junk' }), false);
});

test('role binding still fills empty keys after a profile is applied', () => {
  const c = setProfileBinding({ topic: '', roles: [{ key: 'topic', bind: 'battery' }] }, 'robot-b', 'topic', '');
  const topics = { 'Robot/Battery': { name: 'Robot/Battery', type: 'double', writable: false, meta: { role: 'battery' } } };
  const eff = effectiveConfig(configForProfile(c, 'robot-b'), { topics });
  assert.equal(eff.config.topic, 'Robot/Battery');
  assert.equal(eff.state, 'resolved');
});

// ------------------------------------------------------------------------------------------------ loading a layout

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let L;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-profile-bindings-'));
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { validateLayout } from ${JSON.stringify(path.join(APP, 'src/dashboard/layoutPersistence.ts').replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'profile-bindings.entry.ts',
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
  L = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('loading a layout migrates each card once; a 1.x card keeps its config object', () => {
  const plain = card();
  const saved = { ...card(), [PROFILE_BINDINGS_KEY]: { default: { topic: 'Arm/Angle' }, 'robot-b': { topic: 'Flywheel/Rpm' } } };
  const child = { topic: '', [PROFILE_BINDINGS_KEY]: { default: { topic: 'Drive/Speed' } } };
  const file = {
    version: 1,
    tabs: [
      {
        id: 't1',
        name: 'Main',
        widgets: [
          { id: 'a', type: 'number', x: 0, y: 0, w: 2, h: 2, config: plain },
          { id: 'b', type: 'graph', x: 2, y: 0, w: 4, h: 3, config: saved },
          { id: 'c', type: 'layout-list', x: 0, y: 3, w: 4, h: 4, config: {}, children: [{ id: 'c1', type: 'number', x: 0, y: 0, w: 2, h: 1, config: child }] },
        ],
      },
    ],
  };
  const once = L.validateLayout(file);
  const [a, b, c] = once.tabs[0].widgets;
  assert.equal(a.config, plain, 'the same object: nothing changes for a 1.x card');
  assert.equal(b.config.topic, 'Arm/Angle');
  assert.deepEqual(b.config[PROFILE_BINDINGS_KEY], { 'robot-b': { topic: 'Flywheel/Rpm' } });
  assert.equal(c.children[0].config.topic, 'Drive/Speed');
  assert.equal(PROFILE_BINDINGS_KEY in c.children[0].config, false);
  // a second load (the saved migrated file) changes nothing
  assert.deepEqual(L.validateLayout(JSON.parse(JSON.stringify(once))), once);
  assert.equal(saved.topic, 'Shooter/Velocity', 'the input is not changed');
});

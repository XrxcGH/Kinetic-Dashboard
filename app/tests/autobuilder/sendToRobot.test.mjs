// "Send to robot" from end to end (src/autobuilder/io.ts) against a fake robot: what is asked, what is written, in which
// order, and what the file list says afterwards.
// Run: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, newAuto, serializeAuto, serializeProject } from '../../src/autobuilder/model.ts';
import { io, ui, useAutoBuilder } from './ioHarness.mjs';

const PROJECT = 'kinetic.project.json';
const AUTO = 'autos/Two cycle.kauto';
let files;
let writes;
let fail;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const rel = u.searchParams.get('path');
  if (fail?.(init.method ?? 'GET', rel)) throw new TypeError('fetch failed');
  if (rel === null)
    return Response.json({ root: '/', apkTime: null, version: 1, files: Object.entries(files).map(([path, t]) => ({ path, size: t.length, mtime: 0, hash: autoFileHash(t), source: 'sdcard', sdcard: true, apk: false })) });
  if (init.method === 'PUT') {
    files[rel] = init.body;
    writes.push(rel);
    return Response.json({ ok: true, path: rel, size: init.body.length, mtime: 0, hash: autoFileHash(init.body) });
  }
  return rel in files ? new Response(files[rel]) : new Response('There is no file', { status: 404 });
};

const finder = serializeAuto({ ...newAuto('Finder'), command: { type: 'sequential', children: [{ type: 'pathfind', waypoint: 'Launch', rotationDeg: 0 }] } });
const robotProject = (patch) => serializeProject({ ...defaultProject(), linkedWaypoints: { Launch: { x: 50, y: 20 } }, ...patch });
const asked = () => ui.log.filter((x) => x.kind !== 'toast');
const toasts = () => ui.log.filter((x) => x.kind === 'toast').map((x) => x.text);

beforeEach(() => {
  files = {};
  writes = [];
  fail = null;
  ui.log.length = 0;
  ui.answers = [];
  useAutoBuilder.getState().reset();
  io.addExamples();
  useAutoBuilder.getState().setActive('auto:Two cycle');
  ui.log.length = 0;
});

test('an empty robot: no question, the project file last, and nothing is marked as different afterwards', async () => {
  assert.equal(await io.sendActiveToRobot(), true);
  assert.deepEqual(asked(), []);
  assert.equal(writes.at(-1), PROJECT);
  assert.equal(writes.at(-2), AUTO);
  assert.ok(writes.length > 2 && writes.slice(0, -2).every((r) => r.startsWith('paths/')));
  const s = useAutoBuilder.getState();
  assert.equal(s.projectRobotSync, 'same');
  assert.equal(s.files['auto:Two cycle'].robotSync, 'same');
  // Sending again, and sending after an edit of the auto, asks nothing: the robot has the copy sent from here.
  s.editAuto('Two cycle', (a) => ({ ...a, resetPose: false }));
  assert.equal(await io.sendActiveToRobot(), true);
  assert.deepEqual(asked(), []);
});

test('another project file on the robot: asked before any write, and Cancel writes nothing', async () => {
  files = { [PROJECT]: robotProject({ allianceFlip: 'rotate180' }), 'autos/Finder.kauto': finder };
  ui.answers = [null];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.equal(asked().length, 1);
  assert.equal(asked()[0].review.canKeepProject, false);
  assert.deepEqual(writes, []);
  ui.answers = ['send'];
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(writes.at(-1), PROJECT);
});

test('keep the robot’s project file: only the auto and its paths are written', async () => {
  files = { [PROJECT]: robotProject(), 'autos/Finder.kauto': finder };
  const before = files[PROJECT];
  ui.answers = ['keep'];
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(files[PROJECT], before);
  assert.ok(writes.includes(AUTO) && !writes.includes(PROJECT));
  assert.match(toasts().at(-1), /kept its own project file/);
});

test('the robot changes while the question is open: it asks again', async () => {
  files = { [PROJECT]: robotProject(), 'autos/Finder.kauto': finder };
  ui.answers = [
    () => {
      files['autos/Late.kauto'] = finder.replace('Finder', 'Late');
      return 'keep';
    },
    null,
  ];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.equal(asked().length, 2);
  assert.deepEqual(writes, []);
});

test('a robot that cannot be read: nothing is written; Try again reads it again', async () => {
  let down = 1;
  fail = () => down-- > 0;
  ui.answers = [true];
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(asked()[0].title, 'Could not check the robot');
  writes = [];
  fail = () => true;
  ui.answers = [false];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.deepEqual(writes, []);
  assert.equal(useAutoBuilder.getState().busy, null);
});

test('a write that fails partway: the message names what was sent, and the project file is untouched', async () => {
  fail = (method, rel) => method === 'PUT' && rel === AUTO;
  assert.equal(await io.sendActiveToRobot(), false);
  assert.ok(writes.length > 0 && writes.every((r) => r.startsWith('paths/')));
  const text = toasts().at(-1);
  for (const w of writes) assert.ok(text.includes(w), w);
  assert.match(text, /Not confirmed: autos\/Two cycle\.kauto and kinetic\.project\.json/);
  assert.equal(useAutoBuilder.getState().busy, null);
});

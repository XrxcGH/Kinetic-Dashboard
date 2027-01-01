// "Send to robot" from end to end (src/autobuilder/files/sendToRobot.ts) against a fake robot: what is asked, what is written, in which
// order, and what the file list says afterwards.
// Run: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { io, ui, useAutoBuilder, useRobot } from './ioHarness.mjs';

const PROJECT = 'kinetic.project.json';
const AUTO = 'autos/Two cycle.kauto';
let files;
let writes;
let fail;
let noContent;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const rel = u.searchParams.get('path');
  if (fail?.(init.method ?? 'GET', rel)) throw new TypeError('fetch failed');
  if (rel === null)
    return Response.json({ root: '/', apkTime: null, version: 1, files: Object.entries(files).map(([path, t]) => ({ path, size: t.length, mtime: 0, hash: autoFileHash(t), source: 'sdcard', sdcard: true, apk: false })) });
  if (init.method === 'DELETE') {
    delete files[rel];
    return noContent ? new Response(null, { status: 204 }) : Response.json({ ok: true, path: rel, deleted: true, apkCopy: false });
  }
  if (init.method === 'PUT' && noContent) {
    files[rel] = init.body;
    return new Response(null, { status: 204 });
  }
  if (init.method === 'PUT') {
    files[rel] = init.body;
    writes.push(rel);
    return Response.json({ ok: true, path: rel, size: init.body.length, mtime: 0, hash: autoFileHash(init.body) });
  }
  return rel in files ? new Response(files[rel]) : new Response('There is no file', { status: 404 });
};

const finder = serializeAuto({ ...newAuto('Finder'), command: { type: 'sequential', children: [{ type: 'pathfind', waypoint: 'Launch', rotationDeg: 0 }] } });
const robotProject = (patch) => serializeProject({ ...defaultProject(), allianceFlip: 'mirrorX', linkedWaypoints: { Launch: { x: 50, y: 20 } }, ...patch });
const asked = () => ui.log.filter((x) => x.kind !== 'toast');
const toasts = () => ui.log.filter((x) => x.kind === 'toast').map((x) => x.text);

beforeEach(() => {
  files = {};
  writes = [];
  fail = null;
  noContent = false;
  useRobot.setState({ status: 'connected', source: 'live' });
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
  files = { [PROJECT]: robotProject({ allianceFlip: 'mirrorX' }), 'autos/Finder.kauto': finder };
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

// ---- every other way to write to the robot

const st = () => useAutoBuilder.getState();
const runs = (name, path) => serializeAuto({ ...newAuto(name), command: { type: 'sequential', children: [{ type: 'path', path }] } });
/** Opens a robot that has the path Lane, the auto Uses (it runs Lane), and Finder. */
async function openRobot() {
  files = { [PROJECT]: robotProject(), 'paths/Lane.kpath': serializePath(newPath('Lane', defaultProject())), 'autos/Uses.kauto': runs('Uses', 'Lane'), 'autos/Finder.kauto': finder };
  st().reset();
  assert.equal(await io.openLocation({ kind: 'robot' }, { skipConfirm: true }), true);
  ui.log.length = 0;
}
const flip = (allianceFlip) => st().editProject((p) => ({ ...p, allianceFlip }));

test('Save in a browser with nothing open: asks before it replaces the robot’s files; Cancel leaves the location unset', async () => {
  files = { [PROJECT]: robotProject({ allianceFlip: 'mirrorX' }), 'autos/Finder.kauto': finder };
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.equal(st().location.kind, 'none');
  assert.equal(asked()[0].save, true);
  assert.equal(asked()[0].review.canKeepProject, false);
  ui.answers = ['send'];
  assert.equal(await io.saveAll(), true);
  assert.equal(st().location.kind, 'robot');
  assert.equal(writes.at(-1), PROJECT, 'the project file goes last');
  flip('none');
  assert.equal(await io.saveAll(), true, 'the same autos are not asked about again');
  assert.equal(asked().length, 2);
});

test('the Mechanisms page’s Save with nothing open asks too', async () => {
  files = { [PROJECT]: robotProject({ allianceFlip: 'rotate180', wallMarginIn: 1 }) };
  ui.answers = [null];
  assert.equal(await io.saveProject(), false);
  assert.equal(st().location.kind, 'none');
  assert.deepEqual(writes, []);
});

test('editing the robot’s own files: Save does not ask about the user’s own edits', async () => {
  await openRobot();
  for (const f of ['rotate180', 'none', 'mirrorY']) {
    flip(f);
    st().editPath('Lane', (p) => ({ ...p, reversed: !p.reversed }));
    assert.equal(await (f === 'none' ? io.saveProject() : io.saveAll()), true);
  }
  assert.deepEqual(asked(), []);
});

test('the robot’s project file changed since it was opened: Save and the Mechanisms page ask, once', async () => {
  for (const [i, save] of [io.saveAll, io.saveProject].entries()) {
    await openRobot();
    writes = [];
    files[PROJECT] = robotProject({ allianceFlip: 'rotate180', wallMarginIn: 3 + i });
    flip('none');
    ui.answers = [null];
    assert.equal(await save(), false);
    assert.deepEqual(writes, []);
    assert.equal(st().projectEntry.dirty, true);
    assert.deepEqual(asked()[0].review.affected.map((a) => a.name).sort(), ['Finder', 'Uses']);
    ui.answers = ['send'];
    assert.equal(await save(), true);
    flip('mirrorY');
    assert.equal(await save(), true);
    assert.equal(asked().length, 2);
  }
});

test('an auto that arrived on the robot since it was opened: only that one is named, and only once', async () => {
  await openRobot();
  files['autos/Late.kauto'] = runs('Late', 'Lane');
  flip('none');
  ui.answers = ['send'];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(asked()[0].review.affected.map((a) => a.name), ['Late']);
  assert.equal(asked()[0].review.notOpen, true);
  flip('mirrorY');
  assert.equal(await io.saveAll(), true);
  assert.equal(asked().length, 1);
});

test('Send this copy: asks when other autos would change, without the keep option', async () => {
  files = { [PROJECT]: robotProject({ allianceFlip: 'rotate180' }), 'autos/Finder.kauto': finder };
  ui.answers = [null];
  assert.equal(await io.sendThisCopy('project'), false);
  assert.deepEqual(writes, []);
  assert.equal(asked()[0].review.canKeepProject, false);
});

test('deleting a path on the robot names the autos there that use it, also those not open here', async () => {
  await openRobot();
  files['autos/Late.kauto'] = runs('Late', 'Lane');
  ui.answers = [false];
  assert.equal(await io.deleteFile('path:Lane'), false);
  assert.match(asked()[0].message, /Used by Late and Uses/);
  assert.ok('paths/Lane.kpath' in files);
});

test('renaming a path on the robot: open autos follow it, and one not open here is named first', async () => {
  await openRobot();
  ui.answers = ['Lane 2'];
  assert.equal(await io.renameFile('path:Lane'), 'path:Lane 2');
  assert.match(files['autos/Uses.kauto'], /Lane 2/);
  assert.ok(!('paths/Lane.kpath' in files));
  files['autos/Late.kauto'] = runs('Late', 'Lane 2');
  ui.answers = ['Lane 3', false];
  assert.equal(await io.renameFile('path:Lane 2'), null);
  assert.match(asked().at(-1).message, /“Late”/);
  assert.ok('paths/Lane 2.kpath' in files && !('paths/Lane 3.kpath' in files));
});

test('renaming on the robot never replaces a file that is not open here, or loses a newer copy', async () => {
  await openRobot();
  files['paths/Taken.kpath'] = serializePath(newPath('Taken', defaultProject()));
  const taken = files['paths/Taken.kpath'];
  ui.answers = ['Taken'];
  assert.equal(await io.renameFile('path:Lane'), null);
  assert.equal(files['paths/Taken.kpath'], taken);
  files['autos/Uses.kauto'] = files['autos/Uses.kauto'].replace('"resetPose": true', '"resetPose": false');
  const newer = files['autos/Uses.kauto'];
  ui.answers = ['Free'];
  assert.equal(await io.renameFile('path:Lane'), null);
  assert.equal(files['autos/Uses.kauto'], newer);
  assert.match(toasts().at(-1), /changed on the robot/);
});

test('an answer with no body (204) counts as done, not as an unreachable robot', async () => {
  noContent = true;
  files['paths/A.kpath'] = '{}';
  assert.equal((await io.robotDelete('paths/A.kpath')).deleted, true);
  assert.equal((await io.robotWrite('paths/A.kpath', '{}')).hash, autoFileHash('{}'));
});

// ---- the marks of the robot's copies

const mark = (key = 'auto:Two cycle') => st().files[key].robotSync;
/** Another laptop replaces the auto on the robot. */
const replaceAuto = () => (files[AUTO] = serializeAuto({ ...newAuto('Two cycle'), command: { type: 'sequential', children: [{ type: 'wait', seconds: 7 }] } }));
const link = async (patch) => {
  useRobot.setState(patch);
  await new Promise((r) => setTimeout(r, 0));
};

test('the send check updates the marks from the list it read, also after Cancel', async () => {
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(mark(), 'same');
  replaceAuto();
  ui.answers = [null];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.equal(mark(), 'differs');
  assert.equal(st().projectRobotSync, 'same');
});

test('the end of a connection, a new one, and an unreadable robot leave no mark', async () => {
  for (const patch of [{ status: 'reconnecting' }, { connectedSince: 5 }, { source: 'replay' }, { host: '10.0.0.9' }]) {
    await link({ status: 'connected', source: 'live', host: '10.0.0.1', connectedSince: 1 });
    await io.refreshRobot({ quiet: true });
    assert.notEqual(mark(), 'unknown');
    await link(patch);
    assert.equal(mark(), 'unknown', JSON.stringify(patch));
    assert.equal(st().projectRobotSync, 'unknown');
    assert.equal(st().robotFiles, null);
  }
  await link({ status: 'connected', source: 'live', host: '10.0.0.1', connectedSince: 1 });
  await io.refreshRobot({ quiet: true });
  fail = () => true;
  await io.refreshRobot({ quiet: true });
  assert.equal(mark(), 'unknown');
});

test('a list that arrives after the connection changed marks nothing', async () => {
  await link({ status: 'connected', source: 'live', connectedSince: 1 });
  const late = io.refreshRobot({ quiet: true });
  useRobot.setState({ connectedSince: 2 });
  await late;
  assert.equal(mark(), 'unknown');
});

test('autos but no project file on the robot: the send asks, and Cancel writes nothing', async () => {
  files = { 'autos/Finder.kauto': finder };
  flip('rotate180');
  ui.answers = [null];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.equal(asked()[0].review.newProject, true);
  assert.deepEqual(asked()[0].review.affected.map((a) => a.name), ['Finder']);
  assert.deepEqual(writes, []);
  ui.answers = ['send'];
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(writes.at(-1), PROJECT);
});

test('the robot’s own files without a project file: the first save of one asks, once', async () => {
  files = { 'autos/Finder.kauto': finder };
  st().reset();
  assert.equal(await io.openLocation({ kind: 'robot' }, { skipConfirm: true }), true);
  flip('rotate180');
  ui.answers = ['send'];
  assert.equal(await io.saveAll(), true);
  assert.equal(asked().length, 1);
  flip('none');
  assert.equal(await io.saveAll(), true);
  assert.equal(asked().length, 1);
});

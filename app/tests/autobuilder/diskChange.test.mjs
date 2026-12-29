// Files that another program changed or deleted in the project folder while they were open (src/autobuilder/files/
// diskCheck.ts): nothing is written before the student chooses.  Save, one file, the project file, Send to robot, rename,
// and delete.
// Run: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';

const disk = new Map();
let writes = [];
let folder = 'C:/other';
let inside = null;
const robot = new Map();
const info = (path, text) => ({ path, size: text.length, mtime: 0, hash: autoFileHash(text) });
const put = (rel, text) => (writes.push(rel), disk.set(rel, text), info(rel, text));
const native = {
  'autos.list': () => [...disk].map(([k, t]) => info(k, t)),
  'autos.read': (_r, rel) => {
    if (!disk.has(rel)) throw new Error(`ENOENT ${rel}`);
    return disk.get(rel);
  },
  'autos.write': (_r, rel, text) => put(rel, text),
  'autos.remove': (_r, rel) => void (writes.push(`remove ${rel}`), disk.delete(rel)),
  'autos.rename': (_r, from, to) => {
    if (!disk.has(from)) throw new Error(`${from} is not in the folder any more`);
    const t = disk.get(from);
    disk.delete(from);
    return put(to, t);
  },
  'autos.chooseFolder': () => folder,
  'autos.folderInside': () => inside,
  'settings.get': () => undefined,
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  kineticNative: { invoke: async (channel, ...args) => native[channel]?.(...args), on: () => () => {} },
};
globalThis.fetch = async (url, init = {}) => {
  const rel = new URL(url).searchParams.get('path');
  if (rel === null) return Response.json({ root: '/', apkTime: null, version: 1, files: [...robot].map(([k, t]) => ({ ...info(k, t), source: 'sdcard', sdcard: true, apk: false })) });
  if (init.method === 'PUT') return robot.set(rel, init.body), Response.json({ ok: true, ...info(rel, init.body) });
  return robot.has(rel) ? new Response(robot.get(rel)) : new Response('There is no file', { status: 404 });
};
const { io, ui, useAutoBuilder, useRobot } = await import('./ioHarness.mjs');

const st = () => useAutoBuilder.getState();
const lane = (name, x) => {
  const p = newPath(name, defaultProject());
  return { ...p, waypoints: p.waypoints.map((w, i) => (i ? w : { ...w, anchor: { ...w.anchor, x } })) };
};
const xOf = (text) => JSON.parse(text).waypoints[0].anchor.x;
const hereX = (name) => st().files[`path:${name}`].doc.waypoints[0].anchor.x;
const move = (name, x) => st().editPath(name, (p) => ({ ...p, waypoints: p.waypoints.map((w, i) => (i ? w : { ...w, anchor: { ...w.anchor, x } })) }));
const questions = () => ui.log.filter((x) => x.kind !== 'toast');
const toasts = () => ui.log.filter((x) => x.kind === 'toast');
const [A, B, M, P] = ['paths/A.kpath', 'paths/B.kpath', 'autos/Main.kauto', 'kinetic.project.json'];

beforeEach(async () => {
  disk.clear();
  robot.clear();
  disk.set(P, serializeProject(defaultProject()));
  disk.set(A, serializePath(lane('A', 30)));
  disk.set(B, serializePath(lane('B', 30)));
  disk.set(M, serializeAuto({ ...newAuto('Main'), command: { type: 'sequential', children: [{ type: 'path', path: 'A' }] } }));
  ui.answers = [];
  useRobot.setState({ status: 'disconnected' });
  await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
  ui.log = [];
  writes = [];
});

test('Save asks before it writes over a file that changed on disk, and Cancel writes nothing at all', async () => {
  move('A', 40);
  move('B', 41);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.equal(hereX('A'), 40);
  assert.ok(st().files['path:A'].dirty && st().files['path:B'].dirty);
  const [q] = questions();
  assert.match(q.title, /“A” changed on disk/);
  assert.equal(q.choices.find((c) => !c.danger).id, 'load', 'the focus starts on the choice that Undo takes back');
  assert.equal(q.choices.find((c) => c.id === 'mine').danger, true);
});

test('Keep mine writes over it, and the next Save does not ask again', async () => {
  move('A', 40);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = ['mine'];
  assert.equal(await io.saveAll(), true);
  assert.equal(xOf(disk.get(A)), 40);
  move('A', 42);
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 1);
});

test('Load takes the one on disk as one undo step, and still saves the other files', async () => {
  move('A', 40);
  move('B', 41);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = ['load'];
  assert.equal(await io.saveAll(), false, 'not everything of the student is saved');
  assert.deepEqual(writes, [B]);
  assert.equal(xOf(disk.get(A)), 50);
  assert.equal(hereX('A'), 50);
  assert.equal(st().files['path:A'].dirty, false);
  st().undo('path:A');
  assert.equal(hereX('A'), 40);
  assert.equal(await io.saveAll(), true, 'the student has seen the one on disk now');
  assert.equal(xOf(disk.get(A)), 40);
});

test('a file on disk that cannot be read is not loaded, and nothing is written', async () => {
  move('A', 40);
  disk.set(A, '{ "version": 1, <<<<<<< HEAD');
  ui.answers = ['load'];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.equal(hereX('A'), 40);
  assert.match(toasts()[0].text, /could not be read/);
});

test('other line endings, or the same content, are no change; a file that Save leaves alone is never asked about', async () => {
  disk.set(A, disk.get(A).replace(/\r?\n/g, '\r\n'));
  disk.set(B, serializePath(lane('B', 50)));
  move('A', 40);
  assert.equal(await io.saveAll(), true);
  assert.equal(xOf(disk.get(A)), 40);
  assert.equal(xOf(disk.get(B)), 50);
  move('A', 45);
  disk.set(A, serializePath(lane('A', 45)));
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 0);
});

test('a file with Windows line endings when it was opened, and Unix ones now, is no change', async () => {
  disk.set(A, disk.get(A).replace(/\r?\n/g, '\r\n'));
  await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
  disk.set(A, disk.get(A).replace(/\r\n/g, '\n'));
  move('A', 40);
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 0);
});

test('a file deleted outside comes back only after a yes', async () => {
  move('A', 40);
  disk.delete(A);
  ui.answers = [false, true];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.match(questions()[0].title, /“A” was deleted/);
  assert.equal(questions()[0].focusCancel, true);
  assert.equal(await io.saveAll(), true);
  assert.equal(xOf(disk.get(A)), 40);
});

test('a change while the question is open is asked about again', async () => {
  move('A', 40);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = [() => (disk.set(A, serializePath(lane('A', 60))), 'mine'), null];
  assert.equal(await io.saveAll(), false);
  assert.equal(xOf(disk.get(A)), 60);
});

test('the project settings alone (Mechanisms page) ask, too', async () => {
  st().editProject((p) => ({ ...p, batteryScale: 0.5 }));
  disk.set(P, serializeProject({ ...defaultProject(), batteryScale: 0.7 }));
  ui.answers = [null, 'load'];
  assert.equal(await io.saveProject(), false);
  assert.deepEqual(writes, []);
  assert.match(questions()[0].title, /project settings changed on disk/);
  assert.equal(await io.saveProject(), false);
  assert.equal(st().project.batteryScale, 0.7);
  assert.equal(st().projectEntry.dirty, false);
});

test('one file, as Compare with the robot saves it', async () => {
  move('A', 40);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = [null];
  assert.equal(await io.saveOne('path:A'), false);
  assert.deepEqual(writes, []);
});

test('the first Save into a folder that already has the file asks', async () => {
  st().loadAll({ kind: 'none' }, defaultProject(), null, []);
  st().createPath('A', null, lane('A', 40));
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.equal(st().location.kind, 'none');
  assert.match(questions()[0].message, /already/);
});

test('Send to robot saves first: it asks, and after Load it sends nothing', async () => {
  useRobot.setState({ status: 'connected', host: '127.0.0.1', port: 5810 });
  st().setActive('path:A');
  move('A', 40);
  disk.set(A, serializePath(lane('A', 50)));
  for (const a of [null, 'load']) {
    ui.answers = [a];
    assert.equal(await io.sendActiveToRobot(), false);
  }
  assert.deepEqual(writes, []);
  assert.equal(robot.size, 0);
  assert.equal(hereX('A'), 50);
});

test('Rename asks about the file and about the autos it saves again', async () => {
  disk.set(M, serializeAuto({ ...JSON.parse(disk.get(M)), folder: 'New' }));
  ui.answers = ['C', null];
  assert.equal(await io.renameFile('path:A'), null);
  assert.deepEqual(writes, []);
  assert.ok(st().files['path:A']);
  assert.match(questions()[1].title, /“Main” changed on disk/);
  ui.answers = ['C', 'load'];
  assert.equal(await io.renameFile('path:A'), null, 'the student looks at the loaded file first');
  assert.equal(st().files['auto:Main'].doc.folder, 'New');
  ui.answers = ['C'];
  assert.equal(await io.renameFile('path:A'), 'path:C');
  assert.deepEqual([...disk.keys()].sort(), [M, P, B, 'paths/C.kpath'].sort());
  assert.match(disk.get(M), /"C"/);
  assert.match(disk.get(M), /"New"/);
});

test('Rename by capitals alone works when the file was deleted outside', async () => {
  disk.delete(A);
  ui.answers = ['a', true];
  assert.equal(await io.renameFile('path:A'), 'path:a');
  assert.equal(xOf(disk.get('paths/a.kpath')), 30);
});

test('Delete says that the file changed, and can load it instead', async () => {
  disk.set(B, serializePath(lane('B', 50)));
  ui.answers = [null];
  assert.equal(await io.deleteFile('path:B'), false);
  assert.match(questions()[0].message, /changed/);
  ui.answers = ['load'];
  assert.equal(await io.deleteFile('path:B'), false);
  assert.deepEqual(writes, []);
  assert.equal(hereX('B'), 50);
  move('B', 60);
  disk.set(B, serializePath(lane('B', 70)));
  ui.answers = ['delete'];
  assert.equal(await io.deleteFile('path:B'), true);
  assert.equal(disk.has(B), false);
});

test('Delete of a file that is already gone says so', async () => {
  disk.delete(B);
  ui.answers = [true];
  assert.equal(await io.deleteFile('path:B'), true);
  assert.match(questions()[0].message, /already gone/);
  assert.equal(st().files['path:B'], undefined);
});

test('when the folder is gone, Save makes no new one by itself: Cancel, or no folder chosen, writes nothing', async () => {
  move('A', 40);
  disk.clear();
  ui.answers = [null, 'other'];
  assert.equal(await io.saveAll(), false);
  folder = null;
  assert.equal(await io.saveAll(), false);
  folder = 'C:/other';
  assert.deepEqual(writes, []);
  assert.ok(st().files['path:A'].dirty);
  assert.equal(st().location.root, 'C:/p');
  assert.match(questions()[0].title, /folder is gone/);
  assert.ok(!questions()[0].choices[0].danger);
});

test('it saves every file, not only the changed ones, to the folder the student chooses', async () => {
  move('A', 40);
  disk.clear();
  ui.answers = ['other'];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual([...disk.keys()].sort(), [A, B, M, P].sort());
  assert.equal(xOf(disk.get(A)), 40);
  assert.equal(st().location.root, 'C:/other');
  assert.ok(!st().files['path:B'].dirty);
  assert.equal(toasts().length, 1);
  move('B', 41);
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 1, 'the next Save is an ordinary one');
});

test('when the student chooses the moved folder, only what differs is written', async () => {
  const kept = new Map(disk);
  move('A', 40);
  disk.clear();
  ui.answers = ['other'];
  native['autos.chooseFolder'] = () => (kept.forEach((t, k) => disk.set(k, t)), 'C:/other');
  assert.equal(await io.saveAll(), true);
  native['autos.chooseFolder'] = () => folder;
  assert.deepEqual(writes, [A]);
  assert.equal(st().location.root, 'C:/other');
});

test('the top of a robot project: Kinetic offers the folder where the files belong, and writes nothing before', async () => {
  const right = 'C:/bot/TeamCode/src/main/assets/kinetic';
  move('A', 40);
  disk.clear();
  [folder, inside] = ['C:/bot', right];
  try {
    ui.answers = ['other', null];
    assert.equal(await io.saveAll(), false);
    assert.deepEqual([writes, st().location.root], [[], 'C:/p']);
    const q = questions()[1];
    assert.ok(q.message.includes(right) && q.message.includes('C:/bot '), q.message);
    ui.answers = ['other', 'right'];
    assert.equal(await io.saveAll(), true);
    assert.equal(st().location.root, right);
    disk.clear();
    move('A', 41);
    ui.answers = ['other', 'chosen'];
    assert.equal(await io.saveAll(), true);
    assert.equal(st().location.root, 'C:/bot');
  } finally {
    [folder, inside] = ['C:/other', null];
  }
});

test('Rename and Send stop at a folder that is gone, too', async () => {
  disk.clear();
  ui.answers = ['C', null];
  assert.equal(await io.renameFile('path:A'), null);
  move('A', 40);
  ui.answers = [null];
  assert.equal(await io.saveOne('path:A'), false);
  ui.answers = ['here'];
  assert.equal(await io.saveOne('path:A'), true);
  assert.deepEqual([...disk.keys()].sort(), [A, B, M, P].sort());
  assert.equal(st().location.root, 'C:/p');
});
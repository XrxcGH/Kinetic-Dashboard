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
/** Files that another program holds open: the list leaves them out, and nobody can read them. */
const locked = new Set();
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: (k) => void kept.delete(k) };
let inside = null;
const robot = new Map();
const info = (path, text) => ({ path, size: text.length, mtime: 0, hash: autoFileHash(text) });
const put = (rel, text) => (writes.push(rel), disk.set(rel, text), info(rel, text));
const native = {
  'autos.list': () => [...disk].filter(([k]) => !locked.has(k)).map(([k, t]) => info(k, t)),
  'autos.read': (_r, rel) => {
    if (locked.has(rel)) throw new Error(`EBUSY: resource busy or locked, open '${rel}'`);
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
  locked.clear();
  kept.clear();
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

test('Load takes the one on disk as one undo step, and writes nothing until the student saves again', async () => {
  move('A', 40);
  move('B', 41);
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = ['load'];
  assert.equal(await io.saveAll(), false, 'not everything of the student is saved');
  // Half of an optimized route beside another program's version of the other half would no longer meet.
  assert.deepEqual(writes, []);
  assert.ok(st().files['path:B'].dirty);
  assert.match(toasts().at(-1).text, /Nothing was saved/);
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

test('Save says "Everything is saved" only when every file is in the folder as it is here', async () => {
  assert.equal(await io.saveAll(), true);
  assert.equal(toasts().at(-1).text, 'Everything is saved.');
  // Renamed or deleted, with nothing unsaved.
  const all = new Map(disk);
  disk.clear();
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.match(questions()[0].title, /folder is gone/);
  assert.equal(toasts().length, 1);
  // One file left, one edited: all the missing ones are named.
  disk.set(P, all.get(P));
  move('A', 40);
  ui.answers = [null, 'again'];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  const q = questions()[1];
  assert.match(q.title, /3 files are not in the folder/);
  for (const n of ['A', 'B', 'Main']) assert.ok(q.message.includes(`“${n}”`), q.message);
  assert.equal(await io.saveAll(), true);
  assert.deepEqual([...disk.keys()].sort(), [...all.keys()].sort());
  assert.equal(xOf(disk.get(A)), 40);
  assert.equal(toasts().at(-1).text, 'Saved 3 files.');
});

test('a file that somebody deleted on purpose stays out, and Save never calls it saved', async () => {
  disk.delete(B);
  ui.answers = ['leave'];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(writes, []);
  assert.match(toasts().at(-1).text, /“B” is not in the folder/);
  assert.doesNotMatch(toasts().at(-1).text, /Everything is saved/);
  // The next Save does not ask again, and says it again.
  move('A', 40);
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(writes, [A]);
  assert.equal(questions().length, 1);
  assert.match(toasts().at(-1).text, /Saved one file.*“B” is not in the folder/);
  // An edited one beside it.
  disk.delete(A);
  move('A', 41);
  disk.delete(M);
  ui.answers = ['leave'];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual([...disk.keys()].sort(), [A, P].sort());
  assert.equal(questions().length, 2);
});

test('Save with a clean file that changed, is locked, or cannot be read: nothing false is said', async () => {
  disk.set(B, serializePath(lane('B', 50)));
  assert.equal(await io.saveAll(), true);
  assert.equal(hereX('B'), 50);
  assert.deepEqual(toasts().map((t) => t.text), ['Loaded “B” from disk. Undo brings your version back.']);
  disk.set(B, '<<<<<<< HEAD');
  move('A', 40);
  assert.equal(await io.saveAll(), true, 'a damaged file does not stop the others');
  assert.equal(xOf(disk.get(A)), 40);
  assert.match(toasts().at(-1).text, /Saved one file.*“B”.*cannot be read/);
  disk.set(B, serializePath(lane('B', 50)));
  locked.add(B);
  assert.equal(await io.saveAll(), true);
  assert.match(toasts().at(-1).text, /“B”/);
  assert.doesNotMatch(toasts().at(-1).text, /Everything is saved/);
  assert.deepEqual(questions(), []);
});

test('Save of the project settings, or of one file, also looks when nothing is unsaved', async () => {
  disk.delete(P);
  disk.delete(A);
  ui.answers = [false, true, true];
  assert.equal(await io.saveProject(), false);
  assert.equal(await io.saveProject(), true);
  assert.ok(disk.has(P));
  assert.equal(await io.saveOne('path:A'), true);
  assert.ok(disk.has(A));
});

test('Rename before Save renames the saved text: the unsaved route stays unsaved as a whole', async () => {
  move('A', 40);
  move('B', 41);
  ui.answers = ['C'];
  assert.equal(await io.renameFile('path:A'), 'path:C');
  assert.equal(xOf(disk.get('paths/C.kpath')), 30);
  assert.equal(JSON.parse(disk.get('paths/C.kpath')).name ?? 'C', 'C');
  assert.equal(disk.has(A), false);
  assert.ok(st().files['path:C'].dirty && st().files['path:B'].dirty);
  assert.equal(hereX('C'), 40);
  assert.equal(await io.saveAll(), true);
  assert.deepEqual([xOf(disk.get('paths/C.kpath')), xOf(disk.get(B))], [40, 41]);
  // By capitals alone, too.
  move('C', 50);
  ui.answers = ['c'];
  assert.equal(await io.renameFile('path:C'), 'path:c');
  assert.equal(xOf(disk.get('paths/c.kpath')), 40);
  assert.ok(st().files['path:c'].dirty);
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

test('Send to robot asks about every file it sends, also those without edits', async () => {
  useRobot.setState({ status: 'connected', host: '127.0.0.1', port: 5810 });
  st().setActive('auto:Main');
  const theirs = serializeAuto({ ...JSON.parse(disk.get(M)), folder: 'New' });
  disk.set(M, theirs);
  disk.set(B, serializePath(lane('B', 50))); // not sent, so not asked about
  ui.answers = ['load'];
  assert.equal(await io.sendActiveToRobot(), false);
  assert.equal(questions().length, 1);
  assert.match(questions()[0].title, /“Main” changed on disk/);
  assert.equal(robot.size, 0);
  assert.equal(st().files['auto:Main'].doc.folder, 'New');
  assert.match(toasts().at(-1).text, /Nothing was sent/);
  assert.equal(await io.sendActiveToRobot(), true);
  assert.equal(robot.get(M), theirs);
  assert.deepEqual(writes, []);
  // Keep mine: the folder gets the version that the robot gets.
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = ['mine'];
  assert.equal(await io.sendActiveToRobot(), true);
  assert.deepEqual(writes, [A]);
  assert.equal(xOf(disk.get(A)), 30);
  assert.equal(xOf(robot.get(A)), 30);
});

test('Send this copy checks the folder, too', async () => {
  useRobot.setState({ status: 'connected', host: '127.0.0.1', port: 5810 });
  disk.set(A, serializePath(lane('A', 50)));
  ui.answers = ['load'];
  assert.equal(await io.sendThisCopy('path:A'), false);
  assert.equal(robot.size, 0);
  assert.equal(await io.sendThisCopy('path:A'), true);
  assert.equal(xOf(robot.get(A)), 50);
});

test('with nothing opened or edited, Save does nothing', async () => {
  native['settings.get'] = () => 'C:/p';
  native['autos.projectRoot'] = () => ({ root: 'C:/p', exists: true, projectDir: 'C:/p' });
  st().loadAll({ kind: 'none' }, defaultProject(), null, []);
  assert.equal(await io.saveAll(), false);
  assert.deepEqual([questions(), writes, st().location], [[], [], { kind: 'none' }]);
});

test('project settings that were not loaded never replace the ones in the folder', async () => {
  const real = serializeProject({ ...defaultProject(), batteryScale: 0.7, linkedWaypoints: { Launch: { x: 50, y: 20 } } });
  disk.set(P, real);
  for (const save of [io.saveAll, io.saveProject]) {
    st().loadAll({ kind: 'none' }, defaultProject(), null, []);
    st().editProject((p) => ({ ...p, batteryScale: 0.5 }));
    ui.answers = [null, 'load'];
    ui.log = [];
    assert.equal(await save(), false);
    assert.equal(st().project.batteryScale, 0.5);
    const [q] = questions();
    assert.match(q.title, /^The project settings are already in the folder$/);
    assert.deepEqual(q.choices.map((c) => c.id), ['load']);
    assert.equal(await save(), false);
    assert.equal(st().project.batteryScale, 0.7);
    assert.equal(disk.get(P), real);
  }
  // A path of the student's own beside it: only that one can be kept.
  st().loadAll({ kind: 'none' }, defaultProject(), null, []);
  st().createPath('A', null, lane('A', 40));
  ui.answers = ['load', 'mine', 'mine'];
  assert.equal(await io.saveAll(), false);
  assert.equal(await io.saveAll(), true);
  assert.equal(disk.get(P), real);
  assert.equal(xOf(disk.get(A)), 40);
});

test('Create a project opens the settings that are in the folder by then', async () => {
  const real = serializeProject({ ...defaultProject(), batteryScale: 0.7 });
  disk.set(P, real);
  st().loadAll({ kind: 'none' }, defaultProject(), null, []);
  assert.equal(await io.createProjectAt('C:/p'), true);
  assert.equal(disk.get(P), real);
  assert.equal(st().project.batteryScale, 0.7);
});

test('a file that another program has open is not called deleted, and nothing is written', async () => {
  move('A', 40);
  locked.add(A);
  assert.equal(await io.saveAll(), false);
  assert.equal(await io.deleteFile('path:A'), false);
  assert.deepEqual([questions(), writes], [[], []]);
  for (const t of toasts()) assert.match(t.text, /“A” is open in another program/);
  // Also when it is every file: the folder is not gone.
  for (const k of disk.keys()) locked.add(k);
  assert.equal(await io.saveAll(), false);
  assert.deepEqual([questions(), writes], [[], []]);
});

test('Rename of a path leaves out the autos that do not use it', async () => {
  disk.set(M, serializeAuto({ ...JSON.parse(disk.get(M)), folder: 'New' }));
  ui.answers = ['C'];
  assert.equal(await io.renameFile('path:B'), 'path:C');
  assert.match(disk.get(M), /"New"/);
});

/** Kinetic closes with unsaved work, `between` happens, and it opens the folder again and restores. */
const restart = async (between, loc = { kind: 'project', root: 'C:/p' }) => {
  io.writeDrafts();
  st().reset();
  await between();
  ui.log = [];
  await io.openLocation(loc, { skipConfirm: true });
  toasts().find((t) => t.action?.label === 'Restore').action.onClick();
  ui.log = [];
};

test('Restore, then Save, asks about a file that changed on disk while Kinetic was closed', async () => {
  move('A', 40);
  move('B', 41);
  st().editProject((p) => ({ ...p, batteryScale: 0.5 }));
  await restart(() => {
    disk.set(A, serializePath(lane('A', 50)));
    disk.set(P, serializeProject({ ...defaultProject(), batteryScale: 0.7 }));
  });
  assert.equal(hereX('A'), 40);
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.match(questions()[0].title, /project settings and “A” changed on disk/);
  assert.deepEqual(writes, []);
  // Closed again before the answer: still asked.
  await restart(() => {});
  ui.answers = ['load'];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, []);
  assert.equal(xOf(disk.get(A)), 50);
  assert.equal(st().project.batteryScale, 0.7);
});

test('Restore, then Save, asks nothing when the folder is as it was, and asks about a deleted file', async () => {
  move('A', 40);
  await restart(() => disk.set(A, disk.get(A).replace(/\r?\n/g, '\r\n')));
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 0);
  move('A', 41);
  await restart(() => disk.delete(A));
  ui.answers = [false];
  assert.equal(await io.saveAll(), false);
  assert.match(questions()[0].title, /“A” was deleted/);
});

test('a new file restored beside one that got its name since asks, too', async () => {
  st().createPath('N', null, lane('N', 40));
  await restart(() => disk.set('paths/N.kpath', serializePath(lane('N', 50))));
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.match(questions()[0].title, /“N”/);
});

test('a draft of an older Kinetic does not know its version: it asks when the folder differs from it', async () => {
  const strip = () => {
    const k = 'kinetic.autoBuilder.drafts';
    const d = JSON.parse(kept.get(k));
    delete d.projectBase;
    for (const f of d.files) delete f.base;
    kept.set(k, JSON.stringify(d));
  };
  move('A', 40);
  await restart(strip);
  ui.answers = [null, 'mine'];
  assert.equal(await io.saveAll(), false);
  assert.match(questions()[0].title, /“A” is different on disk/);
  assert.equal(await io.saveAll(), true);
  assert.equal(xOf(disk.get(A)), 40);
  move('A', 41);
  await restart(() => (strip(), disk.set(A, serializePath(lane('A', 41)))));
  ui.log = [];
  assert.equal(await io.saveAll(), true);
  assert.equal(questions().length, 0);
});

test('the same on the robot: its copy changed while Kinetic was closed', async () => {
  useRobot.setState({ status: 'connected', host: '127.0.0.1', port: 5810 });
  for (const [k, t] of disk) robot.set(k, t);
  await io.openLocation({ kind: 'robot' }, { skipConfirm: true });
  move('A', 40);
  await restart(() => robot.set(A, serializePath(lane('A', 50))), { kind: 'robot' });
  ui.answers = [null];
  assert.equal(await io.saveAll(), false);
  assert.equal(questions().length, 1);
  assert.equal(xOf(robot.get(A)), 50);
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
/** An answer that comes after another program changed the folder. */
const after = (change, answer) => () => (change(), answer);
const newer = (rel, name) => disk.set(rel, serializePath(lane(name, 60)));

test('Save again looks once more: a newer file that came back during the question is not written over', async () => {
  for (const [pick, onDisk, here, saved] of [[null, 60, 30, false], ['load', 60, 60, false], ['mine', 30, 30, true]]) {
    disk.set(A, serializePath(lane('A', 30)));
    await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
    ui.log = [];
    writes = [];
    disk.delete(A);
    ui.answers = [after(() => newer(A, 'A'), 'again'), pick];
    assert.equal(await io.saveAll(), saved, String(pick));
    assert.match(questions()[1].title, /“A” changed on disk/);
    assert.deepEqual([xOf(disk.get(A)), hereX('A'), writes], [onDisk, here, saved ? [A] : []], String(pick));
  }
});

test('Save again: a file that is back as it was, or still missing, is written without a second question', async () => {
  const was = disk.get(A);
  for (const change of [() => disk.set(A, was), () => disk.set(A, was.replace(/\n/g, '\r\n')), () => {}]) {
    disk.delete(A);
    writes = [];
    ui.log = [];
    ui.answers = [after(change, 'again')];
    assert.equal(await io.saveAll(), true);
    assert.equal(questions().length, 1);
    assert.deepEqual(writes, [A]);
    assert.equal(xOf(disk.get(A)), 30);
  }
});

test('Save all again with several files: only the one that came back newer is asked about', async () => {
  const main = disk.get(M);
  // Its own folder: a file that an earlier test left out is not asked about again.
  await io.openLocation({ kind: 'project', root: 'C:/several' }, { skipConfirm: true });
  ui.log = [];
  writes = [];
  move('B', 41);
  disk.delete(A);
  disk.delete(M);
  disk.delete(B);
  ui.answers = [after(() => (newer(A, 'A'), disk.set(M, main)), 'again'), null];
  assert.equal(await io.saveAll(), false);
  assert.deepEqual(writes, [], 'Cancel writes nothing at all');
  assert.equal(xOf(disk.get(A)), 60);
  disk.delete(A);
  disk.delete(M);
  ui.log = [];
  ui.answers = [after(() => (newer(A, 'A'), disk.set(M, main)), 'again'), 'mine'];
  assert.equal(await io.saveAll(), true);
  assert.match(questions()[1].title, /^“A” changed on disk/);
  assert.deepEqual([...writes].sort(), [M, A, B]);
  assert.deepEqual([xOf(disk.get(A)), xOf(disk.get(B))], [30, 41]);
});
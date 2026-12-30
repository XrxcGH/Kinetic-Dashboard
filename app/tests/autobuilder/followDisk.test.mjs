// The Auto Builder takes over what another program (a git pull) did in the project folder, when the window gets the
// focus or the page opens (src/autobuilder/files/followDisk.ts): files without edits are read again, new ones appear,
// edited ones are only marked, and nothing happens in the middle of something else.
// Run: npm test
import { beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';

const disk = new Map();
const locked = new Set();
let writes = [];
let lists = 0;
let atOnce = 0;
let most = 0;
let onList = null;
const info = (path, text) => ({ path, size: text.length, mtime: 0, hash: autoFileHash(text) });
const native = {
  'autos.list': async () => {
    lists++;
    most = Math.max(most, ++atOnce);
    await new Promise((r) => setTimeout(r, 5));
    onList?.();
    atOnce--;
    return [...disk].filter(([k]) => !locked.has(k)).map(([k, t]) => info(k, t));
  },
  'autos.read': (_r, rel) => {
    if (locked.has(rel)) throw new Error(`EBUSY: resource busy or locked, open '${rel}'`);
    if (!disk.has(rel)) throw new Error(`ENOENT ${rel}`);
    return disk.get(rel);
  },
  'autos.write': (_r, rel, text) => (writes.push(rel), disk.set(rel, text), info(rel, text)),
  'settings.get': () => undefined,
};
const listeners = {};
globalThis.window = {
  addEventListener: (type, fn, capture) => {
    if (type === 'focus') assert.ok(!capture, 'the focus of the window, not of every field in it');
    listeners[type] = fn;
  },
  removeEventListener: (type) => void delete listeners[type],
  kineticNative: { invoke: async (channel, ...args) => native[channel]?.(...args), on: () => () => {} },
};
class El {}
Object.assign(globalThis, { HTMLElement: El, HTMLInputElement: class extends El { type = 'text'; }, HTMLTextAreaElement: class extends El {}, HTMLSelectElement: class extends El {}, requestAnimationFrame: () => 0 });
let modal = null;
globalThis.document = { activeElement: null, body: null, querySelector: (q) => (q.includes('.modal') ? modal : null) };
const { io, ui, useAutoBuilder } = await import('./ioHarness.mjs');
const { askAboutMark, startFollowingDisk, useDiskMarks } = await import('../../src/autobuilder/files/followDisk.ts');
const { useOptimizer, optimizerDeps, closeOptimizer, openOptimizer } = await import('../../src/autobuilder/optimize/ui/state.ts');
optimizerDeps.notify = () => {};

const st = () => useAutoBuilder.getState();
const lane = (name, x) => {
  const p = newPath(name, defaultProject());
  return { ...p, waypoints: p.waypoints.map((w, i) => (i ? w : { ...w, anchor: { ...w.anchor, x } })) };
};
const auto = (name, ...paths) => serializeAuto({ ...newAuto(name), command: { type: 'sequential', children: paths.map((path) => ({ type: 'path', path })) } });
const hereX = (name) => st().files[`path:${name}`]?.doc.waypoints[0].anchor.x;
const put = (name, x) => disk.set(`paths/${name}.kpath`, serializePath(lane(name, x)));
const move = (name, x) => st().editPath(name, () => lane(name, x));
const toasts = () => ui.log.filter((x) => x.kind === 'toast').map((x) => x.text);
const marks = () => useDiskMarks.getState().marks;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const focus = async (ms = 40) => {
  listeners.focus();
  await wait(ms);
};
const RETRY = 560;
const [M, P] = ['autos/Main.kauto', 'kinetic.project.json'];
let stop;

beforeEach(async () => {
  disk.clear();
  locked.clear();
  modal = null;
  onList = null;
  document.activeElement = null;
  disk.set(P, serializeProject(defaultProject()));
  put('A', 30);
  put('B', 30);
  disk.set(M, auto('Main', 'A'));
  ui.answers = [];
  await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
  st().setActive('path:A');
  stop = startFollowingDisk();
  await wait(30);
  ui.log = [];
  writes = [];
  lists = most = 0;
});
afterEach(() => {
  closeOptimizer();
  st().setPreview({ playing: false });
  st().setBusy(null);
  stop();
});

test('files without edits are read again by themselves, with one message and an Undo', async () => {
  put('A', 50);
  disk.set(P, serializeProject({ ...defaultProject(), batteryScale: 0.7 }));
  await focus();
  assert.equal(hereX('A'), 50);
  assert.equal(st().project.batteryScale, 0.7);
  assert.equal(st().files['path:A'].dirty || st().projectEntry.dirty, false);
  assert.deepEqual(toasts(), ['Loaded the project settings and “A” from disk. Undo brings your version back.']);
  await focus();
  assert.equal(toasts().length, 1);
  st().undo('path:A');
  assert.equal(hereX('A'), 30);
  await focus();
  assert.equal(hereX('A'), 30, 'the version that Undo brought back is an edit');
  assert.deepEqual(writes, []);
});

test('new files appear, and a file that is gone stays open, marked, and is not written back', async () => {
  put('N', 44);
  disk.set('autos/New.kauto', auto('New', 'N'));
  disk.delete('paths/B.kpath');
  await focus();
  assert.equal(hereX('N'), 44);
  assert.equal(st().files['auto:New'].dirty, false);
  assert.equal(hereX('B'), 30);
  assert.deepEqual(marks(), { 'path:B': 'gone' });
  assert.equal(toasts().length, 1);
  assert.match(toasts()[0], /New in the folder: “N” and “New”/);
  assert.match(toasts()[0], /“B” was deleted from the folder/);
  await focus();
  assert.equal(toasts().length, 1, 'said once');
  move('A', 41);
  ui.answers = ['leave'];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(writes, ['paths/A.kpath']);
  assert.deepEqual(marks(), { 'path:B': 'gone' });
  put('B', 30);
  await focus();
  assert.deepEqual(marks(), {});
});

test('a file with edits is only marked; Save asks, and the mark goes with the answer', async () => {
  move('A', 40);
  move('B', 41);
  put('A', 50);
  disk.delete('paths/B.kpath');
  await focus();
  assert.deepEqual([hereX('A'), hereX('B')], [40, 41]);
  assert.deepEqual(ui.log, []);
  assert.deepEqual(marks(), { 'path:A': 'changed', 'path:B': 'gone' });
  ui.answers = ['mine', true];
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(marks(), {});
});

test('undone edits that Redo can bring back count as edits, and the mark asks', async () => {
  move('A', 40);
  st().undo('path:A');
  put('A', 50);
  await focus();
  assert.equal(hereX('A'), 30);
  assert.deepEqual(marks(), { 'path:A': 'changed' });
  st().redo('path:A');
  assert.equal(hereX('A'), 40);
  ui.answers = ['load'];
  await askAboutMark('path:A');
  assert.equal(hereX('A'), 50);
  assert.deepEqual(marks(), {});
});

test('it waits for a dialog, a drag, a text field, a preview, a search, and a save, and then does it', async () => {
  const states = [
    [() => (modal = {}), () => (modal = null)],
    [() => listeners.pointerdown(), () => listeners.pointerup()],
    [() => (document.activeElement = new HTMLInputElement()), () => (document.activeElement = null)],
    [() => st().setPreview({ playing: true }), () => st().setPreview({ playing: false })],
    [() => useOptimizer.setState({ phase: 'running', target: 'path:A' }), () => useOptimizer.setState({ phase: 'closed', target: null })],
    [() => st().setBusy('Saving…'), () => st().setBusy(null)],
  ];
  let x = 50;
  for (const [begin, end] of states) {
    begin();
    put('A', ++x);
    lists = 0;
    await focus();
    assert.equal(hereX('A') === x, false);
    assert.equal(lists, 0);
    end();
    await wait(RETRY);
    assert.equal(hereX('A'), x);
  }
});

test('something that begins while it looks is waited for, and an edit in that time is kept', async () => {
  put('A', 50);
  onList = () => (modal = {});
  await focus();
  assert.equal(hereX('A'), 30);
  onList = null;
  modal = null;
  await wait(RETRY);
  assert.equal(hereX('A'), 50);
  put('A', 60);
  onList = () => move('A', 55);
  await focus();
  assert.equal(hereX('A'), 55);
  assert.deepEqual(marks(), { 'path:A': 'changed' });
});

test('an open Optimize result goes when a file changed, and stays otherwise', async () => {
  const show = () => {
    closeOptimizer();
    openOptimizer('path:A');
    useOptimizer.setState({ phase: 'result', result: { status: 'faster', paths: [{ name: 'A', before: 2, after: 1, path: lane('A', 33), what: [] }], project: null, autos: {}, autoTimes: [], poses: [], notes: [] } });
  };
  show();
  put('N', 44);
  await focus();
  assert.equal(useOptimizer.getState().phase, 'result');
  assert.equal(st().files['path:N'], undefined, 'later');
  const looked = lists;
  await wait(RETRY);
  assert.equal(lists, looked, 'it does not look again and again');
  put('A', 50);
  await focus();
  assert.equal(useOptimizer.getState().phase, 'before');
  assert.match(useOptimizer.getState().notice, /discarded/);
  assert.equal(hereX('A'), 50);
});

test('a locked or half-written file is left alone until the next focus, and a missing folder is not mentioned', async () => {
  put('B', 50);
  disk.set('paths/A.kpath', '{ "version": 1, "way');
  disk.set('paths/N.kpath', '{');
  locked.add('paths/B.kpath');
  await focus();
  assert.deepEqual([hereX('A'), hereX('B'), st().files['path:N'], toasts(), marks()], [30, 30, undefined, [], {}]);
  locked.clear();
  put('A', 51);
  put('N', 52);
  await focus();
  assert.deepEqual([hereX('A'), hereX('B'), hereX('N')], [51, 50, 52]);
  ui.log = [];
  disk.clear();
  await focus();
  assert.deepEqual([ui.log, marks(), Object.keys(st().files).length], [[], {}, 4]);
});

test('a file that could not be read when the folder opened appears once it is whole', async () => {
  disk.set('paths/N.kpath', '{');
  disk.set(P, '{');
  await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
  assert.equal(st().loadErrors.length, 2);
  put('N', 44);
  disk.set(P, serializeProject({ ...defaultProject(), batteryScale: 0.7 }));
  await focus();
  assert.equal(hereX('N'), 44);
  assert.equal(st().project.batteryScale, 0.7);
  assert.deepEqual(st().loadErrors, []);
});

test('200 files: quick, one look at a time, and a short message', async () => {
  for (let i = 0; i < 200; i++) put(`P${i}`, 30);
  await io.openLocation({ kind: 'project', root: 'C:/p' }, { skipConfirm: true });
  ui.log = [];
  for (let i = 0; i < 200; i++) put(`P${i}`, 40);
  most = 0;
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) listeners.focus();
  while (hereX('P199') !== 40 && performance.now() - t0 < 5000) await wait(5);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `${ms} ms`);
  assert.equal(hereX('P0'), 40);
  await wait(RETRY);
  assert.equal(most, 1);
  assert.equal(toasts().length, 1);
  assert.ok(toasts()[0].length < 160, toasts()[0]);
});

test('Load from disk also reads the new paths that the loaded auto uses', async () => {
  st().editAuto('Main', (a) => ({ ...a, folder: 'Mine' }));
  put('N', 44);
  put('Other', 45);
  disk.set(M, auto('Main', 'A', 'N', 'Nowhere'));
  ui.answers = ['load'];
  await io.saveAll();
  assert.equal(hereX('N'), 44);
  assert.equal(st().files['path:N'].dirty, false);
  assert.equal(st().files['path:Other'], undefined);
  assert.match(toasts()[0], /Loaded “Main” from disk, with the new “N”/);
});

const CONFLICT = '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n';
const warnings = () => ui.log.filter((x) => x.title?.includes('cannot be read'));

test('a merge conflict in an open file is said once, marked, and not written over; the message goes when it is fixed', async () => {
  const was = disk.get('paths/A.kpath');
  disk.set('paths/A.kpath', CONFLICT);
  put('B', 50);
  await focus(40 + RETRY);
  assert.deepEqual([hereX('A'), hereX('B')], [30, 50]);
  assert.deepEqual(marks(), { 'path:A': 'unreadable' });
  assert.equal(warnings().length, 1);
  assert.equal(warnings()[0].title, 'A file in the folder cannot be read');
  assert.equal(warnings()[0].text, '“A” cannot be read, for example because of a merge conflict. Kinetic still shows the version that was open and does not write over the file without asking. Fix the file in your editor or Git program, then come back to Kinetic.');
  assert.equal(warnings()[0].keep, true);
  await focus();
  ui.dismissed = [];
  assert.equal(await io.saveAll(), true);
  assert.doesNotMatch(toasts().at(-1), /Everything is saved/);
  assert.match(toasts().at(-1), /“A” in the folder cannot be read/);
  assert.equal(warnings().length, 1, 'said once');
  assert.deepEqual([writes, ui.dismissed, disk.get('paths/A.kpath')], [[], [], CONFLICT]);
  // Solved as it was before: nothing to load, and no message any more.
  disk.set('paths/A.kpath', was);
  await focus();
  assert.deepEqual(marks(), {});
  assert.equal(ui.dismissed.length, 1);
});

test('a conflicted file that is solved with another version is loaded, and the message goes away', async () => {
  disk.set('paths/A.kpath', CONFLICT);
  await focus(40 + RETRY);
  ui.dismissed = [];
  put('A', 70);
  await focus();
  assert.equal(hereX('A'), 70);
  assert.deepEqual([marks(), ui.dismissed.length], [{}, 1]);
});

test('Save of everything finds a conflict that the window did not see yet, and does not call it saved', async () => {
  disk.set('paths/A.kpath', CONFLICT);
  assert.equal(await io.saveAll(), true);
  assert.deepEqual(marks(), { 'path:A': 'unreadable' });
  assert.equal(warnings().length, 1);
  assert.deepEqual(writes, []);
});
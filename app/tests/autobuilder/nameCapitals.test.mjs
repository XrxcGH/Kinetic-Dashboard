// Names that differ only by capitals (src/autobuilder/files): on Windows, macOS, and the robot's shared storage they are
// one file.  Every test runs on a store that ignores capitals and on one that respects them, as a project folder and as
// the robot.  After each change the store must still hold a full copy of the path.
// Run: npm test
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';

/** Files in memory.  With `caseless`, writing over a file keeps the spelling it had, as Android does. */
class Disk {
  constructor(caseless) {
    this.caseless = caseless;
    this.files = new Map();
    this.apk = new Map();
    this.changes = [];
    this.fail = null;
    this.watch = null;
  }
  key(rel) {
    if (this.files.has(rel) || !this.caseless) return rel;
    return [...this.files.keys()].find((k) => k.toLowerCase() === rel.toLowerCase()) ?? rel;
  }
  do(op, rel, run) {
    this.fail?.(op, rel);
    const out = run();
    if (op !== 'read') {
      this.changes.push(`${op} ${rel}`);
      this.watch?.();
    }
    return out;
  }
  read(rel) {
    return this.do('read', rel, () => this.files.get(this.key(rel)) ?? this.apk.get(rel));
  }
  write(rel, text) {
    return this.do('write', rel, () => void this.files.set(this.key(rel), text));
  }
  remove(rel) {
    return this.do('remove', rel, () => this.files.delete(this.key(rel)));
  }
  rename(from, to) {
    return this.do('rename', from, () => {
      const text = this.files.get(this.key(from));
      this.files.delete(this.key(from));
      this.files.set(to, text);
    });
  }
  names() {
    return [...this.files.keys()].sort();
  }
}

let disk;
const info = (path, text) => ({ path, size: text.length, mtime: 0, hash: autoFileHash(text) });
const native = {
  'autos.list': () => disk.names().map((r) => info(r, disk.files.get(r))),
  'autos.read': (_root, rel) => {
    const text = disk.read(rel);
    if (text === undefined) throw new Error(`ENOENT ${rel}`);
    return text;
  },
  'autos.write': (_root, rel, text) => (disk.write(rel, text), info(rel, text)),
  'autos.remove': (_root, rel) => void disk.remove(rel),
  'autos.rename': (_root, from, to) => (disk.rename(from, to), info(to, disk.files.get(to))),
  'settings.get': () => undefined,
};
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  kineticNative: { invoke: async (channel, ...args) => native[channel]?.(...args), on: () => () => {} },
};
globalThis.fetch = async (url, init = {}) => {
  const rel = new URL(url).searchParams.get('path');
  if (rel === null) {
    const rels = [...new Set([...disk.names(), ...disk.apk.keys()])].sort();
    const files = rels.map((r) => {
      const card = disk.files.get(disk.key(r));
      return { ...info(r, card ?? disk.apk.get(r)), source: card === undefined ? 'apk' : 'sdcard', sdcard: card !== undefined, apk: disk.apk.has(r) };
    });
    return Response.json({ root: '/', apkTime: null, version: 1, files });
  }
  try {
    if (init.method === 'DELETE') return disk.remove(rel) ? Response.json({ ok: true, path: rel, deleted: true, apkCopy: disk.apk.has(rel) }) : new Response('There is no file', { status: 404 });
    if (init.method === 'PUT') return disk.write(rel, init.body), Response.json({ ok: true, ...info(rel, init.body) });
    const text = disk.read(rel);
    return text === undefined ? new Response('There is no file', { status: 404 }) : new Response(text);
  } catch {
    throw new TypeError('fetch failed');
  }
};
const { io, ui, useAutoBuilder, useRobot } = await import('./ioHarness.mjs');

const st = () => useAutoBuilder.getState();
const lane = (name, x = 33) => {
  const p = newPath(name, defaultProject());
  return { ...p, waypoints: p.waypoints.map((w, i) => (i ? w : { ...w, anchor: { ...w.anchor, x } })) };
};
const xOf = (text) => JSON.parse(text).waypoints[0].anchor.x;
const runs = (name, path) => serializeAuto({ ...newAuto(name), command: { type: 'sequential', children: [{ type: 'path', path }] } });
const toasts = () => ui.log.filter((x) => x.kind === 'toast');
const holds = (x) => [...disk.files.entries()].filter(([k, t]) => k.startsWith('paths/') && xOf(t) === x).map(([k]) => k);

const PLACES = [
  ['folder', true],
  ['folder', false],
  ['robot', true],
  ['robot', false],
];
const each = (title, run) => {
  for (const [place, caseless] of PLACES) test(`${title} (${place}, ${caseless ? 'ignores' : 'respects'} capitals)`, () => run(place, caseless));
};

async function open(place, caseless, files) {
  disk = new Disk(caseless);
  disk.files.set('kinetic.project.json', serializeProject(defaultProject()));
  for (const [k, v] of Object.entries(files)) disk.files.set(k, v);
  st().reset();
  assert.equal(await io.openLocation(place === 'robot' ? { kind: 'robot' } : { kind: 'project', root: 'C:/x' }, { skipConfirm: true, quiet: true }), true);
  ui.log.length = 0;
}

beforeEach(() => {
  useRobot.setState({ status: 'disconnected', source: 'live' });
  ui.log.length = 0;
  ui.answers = [];
});

each('a rename that changes only capitals keeps the file, and the autos follow', async (place, caseless) => {
  await open(place, caseless, { 'paths/Wave.kpath': serializePath(lane('Wave')), 'autos/Uses.kauto': runs('Uses', 'Wave') });
  disk.watch = () => assert.ok(holds(33).length, `no copy left after ${disk.changes.at(-1)}`);
  ui.answers = ['wave'];
  assert.equal(await io.renameFile('path:Wave'), 'path:wave');
  assert.deepEqual(disk.names().filter((n) => n.startsWith('paths/')), ['paths/wave.kpath']);
  assert.equal(JSON.parse(disk.files.get('paths/wave.kpath')).name, 'wave');
  assert.match(disk.files.get('autos/Uses.kauto'), /"path": "wave"/);
  assert.equal(st().files['path:wave'].dirty, false);
  assert.equal(st().files['auto:Uses'].dirty, false);
  assert.deepEqual(toasts(), []);
});

each('an auto renamed by its capitals keeps the file too', async (place, caseless) => {
  await open(place, caseless, { 'autos/Uses.kauto': runs('Uses', 'Wave') });
  ui.answers = ['USES'];
  assert.equal(await io.renameFile('auto:Uses'), 'auto:USES');
  assert.deepEqual(disk.names().filter((n) => n.startsWith('autos/')), ['autos/USES.kauto']);
});

each('a rename that fails at any step keeps the content, says so, and does not say Saved for a file that is not there', async (place, caseless) => {
  for (const to of ['wave', 'Other'])
    for (let step = 0; step < 12; step++) {
      await open(place, caseless, { 'paths/Wave.kpath': serializePath(lane('Wave')), 'autos/Uses.kauto': runs('Uses', 'Wave') });
      let n = 0;
      let failed = false;
      // The link drops at this step and stays down.
      disk.fail = (op) => {
        if (op === 'read' && !disk.changes.length) return;
        if (n++ < step) return;
        failed = true;
        throw new Error('link lost');
      };
      disk.watch = () => assert.ok(holds(33).length, `no copy left after ${disk.changes.at(-1)}`);
      ui.answers = [to];
      await io.renameFile('path:Wave');
      const at = `${to}, step ${step}: ${disk.changes.join(', ')}`;
      assert.ok(holds(33).length, at);
      if (!failed) break;
      assert.ok(toasts().some((t) => t.level === 'err' || t.level === 'warn'), at);
      const e = Object.values(st().files).find((f) => f.kind === 'path');
      if (!e.dirty) assert.equal(JSON.parse(disk.files.get(`paths/${e.name}.kpath`) ?? '{}').name, e.name, at);
    }
});

each('a write that the store changes on the way is noticed before the old file goes', async (place, caseless) => {
  for (const to of ['wave', 'Other']) {
    await open(place, caseless, { 'paths/Wave.kpath': serializePath(lane('Wave')) });
    const write = disk.write;
    disk.write = function (rel, text) {
      return write.call(this, rel, text.replaceAll('33', '34'));
    };
    ui.answers = [to];
    await io.renameFile('path:Wave');
    // A folder renames the file itself, so there the old text is never removed, only replaced whole.
    if (place === 'robot' || to === 'Other') assert.deepEqual(holds(33), ['paths/Wave.kpath']);
    else assert.equal(st().files['path:wave'].dirty, true);
    assert.ok(toasts().some((t) => t.level === 'err'));
  }
});

each('new, renamed, imported, and copied files never take a name that differs only by capitals', async (place, caseless) => {
  await open(place, caseless, { 'paths/Score Left.kpath': serializePath(lane('Score Left')), 'paths/B.kpath': serializePath(lane('B', 44)), 'paths/a COPY.kpath': serializePath(lane('a COPY', 55)), 'paths/A.kpath': serializePath(lane('A', 66)) });
  const seen = [];
  const refuse = () => {
    seen.push(ui.log.at(-1).validate('score left'));
    return null;
  };
  ui.answers = [refuse, refuse];
  await io.newFile('path');
  await io.renameFile('path:B');
  assert.equal(seen.length, 2);
  for (const s of seen) assert.match(s ?? '', /Score Left/);
  assert.equal(st().renameFile('path:B', 'score left'), null);
  assert.equal(st().duplicate('path:B', 'score left'), null);
  assert.equal(io.duplicateFile('path:A'), 'path:A copy 2');

  const pick = { type: '', addEventListener: (n, f) => n === 'change' && (pick.done = f), remove() {}, style: {}, click: () => pick.done() };
  pick.files = [new File([serializePath(lane('score left', 77))], 'score left.kpath')];
  globalThis.document = { createElement: () => pick, body: { appendChild() {} } };
  await io.importFile();
  assert.ok(st().files['path:score left 2']);
  assert.equal(await io.saveAll(), true);
  assert.equal(xOf(disk.files.get('paths/Score Left.kpath')), 33);
  assert.deepEqual(holds(77), ['paths/score left 2.kpath']);
});

each('a file that could not be read keeps its name', async (place, caseless) => {
  await open(place, caseless, { 'paths/Broken.kpath': '{"version":1' });
  assert.equal(st().loadErrors.length, 1);
  let said;
  ui.answers = [() => ((said = ui.log.at(-1).validate('broken')), null)];
  await io.newFile('path');
  assert.match(said ?? '', /Broken/);
});

test('a file that came since the location was opened: a rename does not replace it', async () => {
  for (const [place, caseless] of PLACES) {
    await open(place, caseless, { 'paths/Wave.kpath': serializePath(lane('Wave')) });
    disk.files.set('paths/Late.kpath', serializePath(lane('Late', 88)));
    ui.answers = ['late'];
    assert.equal(await io.renameFile('path:Wave'), null);
    assert.deepEqual(holds(88), ['paths/Late.kpath']);
    assert.deepEqual(holds(33), ['paths/Wave.kpath']);
    assert.ok(st().files['path:Wave']);
  }
});

test('two names that differ only by capitals open side by side, and each saves to its own file', async () => {
  await open('folder', false, { 'paths/Wave.kpath': serializePath(lane('Wave')), 'paths/wave.kpath': serializePath(lane('wave', 44)) });
  assert.deepEqual(Object.keys(st().files).sort(), ['path:Wave', 'path:wave']);
  st().editPath('wave', (p) => ({ ...p, reversed: true }));
  assert.equal(await io.saveAll(), true);
  assert.deepEqual([holds(33), holds(44)], [['paths/Wave.kpath'], ['paths/wave.kpath']]);
  ui.answers = ['Wave 2'];
  assert.equal(await io.renameFile('path:wave'), 'path:Wave 2');
  assert.deepEqual([holds(33), holds(44)], [['paths/Wave.kpath'], ['paths/Wave 2.kpath']]);
});

test('sending to a robot that has the name in other capitals is refused before anything is written', async () => {
  for (const caseless of [true, false]) {
    await open('folder', caseless, { 'paths/wave.kpath': serializePath(lane('wave', 44)) });
    disk = new Disk(caseless);
    disk.files.set('paths/Wave.kpath', serializePath(lane('Wave')));
    st().setActive('path:wave');
    for (const send of [io.sendActiveToRobot, () => io.sendThisCopy('path:wave')]) {
      ui.log.length = 0;
      assert.equal(await send(), false);
      assert.deepEqual(disk.changes, []);
      assert.match(toasts().at(-1).text, /“Wave”.*capitals/);
    }
    assert.equal(await io.getFromRobot('paths/Wave.kpath'), false);
    assert.deepEqual(Object.keys(st().files), ['path:wave']);
  }
});

test('an auto that uses two paths with the same letters is not sent: the robot could keep only one', async () => {
  const both = serializeAuto({ ...newAuto('Both'), command: { type: 'sequential', children: [{ type: 'path', path: 'Wave' }, { type: 'path', path: 'wave' }] } });
  await open('folder', false, { 'paths/Wave.kpath': serializePath(lane('Wave')), 'paths/wave.kpath': serializePath(lane('wave', 44)), 'autos/Both.kauto': both });
  disk = new Disk(true);
  st().setActive('auto:Both');
  assert.equal(await io.sendActiveToRobot(), false);
  assert.deepEqual(disk.changes, []);
});

test('a path built into the robot app under the old capitals is one file with the renamed one, not two', async () => {
  await open('robot', true, { 'paths/Wave.kpath': serializePath(lane('Wave')) });
  disk.apk.set('paths/Wave.kpath', serializePath(lane('Wave', 22)));
  ui.answers = ['wave'];
  assert.equal(await io.renameFile('path:Wave'), 'path:wave');
  assert.deepEqual((await io.robotList()).files.map((f) => f.path), ['kinetic.project.json', 'paths/wave.kpath']);
  st().editPath('wave', (p) => ({ ...p, reversed: true }));
  assert.equal(await io.saveAll(), true);
});

test('deleting a name the robot has only in other capitals removes nothing', async () => {
  await open('robot', true, { 'paths/Wave.kpath': serializePath(lane('Wave')) });
  disk.files = new Map([['paths/wave.kpath', serializePath(lane('wave', 44))]]);
  ui.answers = [true];
  assert.equal(await io.deleteFile('path:Wave'), false);
  assert.deepEqual(holds(44), ['paths/wave.kpath']);
});

// Import CAD: the progress reducer across the stages (elapsed time, the reading estimate, the
// simplifier's tries, the export job that makes the GLB to show), cancel at any stage, the memory question, errors
// mapped to a plain message with a next step, the browser path's format choice by extension (STEP and IGES refused
// with the reason), the browser worker's job run in node on a synthetic STL, and the wiring: the one panels.ts line,
// the audit states gated on canvasAuditOn, the module worker from the page's own origin, and the CSP left as it is.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatCount } from '../../src/lib/format.ts';

const here = dirname(fileURLToPath(import.meta.url));
const APP = join(here, '..', '..');
const read = (rel) => readFileSync(join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

const P = await import('../../src/field/3d/import/importProgress.ts');
const W = await import('../../src/field/3d/import/meshWorker.ts');
const { parseRobot3d } = await import('../../shared/robot3d.ts');

const MB = 1024 * 1024;
const run = (actions, from = P.IDLE_STATE) => actions.reduce((s, a) => P.importReducer(s, a), from);
const start = (over = {}) => ({ type: 'start', jobId: 'j1', fileName: 'robot.step', format: 'step', quality: 'medium', fileBytes: 10 * MB, at: 1000, ...over });
const prog = (stage, extra = {}, at = 2000, jobId = 'j1') => ({ type: 'progress', event: { jobId, stage, elapsedMs: at - 1000, ...extra }, at });

// ------------------------------------------------------------------------------------------------ the reducer

test('the reducer walks the stages in order: reading with its estimate, building, simplifying per try, writing, showing, done', () => {
  let s = run([start()]);
  assert.equal(s.stage, 'reading');
  assert.equal(s.estimateMs, 25_000, 'about 2.5 s per MB of STEP from the file size');
  assert.deepEqual(P.stageMarks(s).map((m) => m.mark), ['current', 'waiting', 'waiting', 'waiting', 'waiting']);

  s = run([prog('reading', { estimateMs: 30_000 }, 5000)], s);
  assert.equal(s.estimateMs, 30_000, "the engine's estimate replaces the client's");
  assert.equal(s.elapsedMs, 4000);
  assert.match(P.timeText(s).estimate, /About 26 s left to read/);
  assert.equal(P.timeText(s).elapsed, 'Elapsed: 4 s');

  s = run([{ type: 'tick', at: 40_000 }], s);
  assert.equal(s.elapsedMs, 39_000);
  assert.match(P.timeText(s).estimate, /Taking longer than estimated/);

  s = run([prog('building', {}, 41_000), prog('simplifying', { attempt: 1 }, 42_000), prog('simplifying', { attempt: 2 }, 43_000)], s);
  assert.equal(s.stage, 'simplifying');
  assert.equal(s.attempt, 2);
  assert.match(P.timeText(s).estimate, /Reading was estimated at about 30 s/);
  assert.deepEqual(P.stageMarks(s).map((m) => m.mark), ['done', 'done', 'current', 'waiting', 'waiting']);

  const summary = { name: 'robot', triangles: 150_000, originalTriangles: 900_000, parts: 12, quality: 'medium', fromCache: false, key: 'k', warnings: [] };
  s = run([{ type: 'imported', summary }], s);
  assert.equal(s.summary, summary);
  // the desktop export (a new job) runs its own Building and Simplifying while the dialog stays on Writing
  s = run([{ type: 'job', jobId: 'j2', stage: 'writing', at: 44_000 }], s);
  assert.equal(s.stage, 'writing');
  assert.equal(s.jobId, 'j2');
  assert.equal(s.elapsedMs, 42_000, 'the clock keeps running across the jobs of one import');
  s = run([prog('building', {}, 45_000, 'j2'), prog('simplifying', { attempt: 1 }, 46_000, 'j2')], s);
  assert.equal(s.stage, 'writing', 'a stage never moves back');
  assert.equal(s.elapsedMs, 45_000);

  s = run([{ type: 'show' }], s);
  assert.equal(s.stage, 'showing');
  s = run([{ type: 'done', at: 50_000 }], s);
  assert.equal(s.stage, 'done');
  assert.equal(s.elapsedMs, 49_000);
  assert.deepEqual(P.stageMarks(s).map((m) => m.mark), ['done', 'done', 'done', 'done', 'done']);
  assert.equal(P.timeText(s).estimate, '', 'no estimate once the job ended');
});

test('progress from another job, after a cancel, or with stage done changes no stage', () => {
  const s = run([start(), prog('building')]);
  assert.equal(run([prog('simplifying', { attempt: 1 }, 3000, 'other')], s).stage, 'building');
  const done = run([prog('done', {}, 9000)], s);
  assert.equal(done.stage, 'building');
  assert.equal(done.elapsedMs, 8000);
  assert.equal(P.importReducer(P.IDLE_STATE, prog('reading')), P.IDLE_STATE, 'nothing runs while idle');
});

test('a mesh format has no reading estimate; a reprocess starts at Building parts', () => {
  assert.equal(run([start({ format: 'stl', fileName: 'robot.stl' })]).estimateMs, null);
  assert.equal(P.readEstimateMs('iges', 2 * MB), 5000);
  assert.equal(P.readEstimateMs(null, MB), null);
  const r = run([start({ stage: 'building' })]);
  assert.equal(r.stage, 'building');
  assert.equal(r.estimateMs, null);
});

test('cancel: asked at any stage, late progress ignored, then canceled (an error after a cancel is the cancel)', () => {
  for (const stage of ['reading', 'building', 'simplifying', 'writing']) {
    let s = run([start(), ...(stage === 'reading' ? [] : [prog(stage, stage === 'simplifying' ? { attempt: 1 } : {})])]);
    s = run([{ type: 'cancel' }], s);
    assert.equal(s.canceling, true, stage);
    assert.equal(s.stage, stage);
    assert.equal(run([prog('writing', {}, 9000)], s).stage, stage, 'progress after a cancel changes nothing');
    assert.equal(run([{ type: 'show' }], s).stage, stage, 'nothing is shown after a cancel');
    const c = run([{ type: 'canceled' }], s);
    assert.equal(c.stage, 'canceled');
    assert.equal(c.canceling, false);
    assert.equal(run([{ type: 'error', error: new Error('The CAD import stopped unexpectedly.') }], s).stage, 'canceled');
  }
  assert.equal(P.importReducer(P.IDLE_STATE, { type: 'cancel' }), P.IDLE_STATE);
  const showing = run([start(), { type: 'show' }, { type: 'cancel' }]);
  assert.equal(showing.canceling, false, 'showing runs to the end: the view already has the model');
  assert.equal(run([{ type: 'done', at: 9000 }], showing).stage, 'done');
});

test('the memory question: asked, then continue (a new job, the clock restarts) or cancel', () => {
  let s = run([start({ fileBytes: 150 * MB }), { type: 'confirmMemory', estimateBytes: 9 * 1024 * MB, freeBytes: 4 * 1024 * MB }]);
  assert.equal(s.stage, 'confirmMemory');
  assert.deepEqual(s.memory, { estimateBytes: 9 * 1024 * MB, freeBytes: 4 * 1024 * MB });
  assert.equal(P.isActive(s.stage), false, 'no Cancel import button while asking');
  const go = run([{ type: 'job', jobId: 'j2', stage: 'reading', at: 60_000 }], s);
  assert.equal(go.stage, 'reading');
  assert.equal(go.jobId, 'j2');
  assert.equal(go.memory, null);
  assert.equal(go.startedAt, 60_000);
  assert.equal(go.elapsedMs, 0);
  const no = run([{ type: 'cancel' }], s);
  assert.equal(no.stage, 'canceled');
  assert.equal(no.memory, null);
  assert.equal(P.formatBytes(9 * 1024 * MB), '9.0 GB');
  assert.equal(P.formatBytes(640 * MB), '640 MB');
});

test('errors end the job with a message and a next step; reset keeps the chosen quality; quality waits for the job', () => {
  let s = run([start(), { type: 'error', error: new Error('This file is over 200 MB, too big to import. Export it as STL, and try again.') }]);
  assert.equal(s.stage, 'error');
  assert.deepEqual(s.error, { kind: 'tooBig', message: 'This file is over 200 MB, too big to import.', next: 'Export it as STL, and try again.' });
  s = run([{ type: 'quality', quality: 'low' }, { type: 'reset' }], s);
  assert.equal(s.stage, 'idle');
  assert.equal(s.quality, 'low');
  assert.equal(run([start(), { type: 'quality', quality: 'high' }]).quality, 'medium', 'no quality change while a job runs');
});

test('a new quality for the last import keeps its summary until the new one arrives', () => {
  const summary = { name: 'r', triangles: 1, originalTriangles: 2, parts: 1, quality: 'medium', fromCache: true, warnings: [] };
  const s = run([start(), { type: 'imported', summary }, { type: 'show' }, { type: 'done', at: 5000 }, start({ quality: 'low', stage: 'building' })]);
  assert.equal(s.summary, summary);
  assert.equal(s.quality, 'low');
});

// ------------------------------------------------------------------------------------------------ error mapping

test('engine sentences keep their words: the first sentence is the message, the rest the next step', () => {
  const cases = [
    ['Kinetic imports STEP, IGES, STL, OBJ, glTF, and 3MF files. Export the model in one of these formats.', 'unknownFormat'],
    ['Kinetic ran out of memory reading this file. Close other programs, or export the robot without fasteners or as STL, and try again.', 'memory'],
    ['The CAD import stopped unexpectedly. Export the robot without fasteners, or export it as STL, and try again.', 'crashed'],
    ['This model has more than 2 million triangles, too many to keep at full detail. Choose High.', 'tooManyTriangles'],
    ['This glTF file keeps its data in another file. Choose both files, or export one GLB file. Missing: scene.bin.', 'missingFile'],
    ['This file is not an STL file. Export the model as STL and try again.', 'unreadable'],
    ['This 3MF file is cut short. Export the model again.', 'unreadable'],
  ];
  for (const [text, kind] of cases) {
    const e = P.importError(new Error(text));
    assert.equal(e.kind, kind, text);
    assert.ok(text.startsWith(e.message), text);
    assert.ok(e.next.length > 0 && text.endsWith(e.next), text);
  }
});

test("Electron's IPC prefix comes off, and one sentence gets the kind's next step", () => {
  const e = P.importError(new Error("Error invoking remote method 'cad.import': Error: This file is over 200 MB, too big to import."));
  assert.equal(e.kind, 'tooBig');
  assert.equal(e.message, 'This file is over 200 MB, too big to import.');
  assert.equal(e.next, P.IMPORT_ERROR_TEXT.tooBig.next);
  const one = P.importError(new Error('Each CAD import needs a job id.'));
  assert.equal(one.kind, 'generic');
  assert.equal(one.next, P.IMPORT_ERROR_TEXT.generic.next);
});

test('a code error or a stack never reaches the dialog: the kind gets its own plain message', () => {
  for (const raw of [new TypeError("Cannot read properties of undefined (reading 'length')"), new Error('boom'), 'x is not a function', {}, null, undefined]) {
    const e = P.importError(raw);
    assert.equal(e.kind, 'generic');
    assert.equal(e.message, P.IMPORT_ERROR_TEXT.generic.message);
    assert.equal(e.next, P.IMPORT_ERROR_TEXT.generic.next);
  }
  const oom = P.importError(new RangeError('Array buffer allocation failed'));
  assert.equal(oom.kind, 'memory');
  assert.equal(oom.message, P.IMPORT_ERROR_TEXT.memory.message);
  assert.equal(P.importError(new Error('fs.readBinary: preview.glb is larger than 32 MB')).kind, 'tooLargeToShow');
});

test('every kind has a message and a next step written as sentences; ImportFailure round-trips', () => {
  for (const [kind, t] of Object.entries(P.IMPORT_ERROR_TEXT)) {
    assert.match(t.message, /^[A-Z].*\.$/, kind);
    assert.match(t.next, /^[A-Z].*\.$/, kind);
    const f = new P.ImportFailure(kind);
    assert.deepEqual(P.toImportError(f), { kind, ...t });
    assert.equal(P.importReducer(run([start()]), { type: 'error', error: f }).error.kind, kind);
  }
  assert.deepEqual(P.importError({ kind: 'desktopOnly' }), { kind: 'desktopOnly', ...P.IMPORT_ERROR_TEXT.desktopOnly });
});

test('the engine messages the dialog maps are the ones electron/cad/cadWorker.ts and electron/ipc/cad.ts throw', () => {
  const worker = read('electron/cad/cadWorker.ts');
  const ipc = read('electron/ipc/cad.ts');
  const constant = (src, name) => {
    const m = new RegExp(`const ${name} =\\s*'([^']+)'`).exec(src);
    assert.ok(m, name);
    return m[1];
  };
  assert.equal(P.importError(new Error(constant(worker, 'UNKNOWN_FORMAT'))).kind, 'unknownFormat');
  assert.equal(P.importError(new Error(constant(worker, 'STEP_TOO_BIG'))).kind, 'tooBig');
  assert.equal(P.importError(new Error(constant(worker, 'OUT_OF_MEMORY'))).kind, 'memory');
  assert.equal(P.importError(new Error(constant(ipc, 'WORKER_STOPPED'))).kind, 'crashed');
});

// ------------------------------------------------------------------------------------------------ formats

test('the browser path picks the reader by extension and refuses STEP and IGES with the reason', () => {
  const ok = { 'robot.stl': 'stl', 'ROBOT.STL': 'stl', 'arm.obj': 'obj', 'robot.glb': 'gltf', 'robot.gltf': 'gltf', 'plate.3mf': '3mf', 'C:\\cad\\v2.final.stl': 'stl' };
  for (const [name, format] of Object.entries(ok)) assert.deepEqual(P.browserFormatChoice(name), { ok: true, format }, name);
  for (const name of ['robot.step', 'robot.STP', 'robot.iges', 'robot.igs']) {
    const c = P.browserFormatChoice(name);
    assert.equal(c.ok, false, name);
    assert.equal(c.error.kind, 'desktopOnly');
    assert.match(c.error.message, /desktop app/);
    assert.match(c.error.next, /STL, OBJ, glTF, or 3MF/);
  }
  for (const name of ['robot.dwg', 'robot', 'notes.txt', '.stl']) {
    const c = P.browserFormatChoice(name);
    assert.equal(c.ok, false, name);
    assert.equal(c.error.kind, 'unknownFormat');
  }
  assert.deepEqual(P.formatChoice('robot.step', true), { ok: true, format: 'step' }, 'the desktop app reads STEP');
  assert.deepEqual(P.formatChoice('robot.igs', true), { ok: true, format: 'iges' });
});

test('a multi-file pick: the model is the first file in a model format, the rest are side files', () => {
  assert.deepEqual(P.pickMainFile(['robot.mtl', 'robot.obj', 'tex.png']), { main: 1, side: [0, 2] });
  assert.deepEqual(P.pickMainFile(['scene.bin', 'scene.gltf']), { main: 1, side: [0] });
  assert.equal(P.pickMainFile(['a.mtl', 'b.bin']), null);
  const browser = P.pickerExtensions(false);
  const desktop = P.pickerExtensions(true);
  assert.ok(!browser.includes('step') && !browser.includes('igs'), 'a browser does not offer STEP or IGES');
  assert.ok(browser.includes('mtl') && browser.includes('bin'), 'a browser asks for the side files in the same pick');
  for (const e of ['step', 'stp', 'iges', 'igs', 'stl', 'obj', 'glb', 'gltf', '3mf']) assert.ok(desktop.includes(e), e);
  assert.ok(!desktop.includes('mtl'), 'the desktop app reads side files from the folder');
  assert.equal(P.modelNameOf('C:\\robots\\Intake v3.step'), 'Intake v3');
  assert.equal(P.formatDuration(65_000), '1 min 5 s');
  assert.equal(P.formatDuration(3_720_000), '1 h 2 min');
  assert.equal(formatCount(149_872), '149,872');
  assert.match(P.newJobId('import', 0, 0.5), /^import-0-[0-9a-z]+$/);
});

// ------------------------------------------------------------------------------------------------ the browser worker's job

/** A closed box as an ASCII STL (12 triangles), in millimeters. */
function boxStl(w = 400, l = 400, h = 300) {
  const v = (x, y, z) => `vertex ${x} ${y} ${z}`;
  const quads = [
    [[0, 0, 0], [0, l, 0], [w, l, 0], [w, 0, 0]],
    [[0, 0, h], [w, 0, h], [w, l, h], [0, l, h]],
    [[0, 0, 0], [w, 0, 0], [w, 0, h], [0, 0, h]],
    [[0, l, 0], [0, l, h], [w, l, h], [w, l, 0]],
    [[0, 0, 0], [0, 0, h], [0, l, h], [0, l, 0]],
    [[w, 0, 0], [w, l, 0], [w, l, h], [w, 0, h]],
  ];
  const facets = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]).map((t) => `facet normal 0 0 0\nouter loop\n${t.map((p) => v(...p)).join('\n')}\nendloop\nendfacet`);
  return new TextEncoder().encode(`solid box\n${facets.join('\n')}\nendsolid box\n`);
}

test('the browser worker reads an STL, reports its stages in order, and answers a GLB and its robot3d.json', async () => {
  const replies = [];
  const r = await W.runMeshJob({ type: 'import', jobId: 'w1', name: 'Test box.stl', bytes: boxStl().buffer, quality: 'low' }, (m) => replies.push(m));
  const stages = replies.filter((m) => m.type === 'progress').map((m) => m.event.stage);
  assert.deepEqual(stages, ['reading', 'building', 'writing', 'done'], 'a model within its budget needs no simplifying try');
  assert.ok(replies.every((m) => m.event.jobId === 'w1'));
  assert.equal(r.summary.name, 'Test box');
  assert.equal(r.summary.originalTriangles, 12);
  assert.equal(r.summary.triangles, 12);
  assert.equal(r.summary.quality, 'low');
  assert.equal(r.summary.fromCache, false);
  assert.equal(new TextDecoder().decode(r.glb.subarray(0, 4)), 'glTF', 'a GLB');
  const parsed = parseRobot3d(r.sidecar);
  assert.ok(parsed.value, 'the sidecar reads back with shared/robot3d.ts');
  assert.equal(parsed.value.name, 'Test box');
  assert.equal(parsed.value.quality.preset, 'low');
  assert.equal(parsed.value.alignment.matrix.length, 16);
  assert.deepEqual(parsed.value.pois, []);
  // the progress reducer takes the worker's events as they come
  const s = replies
    .filter((m) => m.type === 'progress')
    .reduce((st, m, i) => P.importReducer(st, { type: 'progress', event: m.event, at: 1000 + i }), run([start({ jobId: 'w1', format: 'stl', fileName: 'Test box.stl' })]));
  assert.equal(s.stage, 'writing');
});

test('the browser worker refuses STEP before reading, and maps a reader error to its sentence', async () => {
  await assert.rejects(W.runMeshJob({ type: 'import', jobId: 'w2', name: 'robot.step', bytes: new Uint8Array(8) }), (e) => {
    const m = P.toImportError(e);
    return m.kind === 'desktopOnly' && /desktop app/.test(W.meshJobErrorMessage(e));
  });
  let caught;
  try {
    await W.runMeshJob({ type: 'import', jobId: 'w3', name: 'broken.stl', bytes: new TextEncoder().encode('hello') });
  } catch (e) {
    caught = e;
  }
  assert.ok(caught, 'a file that is not an STL is refused');
  const msg = W.meshJobErrorMessage(caught);
  assert.match(msg, /^[A-Z].*\.$/);
  const mapped = P.importError(new Error(msg));
  assert.notEqual(mapped.kind, 'generic', msg);
  assert.ok(mapped.next.length > 0);
});

// ------------------------------------------------------------------------------------------------ wiring

test('panels.ts has one Import CAD line in FIELD3D_PANELS, right after Points of interest, and its import line', () => {
  const src = read('src/pages/field3d/panels.ts');
  assert.match(src, /\nimport ImportCadPanel from '\.\/ImportDialog';\n/);
  const body = src.slice(src.indexOf('export const FIELD3D_PANELS'));
  const lines = body.slice(body.indexOf('[\n') + 2, body.indexOf('\n];')).split('\n');
  assert.equal(lines.filter((l) => /ImportCadPanel/.test(l)).length, 1);
  const at = lines.findIndex((l) => /ImportCadPanel/.test(l));
  assert.match(lines[at - 1] ?? '', /id: 'poi'/, 'the Import CAD line follows Points of interest (later steps append after it)');
  assert.match(lines[at], /^ {2}\{ id: 'importCad', title: 'Import CAD', icon: 'upload', component: ImportCadPanel \},$/);
});

test('the dialog registers its audit states through addField3dAuditStates, gated on canvasAuditOn, with made-up progress', () => {
  const src = read('src/pages/field3d/ImportDialog.tsx');
  assert.match(src, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(src, /addField3dAuditStates\('s15-import', states\)/);
  for (const n of ['choose a file', 'reading', 'simplifying', 'memory warning', 'error']) assert.match(src, new RegExp(`'Import CAD: ${n}'`));
  assert.doesNotMatch(src.slice(src.indexOf('function importAuditStates')), /pickImportSource|runImport|native\./, 'no real file in the audit states');
  const visit = read('scripts/ui-audit/visits/field3d.mjs');
  assert.doesNotMatch(visit.slice(visit.indexOf('async function visitField3d(')), /Import CAD/, 'the visit has no case of its own for them');
});

test('the browser path starts a module worker from the page origin; the CSP is left as it is', () => {
  const client = read('src/field/3d/import/importClient.ts');
  assert.match(client, /new Worker\(new URL\('\.\/meshWorker\.ts', import\.meta\.url\), \{ type: 'module'/);
  assert.match(client, /native\.cad\.import\(/);
  assert.match(client, /native\.cad\.cancel\(jobId\)/);
  assert.match(client, /onNative\('cad\.progress'/);
  // a refusal after "Import anyway", or an export without its files, is an error the dialog shows, never a silent cancel
  assert.match(client, /if \(res\.status !== 'ok'\) throw new ImportFailure\('memory'\);/);
  assert.match(client, /if \(!ex\.glbPath \|\| !ex\.jsonPath\) throw new ImportFailure\('showFailed'\);/);
  const html = read('index.html');
  assert.doesNotMatch(html, /wasm-unsafe-eval/);
  assert.doesNotMatch(read('src/pages/field3d/ImportDialog.tsx'), /modelStore/, 'saving is 8 S16');
});

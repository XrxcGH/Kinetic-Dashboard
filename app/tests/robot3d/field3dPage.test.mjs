// The 3D Field page wiring (amendment W13-b of PARALLEL-SCHEDULE-3): its entry in src/pages/index.ts
// right after Drive Tuning in Tune with a hint, its cube icon in shell/NavIcons.tsx, the page not in App.tsx's
// FILL_PAGES (it keeps the page padding), the audit states installed only while the UI audit runs, the append-only
// shape of pages/field3d/panels.ts, the audit's SwiftShader arguments and its one visitField3d, the copy lint globs,
// and the page's own words (the empty state and the R704 note). Text checks (no TSX imports), except the audit-state
// gate, which runs auditStates.ts with its types stripped and canvasAuditOn passed in.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

/** The page entries in order, parsed the way the UI audit's readPages() does. */
function pageEntries() {
  const src = read('src/pages/index.ts');
  const start = src.indexOf('export const pages');
  const body = src.slice(start, src.indexOf('];', start));
  const re = /\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g;
  const hits = [];
  let m;
  while ((m = re.exec(body))) hits.push({ id: m[1], label: m[2], at: m.index });
  return hits.map((h, i) => {
    const chunk = body.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : body.length);
    return { id: h.id, label: h.label, section: /section:\s*'([^']+)'/.exec(chunk)?.[1], optional: /optional:\s*true/.test(chunk), chunk };
  });
}

/** One NAV_ICONS entry's source, or null (the boundary also stops at a key with digits, such as field3d). */
function navIcon(id) {
  const src = read('src/shell/NavIcons.tsx');
  const body = src.slice(src.indexOf('const NAV_ICONS'));
  const m = new RegExp(`\\n\\s*${id}:\\s*(\\(|<)`).exec(body);
  if (!m) return null;
  const from = m.index + m[0].length;
  const next = body.slice(from).search(/\n {2}(\/\/|[a-z][a-z0-9]*:)/);
  return body.slice(from, next < 0 ? undefined : from + next).trim();
}

test('pages/index.ts lists 3D Field right after the Auto Builder, in Autos & Field, always listed, with a hint', () => {
  const pages = pageEntries();
  const ids = pages.map((p) => p.id);
  // the pins of tests/nav.test.mjs and tests/drive/driveTuningPage.test.mjs still hold
  assert.equal(ids[ids.indexOf('autos') + 1], 'autobuilder');
  assert.equal(ids[ids.indexOf('mechanisms') + 1], 'drivetuning');
  const at = ids.indexOf('autobuilder');
  const next = pages[at + 1];
  assert.equal(next?.id, 'field3d');
  assert.equal(next.label, '3D Field');
  assert.equal(next.section, 'Autos & Field');
  assert.equal(next.optional, false, 'the 3D Field page is always listed');
  assert.match(next.chunk, /component:\s*Field3dPage\b/);
  assert.match(next.chunk, /hint:\s*'[^']{20,}'/);
  assert.equal(ids.filter((id) => id === 'field3d').length, 1, 'listed once');
  assert.match(read('src/pages/index.ts'), /import Field3dPage from '\.\/Field3dPage';/);
});

test('NAV_ICONS has a 3D Field cube icon right after Drive Tuning, different from every other page icon', () => {
  const icon = navIcon('field3d');
  assert.ok(icon, 'NAV_ICONS has a field3d key');
  assert.match(icon, /<path\b/);
  assert.doesNotMatch(icon, /#[0-9a-f]{3,6}\b/i, 'currentColor only');
  const src = read('src/shell/NavIcons.tsx');
  assert.ok(src.indexOf('\n  field3d:') > src.indexOf('\n  drivetuning:'), 'after the drivetuning key');
  for (const other of pageEntries().map((p) => p.id).filter((id) => id !== 'field3d')) {
    const o = navIcon(other);
    if (o) assert.notEqual(icon, o, `differs from the ${other} icon`);
  }
});

test('App.tsx: the 3D Field page keeps the page padding (not in FILL_PAGES)', () => {
  const m = /const FILL_PAGES = new Set\(\[([^\]]*)\]\)/.exec(read('src/App.tsx'));
  assert.ok(m, 'App.tsx defines FILL_PAGES');
  const ids = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(!ids.includes('field3d'), `FILL_PAGES: ${ids.join(', ')}`);
});

test('auditStates.ts installs window.__kinetic3d only while the UI audit runs', () => {
  const src = read('src/pages/field3d/auditStates.ts');
  assert.match(src, /import \{ canvasAuditOn \} from '\.\.\/\.\.\/lib\/canvasAudit';/);
  const js = stripTypeScriptTypes(src.replace(/^import .*$/m, '').replace(/^export /gm, ''));
  const load = (on) => new Function('canvasAuditOn', `${js}\nreturn { addField3dAuditStates, setField3dSampler };`)(() => on);
  const g = globalThis;
  delete g.__kinetic3d;

  const off = load(false);
  const undo = off.addField3dAuditStates('s14', [{ name: 'Box robot', enter() {} }]);
  off.setField3dSampler(() => ({ status: 'running', distinct: 9, samples: 144 }));
  assert.equal(g.__kinetic3d, undefined, 'nothing outside the audit');
  undo();

  const on = load(true);
  const entered = [];
  const undoA = on.addField3dAuditStates('s14', [
    { name: 'Box robot', enter: () => entered.push('box') },
    { name: 'Demo robot', enter: async () => entered.push('demo') },
  ]);
  const undoB = on.addField3dAuditStates('later', [{ name: 'Import CAD: idle', enter: () => entered.push('import') }]);
  const undoS = on.setField3dSampler(() => ({ status: 'running', distinct: 9, samples: 144, calls: 12 }));
  const api = g.__kinetic3d;
  assert.ok(api, 'installed while the audit runs');
  assert.deepEqual(api.listStates(), ['Box robot', 'Demo robot', 'Import CAD: idle'], 'groups list in the order they were added');
  return (async () => {
    assert.equal(await api.enter('Demo robot'), true);
    assert.equal(await api.enter('No such state'), false);
    assert.deepEqual(entered, ['demo']);
    assert.deepEqual(api.sample(), { status: 'running', distinct: 9, samples: 144, calls: 12 });
    undoB();
    assert.deepEqual(g.__kinetic3d.listStates(), ['Box robot', 'Demo robot']);
    undoA();
    undoS();
    assert.equal(g.__kinetic3d, undefined, 'removed with the last group');
  })();
});

test('pages/field3d/panels.ts keeps its append-only shape: one panel per line, unique ids, Layers first', () => {
  const src = read('src/pages/field3d/panels.ts');
  assert.match(src, /Add a panel with ONE line at the end of FIELD3D_PANELS/, 'the header says how to add a panel');
  const start = src.indexOf('export const FIELD3D_PANELS');
  assert.ok(start >= 0, 'panels.ts exports FIELD3D_PANELS');
  const open = src.indexOf('[\n', start);
  const close = src.indexOf('\n];', open);
  assert.ok(open > 0 && close > open, 'a literal array, closed by "];" on its own line');
  const lines = src.slice(open + 2, close).split('\n');
  assert.ok(lines.length >= 1);
  const ids = [];
  for (const line of lines) {
    const m = /^ {2}\{ id: '([a-z][a-zA-Z0-9]*)', title: '[^']+', icon: '[a-zA-Z]+', component: [A-Z][A-Za-z0-9]* \},$/.exec(line);
    assert.ok(m, `one whole entry per line: ${line}`);
    ids.push(m[1]);
  }
  assert.equal(ids[0], 'layers');
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.deepEqual(ids.slice(0, 4), ['layers', 'poi', 'importCad', 'officialField'], 'S17 points of interest, S15 Import CAD, then S29 the official field');
});

test('the UI audit: SwiftShader for WebGL and one visitField3d, called for the field3d page', () => {
  const browser = read('scripts/ui-audit/browser.mjs');
  const src = read('scripts/ui-audit/visits/field3d.mjs');
  const launch = browser.slice(browser.indexOf('async function launch()'), browser.indexOf('async function openCombo('));
  assert.match(launch, /'--enable-unsafe-swiftshader'/);
  assert.match(launch, /'--use-angle=swiftshader'/);
  assert.equal((src.match(/async function visitField3d\(page, combo, p, only = null\)/g) || []).length, 1);
  assert.match(read('scripts/ui-audit/visit-page.mjs'), /\n {2}if \(p\.id === 'field3d'\) await visitField3d\(page, combo, p\);\n/);
  const fn = src.slice(src.indexOf('async function visitField3d('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /window\.__kinetic3d\.listStates\(\)/);
  assert.match(body, /window\.__kinetic3d\.enter\(/);
  assert.match(body, /window\.__kinetic3d\.sample\(\)/, 'a state counts only with a rendered frame');
  assert.match(body, /s\.calls > 0/, 'a frame WebGL drew in');
  assert.match(body, /s\.distinct > 1\) colorful = true/, 'and at least one state shows more than one color');
});

test('copy lint: the page and its folder are the last two ui-pa globs', () => {
  const areas = JSON.parse(read('scripts/copy-lint/areas.json'));
  const list = Array.isArray(areas) ? areas : areas.areas;
  const pa = list.find((a) => a.id === 'ui-pa');
  assert.ok(pa, 'areas.json has ui-pa');
  assert.deepEqual(pa.globs.slice(-3), ['app/src/practice/**', 'app/src/pages/Field3dPage.tsx', 'app/src/pages/field3d/**']);
});

test('the page words: the empty state, the demo robot action, the WebGL2 note, and the R704 note', () => {
  const view = ['Field3dView.tsx', 'Field3dScene.ts', 'field3dText.ts', 'field3dStates.ts', 'RobotCard.tsx'].map((f) => read(`src/pages/field3d/${f}`)).join('\n');
  assert.match(view, /emptyTitle: 'No robot model yet\.'/);
  assert.match(view, /emptyHint: 'Kinetic draws your robot as a box from the robot configuration\.'/);
  assert.match(view, /useDemo: 'Use the demo robot'/);
  assert.match(view, /demo-robot\.glb\?url/);
  assert.match(view, /demo-robot3d\.json/);
  assert.match(view, /data-f3-missing/, 'a WebGL2-missing state');
  assert.doesNotMatch(view, /Import CAD/, 'no dead Import CAD button (S15)');
  // labels are DOM chips placed with the placer.ts Placer and readableInk, never text in WebGL
  assert.match(view, /import \{ readableInk \} from '\.\.\/\.\.\/field\/fieldInk';/);
  assert.match(view, /import \{ Placer \} from '\.\.\/\.\.\/field\/placer';/);
  assert.doesNotMatch(view, /TextGeometry|CanvasTexture|Sprite\b/);
  // a forced rewrite must not use '' (an empty layout's key), or switching the Labels layer off leaves the chips up
  assert.match(view, /const LABELS_STALE = '[^']+';/);
  assert.doesNotMatch(view, /this\.labelsKey = '';/);
  // everything is freed on unmount
  const dispose = view.slice(view.indexOf('  dispose(): void {'));
  for (const call of ['this.controls.dispose()', 'this.registry.dispose()', 'this.objects.dispose()', 'this.mesh.dispose()', 'this.renderer.dispose()']) {
    assert.ok(dispose.slice(0, dispose.indexOf('\n  }\n')).includes(call), call);
  }
  const page = read('src/pages/Field3dPage.tsx');
  assert.match(page, /'Practice and pit use only: no laptop on robot Wi-Fi during matches\.'/);
  assert.match(page, /lazy\(\(\) => import\('\.\/field3d\/Field3dView'\)\)/, 'three.js loads with the page, not with the app');
});

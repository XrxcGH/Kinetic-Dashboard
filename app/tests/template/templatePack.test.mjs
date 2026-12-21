// The bundled robot template (item 9 S13; TEMPLATE-SPEC C5, C6, C10, and D1): the zip npm run template:pack made from
// the pinned template commit reads with electron/lib/zip.ts, has no zip64, no library (com/kinetic, kinetic.gradle),
// and no CAD files, stays under 5 MB, and matches templateInfo.json (both copies) and the fixtures the script wrote.
// The prepack guard stops packaging on a missing zip or a hash that differs.  Reads the committed files only: no git and
// no template repo.
// Run: npm test   (node --test; Node runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readZip } from '../../electron/lib/zip.ts';
import { loadTemplateTargetMap } from '../../src/tuning/drive/targetMap.ts';
import { parseChecklist } from '../../src/pages/testday/parse.ts';
import { EXCLUDED, TEMPLATE_INFO_FILE, TEMPLATE_ZIP } from '../../scripts/template-pack.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.join(APP, '..');
const TPL_DIR = path.join(APP, 'resources', 'template');
const ZIP_FILE = path.join(TPL_DIR, TEMPLATE_ZIP);
const INFO_FILE = path.join(TPL_DIR, TEMPLATE_INFO_FILE);
const SHARED_INFO = path.join(APP, 'shared', TEMPLATE_INFO_FILE);
const SIM_FIXTURES = path.join(REPO, 'robot', 'sim', 'assets', 'template', 'kinetic');
const RC_FIXTURE = path.join(APP, 'tests', 'fixtures', 'template', 'RobotConstants.java');
const TA = 'TeamCode/src/main/assets/kinetic/';
const RC = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java';

const zip = fs.readFileSync(ZIP_FILE);
const entries = readZip(zip);
const files = new Map(entries.filter((e) => !e.dir).map((e) => [e.name, e]));
const manifest = JSON.parse(files.get(`${TA}kinetic.template.json`).read().toString('utf8'));
const info = JSON.parse(fs.readFileSync(INFO_FILE, 'utf8'));

test('the zip reads with readZip, has no zip64, and stays under 5 MB', () => {
  assert.ok(zip.length < 5 * 1024 * 1024, `${zip.length} bytes`);
  assert.ok(files.size > 50, `${files.size} files`);
  // No zip64 end-of-central-directory record or locator, and no entry with the zip64 size marker.
  assert.equal(zip.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x06])), -1, 'no zip64 end record');
  assert.equal(zip.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07])), -1, 'no zip64 locator');
  for (const e of entries) assert.notEqual(e.size, 0xffffffff, e.name);
  // Every entry inflates to its stated size.
  for (const e of files.values()) assert.equal(e.read().length, e.size, e.name);
});

test('the zip leaves out the library and kinetic.gradle (C5), and holds no CAD files', () => {
  for (const e of entries) {
    assert.ok(!/(^|\/)com\/kinetic(\/|$)/.test(e.name), `${e.name} is library code`);
    assert.notEqual(e.name, 'TeamCode/kinetic.gradle');
    assert.ok(!/\.(step|stp|glb|gltf|stl|igs|iges)$/i.test(e.name), `${e.name} is a CAD file`);
  }
  // The project itself is all there.
  for (const f of ['build.gradle', 'settings.gradle', 'gradlew', 'gradlew.bat', 'TeamCode/build.gradle', RC]) {
    assert.ok(files.has(f), `${f} is in the zip`);
  }
  // TeamCode/build.gradle still applies kinetic.gradle, which installLib brings with the library.
  assert.match(files.get('TeamCode/build.gradle').read().toString('utf8'), /apply from: 'kinetic\.gradle'/);
});

test('the zip leaves out every EXCLUDED path, which lists the library and the template repository\'s contributor files', () => {
  for (const p of [
    'TeamCode/src/main/java/com/kinetic',
    'TeamCode/kinetic.gradle',
    'CONTRIBUTING.md',
    'CODE_OF_CONDUCT.md',
    'SECURITY.md',
    '.github/workflows/dco.yml',
  ]) {
    assert.ok(EXCLUDED.includes(p), `EXCLUDED lists ${p}`);
  }
  for (const e of entries) {
    for (const p of EXCLUDED) assert.ok(e.name !== p && !e.name.startsWith(`${p}/`), `${e.name} is under the excluded ${p}`);
  }
});

test('templateInfo.json: both copies are the same bytes, with the zip sha256 and the manifest template block', () => {
  assert.ok(fs.readFileSync(SHARED_INFO).equals(fs.readFileSync(INFO_FILE)), 'app/shared copy equals the copy next to the zip');
  assert.deepEqual(Object.keys(info), ['name', 'version', 'commit', 'kineticVersion', 'sha256']);
  assert.equal(info.sha256, crypto.createHash('sha256').update(zip).digest('hex'));
  assert.match(info.commit, /^[0-9a-f]{40}$/);
  assert.equal(info.name, manifest.template.name);
  assert.equal(info.version, manifest.template.version);
  assert.equal(info.kineticVersion, manifest.template.kineticVersion);
  assert.match(info.version, /^\d+\.\d+\.\d+/);
  // The zip comment git archive writes is the commit.
  assert.ok(zip.subarray(zip.length - 64).toString('latin1').includes(info.commit), 'zip comment names the commit');
});

test('the fixtures equal the zip: TA/kinetic.template.json, project, layout, paths, autos, and RobotConstants.java', () => {
  const listed = [];
  const walk = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else listed.push(r);
    }
  };
  walk(SIM_FIXTURES);
  for (const f of ['kinetic.template.json', 'kinetic.project.json', 'layout.json']) assert.ok(listed.includes(f), f);
  assert.ok(listed.some((f) => f.startsWith('paths/') && f.endsWith('.kpath')), 'paths');
  assert.ok(listed.some((f) => f.startsWith('autos/') && f.endsWith('.kauto')), 'autos');
  for (const f of listed) {
    const e = files.get(`${TA}${f}`);
    assert.ok(e, `${f} is in the zip's TA/`);
    assert.ok(fs.readFileSync(path.join(SIM_FIXTURES, ...f.split('/'))).equals(e.read()), `${f} equals the zip's`);
  }
  // Every path and auto in the zip has its fixture.
  for (const name of files.keys()) {
    const rel = name.startsWith(TA) ? name.slice(TA.length) : '';
    if (/^(paths|autos)\//.test(rel)) assert.ok(listed.includes(rel), `${rel} has a fixture`);
  }
  assert.ok(fs.readFileSync(RC_FIXTURE).equals(files.get(RC).read()), 'RobotConstants.java equals the zip');
});

test('kinetic.template.json: format 1, every placeholder exact in its file, and the target map loads with no errors', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(SIM_FIXTURES, 'kinetic.template.json'), 'utf8'));
  assert.equal(fixture.format, 'kinetic.template/1');
  assert.ok(fixture.placeholders.length >= 3);
  for (const ph of fixture.placeholders) {
    const e = files.get(ph.file);
    assert.ok(e, `${ph.file} is in the zip`);
    assert.ok(e.read().toString('utf8').includes(ph.token), `${ph.token} is in ${ph.file}`);
  }
  assert.deepEqual(new Set(fixture.placeholders.map((p) => p.meaning)), new Set(['teamNumber', 'teamName', 'robotName']));
  const r = loadTemplateTargetMap(fixture);
  assert.deepEqual(r.errors, []);
  assert.equal(r.map.targets.length, fixture.targets.length);
  assert.ok(r.map.targets.length > 0);
});

test('C10: docs/TEST_DAY.md in the zip parses as a Test Day checklist', (t) => {
  const e = files.get('docs/TEST_DAY.md');
  if (!e) {
    t.skip('the pinned template commit has no docs/TEST_DAY.md yet (item 9 S12)');
    return;
  }
  const list = parseChecklist(e.read().toString('utf8'));
  assert.ok(list.title, 'it has a title');
  assert.ok(list.items.length > 0, 'it has checklist items');
  assert.equal(new Set(list.items.map((i) => i.id)).size, list.items.length, 'item ids are unique');
});

// ---------------------------------------------------------------- prepack template guard

/** A throwaway app folder with a copy of prepack.mjs and the template resource entry (as tests/robot3d builds it). */
function fakeApp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-prepack-template-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(APP, 'scripts', 'prepack.mjs'), path.join(dir, 'scripts', 'prepack.mjs'));
  const extraResources = [{ from: 'resources/template', to: 'template' }];
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ build: { extraResources } }));
  fs.mkdirSync(path.join(dir, 'build'));
  fs.writeFileSync(path.join(dir, 'build', 'icon.png'), 'png');
  fs.writeFileSync(path.join(dir, 'build', 'icon-mac.png'), 'png');
  const wasmDir = path.join(dir, 'node_modules', 'occt-import-js', 'dist');
  fs.mkdirSync(wasmDir, { recursive: true });
  fs.writeFileSync(path.join(wasmDir, 'occt-import-js.wasm'), 'wasm');
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.mkdirSync(path.join(dir, 'dist-electron'));
  fs.mkdirSync(path.join(dir, 'shared'));
  return dir;
}

function putTemplate(dir, { zipBytes = Buffer.from('zip bytes'), sha, shared = true } = {}) {
  const tdir = path.join(dir, 'resources', 'template');
  fs.mkdirSync(tdir, { recursive: true });
  fs.writeFileSync(path.join(tdir, TEMPLATE_ZIP), zipBytes);
  const text = JSON.stringify({ version: '1.0.0', sha256: sha ?? crypto.createHash('sha256').update(zipBytes).digest('hex') });
  fs.writeFileSync(path.join(tdir, TEMPLATE_INFO_FILE), text);
  if (shared) fs.writeFileSync(path.join(dir, 'shared', TEMPLATE_INFO_FILE), text);
}

const prepack = (dir) => spawnSync(process.execPath, [path.join(dir, 'scripts', 'prepack.mjs')], { encoding: 'utf8' });

test('prepack passes with the template zip and a matching templateInfo.json', (t) => {
  const dir = fakeApp(t);
  putTemplate(dir);
  const r = prepack(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[prepack\] ok/);
  // With no app/shared copy the one next to the zip is enough.
  const d2 = fakeApp(t);
  putTemplate(d2, { shared: false });
  assert.equal(prepack(d2).status, 0);
});

test('prepack stops with a plain message on a missing zip, instead of making an empty folder', (t) => {
  const dir = fakeApp(t);
  const r = prepack(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /resources\/template\/kinetic-ftc-template\.zip is missing \(run npm run template:pack in app\/\)/);
  assert.equal(fs.existsSync(path.join(dir, 'resources', 'template')), false, 'no empty folder');
});

test('prepack stops on a hash that differs, a missing templateInfo.json, or app/shared out of step', (t) => {
  const cases = [
    [(dir) => putTemplate(dir, { sha: '0'.repeat(64) }), /kinetic-ftc-template\.zip does not match the sha256 in resources\/template\/templateInfo\.json/],
    [
      (dir) => {
        putTemplate(dir);
        fs.rmSync(path.join(dir, 'resources', 'template', TEMPLATE_INFO_FILE));
      },
      /resources\/template\/templateInfo\.json is missing or not valid JSON/,
    ],
    [
      (dir) => {
        putTemplate(dir);
        fs.writeFileSync(path.join(dir, 'shared', TEMPLATE_INFO_FILE), '{}');
      },
      /shared\/templateInfo\.json differs from resources\/template\/templateInfo\.json/,
    ],
  ];
  for (const [setup, message] of cases) {
    const dir = fakeApp(t);
    setup(dir);
    const r = prepack(dir);
    assert.equal(r.status, 1, String(message));
    assert.match(r.stderr, message);
    assert.match(r.stderr, /run npm run template:pack in app\//);
  }
});

test('the real app passes the template guard: package.json ships resources/template as template', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  const entry = pkg.build.extraResources.find((r) => r.to === 'template');
  assert.equal(entry?.from, 'resources/template');
  assert.deepEqual([...entry.filter].sort(), [TEMPLATE_INFO_FILE, TEMPLATE_ZIP].sort());
  assert.match(pkg.scripts['template:pack'], /scripts\/template-pack\.mjs$/);
});

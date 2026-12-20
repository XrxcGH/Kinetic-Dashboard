// The official field CAD never ships (item 8 S29, ROBOT3D-SPEC §3c, plan C9): FIRST publishes it without a license, so
// nothing from it may be in the repository, the installer, or a project folder. This checks that:
//   - git tracks no official-field* file, no STEP file (*.step, *.stp), no field-cad*.zip, nothing under a field-cad/ or
//     cad-cache/ folder, and no GLB over 1 MB (a field-sized model; Kinetic's own GLBs are small);
//   - .gitignore keeps the rules that catch them and never re-includes them with a negation;
//   - app/package.json's build.files and extraResources reach only folders inside the repository, none of them the app
//     data folder (where <userData>/field-cad and <userData>/cad-cache live) or a CAD folder;
//   - the prepack guard (scripts/prepack.mjs, item 8 S1) still stops packaging on an official-field file, a STEP file,
//     or a big GLB, named the way the import names its cache.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO = path.resolve(APP, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const MAX_GLB = 1024 * 1024;

/** git ls-files from the repository root, or null outside a git checkout. */
function trackedFiles() {
  const r = spawnSync('git', ['-C', REPO, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return null;
  return r.stdout.split('\0').filter(Boolean);
}

test('git tracks no official field CAD: no official-field*, STEP, field-cad zip, CAD cache, or GLB over 1 MB', (t) => {
  const files = trackedFiles();
  if (!files) return t.skip('not a git checkout');
  assert.ok(files.length > 100, `git listed only ${files.length} files`);
  const bad = [];
  for (const f of files) {
    const name = f.split('/').pop().toLowerCase();
    const parts = f.toLowerCase().split('/');
    if (name.startsWith('official-field')) bad.push(`${f}: official field CAD`);
    else if (/\.(step|stp)$/.test(name)) bad.push(`${f}: STEP file`);
    else if (/^field-cad.*\.zip$/.test(name)) bad.push(`${f}: field CAD zip`);
    else if (parts.slice(0, -1).some((p) => p === 'field-cad' || p === 'cad-cache')) bad.push(`${f}: inside a CAD folder`);
    else if (name.endsWith('.glb')) {
      const full = path.join(REPO, f);
      const size = fs.existsSync(full) ? fs.statSync(full).size : 0;
      if (size > MAX_GLB) bad.push(`${f}: GLB of ${size} bytes`);
    }
  }
  assert.deepEqual(bad, []);
});

test('.gitignore keeps the official field CAD rules and never re-includes them', () => {
  const lines = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  for (const rule of ['*.step', '*.stp', 'field-cad*.zip', '**/official-field*', '**/field-cad/', '**/cad-cache/']) {
    assert.ok(lines.includes(rule), `.gitignore has ${rule}`);
  }
  const negations = lines.filter((l) => l.startsWith('!') && /step|stp|official|field-cad|cad-cache|\.glb/i.test(l));
  assert.deepEqual(negations, [], 'no negation weakens the guard');
});

test('package.json files and extraResources reach only folders inside the repository, never the app data folder', () => {
  const b = pkg.build;
  const inside = (p) => {
    const rel = path.relative(REPO, p);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  const forbidden = /field-cad|cad-cache|official-field|appdata|application support|userdata|\.config|\$\{|%|~/i;
  for (const f of b.files ?? []) {
    const pattern = typeof f === 'string' ? f : f.from ?? '';
    assert.ok(!path.isAbsolute(pattern) && !pattern.startsWith('..'), `files entry ${JSON.stringify(f)} stays inside app/`);
    assert.doesNotMatch(pattern, forbidden, `files entry ${pattern}`);
    if (typeof f !== 'string') assert.doesNotMatch(f.to ?? '', forbidden);
  }
  assert.ok((b.extraResources ?? []).length > 0, 'extraResources are listed');
  for (const r of b.extraResources ?? []) {
    const from = typeof r === 'string' ? r : r.from;
    assert.ok(!path.isAbsolute(from), `extraResources from ${from} is relative`);
    const resolved = path.resolve(APP, from);
    assert.ok(inside(resolved), `extraResources from ${from} stays inside the repository`);
    assert.notEqual(resolved, os.homedir(), 'not the home folder');
    assert.doesNotMatch(from, forbidden, `extraResources from ${from}`);
    for (const fl of (typeof r === 'string' ? [] : r.filter ?? [])) assert.doesNotMatch(fl, forbidden, `filter ${fl}`);
  }
  // the robot library and the docs folders that ship hold no CAD folder either
  for (const dir of ['robot', 'docs']) {
    const root = path.join(REPO, dir);
    if (!fs.existsSync(root)) continue;
    for (const e of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
      const name = e.name.toLowerCase();
      assert.ok(!(e.isDirectory() && (name === 'field-cad' || name === 'cad-cache')), `${dir} has a ${name} folder`);
      assert.ok(!name.startsWith('official-field'), `${dir} has ${e.name}`);
    }
  }
});

/** A throwaway app folder with a copy of prepack.mjs (as tests/robot3d/packaging.test.mjs builds it). */
function fakeApp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-nofieldcad-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(APP, 'scripts', 'prepack.mjs'), path.join(dir, 'scripts', 'prepack.mjs'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ build: { extraResources: [] } }));
  fs.mkdirSync(path.join(dir, 'build'));
  fs.writeFileSync(path.join(dir, 'build', 'icon.png'), 'png');
  fs.writeFileSync(path.join(dir, 'build', 'icon-mac.png'), 'png');
  const wasmDir = path.join(dir, 'node_modules', 'occt-import-js', 'dist');
  fs.mkdirSync(wasmDir, { recursive: true });
  fs.writeFileSync(path.join(wasmDir, 'occt-import-js.wasm'), 'wasm');
  fs.mkdirSync(path.join(dir, 'dist', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'dist-electron'));
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html>');
  return dir;
}

test('the prepack guard still stops packaging on the import\'s cache files', (t) => {
  const cases = [
    ['dist/assets/official-field-biobuzz-2026-0123abcd.glb', Buffer.alloc(100), /official field CAD never ships/],
    ['dist-electron/official-field-biobuzz-2026-0123abcd.json', Buffer.from('{}'), /official field CAD never ships/],
    ['dist/assets/field-cad/field.step', Buffer.alloc(10), /STEP files never ship/],
    ['dist/assets/cad-cache/field.glb', Buffer.alloc(MAX_GLB + 1), /GLB over 1 MB/],
  ];
  for (const [rel, data, message] of cases) {
    const dir = fakeApp(t);
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
    const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'prepack.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 1, `${rel} stops packaging`);
    assert.match(r.stderr, message, rel);
  }
  const clean = fakeApp(t);
  const ok = spawnSync(process.execPath, [path.join(clean, 'scripts', 'prepack.mjs')], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
});

test('the import writes only to the app data folder: officialField.ts and cad.ts name no other destination', () => {
  const src = fs.readFileSync(path.join(APP, 'electron', 'cad', 'officialField.ts'), 'utf8');
  assert.match(src, /export const OFFICIAL_FIELD_FOLDER = 'field-cad';/);
  assert.match(src, /path\.join\(userData, OFFICIAL_FIELD_FOLDER\)/);
  assert.match(src, /checkOfficialFieldDestination\(dir, req\.roots\)/, 'the destination is checked before anything is read');
  const cad = fs.readFileSync(path.join(APP, 'electron', 'ipc', 'cad.ts'), 'utf8');
  assert.match(cad, /userData: app\.getPath\('userData'\)/);
  assert.doesNotMatch(cad, /getPath\('(documents|desktop|downloads|home|appData)'\)/);
});

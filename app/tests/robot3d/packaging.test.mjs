// Robot 3D packaging guards: exact pins for the 3D and CAD packages (and ws for the AutoTune bridge),
// occt-import-js kept external with its wasm unpacked from app.asar on both platforms, the license notices,
// the prepack guard against shipping the official field CAD, and the CAD worker self-test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { noSharp } from '../../scripts/esbuild-no-sharp.mjs';
import { occtWasmPath, runSelfTest, unpackedPath, OCCT_FUNCTIONS } from '../../electron/cad/cadWorker.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(APP, 'package-lock.json'), 'utf8'));
const LICENSES = path.join(APP, 'build', 'licenses');
const OCCT_WASM_GLOB = 'node_modules/occt-import-js/dist/*.wasm';

const RUNTIME = { 'occt-import-js': '0.0.23', ws: '8.23.4' };
const BUNDLED = {
  three: null, // exact current version at install time; @types/three must match it
  '@types/three': null,
  meshoptimizer: '1.3.0',
  '@gltf-transform/core': '4.5.1',
  '@gltf-transform/functions': '4.5.1',
  '@gltf-transform/extensions': '4.5.1',
};
const EXACT = /^\d+\.\d+\.\d+$/;

test('occt-import-js and ws are exact-pinned runtime dependencies', () => {
  for (const [name, version] of Object.entries(RUNTIME)) {
    assert.equal(pkg.dependencies[name], version, `${name} is pinned to ${version} in dependencies`);
    assert.equal(pkg.devDependencies[name], undefined, `${name} is not also a devDependency`);
  }
});

test('three, meshoptimizer, and glTF Transform are exact-pinned bundled devDependencies', () => {
  for (const [name, version] of Object.entries(BUNDLED)) {
    const got = pkg.devDependencies[name];
    assert.match(got ?? '', EXACT, `${name} is exact-pinned in devDependencies`);
    if (version) assert.equal(got, version, `${name} is ${version}`);
    assert.equal(pkg.dependencies[name], undefined, `${name} is bundled, so it is not a runtime dependency`);
  }
  assert.equal(pkg.devDependencies['@types/three'], pkg.devDependencies.three, '@types/three matches three');
});

test('package-lock.json installs the pinned versions', () => {
  for (const [name, version] of Object.entries({ ...RUNTIME, ...BUNDLED })) {
    const want = version ?? pkg.devDependencies[name];
    assert.equal(lock.packages[`node_modules/${name}`]?.version, want, `lockfile has ${name}@${want}`);
  }
  assert.equal(lock.packages['node_modules/occt-import-js'].dev, undefined, 'occt-import-js ships (not dev)');
  assert.equal(lock.packages['node_modules/ws'].dev, undefined, 'ws ships (not dev)');
});

test('the occt wasm is unpacked from app.asar on Windows and Mac alike', () => {
  assert.ok(pkg.build.asarUnpack.includes(OCCT_WASM_GLOB), `build.asarUnpack lists ${OCCT_WASM_GLOB}`);
  for (const platform of ['win', 'mac']) {
    assert.equal(pkg.build[platform].asarUnpack, undefined, `build.${platform} does not override asarUnpack`);
    assert.equal(pkg.build[platform].files, undefined, `build.${platform} does not override files`);
  }
  const wasm = path.join(APP, 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.wasm');
  assert.ok(fs.existsSync(wasm), 'the glob matches the installed wasm');
});

test('the license notices ship as an extraResources folder for both platforms', () => {
  const entry = pkg.build.extraResources.find((r) => r.to === 'licenses');
  assert.ok(entry, 'extraResources has a licenses entry');
  assert.equal(entry.from, 'build/licenses');
  assert.ok(fs.existsSync(path.join(APP, entry.from)));
});

test('Kinetic is Apache-2.0: package.json, LICENSE, and NOTICE agree, and the app and robot library ship both', () => {
  assert.equal(pkg.license, 'Apache-2.0');
  const repo = path.join(APP, '..');
  const license = fs.readFileSync(path.join(repo, 'LICENSE'), 'utf8');
  const notice = fs.readFileSync(path.join(repo, 'NOTICE'), 'utf8');
  assert.match(license, /Apache License\s+Version 2\.0, January 2004/);
  assert.match(license, /END OF TERMS AND CONDITIONS/, 'the license text is complete');
  assert.match(notice, /^Kinetic\nCopyright \d{4} /);
  assert.match(notice, /Apache License, Version 2\.0/);
  for (const name of ['LICENSE', 'NOTICE']) {
    const entry = pkg.build.extraResources.find((r) => r.to === `licenses/${name}`);
    assert.ok(entry, `the installer ships ${name}`);
    assert.equal(path.resolve(APP, entry.from), path.join(repo, name));
    const lib = path.join(repo, 'robot', 'src', 'com', 'kinetic', name);
    assert.equal(fs.readFileSync(lib, 'utf8'), fs.readFileSync(path.join(repo, name), 'utf8'), `the robot library's ${name} matches`);
  }
});

test('build-main.mjs keeps occt-import-js external and bundles the CAD worker', () => {
  const src = fs.readFileSync(path.join(APP, 'scripts', 'build-main.mjs'), 'utf8');
  assert.match(src, /external:\s*\[\s*'electron',\s*'occt-import-js'\s*\]/);
  assert.match(src, /entryPoints:\s*\['electron\/cad\/cadWorker\.ts'\]/);
  assert.match(src, /outfile:\s*'dist-electron\/cadWorker\.js'/);
});

test('THIRD-PARTY-NOTICES.md lists every new package with its license', () => {
  const notices = fs.readFileSync(path.join(LICENSES, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  const licenseOf = { 'occt-import-js': 'LGPL-2.1', ws: 'MIT', three: 'MIT', meshoptimizer: 'MIT' };
  for (const name of [...Object.keys(RUNTIME), ...Object.keys(BUNDLED).filter((n) => !n.startsWith('@types/'))]) {
    const version = RUNTIME[name] ?? BUNDLED[name] ?? pkg.devDependencies[name];
    const license = licenseOf[name] ?? 'MIT';
    const row = notices.split('\n').find((l) => l.startsWith(`| ${name} |`));
    assert.ok(row, `the notices table has a row for ${name}`);
    assert.ok(row.includes(`| ${version} |`), `${name}'s row names version ${version}`);
    assert.ok(row.includes(`| ${license} |`), `${name}'s row names the ${license} license`);
  }
  assert.match(notices, /https:\/\/github\.com\/kovacsv\/occt-import-js/, 'the occt-import-js source link is there');
  assert.match(notices, /occt-import-js-LGPL-2\.1\.txt/, 'the notices point to the LGPL text');
  // Code built into Kinetic's own files, so no license file of its own ships.
  for (const row of ['gl-matrix | 3.4.4 | MIT', 'keyframe-resample | 0.1.0 | BlueOak-1.0.0', 'supports-color | 7.2.0 | MIT', 'has-flag | 4.0.0 | MIT']) {
    assert.ok(notices.includes(`| ${row} |`), `the notices table has ${row}`);
  }
  assert.match(notices, /Copyright \(c\) 2015-2025, Brandon Jones, Colin MacKenzie IV\./);
  assert.match(notices, /supports-color and has-flag: Copyright \(c\) Sindre Sorhus/);
  assert.match(notices, /https:\/\/blueoakcouncil\.org\/license\/1\.0\.0/);
  const lgpl = fs.readFileSync(path.join(LICENSES, 'occt-import-js-LGPL-2.1.txt'), 'utf8');
  assert.match(lgpl, /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/);
  assert.match(lgpl, /END OF TERMS AND CONDITIONS/, 'the LGPL text is complete');
});

/** A throwaway app folder with a copy of prepack.mjs, so the guard can run without touching the real app. */
function fakeApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-prepack-'));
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
  fs.writeFileSync(path.join(dir, 'dist', 'assets', 'robot.glb'), Buffer.alloc(1000));
  return dir;
}

function runPrepack(dir) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'prepack.mjs')], { encoding: 'utf8' });
}

test('prepack passes a clean build', (t) => {
  const dir = fakeApp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = runPrepack(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[prepack\] ok/);
});

test('prepack stops on official field CAD, STEP files, and big GLBs in dist/ or dist-electron/', (t) => {
  const cases = [
    ['dist/assets/official-field-2026.glb', Buffer.alloc(10), /official field CAD never ships/],
    ['dist-electron/official-field', null, /official field CAD never ships/],
    ['dist/assets/field.step', Buffer.alloc(10), /STEP files never ship/],
    ['dist-electron/robot.STP', Buffer.alloc(10), /STEP files never ship/],
    ['dist/assets/field.glb', Buffer.alloc(1024 * 1024 + 1), /GLB over 1 MB/],
  ];
  for (const [rel, data, message] of cases) {
    const dir = fakeApp();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const full = path.join(dir, rel);
    if (data) fs.writeFileSync(full, data);
    else fs.mkdirSync(full);
    const r = runPrepack(dir);
    assert.equal(r.status, 1, `${rel} stops packaging`);
    assert.match(r.stderr, message, rel);
  }
});

test('prepack stops when the occt wasm is missing', (t) => {
  const dir = fakeApp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.rmSync(path.join(dir, 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.wasm'));
  const r = runPrepack(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /occt-import-js\.wasm is missing/);
});

test('unpackedPath maps app.asar paths to app.asar.unpacked and leaves others alone', () => {
  const win = 'C:\\Program Files\\Kinetic\\resources\\app.asar\\node_modules\\occt-import-js\\dist\\occt-import-js.wasm';
  assert.equal(unpackedPath(win), win.replace('\\app.asar\\', '\\app.asar.unpacked\\'));
  const mac = '/Applications/Kinetic.app/Contents/Resources/app.asar/node_modules/occt-import-js/dist/x.wasm';
  assert.equal(unpackedPath(mac), mac.replace('/app.asar/', '/app.asar.unpacked/'));
  const dev = 'C:/kinetic/app/node_modules/occt-import-js/dist/occt-import-js.wasm';
  assert.equal(unpackedPath(dev), dev);
});

test('occtWasmPath prefers the unpacked copy when it exists', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-asar-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const rel = path.join('node_modules', 'occt-import-js', 'dist', 'occt-import-js.wasm');
  const inAsar = path.join(root, 'app.asar', rel);
  const unpacked = path.join(root, 'app.asar.unpacked', rel);
  assert.equal(occtWasmPath(() => inAsar), inAsar, 'no unpacked copy: the resolved path');
  fs.mkdirSync(path.dirname(unpacked), { recursive: true });
  fs.writeFileSync(unpacked, 'wasm');
  assert.equal(occtWasmPath(() => inAsar), unpacked);
});

test('the CAD worker self-test loads occt-import-js and its wasm', async () => {
  const r = await runSelfTest();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.functions, [...OCCT_FUNCTIONS]);
  assert.ok(r.wasmBytes > 1_000_000, 'the real wasm was read');
  assert.equal(r.unpacked, false, 'a dev checkout reads node_modules directly');
});

test('the bundled CAD worker answers --selftest as Node', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-cadworker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outfile = path.join(dir, 'cadWorker.js');
  await build({
    entryPoints: [path.join(APP, 'electron', 'cad', 'cadWorker.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['electron', 'occt-import-js'],
    logLevel: 'silent',
    logOverride: { 'empty-import-meta': 'silent' },
    plugins: [noSharp],
  });
  // The worker bundles its CAD code (about 1 MB with three and gltf-transform), but occt-import-js stays a require.
  const text = fs.readFileSync(outfile, 'utf8');
  assert.match(text, /\("occt-import-js"\)/, 'occt-import-js is required at run time');
  assert.ok(!text.includes('var occtimportjs'), 'occt-import-js is not inlined into the bundle');
  assert.ok(!/node_modules[\\/]sharp[\\/]/.test(text), 'sharp is replaced by the no-sharp stub');
  const r = spawnSync(process.execPath, [outfile, '--selftest'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: path.join(APP, 'node_modules') },
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const result = JSON.parse(r.stdout.trim());
  assert.equal(result.ok, true);
  assert.deepEqual(result.functions, [...OCCT_FUNCTIONS]);
});

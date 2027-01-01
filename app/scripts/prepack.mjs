// Runs before electron-builder: makes sure every extraResources source exists and the icons are there (Windows and
// Mac), so packaging never fails because a source folder does not exist yet, and stops packaging when the build output
// holds the official field CAD or the CAD import engine's wasm is missing (the Robot 3D guard below), or when the robot
// template is missing or does not match its templateInfo.json (the template guard below).  It also builds the simulator
// (build-sim.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));

const templateProblems = [];
for (const r of pkg.build.extraResources ?? []) {
  const from = path.resolve(app, r.from);
  // The simulator the app starts for a team with no robot: always built again, and packaging stops without a JDK.
  if (r.to === 'simulator') {
    (await import('./build-sim.mjs')).buildSim();
    continue;
  }
  // The robot template is never an empty folder: New project needs the zip npm run template:pack made.
  if (r.to === 'template') {
    templateProblems.push(...findTemplateProblems(from));
    continue;
  }
  if (!fs.existsSync(from)) {
    fs.mkdirSync(from, { recursive: true });
    console.log(`[prepack] created missing folder ${from}`);
  }
}
const makeIcon = path.join(app, 'scripts', 'make-icon.mjs');
const icon = path.join(app, 'build', 'icon.png');
if (!fs.existsSync(icon)) execFileSync(process.execPath, [makeIcon, icon], { stdio: 'inherit' });
// The Mac icon (build.mac.icon): electron-builder needs at least 512 px for the .icns.
const macIcon = path.join(app, 'build', 'icon-mac.png');
if (!fs.existsSync(macIcon)) execFileSync(process.execPath, [makeIcon, macIcon, '1024', '--mac'], { stdio: 'inherit' });

// electron-builder deletes the licenses of Electron and Chromium from the Mac app (Windows keeps them), so
// build.mac.extraResources adds them from node_modules/electron/dist, which this fills.
const electronInstall = path.join(app, 'node_modules', 'electron', 'install.js');
if (process.platform === 'darwin' && fs.existsSync(electronInstall)) {
  execFileSync(process.execPath, [electronInstall], { stdio: 'inherit' });
}

// Robot 3D guard: the official field CAD has no license, so it never ships, and the CAD import engine needs
// occt-import-js's wasm (unpacked from app.asar by build.asarUnpack).
const problems = [
  ...templateProblems,
  ...findForbiddenOutputs(path.join(app, 'dist')),
  ...findForbiddenOutputs(path.join(app, 'dist-electron')),
];
const occtWasm = path.join(app, 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.wasm');
if (!fs.existsSync(occtWasm)) problems.push(`${path.relative(app, occtWasm)} is missing (run npm install in app/)`);
if (problems.length) {
  console.error('[prepack] Packaging stopped:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('[prepack] ok');

/**
 * Files under `dir` that must never be packaged: anything named official-field*, STEP files (*.step, *.stp), and GLB
 * models over 1 MB (a field-sized model; Kinetic's own GLBs are small). Returns one message per file.
 */
function findForbiddenOutputs(dir, maxGlbBytes = 1024 * 1024) {
  const found = [];
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    const name = entry.name.toLowerCase();
    const rel = path.relative(app, full);
    if (name.startsWith('official-field')) found.push(`${rel}: official field CAD never ships`);
    else if (!entry.isFile()) continue;
    else if (name.endsWith('.step') || name.endsWith('.stp')) found.push(`${rel}: STEP files never ship`);
    else if (name.endsWith('.glb') && fs.statSync(full).size > maxGlbBytes) {
      found.push(`${rel}: GLB over 1 MB (a field model?) never ships`);
    }
  }
  return found;
}

/**
 * Template guard: the bundled robot template must be there, with templateInfo.json next
 * to it (packaged builds read that copy) holding the zip's sha256, and app/shared/templateInfo.json the same.  Returns
 * one message per problem.
 */
function findTemplateProblems(dir) {
  const fix = '(run npm run template:pack in app/)';
  const rel = (f) => path.relative(app, f).split(path.sep).join('/');
  const zip = path.join(dir, 'kinetic-ftc-template.zip');
  const info = path.join(dir, 'templateInfo.json');
  const shared = path.join(app, 'shared', 'templateInfo.json');
  if (!fs.existsSync(zip)) return [`${rel(zip)} is missing ${fix}`];
  let sha = '';
  try {
    sha = String(JSON.parse(fs.readFileSync(info, 'utf8')).sha256 ?? '');
  } catch {
    return [`${rel(info)} is missing or not valid JSON ${fix}`];
  }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  const found = [];
  if (sha.toLowerCase() !== actual) found.push(`${rel(zip)} does not match the sha256 in ${rel(info)} ${fix}`);
  if (fs.existsSync(shared) && !fs.readFileSync(shared).equals(fs.readFileSync(info))) {
    found.push(`${rel(shared)} differs from ${rel(info)} ${fix}`);
  }
  return found;
}

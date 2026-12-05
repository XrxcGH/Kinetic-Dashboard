// Runs before electron-builder: makes sure every extraResources source exists and the icons are there (Windows and
// Mac), so packaging never fails because a source folder does not exist yet, and stops packaging when the build output
// holds the official field CAD or the CAD import engine's wasm is missing (the Robot 3D guard below).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));

for (const r of pkg.build.extraResources ?? []) {
  const from = path.resolve(app, r.from);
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

// Robot 3D guard (item 8 S1): the official field CAD has no license, so it never ships, and the CAD import engine needs
// occt-import-js's wasm (unpacked from app.asar by build.asarUnpack).
const problems = [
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

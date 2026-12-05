// Runs before electron-builder: makes sure every extraResources source exists and the icons are there (Windows and
// Mac), so packaging never fails because a source folder does not exist yet.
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
console.log('[prepack] ok');

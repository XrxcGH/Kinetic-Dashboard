// Runs before electron-builder: makes sure every extraResources source exists and the icon is there,
// so packaging never fails because a folder that is written in parallel is still missing.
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
const icon = path.join(app, 'build', 'icon.png');
if (!fs.existsSync(icon)) execFileSync(process.execPath, [path.join(app, 'scripts', 'make-icon.mjs'), icon], { stdio: 'inherit' });
console.log('[prepack] ok');

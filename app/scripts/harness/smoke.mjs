// Bundles scripts/harness/smokeMain.ts and runs it inside Electron against a real FTC project.
//   node scripts/harness/smoke.mjs <projectDir> [--build]
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import electronPath from 'electron';

const projectDir = process.argv[2];
if (!projectDir) {
  console.error('usage: node scripts/harness/smoke.mjs <projectDir> [--build]');
  process.exit(2);
}
const outfile = path.join(os.tmpdir(), 'kinetic-smoke', 'main.js');
await build({ entryPoints: ['scripts/harness/smokeMain.ts'], outfile, bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['electron'], logLevel: 'warning' });
const child = spawn(electronPath, [outfile], {
  stdio: 'inherit',
  env: { ...process.env, SMOKE_PROJECT: path.resolve(projectDir), SMOKE_BUILD: process.argv.includes('--build') ? '1' : '0', ELECTRON_ENABLE_LOGGING: '0' },
});
child.on('exit', (code) => process.exit(code ?? 0));

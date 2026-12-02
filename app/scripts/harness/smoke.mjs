// Bundles scripts/harness/smokeMain.ts and runs it inside Electron against a real FTC project.
//   node scripts/harness/smoke.mjs <projectDir> [--build]
import os from 'node:os';
import path from 'node:path';
import { runInElectron } from './runInElectron.mjs';

const projectDir = process.argv[2];
if (!projectDir) {
  console.error('usage: node scripts/harness/smoke.mjs <projectDir> [--build]');
  process.exit(2);
}
await runInElectron('scripts/harness/smokeMain.ts', path.join(os.tmpdir(), 'kinetic-smoke'), {
  SMOKE_PROJECT: path.resolve(projectDir),
  SMOKE_BUILD: process.argv.includes('--build') ? '1' : '0',
  ELECTRON_ENABLE_LOGGING: '0',
});

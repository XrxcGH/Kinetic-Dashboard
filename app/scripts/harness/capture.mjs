// Screenshots of the built app's pages inside Electron (real IPC).  Run `npm run build` first.
//   node scripts/harness/capture.mjs <outDir> [projectDir]   env: CAPTURE_PAGES=code,docs CAPTURE_SIZES=1024x640 CAPTURE_THEMES=dark,light
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import electronPath from 'electron';

const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'kinetic-capture'));
const outfile = path.join(os.tmpdir(), 'kinetic-capture-main', 'main.js');
await build({ entryPoints: ['scripts/harness/captureMain.ts'], outfile, bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['electron'], logLevel: 'warning' });
const child = spawn(electronPath, [outfile], {
  stdio: 'inherit',
  env: { ...process.env, CAPTURE_OUT: out, CAPTURE_PROJECT: process.argv[3] ? path.resolve(process.argv[3]) : '', CAPTURE_APP_ROOT: process.cwd(), KINETIC_DOCS_DIR: process.env.KINETIC_DOCS_DIR || path.resolve('..', 'docs') },
});
child.on('exit', (code) => process.exit(code ?? 0));

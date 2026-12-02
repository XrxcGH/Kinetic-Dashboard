// Screenshots of the built app's pages inside Electron (real IPC).  Run `npm run build` first.
//   node scripts/harness/capture.mjs <outDir> [projectDir]   env: CAPTURE_PAGES=code,docs CAPTURE_SIZES=1024x640 CAPTURE_THEMES=dark,light
import os from 'node:os';
import path from 'node:path';
import { runInElectron } from './runInElectron.mjs';

const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'kinetic-capture'));
await runInElectron('scripts/harness/captureMain.ts', path.join(os.tmpdir(), 'kinetic-capture-main'), {
  CAPTURE_OUT: out,
  CAPTURE_PROJECT: process.argv[3] ? path.resolve(process.argv[3]) : '',
  CAPTURE_APP_ROOT: process.cwd(),
  KINETIC_DOCS_DIR: process.env.KINETIC_DOCS_DIR || path.resolve('..', 'docs'),
});

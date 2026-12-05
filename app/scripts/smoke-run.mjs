// Starts a packaged Kinetic in smoke mode (electron/smoke.ts) and exits with its result: 0 when the main window loaded,
// 1 otherwise.  release.yml runs it on both builds.
//   node scripts/smoke-run.mjs release/win-unpacked/Kinetic.exe
//   node scripts/smoke-run.mjs release/mac-universal/Kinetic.app      (or the executable in Contents/MacOS)
// The app gives up by itself after 60 s; this script stops it after 120 s in case it hangs before that.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HARD_LIMIT_MS = 120_000;

let target = process.argv[2];
if (!target) {
  console.error('usage: node scripts/smoke-run.mjs <Kinetic executable or Kinetic.app>');
  process.exit(2);
}
target = path.resolve(target);
if (target.endsWith('.app')) {
  const macos = path.join(target, 'Contents', 'MacOS');
  const exe = fs.existsSync(macos) ? fs.readdirSync(macos).find((f) => !f.startsWith('.')) : undefined;
  if (!exe) {
    console.error(`[smoke] no executable in ${macos}`);
    process.exit(1);
  }
  target = path.join(macos, exe);
}
if (!fs.existsSync(target)) {
  console.error(`[smoke] not found: ${target}`);
  process.exit(1);
}

console.log(`[smoke] starting ${target}`);
const started = Date.now();
const env = { ...process.env, KINETIC_SMOKE: '1' };
delete env.ELECTRON_RUN_AS_NODE; // would start Node instead of the app
delete env.KINETIC_DEV_URL; // would load the dev server instead of the packaged page
const child = spawn(target, [], { env, stdio: 'inherit' });
const killer = setTimeout(() => {
  console.error(`[smoke] no exit after ${HARD_LIMIT_MS / 1000} s: stopping the app`);
  child.kill('SIGKILL');
}, HARD_LIMIT_MS);
child.on('error', (e) => {
  clearTimeout(killer);
  console.error(`[smoke] could not start: ${e.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  clearTimeout(killer);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (code === 0) {
    console.log(`[smoke] passed in ${secs} s`);
    process.exit(0);
  }
  console.error(`[smoke] failed after ${secs} s (exit code ${code}${signal ? `, signal ${signal}` : ''})`);
  process.exit(1);
});

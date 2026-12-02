// Shared by smoke.mjs and capture.mjs: bundles a main-process entry (esbuild, CommonJS) into <outDir>/main.js and runs
// it inside Electron with extra environment variables; this process exits with Electron's exit code.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import path from 'node:path';
import electronPath from 'electron';

export async function runInElectron(entry, outDir, env) {
  const outfile = path.join(outDir, 'main.js');
  await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['electron'], logLevel: 'warning' });
  const child = spawn(electronPath, [outfile], { stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code) => process.exit(code ?? 0));
}

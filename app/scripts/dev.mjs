// Dev mode: Vite dev server (hot reload) for the renderer + esbuild for main/preload + Electron.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { execSync } from 'node:child_process';
import electronPath from 'electron';

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log('[dev] renderer at', url);
execSync('node scripts/build-main.mjs', { stdio: 'inherit' });

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, KINETIC_DEV_URL: url },
});
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});

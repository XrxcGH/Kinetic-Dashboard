// Loads the built app (dist/) in Electron with the real IPC handlers and saves screenshots of pages.
//   node scripts/harness/capture.mjs <outDir> [projectDir]
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { registerIpc } from '../../electron/ipc';
import { setSettings } from '../../electron/ipc/appHandlers';

const out = process.env.CAPTURE_OUT || '.';
const projectDir = process.env.CAPTURE_PROJECT || '';
const appRoot = process.env.CAPTURE_APP_ROOT || process.cwd();
const pages = (process.env.CAPTURE_PAGES || 'code,integrations,docs').split(',');
const sizes = (process.env.CAPTURE_SIZES || '1024x640,1600x960').split(',').map((s) => s.split('x').map(Number));
const themes = (process.env.CAPTURE_THEMES || 'dark').split(',');

app.setPath('userData', path.join(out, 'userData'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  registerIpc();
  if (projectDir) setSettings({ projectDir });
  fs.mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({
    width: 1600,
    height: 960,
    show: true,
    webPreferences: { preload: path.join(appRoot, 'dist-electron', 'preload.js'), contextIsolation: true, sandbox: false, webviewTag: true },
  });
  await win.loadFile(path.join(appRoot, 'dist', 'index.html'));
  for (const theme of themes) {
    for (const page of pages) {
      await win.webContents.executeJavaScript(
        `localStorage.setItem('kinetic.page', ${JSON.stringify(page)}); localStorage.setItem('kinetic.theme', ${JSON.stringify(theme)}); localStorage.setItem('kinetic.theme', ${JSON.stringify(theme)}); true`,
      );
      await win.webContents.reload();
      await new Promise((r) => win.webContents.once('did-finish-load', r));
      await win.webContents.executeJavaScript(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)}); true`);
      if (process.env.CAPTURE_JS) {
        await sleep(1500);
        console.log('[capture] js ->', await win.webContents.executeJavaScript(process.env.CAPTURE_JS));
      }
      for (const [w, h] of sizes) {
        win.setContentSize(w, h);
        await sleep(2500);
        const img = await win.webContents.capturePage();
        const file = path.join(out, `${page}-${theme}-${w}x${h}.png`);
        fs.writeFileSync(file, img.toPNG());
        console.log('[capture]', file);
      }
      const overflow = await win.webContents.executeJavaScript(
        `(() => { const p = document.querySelector('.page'); return p ? { scrollW: p.scrollWidth, clientW: p.clientWidth } : null; })()`,
      );
      console.log('[capture] horizontal overflow check', page, JSON.stringify(overflow));
    }
  }
  app.quit();
});

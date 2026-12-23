import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP } from '../options.mjs';
import { errors } from '../run.mjs';
import { ensureConnection } from '../browser.mjs';
import { capture, captureHere, closeDialogs, dismissToasts, goPage, settle, step } from '../screen.mjs';
import { recordingViewer } from './recordings.mjs';

/**
 * The .wpilog file the WPILOG visit imports, written once per run from the practice marks fixture by the app's own
 * modules (pages/logs/recording.ts parseRecording, lib/wpilogMap.ts recordingToWpilog), plus one entry of a type
 * Kinetic does not read (raw), so the import summary lists a skipped entry. null when the fixture is missing or this
 * Node cannot load the .ts modules.
 */
let wpilogAuditFilePromise = null;
function wpilogAuditFile() {
  wpilogAuditFilePromise ??= (async () => {
    const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
    if (!fs.existsSync(fixture)) return null;
    try {
      const { parseRecording } = await import(pathToFileURL(path.join(APP, 'src', 'pages', 'logs', 'recording.ts')).href);
      const { recordingToWpilog } = await import(pathToFileURL(path.join(APP, 'src', 'lib', 'wpilogMap.ts')).href);
      const rec = parseRecording('practice-marks-recording.jsonl', fs.readFileSync(fixture, 'utf8'));
      const { bytes } = recordingToWpilog({ entries: rec.entries, marks: rec.marks }, { extraHeader: 'Kinetic UI audit' });
      // a Start record (entry id 0 = control; 1-byte id, 4-byte size, 4-byte timestamp) for "/Camera/Raw", type raw
      const enc = new TextEncoder();
      const parts = ['/Camera/Raw', 'raw', ''].map((t) => enc.encode(t));
      const payload = Buffer.alloc(5 + parts.reduce((n, b) => n + 4 + b.length, 0));
      payload.writeUInt8(0, 0);
      payload.writeUInt32LE(900, 1);
      let at = 5;
      for (const b of parts) {
        payload.writeUInt32LE(b.length, at);
        payload.set(b, at + 4);
        at += 4 + b.length;
      }
      const head = Buffer.alloc(10);
      head.writeUInt8(0 | (3 << 2) | (3 << 4), 0);
      head.writeUInt8(0, 1);
      head.writeUInt32LE(payload.length, 2);
      head.writeUInt32LE(0, 6);
      const dir = path.join(os.tmpdir(), 'kinetic-ui-audit-wpilog');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'practice-marks.wpilog');
      fs.writeFileSync(file, Buffer.concat([Buffer.from(bytes), head, payload]));
      return file;
    } catch (e) {
      errors.push({ combo: '-', where: 'Logs › WPILOG test file', message: String(e?.message || e).slice(0, 300) });
      return null;
    }
  })();
  return wpilogAuditFilePromise;
}

/**
 * Logs & Recordings, WPILOG export and import, in the deep combos: opens the practice marks fixture
 * through "Open file…", then (1) the Export to WPILOG dialog with Inches picked from the keyboard (Seg, arrow key), closed
 * with Cancel; then the viewer is closed and a .wpilog written from the same fixture (wpilogAuditFile) is opened through
 * "Open file…": (2) the viewer of the import with its summary button beside the export, (3) the WPILOG import dialog
 * with the entries kept and the one skipped, and (4) Replay of the import, paused, on the Logs page: the replay bar.
 * Then the replay is ended, the viewer closed, and the Logs page's tab restored. Nothing is saved: the dialog is closed
 * before Save.
 */
export async function visitWpilog(page, combo, p) {
  const fixture = path.join(APP, 'tests', 'fixtures', 'logs', 'practice-marks-recording.jsonl');
  if (!fs.existsSync(fixture)) return;
  const { clickTab, selectedTab, openFile, closeViewer } = recordingViewer(page);
  const before = await selectedTab();
  let opened = false;
  let replaying = false;
  try {
    opened = await step(combo, p, 'Dialog: Export to WPILOG', async () => {
      await closeDialogs(page);
      if (!(await clickTab('recordings'))) throw new Error('The Recordings tab was not found on the Logs page');
      await settle(page, 300);
      await openFile(fixture, '.rec-viewer .wpilog-export-btn');
      await settle(page, 300);
      await page.click('.rec-viewer .wpilog-export-btn');
      await page.waitForSelector('[aria-modal="true"] .wpilog-dialog', { timeout: 3000 });
      await page.focus('[aria-modal="true"] .seg button.active');
      await page.keyboard.press('ArrowRight');
      await settle(page, 400);
      await capture(page, combo, p, 'Dialog: Export to WPILOG', { shotAlways: true });
      await page.evaluate(() => [...document.querySelectorAll('[aria-modal="true"] button')].find((x) => /^\s*cancel\s*$/i.test(x.textContent || ''))?.click());
      await settle(page, 200);
    });
    if (!opened) return;
    await closeViewer();
    opened = false;
    const file = await wpilogAuditFile();
    if (!file) return;
    opened = await step(combo, p, 'Recording imported from WPILOG', async () => {
      await openFile(file, '.rec-viewer .wpilog-import-btn');
      await settle(page, 500);
      await capture(page, combo, p, 'Recording imported from WPILOG', { shotAlways: true });
      if (await dismissToasts(page)) await settle(page, 250);
    });
    if (!opened) return;
    await step(combo, p, 'Dialog: WPILOG import', async () => {
      await page.click('.rec-viewer .wpilog-import-btn');
      await page.waitForSelector('[aria-modal="true"] .wpilog-dialog', { timeout: 3000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Dialog: WPILOG import', { shotAlways: true });
      await closeDialogs(page);
    });
    await step(combo, p, 'Replay bar: imported WPILOG', async () => {
      await page.evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /^\s*replay\s*$/i.test(x.textContent || ''))?.click());
      await page.waitForSelector('.replay-bar', { timeout: 8000 });
      replaying = true;
      await page.evaluate(() => {
        const b = [...document.querySelectorAll('.replay-bar button')].find((x) => x.getAttribute('aria-label') === 'Pause');
        b?.click();
      });
      await dismissToasts(page);
      await goPage(page, p);
      await settle(page, 400);
      await captureHere(page, combo, p, 'Replay bar: imported WPILOG');
    });
  } finally {
    if (replaying) {
      await page.evaluate(() => [...document.querySelectorAll('.replay-bar button')].find((x) => /exit replay/i.test(x.textContent || ''))?.click()).catch(() => {});
      await settle(page, 300);
      await goPage(page, p).catch(() => {});
      await ensureConnection(page, combo).catch(() => {});
    }
    await closeDialogs(page).catch(() => {});
    if (opened) await closeViewer();
    if (before) await clickTab(before).catch(() => {});
  }
}

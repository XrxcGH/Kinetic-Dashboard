// Release check: stops a release when the Electron it ships no longer gets security fixes.  release.yml runs it.
//   node scripts/electron-support.mjs
// The dates are a copy of https://endoflife.date/electron, so the check needs no network.  When it fails, move to a
// supported Electron major and add that major here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Electron major: the last day it is supported (updated 2026-12-23). */
export const ELECTRON_SUPPORT_ENDS = { 43: '2027-01-05', 44: '2027-03-02', 45: '2027-04-27' };

/** Why `version` must not ship on `today` (YYYY-MM-DD), or null when it is supported. */
export function electronProblem(version, today) {
  const major = Number.parseInt(version, 10);
  const end = ELECTRON_SUPPORT_ENDS[major];
  if (!end) return `Electron ${major} has no support date in app/scripts/electron-support.mjs`;
  return today > end ? `Electron ${major} has been out of support since ${end}` : null;
}

/** The Electron version package-lock.json installs, which is the one that ships. */
export function lockedElectron() {
  const lock = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package-lock.json');
  return JSON.parse(fs.readFileSync(lock, 'utf8')).packages['node_modules/electron'].version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = lockedElectron();
  const problem = electronProblem(version, new Date().toISOString().slice(0, 10));
  if (problem) {
    console.error(`[electron-support] ${problem}. Upgrade Electron before this release.`);
    process.exit(1);
  }
  console.log(`[electron-support] Electron ${version} is supported until ${ELECTRON_SUPPORT_ENDS[Number.parseInt(version, 10)]}`);
}

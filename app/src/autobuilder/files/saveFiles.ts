// Save: every unsaved file, one file, or the project file alone, at the open location.
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { notify } from '../../components/toast';
import { isElectron, native } from '../../lib/ipc';
import type { DocEntry, FileKey, HistoryKey, StorageLocation } from '../store';
import { chooseFolder } from './chooseFolder';
import { st, withBusy } from './steps';
import { hasUnsavedWork, relOf, textOf } from './fileText';
import { robotConnected } from './robotFiles';
import { type Backend, backendFor, projectRootInfo, rememberLocation, useShell } from './storageLocation';
import { clearDrafts } from './drafts';
import { askDisk, settleRest } from './diskCheck';
import { markAllRobotSame, markFromList, refreshRobot } from './robotSync';
import { confirmSend } from './robotConfirm';

/** Where Save goes when nothing is open yet: the project folder, else a chosen folder, else the robot. */
async function chooseSaveLocation(): Promise<StorageLocation | null> {
  const info = await projectRootInfo();
  if (info) return { kind: 'project', root: info.root };
  if (isElectron) {
    const dir = await chooseFolder().catch(() => null);
    return dir ? { kind: 'project', root: dir } : null;
  }
  if (robotConnected()) return { kind: 'robot' };
  notify('Connect to the robot first: in a web browser, files are saved on the robot.', 'warn');
  return null;
}

function dirtyKeys(): HistoryKey[] {
  const s = st();
  const keys: HistoryKey[] = [];
  if (s.projectEntry.dirty) keys.push('project');
  for (const [k, e] of Object.entries(s.files) as [FileKey, DocEntry][]) if (e.dirty) keys.push(k);
  return keys;
}

/** Of the files that askDisk looked at: the unsaved ones, and those that the student keeps over the ones on disk. */
export const toWrite = (keys: HistoryKey[], kept: HistoryKey[]) => keys.filter((k) => kept.includes(k) || (k === 'project' ? st().projectEntry.dirty : st().files[k]?.dirty));

export async function writeKeys(backend: Backend, keys: HistoryKey[]): Promise<number> {
  let n = 0;
  try {
    for (const key of keys) {
      const text = textOf(key);
      if (text === null) continue;
      const hash = await backend.write(relOf(key), text);
      st().markSaved(key, text, hash);
      n++;
    }
  } finally {
    // The saved copies are new ones: compare them with what the robot last listed.
    const robot = st().robotFiles;
    if (robot) markFromList(robot);
  }
  return n;
}

/**
 * Before a save writes to the robot: asks when it would replace a copy that was never open here, or change an auto the
 * user cannot know about.  `opened` = the robot's own files are being edited (their other open autos are no surprise).
 * On the robot the project file goes last, as in a send.  Returns the keys to write, or null when canceled.
 */
async function keysForSave(loc: StorageLocation, keys: HistoryKey[], opened: boolean): Promise<HistoryKey[] | null> {
  if (loc.kind !== 'robot' || !keys.length) return keys;
  const rank = (k: HistoryKey) => (k === 'project' ? 2 : k.startsWith('auto:') ? 1 : 0);
  const ordered = [...keys].sort((a, b) => rank(a) - rank(b));
  const files = ordered.map((k) => ({ rel: relOf(k), text: textOf(k) ?? '' }));
  return (await confirmSend('', files, opened ? 'save-opened' : 'save')) && ordered;
}

/**
 * Saves every unsaved file (the project first in a folder) to the open location.  Returns false on failure or cancel, and
 * when a file was loaded from disk instead (askDisk): nothing is written then, since the other changes can need the
 * version that is gone.  In a folder it looks for the files without edits, too.  With nothing opened or edited, it does
 * nothing.
 */
export async function saveAll(): Promise<boolean> {
  let loc = st().location;
  if (loc.kind === 'none') {
    if (!hasUnsavedWork(st())) {
      // The start page has no Save button; the editor does.
      if (useShell.getState().started) notify('There is nothing to save yet. Add a path first.', 'info', { timeoutMs: 2500 });
      return false;
    }
    const chosen = await chooseSaveLocation();
    if (!chosen) return false;
    loc = chosen;
  }
  const ordered = await keysForSave(loc, dirtyKeys(), st().location.kind === 'robot');
  const disk = ordered && (await askDisk(loc, ordered, true));
  if (!disk) return false;
  if (disk.allSaved) return !disk.loaded;
  const keys = disk.write;
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  const backend = backendFor(loc)!;
  if (disk.loaded) {
    if (keys.length) notify('Nothing was saved. Check that your other changes still fit the loaded version, then save again.', 'info');
    return false;
  }
  const n = keys.length ? await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, keys)) : 0;
  if (n === null) return false;
  if (n) clearDrafts();
  const saved = n ? `Saved ${n === 1 ? 'one file' : `${n} files`}${loc.kind === 'robot' ? ' on the robot' : ''}.` : '';
  const rest = loc.kind === 'project' && disk.rest ? await settleRest(loc.root, disk.rest) : null;
  if (rest?.text) notify(`${saved || 'There are no changes to save.'} ${rest.text}`, 'warn');
  else if (saved) notify(saved, 'ok', { timeoutMs: 2500 });
  else if (!rest?.loaded) notify('Everything is saved.', 'info', { timeoutMs: 2500 });
  if (n && loc.kind === 'robot') markAllRobotSame();
  else if (n && robotConnected()) void refreshRobot({ quiet: true });
  return true;
}

/** Saves one file (and the project when it is unsaved, so the file can be read with it). */
export async function saveOne(key: FileKey): Promise<boolean> {
  if (st().location.kind === 'none') return saveAll();
  const backend = backendFor(st().location)!;
  const keys: HistoryKey[] = [];
  if (st().projectEntry.dirty) keys.push('project');
  // Without edits, too: it can be gone from the folder.
  if (st().files[key]?.dirty || (st().location.kind === 'project' && st().savedHashes[key])) keys.push(key);
  if (!keys.length) return true;
  const ordered = await keysForSave(st().location, keys, true);
  const disk = ordered && (await askDisk(st().location, ordered));
  if (!disk) return false;
  if (disk.loaded || disk.allSaved) return !disk.loaded;
  const write = toWrite(disk.write, disk.kept);
  return !write.length || (await withBusy('Saving…', 'Could not save', () => writeKeys(backend, write))) !== null;
}

/**
 * Saves kinetic.project.json alone (the Mechanisms page and its Save step): the Auto Builder's other unsaved files are
 * left alone.  With nothing open yet it asks where to put the project, as Save All does.  Afterwards the robot sync is
 * brought up to date (on the robot: every saved file is the robot's copy; in a folder: the robot's list is compared
 * again when connected).  Returns false on failure or cancel.  The only writer of the project file stays writeKeys.
 */
export async function saveProject(opts: { quiet?: boolean } = {}): Promise<boolean> {
  let loc = st().location;
  if (loc.kind === 'none') {
    const chosen = await chooseSaveLocation();
    if (!chosen) return false;
    loc = chosen;
  }
  if (st().projectEntry.dirty && !(await keysForSave(loc, ['project'], st().location.kind === 'robot'))) return false;
  // Without edits, too: it can be gone from the folder.
  const look = st().projectEntry.dirty || (loc.kind === 'project' && !!st().savedHashes.project);
  const disk = look ? await askDisk(loc, ['project']) : null;
  if (look && !disk) return false;
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  if (disk?.loaded) return false;
  if (!st().projectEntry.dirty && !disk?.kept.length) return true;
  const backend = backendFor(loc)!;
  const n = await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, ['project']));
  if (n === null) return false;
  if (!opts.quiet) notify(`Saved ${AUTO_PROJECT_FILE}${loc.kind === 'robot' ? ' on the robot' : ''}.`, 'ok', { timeoutMs: 2500 });
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  return true;
}

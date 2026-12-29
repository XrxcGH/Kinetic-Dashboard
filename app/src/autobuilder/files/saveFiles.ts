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
import { askDisk } from './diskCheck';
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
 * when a file was loaded from disk instead (askDisk).  With nothing opened or edited, it does nothing.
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
  const disk = ordered && (await askDisk(loc, ordered));
  if (!disk) return false;
  const keys = disk.write;
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  const backend = backendFor(loc)!;
  if (!keys.length) {
    if (disk.loaded) return false;
    if (disk.allSaved) return true;
    notify('Everything is saved.', 'info', { timeoutMs: 2500 });
    return true;
  }
  const n = await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, keys));
  if (n === null) return false;
  clearDrafts();
  notify(`Saved ${n === 1 ? 'one file' : `${n} files`}${loc.kind === 'robot' ? ' on the robot' : ''}.`, 'ok', { timeoutMs: 2500 });
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  return !disk.loaded;
}

/** Saves one file (and the project when it is unsaved, so the file can be read with it). */
export async function saveOne(key: FileKey): Promise<boolean> {
  if (st().location.kind === 'none') return saveAll();
  const backend = backendFor(st().location)!;
  const keys: HistoryKey[] = [];
  if (st().projectEntry.dirty) keys.push('project');
  if (st().files[key]?.dirty) keys.push(key);
  if (!keys.length) return true;
  const ordered = await keysForSave(st().location, keys, true);
  const disk = ordered && (await askDisk(st().location, ordered));
  if (!disk) return false;
  const n = await withBusy('Saving…', 'Could not save', () => writeKeys(backend, disk.write));
  return n !== null && !disk.loaded;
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
  const disk = st().projectEntry.dirty ? await askDisk(loc, ['project']) : null;
  if (st().projectEntry.dirty && !disk) return false;
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  if (disk?.loaded) return false;
  if (!st().projectEntry.dirty) return true;
  const backend = backendFor(loc)!;
  const n = await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, ['project']));
  if (n === null) return false;
  if (!opts.quiet) notify(`Saved ${AUTO_PROJECT_FILE}${loc.kind === 'robot' ? ' on the robot' : ''}.`, 'ok', { timeoutMs: 2500 });
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  return true;
}

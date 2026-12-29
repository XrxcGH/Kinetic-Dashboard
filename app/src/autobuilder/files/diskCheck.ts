// Files in the project folder that another program (Git, another editor) changed or deleted while they were open.  Before
// a save, rename, or delete touches one, it is compared with what Kinetic last read or wrote there, and the student
// chooses.  The robot's copies have their own check (robotConfirm.ts).
import { autoFileHash, type KAuto, type KPath } from '@shared/protocol';
import { askChoice, askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { native } from '../../lib/ipc';
import { listText } from '../../lib/text';
import { parseDocText, parseProjectText } from '../modelParse';
import { serializeDoc, serializeProject } from '../modelSerialize';
import { parseFileKey, type FileKey, type HistoryKey, type StorageLocation } from '../store';
import { chooseFolder } from './chooseFolder';
import { st, withBusy } from './steps';
import { relOf, textOf } from './fileText';
import { clearDrafts } from './drafts';
import { writeKeys } from './saveFiles';
import { backendFor, rememberLocation } from './storageLocation';

interface Found {
  key: HistoryKey;
  /** 'there' = the folder has the file, and Kinetic never read it. */
  kind: 'changed' | 'deleted' | 'there';
  /** What is on disk now ('' when deleted). */
  text: string;
  hash: string;
}

const unix = (text: string) => text.replace(/\r\n/g, '\n');

/** Other line endings alone are no change (Git may convert them), nor is a file that already holds what Kinetic has. */
function sameContent(key: HistoryKey, text: string, known: string | undefined): boolean {
  const lf = unix(text);
  return autoFileHash(lf) === known || autoFileHash(lf.replace(/\n/g, '\r\n')) === known || lf === textOf(key);
}

async function look(root: string, keys: HistoryKey[]): Promise<Found[]> {
  const now = new Map((await native.autos.list(root)).map((f) => [f.path, f.hash]));
  const out: Found[] = [];
  for (const key of keys) {
    const rel = relOf(key);
    const known = st().savedHashes[key];
    const hash = now.get(rel);
    if (hash === undefined) {
      if (known) out.push({ key, kind: 'deleted', text: '', hash: '' });
    } else if (hash !== known) {
      const text = await native.autos.read(root, rel);
      if (!sameContent(key, text, known)) out.push({ key, kind: known ? 'changed' : 'there', text, hash });
    }
  }
  return out;
}

const lookBusy = (root: string, keys: HistoryKey[]) => withBusy('Checking the folder…', 'Could not check the folder, so nothing changed', () => look(root, keys));

const named = (key: HistoryKey) => (key === 'project' ? 'the project settings' : `“${parseFileKey(key).name}”`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Puts the files on disk in place of the open ones, each as one undoable edit.  False when one cannot be read. */
function load(found: Found[]): boolean {
  const steps: (() => void)[] = [];
  for (const { key, text, hash } of found) {
    const at = key === 'project' ? null : parseFileKey(key);
    const r = at ? parseDocText(at.kind, text, at.name) : parseProjectText(text);
    if (!r.ok) {
      notify(`${capital(named(key))} on disk could not be read, so nothing changed: ${r.error}`, 'err');
      return false;
    }
    steps.push(() => {
      if (!at) {
        const p = parseProjectText(text);
        if (!p.ok) return;
        st().replaceProject(p.value);
        st().markSaved(key, serializeProject(p.value), hash);
        return;
      }
      const doc = r.value as KPath | KAuto;
      if (at.kind === 'path') st().editPath(at.name, () => doc as KPath, { select: { kind: 'none' }, replace: true });
      else st().editAuto(at.name, () => doc as KAuto, { select: { kind: 'none' } });
      st().markSaved(key, serializeDoc(at.kind, doc), hash);
    });
  }
  for (const s of steps) s();
  notify(`Loaded ${listText(found.map((f) => named(f.key)))} from disk. Undo brings your version back.`, 'ok');
  return true;
}

const seen = (found: Found[]) => found.map((f) => `${f.key} ${f.hash}`).join('\n');

/** A question is open: a second Ctrl+S must not ask it again behind the first one. */
let asking = false;

/**
 * Before Kinetic writes `keys`: asks about each one that is not on disk as Kinetic last read or wrote it, or where to go
 * when the whole folder is gone.  Returns the keys to write, whether others were loaded from disk instead, and whether
 * everything was just saved because the folder was gone; null = write nothing.
 */
export async function askDisk(loc: StorageLocation, keys: HistoryKey[]): Promise<{ write: HistoryKey[]; loaded: boolean; allSaved?: boolean } | null> {
  if (loc.kind !== 'project' || !keys.length) return { write: keys, loaded: false };
  if (asking) return null;
  asking = true;
  try {
    if (Object.keys(st().savedHashes).length) {
      const there = await withBusy('Checking the folder…', 'Could not check the folder, so nothing changed', () => native.autos.list(loc.root));
      if (!there) return null;
      if (!there.length) return await folderGone(loc.root);
    }
    return await askChanges(loc.root, keys, false);
  } finally {
    asking = false;
  }
}

/** The files Kinetic opened are all gone: asks where to save every file, since the changed ones alone are no project. */
async function folderGone(root: string): Promise<{ write: HistoryKey[]; loaded: boolean; allSaved: boolean } | null> {
  const pick = await askChoice<'other' | 'here'>({
    title: 'The project folder is gone',
    message: `None of your files are in ${root} any more: the folder was moved, renamed, or deleted. Nothing is saved yet. Cancel and put it back, choose the folder where your files are now, or save all of them again, also the ones you did not change.`,
    choices: [
      { id: 'other', label: 'Choose a folder…' },
      { id: 'here', label: 'Save all here again' },
    ],
  });
  if (!pick) return null;
  const to = pick === 'here' ? root : await chooseFolder(root).catch(() => null);
  if (!to) return null;
  const loc: StorageLocation = { kind: 'project', root: to };
  const all: HistoryKey[] = ['project', ...(Object.keys(st().files) as FileKey[])];
  const r = await askChanges(to, all, true);
  if (!r) return null;
  const there = await withBusy('Checking the folder…', 'Could not check the folder, so nothing is saved', () => native.autos.list(to));
  if (!there) return null;
  const names = new Set(there.map((f) => f.path));
  const dirty = (k: HistoryKey) => (k === 'project' ? st().projectEntry.dirty : st().files[k]?.dirty);
  const write = r.write.filter((k) => dirty(k) || !names.has(relOf(k)));
  st().setLocation(loc);
  rememberLocation(loc);
  for (const k of write) st().markUnsaved(k); // if the save stops partway, the rest still shows as unsaved
  const n = await withBusy('Saving…', 'Could not save', () => writeKeys(backendFor(loc)!, write));
  if (n === null) return null;
  clearDrafts();
  notify(n ? `Saved ${n === 1 ? 'one file' : `${n} files`} in ${to}.` : `Your files are in ${to} now.`, 'ok');
  return { write: [], loaded: r.loaded, allSaved: true };
}

/** `moved` = the folder is another one than before: a file that is not in it is written without a question. */
async function askChanges(root: string, keys: HistoryKey[], moved: boolean): Promise<{ write: HistoryKey[]; loaded: boolean } | null> {
  let answered = '';
  let write = keys;
  let loads: Found[] = [];
  for (;;) {
    const all = await lookBusy(root, keys);
    if (!all) return null;
    const found = moved ? all.filter((f) => f.kind !== 'deleted') : all;
    // Changed again while the question was open: the answer was about something else.
    if (!found.length || seen(found) === answered) break;
    answered = seen(found);
    write = keys;
    loads = [];
    const gone = found.filter((f) => f.kind === 'deleted');
    const other = found.filter((f) => f.kind !== 'deleted');
    if (other.length) {
      const pick = await askChanged(other);
      if (!pick) return null;
      if (pick === 'load') loads = other;
    }
    if (gone.length && !(await askGone(gone))) return null;
    write = keys.filter((k) => !loads.some((f) => f.key === k));
  }
  if (loads.length && !load(loads)) return null;
  return { write, loaded: loads.length > 0 };
}

function askChanged(found: Found[]): Promise<'load' | 'mine' | null> {
  const names = listText(found.map((f) => named(f.key)));
  const one = found.length === 1;
  const [it, is] = one ? ['it', 'is'] : ['them', 'are'];
  const there = found.every((f) => f.kind === 'there');
  const why = there ? `The folder already has ${it}, and Kinetic has not read ${it} yet.` : `Another program, such as Git or another editor, changed ${it} while ${one ? 'it was' : 'they were'} open here.`;
  return askChoice<'load' | 'mine'>({
    title: there ? `${capital(names)} ${is} already in the folder` : `${capital(names)} changed on disk`,
    message: `${why} Nothing is saved yet. Load the ${one ? 'one' : 'ones'} on disk (Undo brings your version back), or keep yours and replace ${one ? 'the one' : 'the ones'} on disk?`,
    choices: [
      { id: 'load', label: 'Load from disk' },
      { id: 'mine', label: 'Keep mine', danger: true },
    ],
  });
}

function askGone(found: Found[]): Promise<boolean> {
  const one = found.length === 1;
  return askConfirm({
    title: `${capital(listText(found.map((f) => named(f.key))))} ${one && found[0].key !== 'project' ? 'was' : 'were'} deleted`,
    message: `Another program, such as Git, deleted ${one ? 'it' : 'them'} from the folder. Nothing is saved yet. Save your version again?`,
    okLabel: 'Save again',
    focusCancel: true,
  });
}

/** What is on disk before a delete: 'same', 'gone', 'changed' with a way to load it, or null when it cannot be checked. */
export async function diskBeforeDelete(root: string, key: HistoryKey): Promise<{ state: 'same' | 'gone' | 'changed'; hash: string; load(): boolean } | null> {
  const found = await lookBusy(root, [key]);
  if (!found) return null;
  const f = found[0];
  return { state: !f ? 'same' : f.kind === 'deleted' ? 'gone' : 'changed', hash: f?.hash ?? '', load: () => !!f && load([f]) };
}

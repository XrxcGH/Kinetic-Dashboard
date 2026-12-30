// Files in the project folder that another program (Git, another editor) changed or deleted while they were open.  Before
// a save, rename, or delete touches one, it is compared with what Kinetic last read or wrote there, and the student
// chooses.  The robot's copies have their own check (robotConfirm.ts).
import { create } from 'zustand';
import { autoFileHash, type KAuto, type KPath } from '@shared/protocol';
import { askChoice, askConfirm } from '../../components/Modal';
import { dismissToast, notify } from '../../components/toast';
import { native } from '../../lib/ipc';
import { listText } from '../../lib/text';
import { pathNamesOf } from '../commandTree';
import { parseLoaded, type LoadResult } from '../ioCore';
import { isValidName } from '../model';
import { capped } from '../sendCheck';
import { fileKey, nameTakenBy, parseFileKey, useAutoBuilder, type FileKey, type HistoryKey, type StorageLocation } from '../store';
import { chooseFolder } from './chooseFolder';
import { errText, st, withBusy } from './steps';
import { hasUnsavedProject, relOf, textOf } from './fileText';
import { clearDrafts } from './drafts';
import { writeKeys } from './saveFiles';
import { backendFor, rememberLocation } from './storageLocation';

export interface Found {
  key: HistoryKey;
  /**
   * 'there' = the folder has the file, and Kinetic never read it; 'unknown' = a restored draft that does not say which
   * version it was made from.
   */
  kind: 'changed' | 'deleted' | 'there' | 'unknown';
  /** What is on disk now ('' when deleted). */
  text: string;
  hash: string;
}

/** In savedHashes for a restored draft whose version is not known: no file has this hash, so Save asks when it differs. */
export const UNKNOWN_BASE = 'unknown';

const unix = (text: string) => text.replace(/\r\n/g, '\n');

/** Other line endings alone are no change (Git may convert them), nor is a file that already holds what Kinetic has. */
function sameContent(key: HistoryKey, text: string, known: string | undefined): boolean {
  const lf = unix(text);
  return autoFileHash(lf) === known || autoFileHash(lf.replace(/\n/g, '\r\n')) === known || lf === textOf(key);
}

/**
 * Whether a file that is not in the folder's list is really gone.  The list also leaves out one that cannot be read, for
 * example while another program holds it: that one is an error, and nothing is asked or written.
 */
async function isGone(root: string, key: HistoryKey): Promise<boolean> {
  try {
    await native.autos.read(root, relOf(key));
    return false;
  } catch (e) {
    const why = errText(e);
    if (/\b(ENOENT|ENOTDIR)\b/.test(why)) return true;
    if (/\b(EBUSY|EPERM|EACCES)\b/.test(why)) throw new Error(`${named(key)} is open in another program, or access is denied. Close it there, then try again`);
    throw e;
  }
}

/** `skipped`: takes the keys that cannot be read now; without it, one such file is an error. */
export async function look(root: string, keys: HistoryKey[], listed?: { path: string; hash: string }[], skipped?: HistoryKey[]): Promise<Found[]> {
  const now = new Map((listed ?? (await native.autos.list(root))).map((f) => [f.path, f.hash]));
  const spelledOtherwise = (rel: string) => [...now.keys()].some((r) => r.toLowerCase() === rel.toLowerCase());
  const out: Found[] = [];
  const lookAt = async (key: HistoryKey) => {
    const rel = relOf(key);
    const known = st().savedHashes[key];
    let hash = now.get(rel);
    if (hash === undefined) {
      if (!known) return;
      if (spelledOtherwise(rel) || (await isGone(root, key))) {
        out.push({ key, kind: 'deleted', text: '', hash: '' });
        return;
      }
      hash = ''; // it is back, or readable again
    }
    if (hash !== known) {
      const text = await native.autos.read(root, rel);
      const kind = !known ? 'there' : known === UNKNOWN_BASE ? 'unknown' : 'changed';
      if (!sameContent(key, text, known)) out.push({ key, kind, text, hash: hash || autoFileHash(text) });
    }
  };
  for (const key of keys) {
    try {
      await lookAt(key);
    } catch (e) {
      if (!skipped) throw e;
      skipped.push(key);
    }
  }
  return out;
}

const lookBusy = (root: string, keys: HistoryKey[]) => withBusy('Checking the folder…', 'Could not check the folder, so nothing changed', () => look(root, keys));

export const named = (key: HistoryKey) => (key === 'project' ? 'the project settings' : `“${parseFileKey(key).name}”`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What puts a file on disk in place of the open one, as one undoable edit; or why it cannot be read. */
export function reader({ key, text, hash }: Found): { put(): void; paths: string[] } | { error: string } {
  const r = parseLoaded([{ path: relOf(key), text }], 'project');
  if (r.errors.length) return { error: r.errors[0].error };
  const project = r.project;
  if (project) {
    const put = () => {
      st().replaceProject(project);
      st().markSaved(key, r.projectSavedJson!, hash);
    };
    return { put, paths: [] };
  }
  const { kind, name, doc, savedJson } = r.entries[0];
  const put = () => {
    // The selection is one of the open file.
    const select = st().active === key ? { select: { kind: 'none' as const } } : {};
    if (kind === 'path') st().editPath(name, () => doc as KPath, { ...select, replace: true });
    else st().editAuto(name, () => doc as KAuto, select);
    st().markSaved(key, savedJson, hash);
  };
  return { put, paths: kind === 'auto' ? pathNamesOf(doc as KAuto) : [] };
}

/** Reads files that are not open here.  One that cannot be read now, or is not whole yet, is left out. */
export async function readNew(root: string, rels: string[]): Promise<LoadResult['entries']> {
  const texts: { path: string; text: string }[] = [];
  for (const path of rels) {
    try {
      texts.push({ path, text: await native.autos.read(root, path) });
    } catch {
      /* gone, or held by another program */
    }
  }
  return parseLoaded(texts, 'project').entries;
}

/** Adds them, saved as they are on disk.  Returns the names that were free. */
export function addNew(entries: LoadResult['entries']): string[] {
  const added: string[] = [];
  for (const { hash, ...e } of entries) {
    const rel = relOf(fileKey(e.kind, e.name));
    readable(rel);
    if (!nameTakenBy(st(), e.kind, e.name) && st().addFile(e, { hash })) added.push(`“${e.name}”`);
  }
  return added;
}

/** The file list no longer says that this file could not be read. */
export function readable(rel: string): void {
  const { loadErrors } = st();
  if (loadErrors.some((e) => e.path === rel)) useAutoBuilder.setState({ loadErrors: loadErrors.filter((e) => e.path !== rel) });
}

/**
 * Puts the files on disk in place of the open ones, and adds the new paths that a loaded auto uses.  False when one
 * cannot be read.
 */
async function load(root: string, found: Found[]): Promise<boolean> {
  const steps: (() => void)[] = [];
  const paths = new Set<string>();
  for (const f of found) {
    const r = reader(f);
    if ('error' in r) {
      notify(`${capital(named(f.key))} on disk could not be read, so nothing changed: ${r.error}`, 'err');
      return false;
    }
    steps.push(r.put);
    for (const name of r.paths) if (isValidName(name) && !st().files[fileKey('path', name)]) paths.add(relOf(fileKey('path', name)));
  }
  const entries = paths.size ? await withBusy('Reading the folder…', 'Could not read the folder', () => readNew(root, [...paths])) : [];
  if (!entries) return false;
  const added = addNew(entries);
  for (const s of steps) s();
  notify(`Loaded ${listText(found.map((f) => named(f.key)))} from disk${added.length ? `, with the new ${listText(added)}` : ''}. Undo brings your version back.`, 'ok');
  return true;
}

const seen = (found: Found[]) => found.map((f) => `${f.key} ${f.hash}`).join('\n');

/** A question is open: a second Ctrl+S must not ask it again behind the first one. */
let asking = false;
export const askingDisk = () => asking;

/** What a Save of everything found about the files that it does not write: none of them is "saved". */
export interface DiskRest {
  /** Not in the folder, and the student leaves them out. */
  left: HistoryKey[];
  /** Another version is in the folder. */
  newer: Found[];
  /** Cannot be read now. */
  unread: HistoryKey[];
}

interface DiskAnswer {
  /** The keys to write: the ones asked for, without those loaded from disk. */
  write: HistoryKey[];
  /** The ones of `write` that differ on disk, where the student chose to keep the version open here. */
  kept: HistoryKey[];
  /** Whether some were loaded from disk instead. */
  loaded: boolean;
  /** Everything was just saved, because the folder was gone. */
  allSaved?: boolean;
  /** With `everything`. */
  rest?: DiskRest;
}

/** Files that are gone from the folder and that the student leaves out: Save asks once about each. */
const leftOut = new Set<string>();
const leftId = (root: string, key: HistoryKey) => `${root}\n${key}\n${st().savedHashes[key]}`;

/**
 * Before Kinetic writes or sends `keys`: asks about each one that is not on disk as Kinetic last read or wrote it, or
 * where to go when the whole folder is gone.  `everything`: also looks for the other files that Kinetic read or wrote
 * there, and asks about the missing ones.  null = write nothing.
 */
export async function askDisk(loc: StorageLocation, keys: HistoryKey[], everything = false): Promise<DiskAnswer | null> {
  if (loc.kind !== 'project' || !(keys.length || everything)) return { write: keys, kept: [], loaded: false };
  if (asking) return null;
  asking = true;
  try {
    const known = Object.keys(st().savedHashes) as HistoryKey[];
    if (known.length) {
      const gone = await withBusy('Checking the folder…', 'Could not check the folder, so nothing changed', async () => {
        if ((await native.autos.list(loc.root)).length) return false;
        for (const key of known) if (!(await isGone(loc.root, key))) return false;
        return true;
      });
      if (gone === null) return null;
      if (gone) return await folderGone(loc.root);
    }
    if (!everything) return await askChanges(loc.root, keys, false);
    return await askEverything(loc.root, keys, known.filter((k) => !keys.includes(k) && (k === 'project' || st().files[k])));
  } finally {
    asking = false;
  }
}

/** askChanges for a Save of everything; `others` = the files without edits. */
async function askEverything(root: string, keys: HistoryKey[], others: HistoryKey[]): Promise<DiskAnswer | null> {
  const unread: HistoryKey[] = [];
  const all = others.length ? await withBusy('Checking the folder…', 'Could not check the folder, so nothing changed', () => look(root, [...keys, ...others], undefined, unread)) : [];
  if (!all) return null;
  const isOther = (f: Found) => others.includes(f.key);
  const missing = all.filter((f) => f.kind === 'deleted');
  const asked = missing.filter((f) => isOther(f) && !leftOut.has(leftId(root, f.key)));
  let again: HistoryKey[] = [];
  let agreed: HistoryKey[] = [];
  if (asked.length) {
    const edited = missing.filter((f) => !isOther(f));
    const pick = await askMissing([...edited, ...asked], edited.length > 0);
    if (!pick) return null;
    agreed = edited.map((f) => f.key);
    if (pick === 'again') again = asked.map((f) => f.key);
    else for (const f of asked) leftOut.add(leftId(root, f.key));
  }
  // The ones to save again are looked at once more: one can be back, with another version, since the question.
  const write = [...keys, ...again];
  const r = write.length ? await askChanges(root, write, false, [...agreed, ...again]) : { write, kept: [], loaded: false };
  if (!r) return null;
  const left = missing.filter((f) => isOther(f) && !again.includes(f.key)).map((f) => f.key);
  return { ...r, rest: { left, newer: all.filter((f) => isOther(f) && f.kind !== 'deleted'), unread: unread.filter((k) => others.includes(k)) } };
}

/** Files that Kinetic opened from the folder or saved there are missing, the unedited ones too. */
function askMissing(found: Found[], edited: boolean): Promise<'leave' | 'again' | null> {
  const names = found.map((f) => named(f.key));
  const one = found.length === 1;
  const is = one && found[0].key !== 'project' ? 'is' : 'are';
  return askChoice<'leave' | 'again'>({
    title: `${one ? capital(names[0]) : `${found.length} files`} ${is} not in the folder any more`,
    message: `${one ? '' : `Missing: ${listText(names)}. `}Another program, such as Git, deleted, moved, or renamed ${one && is === 'is' ? 'it' : 'them'}. Nothing is saved yet. ${
      edited ? 'Save all of them again, or only the ones you changed?' : `Save ${is === 'is' ? 'it' : 'them'} again, or leave ${is === 'is' ? 'it' : 'them'} out?`
    } What you leave out stays open here, but it is not in the folder.`,
    choices: [
      { id: 'leave', label: edited ? 'Save only the changed ones' : 'Leave out' },
      { id: 'again', label: one ? 'Save again' : 'Save all again' },
    ],
  });
}

/** Work here that a newer file must not replace: unsaved edits, and undone ones that Redo can still bring back. */
export function hasEdits(key: HistoryKey): boolean {
  const s = st();
  if (key === 'project') return hasUnsavedProject(s) || s.projectEntry.history.future.length > 0;
  const e = s.files[key];
  return !!e && (e.dirty || e.history.future.length > 0);
}

type Marks = Partial<Record<HistoryKey, 'changed' | 'gone' | 'unreadable'>>;

/** Files that are not in the folder as they were opened here: another version is there, none, or one that cannot be read. */
export const useDiskMarks = create<{ marks: Marks }>(() => ({ marks: {} }));

/** A file that was saved or loaded since is not marked any more. */
useAutoBuilder.subscribe((s, prev) => {
  const { marks } = useDiskMarks.getState();
  if (s.savedHashes === prev.savedHashes || !Object.keys(marks).length) return;
  const left = s.location === prev.location ? Object.entries(marks).filter(([k]) => s.savedHashes[k] === prev.savedHashes[k]) : [];
  useDiskMarks.setState({ marks: Object.fromEntries(left) });
});

/** One message for as long as a file cannot be read, said again only when the list of them changes. */
let warning: number | null = null;
let warned = '';
useDiskMarks.subscribe(({ marks }) => {
  const keys = (Object.keys(marks) as HistoryKey[]).filter((k) => marks[k] === 'unreadable').sort();
  if (keys.join('\n') === warned) return;
  warned = keys.join('\n');
  if (warning !== null) dismissToast(warning);
  warning = keys.length
    ? notify(
        `${capital(capped(keys.map(named)))} cannot be read, for example because of a merge conflict. Kinetic still shows the version that was open and does not write over the file without asking. Fix the file in your editor or Git program, then come back to Kinetic.`,
        'warn',
        { title: `${keys.length === 1 ? 'A file' : 'Files'} in the folder cannot be read`, keep: true },
      )
    : null;
});

/**
 * After a Save of everything: loads the newer versions of files without edits, as when the window gets the focus
 * (followDisk.ts), marks the others, and says which files are not in the folder as they are here ('' = none).
 */
export async function settleRest(root: string, rest: DiskRest): Promise<{ loaded: boolean; text: string }> {
  const marks: Marks = { ...useDiskMarks.getState().marks };
  for (const k of rest.left) marks[k] = 'gone';
  const damaged = rest.newer.filter((f) => 'error' in reader(f));
  for (const f of damaged) marks[f.key] = 'unreadable';
  const other = rest.newer.filter((f) => !damaged.includes(f) && hasEdits(f.key));
  for (const f of other) marks[f.key] = 'changed';
  useDiskMarks.setState({ marks });
  const whole = rest.newer.filter((f) => !damaged.includes(f) && !other.includes(f));
  const loaded = whole.length > 0 && (await load(root, whole));
  const say = (keys: HistoryKey[], one: string, many: string) => (keys.length ? `${capital(capped(keys.map(named)))} ${keys.length === 1 && keys[0] !== 'project' ? one : many}.` : '');
  const keysOf = (found: Found[]) => found.map((f) => f.key);
  const text = [
    say(rest.left, 'is not in the folder', 'are not in the folder'),
    say(keysOf(other), 'has another version in the folder', 'have another version in the folder'),
    say(keysOf(damaged), 'in the folder cannot be read', 'in the folder cannot be read'),
    say(rest.unread, 'could not be checked: another program holds it', 'could not be checked: another program holds them'),
  ];
  return { loaded, text: text.filter(Boolean).join(' ') };
}

/** The files Kinetic opened are all gone: asks where to save every file, since the changed ones alone are no project. */
async function folderGone(root: string): Promise<DiskAnswer | null> {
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
  return { write: [], kept: [], loaded: r.loaded, allSaved: true };
}

/**
 * `moved` = the folder is another one than before: a file that is not in it is written without a question, as are the
 * missing ones in `agreed`.
 */
async function askChanges(root: string, keys: HistoryKey[], moved: boolean, agreed: HistoryKey[] = []): Promise<DiskAnswer | null> {
  let answered = '';
  let loads: Found[] = [];
  let kept: HistoryKey[] = [];
  for (;;) {
    const all = await lookBusy(root, keys);
    if (!all) return null;
    const found = all.filter((f) => f.kind !== 'deleted' || !(moved || agreed.includes(f.key)));
    // Changed again while the question was open: the answer was about something else.
    if (!found.length || seen(found) === answered) break;
    answered = seen(found);
    loads = [];
    // Kinetic's own settings beside ones it never read are mostly defaults: they never replace the real ones.
    const unread = found.filter((f) => f.kind === 'there' && f.key === 'project');
    const gone = found.filter((f) => f.kind === 'deleted');
    const other = found.filter((f) => f.kind !== 'deleted' && !unread.includes(f));
    if (unread.length) {
      if (!(await askUnread())) return null;
      loads = unread;
    }
    if (other.length) {
      const pick = await askChanged(other);
      if (!pick) return null;
      if (pick === 'load') loads = [...loads, ...other];
    }
    if (gone.length && !(await askGone(gone))) return null;
    kept = found.filter((f) => !loads.includes(f)).map((f) => f.key);
  }
  if (loads.length && !(await load(root, loads))) return null;
  return { write: keys.filter((k) => !loads.some((f) => f.key === k)), kept, loaded: loads.length > 0 };
}

function askUnread(): Promise<'load' | null> {
  return askChoice<'load'>({
    title: 'The project settings are already in the folder',
    message: 'Kinetic has not read them yet, so it does not replace them. Nothing is saved yet. Load them from disk, make your changes there, and save again. Undo brings your version back.',
    choices: [{ id: 'load', label: 'Load from disk' }],
  });
}

function askChanged(found: Found[]): Promise<'load' | 'mine' | null> {
  const names = listText(found.map((f) => named(f.key)));
  const one = found.length === 1;
  // "The project settings" is one file, and a plural.
  const many = !one || found[0].key === 'project';
  const [it, is] = many ? ['them', 'are'] : ['it', 'is'];
  const all = (kind: Found['kind']) => found.every((f) => f.kind === kind);
  const [title, why] = all('there')
    ? [`${is} already in the folder`, `The folder already has ${it}, and Kinetic has not read ${it} yet.`]
    : found.some((f) => f.kind === 'unknown')
      ? [`${is} different on disk`, `Another program, such as Git or another editor, may have changed ${it} since your version was made.`]
      : ['changed on disk', `Another program, such as Git or another editor, changed ${it} after you opened ${it} here.`];
  const theirs = many ? 'the ones' : 'the one';
  return askChoice<'load' | 'mine'>({
    title: `${capital(names)} ${title}`,
    message: `${why} Nothing is saved yet. Load ${theirs} on disk (Undo brings your version back), or keep yours and replace ${theirs} on disk?`,
    choices: [
      { id: 'load', label: 'Load from disk' },
      { id: 'mine', label: 'Keep mine', danger: true },
    ],
  });
}

function askGone(found: Found[]): Promise<boolean> {
  const one = found.length === 1 && found[0].key !== 'project';
  return askConfirm({
    title: `${capital(listText(found.map((f) => named(f.key))))} ${one ? 'was' : 'were'} deleted`,
    message: `Another program, such as Git, deleted ${one ? 'it' : 'them'} from the folder. Nothing is saved yet. Save your version again?`,
    okLabel: 'Save again',
    focusCancel: true,
  });
}

/** What is on disk before a delete: 'same', 'gone', 'changed' with a way to load it, or null when it cannot be checked. */
export async function diskBeforeDelete(root: string, key: HistoryKey): Promise<{ state: 'same' | 'gone' | 'changed'; hash: string; load(): Promise<boolean> } | null> {
  const found = await lookBusy(root, [key]);
  if (!found) return null;
  const f = found[0];
  return { state: !f ? 'same' : f.kind === 'deleted' ? 'gone' : 'changed', hash: f?.hash ?? '', load: async () => !!f && load(root, [f]) };
}

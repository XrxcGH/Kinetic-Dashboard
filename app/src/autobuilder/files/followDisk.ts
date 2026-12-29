// Takes over what another program (a git pull) did in the project folder, when the window gets the focus and when the
// page opens.  A file without edits here is read again, a new one appears, and one with edits is only marked: Save asks
// about it (diskCheck.ts).  Nothing is written, no question is asked, and it never starts in the middle of something else.
import { create } from 'zustand';
import { notify } from '../../components/toast';
import { isTextTarget } from '../../lib/dom';
import { native } from '../../lib/ipc';
import { parseRelPath } from '../model';
import { comparison, useOptimizer } from '../optimize/ui/state';
import { capped } from '../sendCheck';
import { fileKey, useAutoBuilder, type FileKey, type HistoryKey } from '../store';
import { addNew, askDisk, askingDisk, look, named, readable, reader, readNew } from './diskCheck';
import { hasUnsavedProject, relOf } from './fileText';
import { markFromList } from './robotSync';
import { writeKeys } from './saveFiles';
import { st, withBusy } from './steps';
import { backendFor } from './storageLocation';

type Marks = Partial<Record<HistoryKey, 'changed' | 'gone'>>;

/** Files that are not in the folder as they were opened here: another version is there, or none. */
export const useDiskMarks = create<{ marks: Marks }>(() => ({ marks: {} }));

/** A file that was saved or loaded since is not marked any more. */
useAutoBuilder.subscribe((s, prev) => {
  const { marks } = useDiskMarks.getState();
  if (s.savedHashes === prev.savedHashes || !Object.keys(marks).length) return;
  const left = s.location === prev.location ? Object.entries(marks).filter(([k]) => s.savedHashes[k] === prev.savedHashes[k]) : [];
  useDiskMarks.setState({ marks: Object.fromEntries(left) });
});

/** The mark was clicked: the question that Save asks, for this file alone. */
export async function askAboutMark(key: HistoryKey): Promise<void> {
  const loc = st().location;
  if (st().busy || loc.kind !== 'project') return;
  const disk = await askDisk(loc, [key]);
  if (disk?.kept.includes(key)) await withBusy('Saving…', 'Could not save', () => writeKeys(backendFor(loc)!, [key]));
}

/** Work here that a newer file must not replace: unsaved edits, and undone ones that Redo can still bring back. */
function hasEdits(key: HistoryKey): boolean {
  const s = st();
  if (key === 'project') return hasUnsavedProject(s) || s.projectEntry.history.future.length > 0;
  const e = s.files[key];
  return !!e && (e.dirty || e.history.future.length > 0);
}

/**
 * One look at the folder.  'again' = something else began in the meantime; 'result' = an Optimize result is open, and no
 * file that it was made from changed.
 */
async function follow(quiet: () => boolean): Promise<'done' | 'again' | 'result'> {
  const { location, savedHashes, files } = st();
  if (location.kind !== 'project') return 'done';
  const { root } = location;
  const skipped: HistoryKey[] = [];
  const listed = await native.autos.list(root);
  if (!listed.length) return 'done'; // the folder is gone: Save asks where to go
  const found = await look(root, ['project', ...(Object.keys(files) as FileKey[])], listed, skipped);
  const isNew = (rel: string) => {
    const at = parseRelPath(rel);
    return !!at && at !== 'project' && !files[fileKey(at.kind, at.name)];
  };
  const entries = await readNew(root, listed.map((f) => f.path).filter(isNew));

  if (!quiet() || st().location !== location || st().savedHashes !== savedHashes) return 'again';
  const loads = found.flatMap((f) => {
    if (f.kind === 'deleted' || hasEdits(f.key)) return [];
    const r = reader(f);
    return 'error' in r ? [] : [{ key: f.key, put: r.put }]; // half written: the next look
  });
  // A change of any file discards the result (optimize/ui/state.ts), as it must; a new file can wait.
  if (comparison() && !loads.length) return 'result';

  const old = useDiskMarks.getState().marks;
  const marks: Marks = {};
  for (const k of skipped) if (old[k]) marks[k] = old[k];
  for (const f of found) if (f.kind === 'deleted') marks[f.key] = 'gone';
    else if (hasEdits(f.key)) marks[f.key] = 'changed';
  const gone = found.filter((f) => f.kind === 'deleted' && !hasEdits(f.key) && old[f.key] !== 'gone');

  const added = addNew(entries);
  for (const l of loads) {
    readable(relOf(l.key));
    l.put();
  }
  useDiskMarks.setState({ marks });
  const robot = st().robotFiles;
  if (robot && (loads.length || added.length)) markFromList(robot);
  const names = (keys: { key: HistoryKey }[]) => capped(keys.map((f) => named(f.key)));
  const one = gone.length === 1 && gone[0].key !== 'project';
  const said = [
    loads.length && `Loaded ${names(loads)} from disk. Undo brings your version back.`,
    added.length && `New in the folder: ${capped(added)}.`,
    gone.length && `${names(gone).replace(/^the/, 'The')} ${one ? 'was' : 'were'} deleted from the folder. ${one ? 'It stays' : 'They stay'} open here, and Save does not write ${one ? 'it' : 'them'} back.`,
  ].filter(Boolean);
  if (said.length) notify(said.join(' '), gone.length ? 'warn' : 'info');
  return 'done';
}

const RETRY_MS = 500;

/** Follows the folder while the page is open.  Returns what ends it. */
export function startFollowingDisk(): () => void {
  let wanted = false;
  let running = false;
  let ended = false;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The Optimize result that no change concerns: the rest waits until it is closed. */
  let result: unknown = null;
  const quiet = () =>
    !ended &&
    !pressed &&
    !st().busy &&
    !askingDisk() &&
    !st().preview.playing &&
    useOptimizer.getState().phase !== 'running' &&
    !document.querySelector('.modal, [role="menu"]') &&
    !isTextTarget(document.activeElement);

  const run = async () => {
    clearTimeout(timer);
    if (!wanted || running || ended) return;
    if (quiet() && !(result && result === comparison())) {
      running = true;
      wanted = false;
      const did = await follow(quiet).catch(() => 'done' as const); // the folder cannot be read now: the next focus
      running = false;
      result = did === 'result' ? comparison() : null;
      if (did !== 'done') wanted = true;
    }
    if (wanted && !ended) timer = setTimeout(() => void run(), RETRY_MS);
  };
  const look = () => {
    wanted = true;
    result = null;
    void run();
  };
  const down = () => void (pressed = true);
  const up = () => void (pressed = false);
  // Capture for the pointer, since the field stops its events; not for the focus, or every field that gets it would count.
  const on: [string, () => void, boolean][] = [
    ['focus', look, false],
    ['blur', up, false],
    ['pointerdown', down, true],
    ['pointerup', up, true],
    ['pointercancel', up, true],
  ];
  for (const [type, fn, capture] of on) window.addEventListener(type, fn, capture);
  look();
  return () => {
    ended = true;
    clearTimeout(timer);
    for (const [type, fn, capture] of on) window.removeEventListener(type, fn, capture);
  };
}

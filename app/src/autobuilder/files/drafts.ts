// Recovery drafts: closing the window keeps unsaved work in this browser's storage, offered again the next time the same
// location opens (Electron cannot show a native "leave?" prompt without main-process support).
import type { KAuto, KPath } from '@shared/protocol';
import { notify } from '../../components/toast';
import { draftKeeperAction } from '../ioCore';
import { parseDocText, parseProjectText } from '../modelParse';
import { serializeDoc, serializeProject } from '../modelSerialize';
import { fileKey, nameTakenBy, uniqueName, useAutoBuilder, type DocEntry, type FileKind, type HistoryKey, type StorageLocation } from '../store';
import { st } from './steps';
import { hasUnsavedWork, relOf } from './fileText';
import { UNKNOWN_BASE } from './diskCheck';
import { seenVersions, versionKey } from './robotFiles';

const DRAFTS_KEY = 'kinetic.autoBuilder.drafts';

interface Drafts {
  savedAt: number;
  location: StorageLocation;
  project: string | null;
  /** The hash of the stored version that the unsaved one was made from; null = never stored, missing before 1.9.38. */
  projectBase?: string | null;
  files: { kind: FileKind; name: string; text: string; base?: string | null }[];
}

function sameLocation(a: StorageLocation, b: StorageLocation): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'project' && b.kind === 'project') return a.root.toLowerCase() === b.root.toLowerCase();
  return true;
}

/** True while a stored draft was offered (Restore) and not restored, saved over, or replaced yet. */
let offeredDraftPending = false;

/**
 * Writes the unsaved documents to this browser's storage.  With nothing unsaved the draft is removed, except a draft
 * that was offered and not restored yet: it stays, so it is offered again the next time the location opens.
 */
export function writeDrafts(): void {
  const s = st();
  try {
    const action = draftKeeperAction(hasUnsavedWork(s), offeredDraftPending);
    if (action === 'keep') return;
    if (action === 'remove') {
      localStorage.removeItem(DRAFTS_KEY);
      return;
    }
    offeredDraftPending = false;
    const d: Drafts = {
      savedAt: Date.now(),
      location: s.location,
      project: s.projectEntry.dirty && s.projectEntry.savedJson !== null ? serializeProject(s.project) : null,
      projectBase: s.savedHashes.project ?? null,
      files: (Object.values(s.files) as DocEntry[])
        .filter((e) => e.dirty)
        .map((e) => ({ kind: e.kind, name: e.name, text: serializeDoc(e.kind, e.doc), base: s.savedHashes[fileKey(e.kind, e.name)] ?? null })),
    };
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(d));
  } catch {
    /* storage blocked or full: no draft */
  }
}

export function clearDrafts(): void {
  offeredDraftPending = false;
  try {
    localStorage.removeItem(DRAFTS_KEY);
  } catch {
    /* ignore */
  }
}

function readDrafts(): Drafts | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFTS_KEY) || 'null') as Drafts | null;
    if (!d || !Array.isArray(d.files) || !d.location) return null;
    return d;
  } catch {
    return null;
  }
}

/** After opening a location: offers the unsaved work of the last session there (toast with Restore). */
export function offerDrafts(loc: StorageLocation): void {
  const d = readDrafts();
  if (!d || !sameLocation(d.location, loc) || (!d.files.length && !d.project)) return;
  const n = d.files.length + (d.project ? 1 : 0);
  offeredDraftPending = true;
  notify(`${n === 1 ? 'One file has' : `${n} files have`} unsaved changes from ${new Date(d.savedAt).toLocaleString()}.`, 'info', {
    title: 'Unsaved changes found',
    keep: true,
    action: { label: 'Restore', onClick: () => restoreDrafts(d) },
  });
}

/** The restored work was made from an older version than the one just opened: the next save asks before it replaces it. */
function setBase(key: HistoryKey, base: string | null | undefined): void {
  const s = st();
  const e = key === 'project' ? s.projectEntry : s.files[key];
  const opened = s.savedHashes[key];
  if (!e?.dirty || !opened || base === opened) return;
  s.markSaved(key, e.savedJson ?? '', base || UNKNOWN_BASE);
  // The same on the robot: its copy is not one that this work knows about.
  if (s.location.kind === 'robot') seenVersions.delete(versionKey(relOf(key), opened));
}

function restoreDrafts(d: Drafts): void {
  let restored = 0;
  if (d.project) {
    const r = parseProjectText(d.project);
    if (r.ok) {
      st().replaceProject(r.value);
      setBase('project', d.projectBase);
      restored++;
    }
  }
  for (const f of d.files) {
    const key = fileKey(f.kind, f.name);
    const r = parseDocText(f.kind, f.text, f.name);
    if (!r.ok) continue;
    if (st().files[key]) {
      if (f.kind === 'path') st().editPath(f.name, () => r.value as KPath, { replace: true });
      else st().editAuto(f.name, () => r.value as KAuto);
      setBase(key, f.base);
    } else {
      const name = nameTakenBy(st(), f.kind, f.name, f.name) ? uniqueName(st(), f.kind, f.name) : f.name;
      st().addFile({ kind: f.kind, name, doc: r.value, savedJson: null, origin: 'new' }, name === f.name && f.base ? { hash: f.base } : undefined);
    }
    restored++;
  }
  clearDrafts();
  notify(restored === 1 ? 'Restored one file. Save to keep it.' : `Restored ${restored} files. Save to keep them.`, 'ok');
}

/** Keeps a recovery draft while there is unsaved work (debounced) and when the window closes.  Returns a cleanup. */
export function startDraftKeeper(): () => void {
  let timer: number | null = null;
  const schedule = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      writeDrafts();
    }, 1500);
  };
  const unsub = useAutoBuilder.subscribe((s, prev) => {
    if (s.files !== prev.files || s.project !== prev.project || s.projectEntry !== prev.projectEntry) schedule();
  });
  const now = () => writeDrafts();
  window.addEventListener('pagehide', now);
  window.addEventListener('beforeunload', now);
  return () => {
    unsub();
    if (timer !== null) {
      window.clearTimeout(timer);
      writeDrafts();
    }
    window.removeEventListener('pagehide', now);
    window.removeEventListener('beforeunload', now);
  };
}

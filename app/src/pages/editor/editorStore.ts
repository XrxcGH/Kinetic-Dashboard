// State of the Code Editor that must survive page changes: the open files (tabs), which one is active, unsaved
// changes, and the compiler's errors from the last Check.  Each file's CodeMirror state (text, undo history, selection)
// lives in `docs` below, outside React, so switching tabs or pages keeps the undo history.
import { createElement } from 'react';
import { create } from 'zustand';
import { Transaction, type EditorState, type StateEffect, type TransactionSpec } from '@codemirror/state';
import type { CodeDraft } from '@shared/ipc';
import { isElectron, native, ipcErrorText, onNative } from '../../lib/ipc';
import { askChoice, askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { useCode } from '../code/codeStore';
import { canOpenWithSystem } from '../docs/markdown';
import { isImagePath, isMarkdownPath } from './previewLogic';
import { isTextPath } from './cm/languages';
import { parseJavacOutput } from './lang/javacOutput';
import { allowUnloadOnce, registerUnsavedAsk, unloadAllowed } from './unsavedGuard';
import { registerSaveBefore } from './editorSaveGuard';
import { draftLines, draftNames, keptDrafts, saveDrafts, setKeptDrafts, splitDrafts } from './drafts';
import { shortcutLabel } from '../../lib/platform';

export type FileKind = 'text' | 'markdown' | 'image';
export type MdMode = 'edit' | 'split' | 'preview';

export interface OpenFile {
  path: string;
  kind: FileKind;
  dirty: boolean;
  /** Modification time on disk when it was read or saved; a newer time means it changed outside Kinetic. */
  mtime: number | null;
  /** An SVG opened as text instead of as a picture. */
  asText?: boolean;
  /**
   * The disk time of a version the student chose not to save over (or that auto save could not write).  Auto save
   * leaves the file alone until the disk time changes again or the student saves by hand, so it never asks twice.
   */
  declinedMtime?: number;
}

/** A compiler message from the last Check (or Build), 1-based line. */
export interface CompileDiag {
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning';
  message: string;
}

interface EditorStore {
  open: OpenFile[];
  active: string | null;
  /** Compiler messages by normalized path. */
  compile: Record<string, CompileDiag[]>;
  compileAt: number | null;
  /** The job the compiler messages came from ('Check' or 'Build'), for the wavy-line tooltips. */
  compileFrom: string | null;
  /**
   * Bumps when an auto save was skipped (a discard question or another save-all was running) and files are still
   * unsaved, so the workbench arms auto save again instead of waiting for the next keystroke.
   */
  autoSaveRetry: number;
  /** Ask the editor to move the cursor (bumps seq so the same place can be asked twice); cleared once applied. */
  reveal: { path: string; line: number; column?: number; seq: number } | null;
  mdMode: Record<string, MdMode>;
  /** Bumps when the file tree must reload (new, rename, delete, clone...). */
  treeVersion: number;
  /** Bumps when an open file was re-read from disk, so viewers reload. */
  diskVersion: number;
  /** Bumps on every text change in any open file (not on cursor moves): auto save and the live checks follow it. */
  edits: number;
  /** Bumps when a file is saved, so the project index is rebuilt. */
  savedVersion: number;
  /**
   * Bumps when the editor should take the keyboard focus for focusPath (a file opened, or its tab clicked; not arrow
   * keys in the tab list, so keyboard users can move through the tabs).
   */
  focus: number;
  focusPath: string | null;
}

export const useEditor = create<EditorStore>(() => ({
  open: [],
  active: null,
  compile: {},
  compileAt: null,
  compileFrom: null,
  autoSaveRetry: 0,
  reveal: null,
  mdMode: {},
  treeVersion: 0,
  diskVersion: 0,
  edits: 0,
  savedVersion: 0,
  focus: 0,
  focusPath: null,
}));

/**
 * One open text file.  The entry is a mutable holder: a rename updates `path` in place, so the editor extensions
 * built for it (which keep the holder, never a path string) follow the file.  `saved` is the disk text with \n line
 * ends (CodeMirror joins lines with \n), and `eol` the file's own line end, written back on save.
 */
export interface DocEntry {
  path: string;
  state: EditorState | null;
  saved: string;
  /** Unsaved text brought back from an earlier run, until `state` is made from it. */
  draft?: string;
  /** The same text for as long as the file is not saved: auto save leaves it alone until the person changes it. */
  restored?: string;
  eol: '\n' | '\r\n';
  /** Scroll position when the file was last shown (EditorView.scrollSnapshot), restored when it is shown again. */
  scroll?: StateEffect<unknown>;
}

/** CodeMirror state of each open text file, and the text last read from or written to disk. */
export const docs = new Map<string, DocEntry>();

export const normPath = (p: string) => p.replace(/\//g, '\\').toLowerCase();
const samePath = (a: string, b: string) => normPath(a) === normPath(b);

/**
 * A docs entry for text read from disk: CRLF (Git for Windows' default checkout) is kept for the save.  The ending
 * most lines use wins, so a mostly-LF file with one pasted CRLF line is not rewritten to CRLF on every line (git
 * would show every line changed).  Lone CRs (old Mac files) count as their own kind and are saved as LF.
 */
export function newDoc(path: string, text: string): DocEntry {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  return { path, state: null, saved: text.replace(/\r\n?/g, '\n'), eol: crlf > lf ? '\r\n' : '\n' };
}

export function kindOf(path: string): FileKind | null {
  if (isImagePath(path) && !/\.svg$/i.test(path)) return 'image';
  if (/\.svg$/i.test(path)) return 'image';
  if (isMarkdownPath(path)) return 'markdown';
  if (isTextPath(path)) return 'text';
  return null;
}

let seq = 0;
/** Opens in progress, so two quick opens of one file (a double-click) never make two tabs. */
const opening = new Map<string, Promise<void>>();

/** Asks the editor to take the keyboard focus once it shows `path` (a tab clicked, a file opened). */
export function focusEditor(path: string) {
  useEditor.setState((s) => ({ focus: s.focus + 1, focusPath: path }));
}

/** Opens a file in a tab (or shows its tab), optionally at a line. Files the editor cannot show open in their own app. */
export async function openFile(path: string, at?: { line: number; column?: number }): Promise<void> {
  const pending = opening.get(normPath(path));
  if (pending) {
    await pending;
    if (useEditor.getState().open.some((f) => samePath(f.path, path))) await openFile(path, at);
    return;
  }
  const s = useEditor.getState();
  const existing = s.open.find((f) => samePath(f.path, path));
  if (existing) {
    useEditor.setState({ active: existing.path, reveal: at ? { path: existing.path, ...at, seq: ++seq } : s.reveal, focus: s.focus + 1, focusPath: existing.path });
    return;
  }
  const run = openNew(path, at);
  opening.set(normPath(path), run);
  try {
    await run;
  } finally {
    opening.delete(normPath(path));
  }
}

/**
 * A file the editor cannot show.  Only document, picture, and plain-text types open in their own app (the same
 * allowlist as Help's links): shell.openPath RUNS anything else with its Windows handler (.chm, .msix, .iso...), and a
 * file in a cloned repo is untrusted.  Everything else is shown in its folder.
 */
async function openOutside(path: string, why: string): Promise<void> {
  if (!canOpenWithSystem(path)) {
    notify(`${why} Kinetic cannot show this file. Its folder is open instead.`, 'info');
    await native.shell.showItemInFolder(path).catch(() => {});
    return;
  }
  notify(`${why} It opens in its own app.`, 'info');
  const err = await native.shell.openPath(path).catch((e: unknown) => ipcErrorText(e));
  if (err) notify(err, 'err', { title: `Could not open ${baseName(path)}` });
}

async function openNew(path: string, at?: { line: number; column?: number }): Promise<void> {
  const kind = kindOf(path);
  if (!kind) {
    const st = await native.fs.stat(path).catch(() => null);
    if (st && st.size > 2 * 1024 * 1024) {
      await openOutside(path, 'This file is too large or not text.');
      return;
    }
  }
  try {
    const st = await native.fs.stat(path);
    if (!st) {
      // Deleted or renamed since it was listed (Quick Open, Search), or a link Kinetic does not follow.
      notify(`${baseName(path)} is no longer on disk, or cannot be read.`, 'warn');
      return;
    }
    if (st.dir) return;
    if ((kind === 'text' || kind === 'markdown' || kind == null) && st.size > 4 * 1024 * 1024) {
      await openOutside(path, 'Files over 4 MB do not open in the editor.');
      return;
    }
    let doc: DocEntry | null = null;
    if (kind !== 'image') {
      const text = await native.fs.readText(path);
      if (kind == null && text.includes('\0')) {
        await openOutside(path, 'This is not a text file.');
        return;
      }
      doc = newDoc(path, text);
    }
    const file: OpenFile = { path, kind: kind ?? 'text', dirty: false, mtime: st.modified };
    useEditor.setState((p) => {
      // Checked again here: the tab may have opened while this read the file.
      const already = p.open.find((f) => samePath(f.path, path));
      if (already) return { active: already.path, focus: p.focus + 1, focusPath: already.path };
      if (doc) docs.set(normPath(path), doc);
      return { open: [...p.open, file], active: path, reveal: at ? { path, ...at, seq: ++seq } : p.reveal, focus: p.focus + 1, focusPath: path };
    });
  } catch (e) {
    notify(ipcErrorText(e), 'err', { title: 'Could not open the file' });
  }
}

/** An SVG switches between the picture and its XML text. */
export async function toggleSvgText(path: string): Promise<void> {
  const f = useEditor.getState().open.find((x) => samePath(x.path, path));
  if (!f) return;
  if (!f.asText) {
    // Always read the file again: the picture may have reloaded after a change on disk since the text was last shown.
    try {
      const [text, st] = await Promise.all([native.fs.readText(path), native.fs.stat(path)]);
      docs.set(normPath(path), newDoc(path, text));
      patchFile(path, { asText: true, mtime: st?.modified ?? f.mtime });
    } catch (e) {
      notify(ipcErrorText(e), 'err', { title: 'Could not open the file' });
    }
    return;
  }
  if (f.dirty) {
    notify('Save or undo the changes first.', 'warn');
    return;
  }
  // Back to the picture: drop the text, so it is never shown stale (or saved over a newer file) later.
  docs.delete(normPath(path));
  patchFile(path, { asText: false });
}

export function patchFile(path: string, patch: Partial<OpenFile>) {
  useEditor.setState((s) => ({ open: s.open.map((f) => (samePath(f.path, path) ? { ...f, ...patch } : f)) }));
}

/** The editor's text of an open file (\n line ends), or null when it has no text open. */
export function currentText(path: string): string | null {
  const d = docs.get(normPath(path));
  if (!d) return null;
  return textOf(d);
}

export const textOf = (d: DocEntry): string => (d.state ? d.state.doc.toString() : d.draft ?? d.saved);

/**
 * Writes the file; false when it failed (the toast says why) or was not saved.  `auto` (auto save) skips a file whose
 * newer disk version the student already chose to keep, and a file it could not write, instead of asking or failing
 * again on every pause in typing.
 */
/** Saves in progress by normalized path: two saves of one file never overlap (see saveFile). */
const saving = new Map<string, Promise<boolean>>();

/** The declinedMtime auto save leaves on a file that is no longer on disk, until the student saves it by hand. */
const DELETED_ON_DISK = -2;

export function saveFile(path: string, auto = false): Promise<boolean> {
  // One save at a time per file.  Two at once (auto save and Ctrl+S, or Check) would see the first one's write as a
  // newer disk time before its mtime is recorded, and ask "changed outside Kinetic" about Kinetic's own save.
  const k = normPath(path);
  const prev = saving.get(k) ?? Promise.resolve(true);
  const run = prev.catch(() => true).then(() => doSave(path, auto));
  saving.set(k, run);
  void run.finally(() => {
    if (saving.get(k) === run) saving.delete(k);
  });
  return run;
}

async function doSave(path: string, auto: boolean): Promise<boolean> {
  const d = docs.get(normPath(path));
  if (!d) return true;
  const f0 = useEditor.getState().open.find((x) => samePath(x.path, path));
  // A file with no changes is never written (by hand either): a habitual Ctrl+S would otherwise rewrite its minority
  // line ends (newDoc keeps the majority one) and show lines changed in git, or offer to save stale text over a newer
  // disk version.  This also covers a queued save after one that already wrote this text.
  if (f0 && !f0.dirty) return true;
  const text = textOf(d);
  if (auto && d.restored === text) return false;
  const declined = () => useEditor.getState().open.find((x) => samePath(x.path, path))?.declinedMtime;
  let st: { modified: number } | null = null;
  try {
    const f = useEditor.getState().open.find((x) => samePath(x.path, path));
    st = await native.fs.stat(path);
    // Deleted on disk (by git switching or checking out an older version, or another tool) since it was read: saving
    // would silently put it back, folders and all.  Auto save leaves it alone; a save by hand asks first.
    if (st === null && f?.mtime != null) {
      if (auto) {
        if (f.declinedMtime !== DELETED_ON_DISK) {
          notify(`${baseName(path)} is no longer on disk, so auto save leaves it alone. Save it by hand to put it back.`, 'warn', { title: 'File deleted' });
          patchFile(path, { declinedMtime: DELETED_ON_DISK });
        }
        return false;
      }
      const ok = await askConfirm({
        title: 'The file was deleted',
        message: `${baseName(path)} is no longer on disk (deleted, or removed by a Git switch or checkout). Save it again?`,
        okLabel: 'Save it again',
        danger: true,
      });
      if (!ok) {
        patchFile(path, { declinedMtime: DELETED_ON_DISK });
        return false;
      }
    }
    if (f?.mtime && st && st.modified > f.mtime + 1) {
      if (auto && f.declinedMtime === st.modified) return false;
      const ok = await askConfirm({
        title: 'The file changed on disk',
        message: `${baseName(path)} was changed outside Kinetic (another editor, Git, or Write to code) since you opened it. Save your version over it?`,
        okLabel: 'Save over it',
        danger: true,
      });
      if (!ok) {
        patchFile(path, { declinedMtime: st.modified });
        return false;
      }
    }
    // The file's own line ends go back on disk, so a CRLF checkout is not rewritten to LF line by line.
    await native.fs.writeText(path, d.eol === '\n' ? text : text.replace(/\n/g, d.eol), true);
    d.saved = text;
    d.restored = undefined;
    const after = await native.fs.stat(path);
    // Clean only when the editor still holds what was written: keys typed during the save are not on disk yet.
    const now = currentText(path);
    patchFile(path, { dirty: now != null && now !== text, mtime: after?.modified ?? Date.now(), declinedMtime: undefined });
    useEditor.setState((s) => ({ savedVersion: s.savedVersion + 1 }));
    return true;
  } catch (e) {
    const failedAt = st?.modified ?? -1;
    if (auto && declined() === failedAt) return false;
    notify(ipcErrorText(e), 'err', { title: `Could not save ${baseName(path)}` });
    if (auto) patchFile(path, { declinedMtime: failedAt });
    return false;
  }
}

/** Save-alls running (auto or by hand). */
let savingAll = 0;
/**
 * Questions open that may throw edits away (close without saving, delete to the Recycle Bin or the Trash): auto save
 * waits, so the edit the student is about to discard is not written behind the dialog.
 */
let autoSavePaused = 0;

/** An auto save was skipped while a question or another save-all ran. */
let autoSaveSkipped = false;
/** Once nothing holds auto save any more: arm it again if it skipped a save and files are still unsaved. */
function retryAutoSave() {
  if (!autoSaveSkipped || savingAll > 0 || autoSavePaused > 0) return;
  autoSaveSkipped = false;
  if (useEditor.getState().open.some((f) => f.dirty)) useEditor.setState((s) => ({ autoSaveRetry: s.autoSaveRetry + 1 }));
}

/** Runs `ask` (a discard question) with auto save held until it is answered. */
export async function withAutoSavePaused<T>(ask: () => Promise<T>): Promise<T> {
  autoSavePaused++;
  try {
    return await ask();
  } finally {
    autoSavePaused--;
    retryAutoSave();
  }
}

/**
 * Saves every changed file.  Auto save (`auto`) never starts while another save-all is still running or a discard
 * question is open; it is armed again (autoSaveRetry) once they end.
 */
export async function saveAll(auto = false): Promise<boolean> {
  if (auto && (savingAll > 0 || autoSavePaused > 0)) {
    autoSaveSkipped = true;
    return true;
  }
  savingAll++;
  try {
    let ok = true;
    for (const f of useEditor.getState().open) if (f.dirty) ok = (await saveFile(f.path, auto)) && ok;
    return ok;
  } finally {
    savingAll--;
    retryAutoSave();
  }
}

export async function closeFile(path: string): Promise<void> {
  const f = useEditor.getState().open.find((x) => samePath(x.path, path));
  if (!f) return;
  if (f.dirty) {
    const ok = await withAutoSavePaused(() =>
      askConfirm({
        title: `Close ${baseName(path)} without saving?`,
        message: shortcutLabel('Your changes to this file will be lost. Press Cancel, then Save (Ctrl+S), to keep them.'),
        okLabel: 'Close without saving',
        danger: true,
      }),
    );
    if (!ok) return;
  }
  docs.delete(normPath(path));
  // From the state as it is now (not as it was before the question), by path, so patches made meanwhile stay.
  useEditor.setState((s) => {
    const i = s.open.findIndex((x) => samePath(x.path, path));
    if (i < 0) return {};
    const open = s.open.filter((_, j) => j !== i);
    const active = s.active && samePath(s.active, path) ? (open[i] ?? open[i - 1] ?? null)?.path ?? null : s.active;
    return { open, active };
  });
}

/** Closes every tab; asks once when some have unsaved changes. */
export async function closeAll(except?: string): Promise<void> {
  const closingNow = (s: EditorStore) => s.open.filter((f) => !except || !samePath(f.path, except));
  const dirty = closingNow(useEditor.getState()).filter((f) => f.dirty);
  if (dirty.length) {
    const ok = await withAutoSavePaused(() =>
      askConfirm({
        title: `Close ${dirty.length} file${dirty.length === 1 ? '' : 's'} without saving?`,
        message: dirty.map((f) => baseName(f.path)).join(', '),
        okLabel: 'Close without saving',
        danger: true,
      }),
    );
    if (!ok) return;
  }
  useEditor.setState((s) => {
    const closing = closingNow(s);
    for (const f of closing) docs.delete(normPath(f.path));
    const open = s.open.filter((f) => !closing.includes(f));
    return { open, active: open[0]?.path ?? null };
  });
}

/** The open files at `path` or inside it (a folder) that have unsaved changes. */
export function dirtyFilesUnder(path: string): OpenFile[] {
  const np = normPath(path);
  return useEditor.getState().open.filter((f) => f.dirty && (normPath(f.path) === np || normPath(f.path).startsWith(np + '\\')));
}

/** After a rename or move on disk: open tabs inside `from` follow it. */
export function renamedOnDisk(from: string, to: string) {
  const nf = normPath(from);
  const move = (p: string) => {
    const np = normPath(p);
    if (np === nf) return to;
    if (np.startsWith(nf + '\\')) return to + p.slice(from.length);
    return p;
  };
  for (const [k, v] of [...docs]) {
    const moved = move(v.path);
    if (moved === v.path) continue;
    // The holder keeps its editor state and takes the new path, so that state's listener, linter, and completion
    // (which read holder.path) follow the file.  A case-only rename (drive.java -> Drive.java) keeps its key.
    v.path = moved;
    const nk = normPath(moved);
    if (nk !== k) {
      docs.delete(k);
      docs.set(nk, v);
    }
  }
  useEditor.setState((s) => ({
    open: s.open.map((f) => ({ ...f, path: move(f.path) })),
    active: s.active ? move(s.active) : null,
    treeVersion: s.treeVersion + 1,
  }));
}

/** After a delete: tabs of deleted files close (their text is gone from disk). */
export function deletedOnDisk(path: string) {
  const np = normPath(path);
  const gone = (p: string) => normPath(p) === np || normPath(p).startsWith(np + '\\');
  for (const k of [...docs.keys()]) if (gone(k)) docs.delete(k);
  useEditor.setState((s) => {
    const open = s.open.filter((f) => !gone(f.path));
    return { open, active: s.active && gone(s.active) ? (open[0]?.path ?? null) : s.active, treeVersion: s.treeVersion + 1 };
  });
}

/**
 * The transaction spec that turns `old` into `fresh` after a change on disk.  Only the changed middle is replaced
 * (the common start and end are kept), so the cursor, selection, and folds outside it stay where they were instead
 * of jumping to line 1.  It is kept out of the undo history: Ctrl+Z must not bring the old text back and let a save
 * write it over the git or Write to code change without the "changed on disk" question.
 */
export function reloadChange(old: string, fresh: string): TransactionSpec {
  const max = Math.min(old.length, fresh.length);
  let a = 0;
  while (a < max && old.charCodeAt(a) === fresh.charCodeAt(a)) a++;
  let b = 0;
  while (b < max - a && old.charCodeAt(old.length - 1 - b) === fresh.charCodeAt(fresh.length - 1 - b)) b++;
  return { changes: { from: a, to: old.length - b, insert: fresh.slice(a, fresh.length - b) }, annotations: Transaction.addToHistory.of(false) };
}

/** The editor views on screen (CodeView adds and removes its own), so a reload from disk can go through the view. */
export const liveViews = new Set<{ readonly state: EditorState; dispatch(spec: TransactionSpec): void }>();

/**
 * Re-reads open files that changed on disk (git pull, Write to code, another editor).  Files without unsaved
 * changes reload; files with unsaved changes keep the editor's text and are saved over only after a question.
 */
export async function reloadChangedFiles(): Promise<void> {
  const s = useEditor.getState();
  let changed = false;
  const goneClean: string[] = [];
  for (const f of s.open) {
    const d0 = docs.get(normPath(f.path));
    const before = d0?.state ?? null;
    const st = await native.fs.stat(f.path).catch(() => null);
    if (!st) {
      // Gone from disk (git switch or checkout, another tool).  A tab with nothing unsaved closes; one with unsaved
      // changes stays, says so once, and auto save leaves it alone (saveFile asks before putting it back).
      if (f.mtime == null) continue;
      const cur = useEditor.getState().open.find((x) => samePath(x.path, f.path));
      if (!cur) continue;
      if (!cur.dirty) goneClean.push(f.path);
      else if (cur.declinedMtime !== DELETED_ON_DISK) {
        notify(`${baseName(f.path)} was deleted on disk. Your unsaved text is still in its tab; save it by hand to put the file back.`, 'warn', {
          title: 'File deleted',
        });
        patchFile(f.path, { declinedMtime: DELETED_ON_DISK });
      }
      continue;
    }
    if (f.mtime != null && st.modified > f.mtime + 1 && !f.dirty) {
      if (f.kind !== 'image' || f.asText) {
        const text = await native.fs.readText(f.path).catch(() => null);
        if (text == null) continue;
        // The student may have typed into the file while this read the disk: keep their text then.
        const cur = useEditor.getState().open.find((x) => samePath(x.path, f.path));
        const d = docs.get(normPath(f.path));
        if (!cur || cur.dirty || d !== d0 || (d && d.state !== before)) continue;
        if (d) {
          const fresh = newDoc(f.path, text);
          d.saved = fresh.saved;
          d.eol = fresh.eol;
          if (d.state) {
            const change = reloadChange(d.state.doc.toString(), fresh.saved);
            // The file on screen reloads through its view: an update the view sends before CodeView would swap a new
            // state in (the focus change from the click back into Kinetic, a keystroke) then starts from the new text,
            // instead of putting the old text back into d.state (later saved over the outside change, unasked).
            const v = [...liveViews].find((x) => x.state === d.state);
            if (v) v.dispatch(change);
            else d.state = d.state.update(change).state;
          }
        }
      }
      patchFile(f.path, { mtime: st.modified });
      changed = true;
    }
  }
  if (goneClean.length) {
    const gone = (p: string) => goneClean.some((g) => samePath(g, p));
    let closed: string[] = [];
    useEditor.setState((p) => {
      // Only tabs still clean now: the student may have typed into one while this checked the disk.
      const closing = p.open.filter((f) => gone(f.path) && !f.dirty);
      closed = closing.map((f) => baseName(f.path));
      for (const f of closing) docs.delete(normPath(f.path));
      const open = p.open.filter((f) => !closing.includes(f));
      const active = p.active && closing.some((f) => samePath(f.path, p.active!)) ? (open[0]?.path ?? null) : p.active;
      return { open, active };
    });
    if (closed.length) notify(`${closed.join(', ')} ${closed.length === 1 ? 'was' : 'were'} deleted on disk, so ${closed.length === 1 ? 'its tab' : 'their tabs'} closed.`, 'info');
  }
  if (changed) useEditor.setState((p) => ({ diskVersion: p.diskVersion + 1 }));
}

/**
 * Before Kinetic quits on its own (Restart now, Restart and update; see unsavedGuard.ts): asks about unsaved files
 * here, in the app (Save all / Don't save / Cancel).  False on Cancel, or when a save failed.
 */
registerUnsavedAsk(async (action) => {
  const dirty = useEditor.getState().open.filter((f) => f.dirty);
  if (!dirty.length) return true;
  const pick = await withAutoSavePaused(() =>
    askChoice({
      title: `Save your changes before ${action}?`,
      message: `Unsaved changes in the Code Editor: ${dirty.map((f) => baseName(f.path)).join(', ')}.`,
      choices: [
        { id: 'save', label: 'Save all' },
        { id: 'discard', label: "Don't save", danger: true },
      ],
    }),
  );
  if (pick == null) return false;
  if (pick === 'save') return saveAll();
  allowUnloadOnce();
  return true;
});

// ------------------------------------------------------------------------------------------------ drafts

/** Unsaved text goes to disk this long after a change, also while someone goes on typing. */
const DRAFT_MS = 1000;
let draftTimer: number | null = null;
/** Drafts of this run are on disk. */
let draftsWritten = false;
/** The last copy of each file, by normalized path: a draft keeps the time when its text changed. */
const copies = new Map<string, { text: string; at?: number }>();

/** Copies the text of every file with unsaved changes to disk, or removes the copies when there is none. */
export async function writeDrafts(): Promise<void> {
  if (draftTimer != null) window.clearTimeout(draftTimer);
  draftTimer = null;
  const own: CodeDraft[] = [];
  for (const f of useEditor.getState().open) {
    const d = f.dirty ? docs.get(normPath(f.path)) : undefined;
    if (!d) continue;
    const text = textOf(d);
    let copy = copies.get(normPath(f.path));
    if (copy?.text !== text) copies.set(normPath(f.path), (copy = { text, at: Date.now() }));
    own.push({ path: f.path, text, crlf: d.eol === '\r\n', mtime: f.mtime, ...(copy.at == null ? {} : { at: copy.at }) });
  }
  if (!own.length && !draftsWritten) return;
  draftsWritten = own.length > 0;
  await saveDrafts(own);
}

if (isElectron) {
  useEditor.subscribe((s, prev) => {
    if (s.edits === prev.edits && s.open === prev.open) return;
    if (draftTimer == null && (draftsWritten || s.open.some((f) => f.dirty))) draftTimer = window.setTimeout(() => void writeDrafts(), DRAFT_MS);
  });
  onNative('window.sessionEnding', () => void writeDrafts());
}

/**
 * Opens the files of `drafts` with their unsaved text.  A file that changed on disk since asks before a save, as always.
 * Returns the drafts that could not come back: their file is open with other unsaved changes.
 */
export async function restoreDrafts(drafts: CodeDraft[]): Promise<CodeDraft[]> {
  const left: CodeDraft[] = [];
  for (const d of drafts) {
    const st = await native.fs.stat(d.path).catch(() => null);
    const disk = st ? await native.fs.readText(d.path).catch(() => null) : null;
    if (st && disk == null) {
      left.push(d);
      continue;
    }
    const doc = newDoc(d.path, disk ?? '');
    if (disk == null) doc.eol = d.crlf ? '\r\n' : '\n';
    else if (doc.saved === d.text) continue; // saved after all
    if (useEditor.getState().open.some((f) => f.dirty && samePath(f.path, d.path))) {
      left.push(d);
      continue;
    }
    doc.draft = d.text;
    doc.restored = d.text;
    copies.set(normPath(d.path), { text: d.text, at: d.at });
    docs.set(normPath(d.path), doc);
    const kind = kindOf(d.path) ?? 'text';
    const file: OpenFile = { path: d.path, kind, dirty: true, mtime: d.mtime, ...(kind === 'image' ? { asText: true } : {}) };
    useEditor.setState((s) => ({
      open: [...s.open.filter((f) => !samePath(f.path, d.path)), file],
      active: d.path,
      diskVersion: s.diskVersion + 1,
      focus: s.focus + 1,
      focusPath: d.path,
    }));
  }
  return left;
}

let askingDrafts = false;
/**
 * The Code Editor opened with the project `root`: asks once what to do with unsaved text of an earlier run.  Cancel asks
 * again next time.  Of two copies of one file the newest comes back, and the older one waits for the next time.
 */
export async function askDrafts(root: string): Promise<void> {
  if (askingDrafts) return;
  askingDrafts = true;
  try {
    const drafts = await keptDrafts();
    if (!drafts.length) return;
    const { newest, older } = splitDrafts(drafts);
    const lines = await draftLines(drafts, root);
    const pick = await askChoice({
      title: 'Bring back unsaved changes?',
      message: [
        'Kinetic closed before these changes were saved. Bring them back to look at them; Kinetic writes nothing to a file until you change or save it.',
        createElement('ul', { key: 'files', style: { margin: '8px 0 0', paddingInlineStart: 20 } }, lines.map((l, i) => createElement('li', { key: i }, l))),
      ],
      choices: [
        { id: 'restore', label: 'Bring back' },
        { id: 'discard', label: 'Discard', danger: true },
      ],
    });
    if (pick == null) return;
    const left = pick === 'restore' ? await restoreDrafts(newest) : [];
    setKeptDrafts(pick === 'restore' ? [...older, ...left] : []);
    draftsWritten = true; // the file on disk still has the answered ones
    await writeDrafts();
    if (left.length) notify(`The kept changes to ${draftNames(left)} could not be brought back now. Save or close the file, then open the Code Editor again.`, 'warn');
  } finally {
    askingDrafts = false;
  }
}

/** `from`: the job the messages came from ('Check' or 'Build'). */
/**
 * Before Code & Deploy builds, deploys, commits, or switches versions (see editorSaveGuard.ts): unsaved editor files
 * are saved or left out on the student's say.  False on Cancel, or when a save failed.
 */
registerSaveBefore(async (action) => {
  const dirty = useEditor.getState().open.filter((f) => f.dirty);
  if (!dirty.length) return true;
  const pick = await withAutoSavePaused(() =>
    askChoice({
      title: `Save your Code Editor changes before ${action}?`,
      message: `Unsaved changes in ${dirty.map((f) => baseName(f.path)).join(', ')}. Kinetic works with the saved files, so changes you do not save are left out.`,
      choices: [
        { id: 'save', label: 'Save all' },
        { id: 'skip', label: "Don't save" },
      ],
    }),
  );
  if (pick == null) return false;
  if (pick === 'save') {
    const ok = await saveAll();
    // Code & Deploy re-reads the project, so a file that only now differs from the last commit shows up in the Commit
    // list (and History knows the folder has changes) whether or not the action then goes ahead.
    useCode.setState((s) => ({ version: s.version + 1 }));
    return ok;
  }
  return true;
});

export function setCompile(diags: CompileDiag[], from: string | null = null) {
  const by: Record<string, CompileDiag[]> = {};
  for (const d of diags) (by[normPath(d.file)] ??= []).push(d);
  useEditor.setState({ compile: by, compileAt: Date.now(), compileFrom: from });
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

/**
 * Compiler messages from every Check or Build, here or on Code & Deploy (where the workbench is unmounted), go to the
 * Problems panel.  A job that ended before this module first loaded is read by the workbench when it mounts.
 */
const COMPILE_JOB = /^(Check|Build)/;
/**
 * `root`: keep only messages about files in that project.  The workbench passes it on its first mount, when the job
 * it reads may have built another project (one chosen before the folder changed on Code & Deploy).
 */
export function readCompileJob(root?: string) {
  const c = useCode.getState();
  if (!((c.status === 'ok' || c.status === 'fail') && COMPILE_JOB.test(c.title))) return;
  let diags = parseJavacOutput(c.lines.map((l) => l.text));
  if (root) {
    const base = normPath(root).replace(/\\+$/, '') + '\\';
    diags = diags.filter((d) => normPath(d.file).startsWith(base));
  }
  setCompile(diags, /^Check/.test(c.title) ? 'Check' : 'Build');
}
useCode.subscribe((s, prev) => {
  if (prev.status === 'running' && (s.status === 'ok' || s.status === 'fail') && COMPILE_JOB.test(s.title)) readCompileJob();
});

// Closing or reloading the window with unsaved editor changes asks first (electron/lib/unloadAsk.ts).
window.addEventListener('beforeunload', (e) => {
  if (!unloadAllowed() && useEditor.getState().open.some((f) => f.dirty)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

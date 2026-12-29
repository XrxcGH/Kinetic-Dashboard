// Auto Builder editor state (zustand): the project, every loaded path and auto, the active file, selection, tool, view,
// preview, dialogs, and undo/redo per file.  Canvas and panels only call the actions below; IO (disk, robot) lives
// in files/.
import { create } from 'zustand';
import { autoFileHash, type AllianceColor, type KAuto, type KPath, type KProject, type RobotAutoList } from '@shared/protocol';
import type { Rotation } from '../field/fieldView';
import { own } from '../lib/own';
import { renamePathRefs } from './commandTree';
import type { DocOriginKind, LoadError, RobotSyncState } from './ioCore';
import { closeGesture, emptyHistory, mapHistory, record, redo as historyRedo, undo as historyUndo, type History } from './history';
import { defaultProject, newAuto, newPath, parseRelPath, type FileKind } from './model';
import { define, isSampledPath } from './modelParse';
import { serializeDoc, serializePath, serializeProject } from './modelSerialize';

export type { FileKind } from './model';

// ------------------------------------------------------------------------------------------------ types

export type FileKey = `path:${string}` | `auto:${string}`;
export type HistoryKey = FileKey | 'project';
export type DocOrigin = DocOriginKind;
/** How the robot's copy compares with this file's saved text. */
export type RobotSync = RobotSyncState;
export type { LoadError };

export interface DocEntry<T = KPath | KAuto> {
  kind: FileKind;
  name: string;
  doc: T;
  /** Text last loaded or saved (null = never saved). */
  savedJson: string | null;
  dirty: boolean;
  history: History<T>;
  origin: DocOrigin;
  robotSync: RobotSync;
}

export interface ProjectEntry {
  savedJson: string | null;
  /** The project as loadAll or reset started it (ioCore.projectUnsaved compares a never-saved project with it). */
  baseJson: string | null;
  dirty: boolean;
  history: History<KProject>;
}

export type Selection =
  | { kind: 'none' }
  | { kind: 'waypoint'; index: number; handle: 'anchor' | 'prev' | 'next' }
  | { kind: 'rotationTarget' | 'eventMarker' | 'constraintZone' | 'pointTowardsZone'; index: number }
  | { kind: 'keepOut'; id: string; vertex: number | null }
  | { kind: 'command'; node: number[] }
  | { kind: 'startingPose' };

export type EditorTool =
  | 'select'
  | 'addWaypoint'
  | 'rotationTarget'
  | 'eventMarker'
  | 'constraintZone'
  | 'pointTowards'
  | 'keepOutRect'
  | 'keepOutCircle'
  | 'keepOutPolygon'
  | 'measure';

export type StorageLocation = { kind: 'none' } | { kind: 'project'; root: string } | { kind: 'robot' };
export type ProjectTab = 'robot' | 'constraints' | 'field' | 'controller' | 'keepOut';
export type DialogState = null | { kind: 'project'; tab: ProjectTab };

export interface ViewState {
  rot: Rotation;
  mirror: boolean;
  /** Alliance shown on the field (paths flipped for the other one); null = the alliance the files are drawn for. */
  alliance: AllianceColor | null;
  showTrajectory: boolean;
  showKeepOuts: boolean;
  showRobot: boolean;
  showGuides: boolean;
  /** Autos: draw every path; paths: draw the other paths of the folder muted. */
  showOtherPaths: boolean;
}

export interface PreviewState {
  playing: boolean;
  /** Seconds into the active file's timeline (path: trajectory time; auto: auto timeline time). */
  timeS: number;
  speed: 0.5 | 1 | 2;
}

export interface EditOpts {
  /** Edits with the same gesture id (while it is the newest step) collapse into one undo step. */
  gesture?: string;
  /** Selection to set together with the edit. */
  select?: Selection;
  /** A whole document from elsewhere (the robot's copy, a draft): taken even over a read-only sampled path. */
  replace?: boolean;
}

/** Documents that change together as one undo step (the path optimizer). */
export interface BatchEdit {
  /** The file it was made for: it takes part in the undo step also when its own document stays the same. */
  target: FileKey;
  paths: Record<string, KPath>;
  autos: Record<string, KAuto>;
  project: KProject | null;
}

export interface LoadEntry {
  kind: FileKind;
  name: string;
  doc: KPath | KAuto;
  savedJson: string | null;
  origin: DocOrigin;
}

export interface LoadExtras {
  /** autoFileHash of the bytes at the location, by HistoryKey ('project' or a FileKey). */
  hashes?: Record<string, string>;
  errors?: LoadError[];
}

export interface AutoBuilderState {
  location: StorageLocation;
  project: KProject;
  projectEntry: ProjectEntry;
  files: Record<FileKey, DocEntry>;
  active: FileKey | null;
  selection: Selection;
  tool: EditorTool;
  view: ViewState;
  preview: PreviewState;
  dialog: DialogState;
  /** Text of a running IO operation ("Saving…"), null when idle. */
  busy: string | null;
  /** Last robot listing (files/robotSync.ts), null when unknown. */
  robotFiles: RobotAutoList | null;
  /**
   * autoFileHash of the bytes stored at the location, by HistoryKey ('project' or a FileKey); missing = never saved
   * there.  Robot sync compares these with the robot's list (the saved text is canonical, the stored bytes may not be).
   */
  savedHashes: Record<string, string>;
  /** Files at the location that could not be parsed. */
  loadErrors: LoadError[];
  /** How the robot's kinetic.project.json compares with the saved one. */
  projectRobotSync: RobotSync;

  // lifecycle
  reset(): void;
  /** Replaces everything with a loaded set of files (files/openLocation.ts). project null = defaults (unsaved). */
  loadAll(location: StorageLocation, project: KProject | null, projectSavedJson: string | null, entries: LoadEntry[], extras?: LoadExtras): void;
  setLocation(location: StorageLocation): void;
  /** Adds a file that came from elsewhere (import, robot); replaces nothing (the name must be unused).  Returns its key. */
  addFile(entry: LoadEntry, opts?: { activate?: boolean; hash?: string }): FileKey | null;
  /** Replaces the whole project (import, robot copy) as one undoable edit. */
  replaceProject(project: KProject): void;

  // files
  setActive(key: FileKey | null): void;
  /** Creates (and activates) a path; returns its key.  name must be unused (see uniqueName). */
  createPath(name: string, folder?: string | null, doc?: KPath): FileKey;
  createAuto(name: string, folder?: string | null, doc?: KAuto): FileKey;
  duplicate(key: FileKey, newName: string): FileKey | null;
  /** Renames in the store (history kept); autos that use a renamed path are updated and become dirty. */
  renameFile(key: FileKey, newName: string): FileKey | null;
  /** Removes from the store only (files/fileActions.ts deletes on disk or on the robot). */
  removeFile(key: FileKey): void;

  // edits (recipes are pure: return the same object for "no change")
  editPath(name: string, recipe: (p: KPath) => KPath, opts?: EditOpts): void;
  editAuto(name: string, recipe: (a: KAuto) => KAuto, opts?: EditOpts): void;
  editProject(recipe: (p: KProject) => KProject, opts?: EditOpts): void;
  /** Replaces several documents as one undo step: Undo or Redo in any of them takes all of them. */
  applyBatch(edit: BatchEdit): void;
  /** Ends the open gesture of a document (e.g. on pointer-up or input blur). */
  endGesture(key: HistoryKey): void;
  undo(key: HistoryKey): void;
  redo(key: HistoryKey): void;
  /** After files/ saved or loaded the text of a document; hash = autoFileHash of the stored bytes (default: of savedJson). */
  markSaved(key: HistoryKey, savedJson: string, hash?: string): void;
  /** Forgets that a document is stored at the location (deleted there): it becomes unsaved. */
  markUnsaved(key: HistoryKey): void;
  setRobotSync(key: HistoryKey, sync: RobotSync): void;
  /** Sets many robot sync states at once (keys missing from the map are left as they are). */
  setRobotSyncMany(map: Partial<Record<HistoryKey, RobotSync>>): void;
  setRobotFiles(list: RobotAutoList | null): void;

  // ui
  select(sel: Selection): void;
  setTool(tool: EditorTool): void;
  setView(patch: Partial<ViewState>): void;
  setPreview(patch: Partial<PreviewState>): void;
  setDialog(d: DialogState): void;
  setBusy(text: string | null): void;
}

// ------------------------------------------------------------------------------------------------ helpers

export function fileKey(kind: FileKind, name: string): FileKey {
  return `${kind}:${name}` as FileKey;
}

export function parseFileKey(key: FileKey): { kind: FileKind; name: string } {
  const i = key.indexOf(':');
  return { kind: key.slice(0, i) as FileKind, name: key.slice(i + 1) };
}

const NONE: Selection = { kind: 'none' };

/** One document of a batch, compared by identity.  `same` = the target of the batch, whose own content did not change. */
interface BatchItem {
  key: HistoryKey;
  before: object;
  after: object;
  same: boolean;
}

/** What an Undo or Redo of a batch did, to tell the person (optimize/ui/state.ts). */
export interface BatchStep {
  key: HistoryKey;
  which: 'undo' | 'redo';
  /** The files that changed. */
  moved: HistoryKey[];
  /** The files edited since, which hold the batch back. */
  edited: HistoryKey[];
  /** Every other file that keeps its state, the edited ones included. */
  kept: HistoryKey[];
  /** Whether the same step works again after an Undo (or a Redo) in the edited files. */
  later: boolean;
}
let batchListener: ((e: BatchStep) => void) | null = null;
/** Hears about every step of a batch. */
export function onBatchStep(fn: ((e: BatchStep) => void) | null): void {
  batchListener = fn;
}

/** `doc` with the linked waypoints that differ between `from` and `to` as they are in `to`. */
function withLinks(doc: KProject, from: KProject, to: KProject): KProject {
  const [a, b] = [from.linkedWaypoints, to.linkedWaypoints];
  const linkedWaypoints = { ...doc.linkedWaypoints };
  for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const at = own(b, n);
    if (JSON.stringify(own(a, n)) === JSON.stringify(at)) continue;
    if (at) define(linkedWaypoints, n, at);
    else delete linkedWaypoints[n];
  }
  return { ...doc, linkedWaypoints };
}

/**
 * The project's part of a batch, when the project was edited since (its settings, or another linked waypoint): only the
 * linked waypoints of the batch go back or forth, in the project and in its steps since, so the later edits stay and no
 * later Undo brings a waypoint back without its routes.
 */
function stepLinks(h: History<KProject>, cur: KProject, { before, after }: { before: KProject; after: KProject }, which: 'undo' | 'redo'): [KProject, History<KProject>] {
  const turn = (d: KProject) => (which === 'undo' ? withLinks(d, after, before) : withLinks(d, before, after));
  const future = h.future.map(turn);
  if (which === 'undo') {
    const i = h.past.lastIndexOf(after);
    return [turn(cur), { past: i < 0 ? h.past.map(turn) : [...h.past.slice(0, i), ...h.past.slice(i + 1).map(turn)], future, gesture: null }];
  }
  if (cur === before) return [after, { past: [...h.past, before], future, gesture: null }];
  const i = h.past.lastIndexOf(before);
  return [turn(cur), { past: i < 0 ? h.past.map(turn) : [...h.past.slice(0, i + 1), after, ...h.past.slice(i + 1).map(turn)], future, gesture: null }];
}
/** A document differs from its saved text (or was never saved). */
const isDirty = (serialized: string, savedJson: string | null) => savedJson === null || serialized !== savedJson;

function makeEntry(e: LoadEntry): DocEntry {
  const savedJson = e.savedJson;
  return {
    kind: e.kind,
    name: e.name,
    doc: e.doc,
    savedJson,
    dirty: isDirty(serializeDoc(e.kind, e.doc), savedJson),
    history: emptyHistory(),
    origin: e.origin,
    robotSync: 'unknown',
  };
}

function initialState() {
  const project = defaultProject();
  return {
    location: { kind: 'none' } as StorageLocation,
    project,
    projectEntry: { savedJson: null, baseJson: serializeProject(project), dirty: true, history: emptyHistory<KProject>() } as ProjectEntry,
    files: {} as Record<FileKey, DocEntry>,
    active: null as FileKey | null,
    selection: NONE,
    tool: 'select' as EditorTool,
    view: {
      rot: 0,
      mirror: false,
      alliance: null,
      showTrajectory: true,
      showKeepOuts: true,
      showRobot: true,
      showGuides: true,
      showOtherPaths: true,
    } as ViewState,
    preview: { playing: false, timeS: 0, speed: 1 } as PreviewState,
    dialog: null as DialogState,
    busy: null as string | null,
    robotFiles: null as RobotAutoList | null,
    savedHashes: {} as Record<string, string>,
    loadErrors: [] as LoadError[],
    projectRobotSync: 'unknown' as RobotSync,
  };
}

function withoutKey<V>(rec: Record<string, V>, key: string): Record<string, V> {
  if (!(key in rec)) return rec;
  const out = { ...rec };
  delete out[key];
  return out;
}

// ------------------------------------------------------------------------------------------------ store

export const useAutoBuilder = create<AutoBuilderState>((set, get) => {
  function editDoc<T extends KPath | KAuto>(kind: FileKind, name: string, recipe: (d: T) => T, opts?: EditOpts) {
    const key = fileKey(kind, name);
    const e = get().files[key] as DocEntry<T> | undefined;
    if (!e) return;
    const next = recipe(e.doc);
    if (next === e.doc || (kind === 'path' && !opts?.replace && refusedSampledEdit(e.doc as KPath, next as KPath))) {
      if (opts?.select) set({ selection: opts.select });
      return;
    }
    const entry: DocEntry<T> = {
      ...e,
      doc: next,
      history: record(e.history, e.doc, opts?.gesture),
      dirty: isDirty(serializeDoc(kind, next), e.savedJson),
    };
    set((s) => ({ files: { ...s.files, [key]: entry as DocEntry }, ...(opts?.select ? { selection: opts.select } : {}) }));
  }

  /** The batches of this session's documents, oldest first. */
  let batches: BatchItem[][] = [];
  const docOf = (s: AutoBuilderState, key: HistoryKey): object | undefined => (key === 'project' ? s.project : s.files[key]?.doc);

  /**
   * Undo or Redo.  A step of a batch takes all of its files or none: a part would leave routes that do not meet.  Only a
   * file whose part is out of reach (its old steps are gone) lets the others go alone, so that they are not stuck.
   */
  function applyHistory(key: HistoryKey, which: 'undo' | 'redo') {
    const s = get();
    const histOf = (i: BatchItem) => (i.key === 'project' ? s.projectEntry.history : s.files[i.key]?.history);
    /** The next Undo (or Redo) of this document takes back (or repeats) its part of the batch. */
    const isNext = (i: BatchItem) => {
      const h = histOf(i);
      if (!h) return false;
      return which === 'undo'
        ? docOf(s, i.key) === i.after && h.past[h.past.length - 1] === i.before
        : docOf(s, i.key) === i.before && h.future[0] === i.after;
    };
    const batch = batches.find((b) => b.some((i) => i.key === key && isNext(i)));
    if (!batch) {
      stepKeys([key], which);
      return;
    }
    const mine = batch.find((i) => i.key === key)!;
    // Already on the other side, or deleted since: nothing to keep or to name.
    const goal = (i: BatchItem) => (which === 'undo' ? i.before : i.after);
    const kept = batch.filter((i) => !i.same && i !== mine && i.key !== 'project' && docOf(s, i.key) && docOf(s, i.key) !== goal(i));
    const edited = kept.filter((i) => !isNext(i));
    const project = batch.find((i) => i.key === 'project');
    let moved = batch.filter(isNext);
    let later = true;
    if (edited.length) {
      const inReach = (i: BatchItem) => (((which === 'undo' ? histOf(i)?.past : histOf(i)?.future) ?? []) as object[]).includes(goal(i));
      later = edited.every(inReach);
      moved = mine.same || (which === 'undo' && !later) ? [mine] : [];
    }
    stepKeys(moved.map((i) => i.key), which);
    if (!edited.length && project && !moved.includes(project) && s.project !== goal(project)) {
      const { before, after } = project as unknown as { before: KProject; after: KProject };
      const [doc, history] = stepLinks(s.projectEntry.history, s.project, { before, after }, which);
      set({ project: doc, projectEntry: { ...s.projectEntry, history, dirty: isDirty(serializeProject(doc), s.projectEntry.savedJson) } });
      moved.push(project);
    }
    batchListener?.({ key, which, moved: moved.filter((i) => !i.same).map((i) => i.key), edited: edited.map((i) => i.key), kept: edited.length ? kept.map((i) => i.key) : [], later });
  }
  /** One history step of each document, as one change of the store. */
  function stepKeys(keys: HistoryKey[], which: 'undo' | 'redo') {
    const s = get();
    const step = which === 'undo' ? historyUndo : historyRedo;
    const patch: Partial<AutoBuilderState> = {};
    for (const key of keys) {
      if (key === 'project') {
        const r = step(s.projectEntry.history, s.project);
        if (!r) continue;
        const [doc, history] = r;
        const pe = s.projectEntry;
        patch.project = doc;
        patch.projectEntry = { ...pe, history, dirty: isDirty(serializeProject(doc), pe.savedJson) };
        continue;
      }
      const e = s.files[key];
      if (!e) continue;
      const r = step(e.history as History<KPath | KAuto>, e.doc);
      if (!r) continue;
      const [doc, history] = r;
      const entry: DocEntry = { ...e, doc, history, dirty: isDirty(serializeDoc(e.kind, doc), e.savedJson) };
      patch.files = { ...(patch.files ?? s.files), [key]: entry };
      patch.selection = NONE;
    }
    set(patch);
  }

  function addEntry(kind: FileKind, name: string, doc: KPath | KAuto): FileKey {
    const key = fileKey(kind, name);
    const entry = makeEntry({ kind, name, doc, savedJson: null, origin: 'new' });
    set((s) => ({ files: { ...s.files, [key]: entry }, active: key, selection: NONE, preview: { ...s.preview, playing: false, timeS: 0 } }));
    return key;
  }

  return {
    ...initialState(),

    reset() {
      set(initialState());
    },

    loadAll(location, project, projectSavedJson, entries, extras) {
      const files: Record<FileKey, DocEntry> = {};
      for (const e of entries) files[fileKey(e.kind, e.name)] = makeEntry(e);
      const p = project ?? defaultProject();
      const prev = get().active;
      set({
        location,
        project: p,
        projectEntry: {
          savedJson: projectSavedJson,
          baseJson: serializeProject(p),
          dirty: isDirty(serializeProject(p), projectSavedJson),
          history: emptyHistory<KProject>(),
        },
        files,
        active: prev && files[prev] ? prev : null,
        selection: NONE,
        preview: { ...get().preview, playing: false, timeS: 0 },
        savedHashes: { ...(extras?.hashes ?? {}) },
        loadErrors: extras?.errors ?? [],
        projectRobotSync: 'unknown',
        robotFiles: null,
      });
    },

    setLocation(location) {
      set({ location });
    },

    addFile(e, opts) {
      const key = fileKey(e.kind, e.name);
      if (get().files[key]) return null;
      const entry = makeEntry({ ...e, doc: { ...e.doc, name: e.name } as KPath | KAuto });
      set((s) => ({
        files: { ...s.files, [key]: entry },
        ...(opts?.hash ? { savedHashes: { ...s.savedHashes, [key]: opts.hash } } : {}),
        ...(opts?.activate ? { active: key, selection: NONE, preview: { ...s.preview, playing: false, timeS: 0 } } : {}),
      }));
      return key;
    },

    replaceProject(project) {
      get().editProject(() => project);
    },

    setActive(key) {
      if (key === get().active) return;
      set((s) => ({ active: key, selection: NONE, preview: { ...s.preview, playing: false, timeS: 0 } }));
    },

    createPath(name, folder, doc) {
      const p: KPath = { ...(doc ?? newPath(name, get().project)), name };
      if (folder) p.folder = folder;
      return addEntry('path', name, p);
    },

    createAuto(name, folder, doc) {
      const a: KAuto = { ...(doc ?? newAuto(name)), name };
      if (folder) a.folder = folder;
      return addEntry('auto', name, a);
    },

    duplicate(key, newName) {
      const e = get().files[key];
      if (!e || nameTakenBy(get(), e.kind, newName)) return null;
      const copy = JSON.parse(JSON.stringify(e.doc)) as KPath | KAuto;
      copy.name = newName;
      return addEntry(e.kind, newName, copy);
    },

    renameFile(key, newName) {
      const s = get();
      const e = s.files[key];
      if (!e) return null;
      const to = fileKey(e.kind, newName);
      if (to === key) return key;
      if (nameTakenBy(s, e.kind, newName, e.name)) return null;
      // The new name goes into every step of the history too, and into the batches: a rename is no undo step, so an Undo
      // that brought the old name back would leave autos with a missing path, and a batch without one of its files.
      const seen = new Map<object, KPath | KAuto>();
      const renamed = (kind: FileKind, mine: boolean) => (d: KPath | KAuto) => {
        const known = seen.get(d);
        if (known) return known;
        let out = d;
        if (mine) out = { ...d, name: newName } as KPath | KAuto;
        else if (e.kind === 'path' && kind === 'auto') {
          const a = d as KAuto;
          const command = renamePathRefs(a.command, e.name, newName);
          if (command !== a.command) out = { ...a, command };
        }
        seen.set(d, out);
        return out;
      };
      const files: Record<FileKey, DocEntry> = {};
      for (const [k, v] of Object.entries(s.files) as [FileKey, DocEntry][]) {
        const change = renamed(v.kind, k === key);
        const doc = change(v.doc);
        if (k === key) files[to] = { ...v, name: newName, doc, history: mapHistory(v.history as History<KPath | KAuto>, change), dirty: true, robotSync: 'unknown' };
        else if (e.kind === 'path' && v.kind === 'auto') files[k] = { ...v, doc, history: mapHistory(v.history as History<KPath | KAuto>, change), dirty: doc === v.doc ? v.dirty : isDirty(serializeDoc(v.kind, doc), v.savedJson) };
        else files[k] = v;
      }
      batches = batches.map((b) =>
        b.flatMap((i) => {
          if (i.key === 'project') return i;
          if (i.key === to) return []; // of a deleted file that had this name
          const change = renamed(parseFileKey(i.key).kind, i.key === key) as (d: object) => object;
          return { ...i, key: i.key === key ? to : i.key, before: change(i.before), after: change(i.after) };
        }),
      );
      // The renamed file is not stored under its new name yet (files/fileActions.ts writes it and calls markSaved).
      set({ files, active: s.active === key ? to : s.active, savedHashes: withoutKey(s.savedHashes, key) });
      return to;
    },

    removeFile(key) {
      const s = get();
      if (!s.files[key]) return;
      const files = { ...s.files };
      delete files[key];
      set({ files, savedHashes: withoutKey(s.savedHashes, key), ...(s.active === key ? { active: null, selection: NONE } : {}) });
    },

    editPath(name, recipe, opts) {
      editDoc<KPath>('path', name, recipe, opts);
    },

    editAuto(name, recipe, opts) {
      editDoc<KAuto>('auto', name, recipe, opts);
    },

    editProject(recipe, opts) {
      const s = get();
      const next = recipe(s.project);
      if (next === s.project) {
        if (opts?.select) set({ selection: opts.select });
        return;
      }
      const pe = s.projectEntry;
      set({
        project: next,
        projectEntry: {
          ...pe,
          history: record(pe.history, s.project, opts?.gesture),
          dirty: isDirty(serializeProject(next), pe.savedJson),
        },
        ...(opts?.select ? { selection: opts.select } : {}),
      });
    },

    applyBatch({ target, paths, autos, project }) {
      const s = get();
      const items: BatchItem[] = [];
      const files = { ...s.files };
      const put = (key: FileKey, doc: KPath | KAuto, same = false) => {
        const e = files[key];
        if (!e || (!same && doc === e.doc)) return;
        items.push({ key, before: e.doc, after: doc, same });
        files[key] = { ...e, doc, history: record(e.history as History<KPath | KAuto>, e.doc), dirty: isDirty(serializeDoc(e.kind, doc), e.savedJson) };
      };
      for (const [name, doc] of Object.entries(paths)) put(fileKey('path', name), doc);
      for (const [name, doc] of Object.entries(autos)) put(fileKey('auto', name), doc);
      const next = project && project !== s.project ? project : null;
      if (next) items.push({ key: 'project', before: s.project, after: next, same: false });
      if (!items.length) return;
      // An auto whose paths changed gets a step too, so Undo works right where the person clicked.
      if (files[target] && !items.some((i) => i.key === target)) put(target, { ...files[target].doc }, true);
      // Keep only the batches that some history still holds.
      const held = (i: BatchItem) => {
        const h = i.key === 'project' ? s.projectEntry.history : s.files[i.key]?.history;
        return !!h && ((h.past as object[]).includes(i.before) || (h.future as object[]).includes(i.after));
      };
      batches = [...batches.filter((b) => b.some(held)), items];
      set({
        files,
        selection: NONE,
        ...(next
          ? {
              project: next,
              projectEntry: { ...s.projectEntry, history: record(s.projectEntry.history, s.project), dirty: isDirty(serializeProject(next), s.projectEntry.savedJson) },
            }
          : {}),
      });
    },

    endGesture(key) {
      const s = get();
      if (key === 'project') {
        set({ projectEntry: { ...s.projectEntry, history: closeGesture(s.projectEntry.history) } });
        return;
      }
      const e = s.files[key];
      if (e && e.history.gesture !== null) set({ files: { ...s.files, [key]: { ...e, history: closeGesture(e.history) } } });
    },

    undo(key) {
      applyHistory(key, 'undo');
    },

    redo(key) {
      applyHistory(key, 'redo');
    },

    markSaved(key, savedJson, hash) {
      const s = get();
      const savedHashes = { ...s.savedHashes, [key]: hash ?? autoFileHash(savedJson) };
      if (key === 'project') {
        set({ projectEntry: { ...s.projectEntry, savedJson, dirty: isDirty(serializeProject(s.project), savedJson) }, savedHashes });
        return;
      }
      const e = s.files[key];
      if (!e) return;
      set({ files: { ...s.files, [key]: { ...e, savedJson, dirty: isDirty(serializeDoc(e.kind, e.doc), savedJson) } }, savedHashes });
    },

    markUnsaved(key) {
      const s = get();
      const savedHashes = withoutKey(s.savedHashes, key);
      if (key === 'project') {
        set({ projectEntry: { ...s.projectEntry, savedJson: null, dirty: true }, savedHashes });
        return;
      }
      const e = s.files[key];
      if (!e) return;
      set({ files: { ...s.files, [key]: { ...e, savedJson: null, dirty: true } }, savedHashes });
    },

    setRobotSync(key, sync) {
      const s = get();
      if (key === 'project') {
        if (s.projectRobotSync !== sync) set({ projectRobotSync: sync });
        return;
      }
      const e = s.files[key];
      if (!e || e.robotSync === sync) return;
      set({ files: { ...s.files, [key]: { ...e, robotSync: sync } } });
    },

    setRobotSyncMany(map) {
      const s = get();
      let files: Record<FileKey, DocEntry> | null = null;
      let projectRobotSync = s.projectRobotSync;
      for (const [k, sync] of Object.entries(map) as [HistoryKey, RobotSync | undefined][]) {
        if (!sync) continue;
        if (k === 'project') {
          projectRobotSync = sync;
          continue;
        }
        const cur: Record<FileKey, DocEntry> = files ?? s.files;
        const e: DocEntry | undefined = cur[k];
        if (!e || e.robotSync === sync) continue;
        files = { ...(files ?? s.files), [k]: { ...e, robotSync: sync } };
      }
      if (files || projectRobotSync !== s.projectRobotSync) set({ ...(files ? { files } : {}), projectRobotSync });
    },

    setRobotFiles(list) {
      set({ robotFiles: list });
    },

    select(sel) {
      set({ selection: sel });
    },

    setTool(tool) {
      set({ tool });
    },

    setView(patch) {
      set((s) => ({ view: { ...s.view, ...patch } }));
    },

    setPreview(patch) {
      set((s) => ({ preview: { ...s.preview, ...patch } }));
    },

    setDialog(d) {
      set({ dialog: d });
    },

    setBusy(text) {
      set({ busy: text });
    },
  };
});

// ------------------------------------------------------------------------------------------------ selectors

export function activeEntry(s: AutoBuilderState): DocEntry | null {
  return s.active ? s.files[s.active] ?? null : null;
}

/** Every loaded path by name (new object each call; memoize in components). */
export function allPaths(s: AutoBuilderState): Record<string, KPath> {
  const out: Record<string, KPath> = {};
  for (const e of Object.values(s.files)) if (e.kind === 'path') out[e.name] = e.doc as KPath;
  return out;
}

export function canUndo(s: AutoBuilderState, key: HistoryKey | null): boolean {
  if (!key) return false;
  return key === 'project' ? s.projectEntry.history.past.length > 0 : (s.files[key]?.history.past.length ?? 0) > 0;
}

export function canRedo(s: AutoBuilderState, key: HistoryKey | null): boolean {
  if (!key) return false;
  return key === 'project' ? s.projectEntry.history.future.length > 0 : (s.files[key]?.history.future.length ?? 0) > 0;
}

/**
 * What Undo / Redo act on: the project (no-go areas) while a no-go area is selected and it has history, else
 * `preferred` (the canvas passes the document it last edited), else the open file, else the project (a no-go area
 * drawn while the file has no history).  The toolbar buttons and the canvas's Ctrl+Z / Ctrl+Y share this rule, so the
 * buttons are never disabled while the keys still have something to undo.
 */
export function undoTarget(s: AutoBuilderState, redo: boolean, preferred: HistoryKey | null = null): HistoryKey | null {
  const can = (k: HistoryKey | null): k is HistoryKey => (redo ? canRedo(s, k) : canUndo(s, k));
  if (s.selection.kind === 'keepOut' && can('project')) return 'project';
  if (can(preferred)) return preferred;
  if (can(s.active)) return s.active;
  return can('project') ? 'project' : null;
}

export function anyDirty(s: AutoBuilderState): boolean {
  return s.projectEntry.dirty || Object.values(s.files).some((e) => e.dirty);
}

/**
 * The loaded or unreadable file of that kind that already has this name, capitals ignored (most disks keep only one of
 * two such names), or null.  `except` = the file being renamed.
 */
export function nameTakenBy(s: Pick<AutoBuilderState, 'files' | 'loadErrors'>, kind: FileKind, name: string, except: string | null = null): string | null {
  const unreadable = s.loadErrors.map((e) => parseRelPath(e.path)).flatMap((r) => (r && r !== 'project' ? [r] : []));
  for (const f of [...(Object.keys(s.files) as FileKey[]).map(parseFileKey), ...unreadable])
    if (f.kind === kind && f.name !== except && f.name.toLowerCase() === name.toLowerCase()) return f.name;
  return null;
}

/** "base", else "base 2", "base 3", ... unused for that kind. */
export function uniqueName(s: AutoBuilderState, kind: FileKind, base: string): string {
  if (!nameTakenBy(s, kind, base)) return base;
  for (let n = 2; ; n++) {
    // Names are at most 64 characters (model.ts isValidName), so a long base is cut to fit its number.
    const name = `${base.slice(0, 64 - 1 - String(n).length).replace(/[ .]+$/, '')} ${n}`;
    if (!nameTakenBy(s, kind, name)) return name;
  }
}

/**
 * A read-only sampled path (a Choreo trajectory's samples, `source.sampled`) refuses edits; only a
 * move to another folder and "Make editable (re-fit)" (which clears `sampled`) go through.
 */
export function refusedSampledEdit(cur: KPath, next: KPath): boolean {
  if (!isSampledPath(cur) || !isSampledPath(next)) return false;
  return serializePath({ ...next, folder: cur.folder }) !== serializePath(cur);
}

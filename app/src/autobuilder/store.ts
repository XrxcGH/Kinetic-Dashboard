// Auto Builder editor state (zustand): the project, every loaded path and auto, the active file, selection, tool, view,
// preview, dialogs, and undo/redo per file.  Contract: AUTO-DESIGN.md section 6.2.  Owners: architect (this API),
// shell agent (maintenance).  Canvas and panels only call the actions below; IO (disk, robot) lives in io.ts.
import { create } from 'zustand';
import { autoFileHash, type AllianceColor, type KAuto, type KCommandNode, type KPath, type KProject, type RobotAutoList } from '@shared/protocol';
import type { Rotation } from '../special/fieldView';
import { closeGesture, emptyHistory, record, redo as historyRedo, undo as historyUndo, type History } from './history';
import { defaultProject, newAuto, newPath, serializeAuto, serializePath, serializeProject, type FileKind } from './model';

export type { FileKind } from './model';

// ------------------------------------------------------------------------------------------------ types

export type FileKey = `path:${string}` | `auto:${string}`;
export type HistoryKey = FileKey | 'project';
export type DocOrigin = 'project' | 'robot' | 'new' | 'import';
/** How the robot's copy compares with this file's saved text. */
export type RobotSync = 'unknown' | 'same' | 'differs' | 'robot-only' | 'local-only';

export type DocOf<K extends FileKind> = K extends 'path' ? KPath : KAuto;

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
export type PathEntry = DocEntry<KPath> & { kind: 'path' };
export type AutoEntry = DocEntry<KAuto> & { kind: 'auto' };

export interface ProjectEntry {
  savedJson: string | null;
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
}

export interface LoadEntry {
  kind: FileKind;
  name: string;
  doc: KPath | KAuto;
  savedJson: string | null;
  origin: DocOrigin;
}

/** A file at the location that could not be parsed (left untouched there). */
export interface LoadError {
  path: string;
  error: string;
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
  /** Last robot listing (io.ts), null when unknown. */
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
  /** Replaces everything with a loaded set of files (io.ts). project null = defaults (unsaved). */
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
  /** Removes from the store only (io.ts deletes on disk or on the robot). */
  removeFile(key: FileKey): void;

  // edits (recipes are pure: return the same object for "no change")
  editPath(name: string, recipe: (p: KPath) => KPath, opts?: EditOpts): void;
  editAuto(name: string, recipe: (a: KAuto) => KAuto, opts?: EditOpts): void;
  editProject(recipe: (p: KProject) => KProject, opts?: EditOpts): void;
  /** Ends the open gesture of a document (e.g. on pointer-up or input blur). */
  endGesture(key: HistoryKey): void;
  undo(key: HistoryKey): void;
  redo(key: HistoryKey): void;
  /** After io.ts saved or loaded the text of a document; hash = autoFileHash of the stored bytes (default: of savedJson). */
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

function serialize(kind: FileKind, doc: KPath | KAuto): string {
  return kind === 'path' ? serializePath(doc as KPath) : serializeAuto(doc as KAuto);
}

function makeEntry(e: LoadEntry): DocEntry {
  const savedJson = e.savedJson;
  return {
    kind: e.kind,
    name: e.name,
    doc: e.doc,
    savedJson,
    dirty: savedJson === null || serialize(e.kind, e.doc) !== savedJson,
    history: emptyHistory(),
    origin: e.origin,
    robotSync: 'unknown',
  };
}

/** Replaces every { type: 'path', path: from } with `to` in a command tree (same object when nothing changed). */
function renamePathInTree(node: KCommandNode, from: string, to: string): KCommandNode {
  if (node.type === 'path') return node.path === from ? { type: 'path', path: to } : node;
  if (node.type === 'named' || node.type === 'wait') return node;
  let changed = false;
  const children = node.children.map((c) => {
    const n = renamePathInTree(c, from, to);
    if (n !== c) changed = true;
    return n;
  });
  return changed ? { type: node.type, children } : node;
}

function initialState() {
  const project = defaultProject();
  return {
    location: { kind: 'none' } as StorageLocation,
    project,
    projectEntry: { savedJson: null, dirty: true, history: emptyHistory<KProject>() } as ProjectEntry,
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
    if (next === e.doc) {
      if (opts?.select) set({ selection: opts.select });
      return;
    }
    const entry: DocEntry<T> = {
      ...e,
      doc: next,
      history: record(e.history, e.doc, opts?.gesture),
      dirty: e.savedJson === null || serialize(kind, next) !== e.savedJson,
    };
    set((s) => ({ files: { ...s.files, [key]: entry as DocEntry }, ...(opts?.select ? { selection: opts.select } : {}) }));
  }

  function applyHistory(key: HistoryKey, which: 'undo' | 'redo') {
    const s = get();
    const step = which === 'undo' ? historyUndo : historyRedo;
    if (key === 'project') {
      const r = step(s.projectEntry.history, s.project);
      if (!r) return;
      const [doc, history] = r;
      const pe = s.projectEntry;
      set({ project: doc, projectEntry: { ...pe, history, dirty: pe.savedJson === null || serializeProject(doc) !== pe.savedJson } });
      return;
    }
    const e = s.files[key];
    if (!e) return;
    const r = step(e.history as History<KPath | KAuto>, e.doc);
    if (!r) return;
    const [doc, history] = r;
    const entry: DocEntry = { ...e, doc, history, dirty: e.savedJson === null || serialize(e.kind, doc) !== e.savedJson };
    set({ files: { ...s.files, [key]: entry }, selection: NONE });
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
          dirty: projectSavedJson === null || serializeProject(p) !== projectSavedJson,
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
      const target = fileKey(e?.kind ?? 'path', newName);
      if (!e || get().files[target]) return null;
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
      if (s.files[to]) return null;
      const files: Record<FileKey, DocEntry> = {};
      for (const [k, v] of Object.entries(s.files) as [FileKey, DocEntry][]) {
        if (k === key) {
          const doc = { ...v.doc, name: newName } as KPath | KAuto;
          files[to] = { ...v, name: newName, doc, dirty: true, robotSync: 'unknown' };
        } else if (e.kind === 'path' && v.kind === 'auto') {
          const a = v.doc as KAuto;
          const command = renamePathInTree(a.command, e.name, newName);
          if (command !== a.command) {
            const doc: KAuto = { ...a, command };
            files[k] = { ...v, doc, history: record(v.history, v.doc), dirty: v.savedJson === null || serializeAuto(doc) !== v.savedJson };
          } else files[k] = v;
        } else files[k] = v;
      }
      // The renamed file is not stored under its new name yet (io.ts writes it and calls markSaved).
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
          dirty: pe.savedJson === null || serializeProject(next) !== pe.savedJson,
        },
        ...(opts?.select ? { selection: opts.select } : {}),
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
        set({ projectEntry: { ...s.projectEntry, savedJson, dirty: serializeProject(s.project) !== savedJson }, savedHashes });
        return;
      }
      const e = s.files[key];
      if (!e) return;
      set({ files: { ...s.files, [key]: { ...e, savedJson, dirty: serialize(e.kind, e.doc) !== savedJson } }, savedHashes });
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

export function pathDoc(s: AutoBuilderState, name: string): KPath | null {
  return (s.files[fileKey('path', name)]?.doc as KPath | undefined) ?? null;
}

export function autoDoc(s: AutoBuilderState, name: string): KAuto | null {
  return (s.files[fileKey('auto', name)]?.doc as KAuto | undefined) ?? null;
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

export function anyDirty(s: AutoBuilderState): boolean {
  return s.projectEntry.dirty || Object.values(s.files).some((e) => e.dirty);
}

/** "base", else "base 2", "base 3", ... unused for that kind. */
export function uniqueName(s: AutoBuilderState, kind: FileKind, base: string): string {
  if (!s.files[fileKey(kind, base)]) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!s.files[fileKey(kind, name)]) return name;
  }
}

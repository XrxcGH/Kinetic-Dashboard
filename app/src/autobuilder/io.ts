// Auto Builder IO: open a location (project folder through the autos.* IPC, another chosen
// folder, or the robot over HTTP), save, send to the robot, compare with the robot (conflicts), new / duplicate /
// rename / delete, import / export of single files, export for PathPlanner, example autos, and recovery drafts of
// unsaved work.
// The pure parts (parsing loaded texts, sync states, diff, grouping) are in ioCore.ts.
//
// Implementation choices:
// - savedJson is the CANONICAL text of the parsed document (so a hand-formatted file does not show as unsaved), and
//   store.savedHashes holds the hash of the bytes actually stored; robot sync compares those hashes.
// - "Send to robot" first saves the files it sends when the location is a folder, so the project folder and the robot
//   never hold different unsaved versions.
// - Leaving the page keeps everything (the store lives on); closing the window keeps unsaved work as a recovery draft
//   in this browser's storage, offered again the next time the same location opens (Electron cannot show a native
//   "leave?" prompt without main-process support).
import {
  AUTO_PROJECT_FILE,
  autoFileHash,
  AUTO_TOPICS,
  HTTP_ENDPOINTS,
  type KAuto,
  type KPath,
  type KProject,
  type RobotAutoDeleteResult,
  type RobotAutoFile,
  type RobotAutoList,
  type RobotAutoPutResult,
} from '@shared/protocol';
import { create } from 'zustand';
import catalogJson from '@shared/motorCatalog.json';
import { parseMotorCatalog } from '@shared/motorCatalog';
import { askChoice, askConfirm, askText } from '../components/Modal';
import { notify } from '../components/toast';
import { getAppSetting } from '../lib/appSettings';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { baseName, joinPath } from '../lib/paths';
import { osWord } from '../lib/platform';
import { listText, plural } from '../lib/text';
import { robotHttpUrl } from '../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../robot/store';
import { autoIssues, pathIssues } from './derived';
import { EXAMPLE_AUTO_NAMES, EXAMPLE_COMMANDS, EXAMPLE_PATH_NAMES, examplePathsAndAutos } from './examples';
import { autosUsingPath, compareWithRobot, copyName, draftKeeperAction, filesForSend, freshProject, parseImported, parseLoaded, projectUnsaved, withoutSecondNames, type LoadedText } from './ioCore';
import {
  detectImportKind,
  IMPORT_ACCEPT,
  importKindProblem,
  importToolsLabel,
  isKineticKind,
  planPathPlannerExport,
  planPathPlannerImport,
  type ExportChoice,
  type ExportPlan,
  type ImportFieldChoice,
  type ImportPlan,
  type ImportSource,
} from './interop/index';
import { askSend } from './SendDialog';
import { addsProject, capitalsProblem, capped, nameOf, reviewSend, sameMeaning, sendStoppedText, type SendFile, type SendReview } from './sendCheck';
import { isValidName, parseDocText, parseProjectText, parseRelPath, relPathFor, sameButCapitals, sanitizeName, serializeDoc, serializeProject } from './model';
import {
  allPaths,
  fileKey,
  nameTakenBy,
  parseFileKey,
  uniqueName,
  useAutoBuilder,
  type AutoBuilderState,
  type DocEntry,
  type FileKey,
  type FileKind,
  type HistoryKey,
  type RobotSync,
  type StorageLocation,
} from './store';

const st = () => useAutoBuilder.getState();

/** Shell flags: started = the user opened or started something this session (the first-run screen is done). */
export const useShell = create<{ started: boolean }>(() => ({ started: false }));

const LAST_LOCATION_KEY = 'kinetic.autoBuilder.location';
const DRAFTS_KEY = 'kinetic.autoBuilder.drafts';
const ROBOT_TIMEOUT_MS = 8000;

/** Project settings that would be lost (ioCore.projectUnsaved); the Mechanisms page's badge reads the same rule. */
export function hasUnsavedProject(s: AutoBuilderState): boolean {
  return projectUnsaved(s.projectEntry, s.project);
}

/**
 * Work that would be lost: an unsaved file, or project settings that were saved before or edited since (a fresh
 * default project that nobody touched does not count, nor one whose edits put it back as it started: a mechanism set
 * up and removed again on the Mechanisms page).
 */
export function hasUnsavedWork(s: AutoBuilderState): boolean {
  if ((Object.values(s.files) as DocEntry[]).some((e) => e.dirty)) return true;
  return hasUnsavedProject(s);
}

const errText = ipcErrorText;

// ------------------------------------------------------------------------------------------------ names and text

export function relOf(key: HistoryKey): string {
  if (key === 'project') return AUTO_PROJECT_FILE;
  const { kind, name } = parseFileKey(key);
  return relPathFor(kind, name);
}

/** Current text of a document (what Save writes). */
export function textOf(key: HistoryKey): string | null {
  const s = st();
  if (key === 'project') return serializeProject(s.project);
  const e = s.files[key];
  if (!e) return null;
  return serializeDoc(e.kind, e.doc);
}

export function locationLabel(loc: StorageLocation): string {
  if (loc.kind === 'robot') return 'Robot';
  if (loc.kind === 'project') return loc.root;
  return 'Not saved yet';
}

function robotAddress(): string {
  const { host, port } = useRobot.getState();
  return `${host}:${port}`;
}

export function robotConnected(): boolean {
  const r = useRobot.getState();
  return r.status === 'connected' && r.source === 'live';
}

// ------------------------------------------------------------------------------------------------ robot HTTP

async function robotFetch(rel: string | null, init?: RequestInit): Promise<Response> {
  // Competition mode: no robot request at all (the usual "not connected" error).
  if (robotRequestsBlocked()) throw new Error('Not connected to the robot: competition mode is on in Settings');
  const path = rel === null ? HTTP_ENDPOINTS.autos : `${HTTP_ENDPOINTS.autosFile}?path=${encodeURIComponent(rel)}`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), ROBOT_TIMEOUT_MS);
  let res: Response;
  try {
    const r = await fetch(robotHttpUrl(path), { ...init, cache: 'no-store', signal: ctrl.signal });
    // The body is read here, so the time limit also covers a link that drops halfway.
    const body = await r.arrayBuffer();
    res = new Response(body.byteLength ? body : null, r); // a 204 refuses any body, also an empty one
  } catch {
    throw new Error(`Could not reach the robot at ${robotAddress()}`);
  } finally {
    window.clearTimeout(timer);
  }
  if (!res.ok) {
    let text = '';
    try {
      text = (await res.text()).trim();
    } catch {
      /* no body */
    }
    // An older Kinetic library answers every /api/autos path with "Not found: <path>" (no Auto Builder endpoints).
    if (res.status === 404 && (rel === null || text.startsWith('Not found: /api/autos'))) {
      throw new Error('The robot code does not include the Auto Builder runtime (update the Kinetic library)');
    }
    throw new Error(text || `The robot answered ${res.status}`);
  }
  return res;
}

export async function robotList(): Promise<RobotAutoList> {
  const r = await robotFetch(null);
  const v = (await r.json()) as RobotAutoList;
  if (!v || !Array.isArray(v.files)) throw new Error('The robot sent an unexpected file list');
  return { ...v, files: withoutSecondNames(v.files) };
}

/** The robot's JSON answer, or `done` when it answered with no body (204). */
async function answerOr<T>(r: Response, done: T): Promise<T> {
  const text = await r.text();
  return text ? (JSON.parse(text) as T) : done;
}

/**
 * Versions of the files that were open here or sent from here this session.  When the robot still has one of them, a
 * difference is the user's own edit, not someone else's work.
 */
const seenVersions = new Set<string>();
const versionKey = (rel: string, hash: string) => `${hash} ${rel}`;
useAutoBuilder.subscribe((s, prev) => {
  if (s.savedHashes === prev.savedHashes) return;
  for (const [k, hash] of Object.entries(s.savedHashes)) seenVersions.add(versionKey(relOf(k as HistoryKey), hash));
});

export async function robotRead(rel: string): Promise<string> {
  const text = await (await robotFetch(rel)).text();
  seenVersions.add(versionKey(rel, autoFileHash(text)));
  return text;
}

export async function robotWrite(rel: string, text: string): Promise<RobotAutoPutResult> {
  const r = await robotFetch(rel, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
  seenVersions.add(versionKey(rel, autoFileHash(text)));
  return answerOr<RobotAutoPutResult>(r, { ok: true, path: rel, size: text.length, mtime: 0, hash: autoFileHash(text) });
}

export async function robotDelete(rel: string): Promise<RobotAutoDeleteResult> {
  const r = await robotFetch(rel, { method: 'DELETE' });
  return answerOr<RobotAutoDeleteResult>(r, { ok: true, path: rel, deleted: true, apkCopy: false });
}

// ------------------------------------------------------------------------------------------------ backends

interface Backend {
  list(): Promise<string[]>;
  read(rel: string): Promise<string>;
  /** Returns the hash of the stored bytes. */
  write(rel: string, text: string): Promise<string>;
  remove(rel: string): Promise<void>;
  /** Changes a name by its capitals alone in one step; missing = the location cannot. */
  rename?(from: string, to: string): Promise<string>;
}

function backendFor(loc: StorageLocation): Backend | null {
  if (loc.kind === 'project') {
    const root = loc.root;
    return {
      list: async () => (await native.autos.list(root)).map((f) => f.path),
      read: (rel) => native.autos.read(root, rel),
      write: async (rel, text) => (await native.autos.write(root, rel, text)).hash,
      remove: (rel) => native.autos.remove(root, rel),
      rename: async (from, to) => (await native.autos.rename(root, from, to)).hash,
    };
  }
  if (loc.kind === 'robot') {
    return {
      list: async () => (await robotList()).files.map((f) => f.path),
      read: robotRead,
      write: async (rel, text) => (await robotWrite(rel, text)).hash,
      remove: async (rel) => {
        // The robot's storage ignores capitals, so this delete would take the other file.
        const { files } = await robotList();
        const me = files.find((f) => f.path === rel);
        const other = files.find((f) => f.sdcard && sameButCapitals(f.path, rel));
        if (other && (!me || (me.apk && !other.apk))) throw new Error(`The robot has “${nameOf(other.path)}”, which differs from “${nameOf(rel)}” only by capitals. Open the robot’s files again`);
        const r = await robotDelete(rel);
        if (r.apkCopy) notify(`${rel} is also built into the robot app, so that copy stays until the next deploy.`, 'info');
      },
    };
  }
  return null;
}

/** Runs an IO step with the busy text set, turning errors into a toast.  Returns null on failure. */
async function withBusy<T>(text: string, fail: string, run: () => Promise<T>): Promise<T | null> {
  st().setBusy(text);
  try {
    return await run();
  } catch (e) {
    notify(`${fail}: ${errText(e)}`, 'err');
    return null;
  } finally {
    st().setBusy(null);
  }
}

// ------------------------------------------------------------------------------------------------ open

function rememberLocation(loc: StorageLocation) {
  useShell.setState({ started: true });
  try {
    if (loc.kind === 'none') localStorage.removeItem(LAST_LOCATION_KEY);
    else localStorage.setItem(LAST_LOCATION_KEY, JSON.stringify(loc));
  } catch {
    /* storage blocked: nothing to remember */
  }
}

export function lastLocation(): StorageLocation | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_LOCATION_KEY) || 'null');
    if (v && v.kind === 'robot') return { kind: 'robot' };
    if (v && v.kind === 'project' && typeof v.root === 'string' && v.root) return { kind: 'project', root: v.root };
  } catch {
    /* ignore */
  }
  return null;
}

/** A new project following the app's field defaults (Settings > Project > Field and robot). */
async function newProjectFromAppDefaults(): Promise<KProject> {
  const d = ((await getAppSetting<Record<string, unknown>>('fieldDefaults').catch(() => undefined)) ?? {}) as {
    preset?: unknown;
    frame?: unknown;
    robotW?: unknown;
    robotL?: unknown;
  };
  return freshProject({
    preset: typeof d.preset === 'string' && d.preset ? d.preset : undefined,
    frame: d.frame === 'ftc' || d.frame === 'pedro' ? d.frame : undefined,
    robotW: typeof d.robotW === 'number' ? d.robotW : undefined,
    robotL: typeof d.robotL === 'number' ? d.robotL : undefined,
  });
}

async function confirmDiscard(action: string): Promise<boolean> {
  if (!hasUnsavedWork(st())) return true;
  return askConfirm({
    title: 'Discard unsaved changes?',
    message: `Some files have changes that are not saved. ${action} replaces them.`,
    okLabel: 'Discard changes',
    danger: true,
  });
}

/** Loads every file of a location into the editor.  Returns false when canceled or failed. */
export async function openLocation(loc: StorageLocation, opts: { skipConfirm?: boolean; quiet?: boolean } = {}): Promise<boolean> {
  if (!opts.skipConfirm && !(await confirmDiscard('Opening another location'))) return false;
  const backend = backendFor(loc);
  if (!backend) {
    st().loadAll(loc, await newProjectFromAppDefaults(), null, []);
    rememberLocation(loc);
    return true;
  }
  const label = loc.kind === 'robot' ? 'the robot' : 'the folder';
  const ok = await withBusy(loc.kind === 'robot' ? 'Reading the robot…' : 'Opening…', `Could not open ${label}`, async () => {
    const rels = await backend.list();
    const texts: LoadedText[] = [];
    // A handful at a time: the robot serves files one by one.
    for (let i = 0; i < rels.length; i += 6) {
      const chunk = rels.slice(i, i + 6);
      const read = await Promise.all(chunk.map(async (rel) => ({ path: rel, text: await backend.read(rel) })));
      texts.push(...read);
    }
    const r = parseLoaded(texts, loc.kind === 'robot' ? 'robot' : 'project');
    const hashes: Record<string, string> = {};
    if (r.projectHash) hashes.project = r.projectHash;
    for (const e of r.entries) hashes[fileKey(e.kind, e.name)] = e.hash;
    const project = r.project ?? (await newProjectFromAppDefaults());
    st().loadAll(
      loc,
      project,
      r.project ? r.projectSavedJson : null,
      r.entries.map((e) => ({ kind: e.kind, name: e.name, doc: e.doc, savedJson: e.savedJson, origin: e.origin })),
      { hashes, errors: r.errors },
    );
    if (r.errors.length) notify(`${r.errors.length === 1 ? 'One file' : `${r.errors.length} files`} could not be read. The file list shows why.`, 'warn');
    return true;
  });
  if (!ok) return false;
  rememberLocation(loc);
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  if (!opts.quiet) offerDrafts(loc);
  return true;
}

/** The project folder's assets/kinetic folder (Settings > Project folder), or null when no project folder is set. */
export async function projectRootInfo(): Promise<{ root: string; exists: boolean; projectDir: string } | null> {
  if (!isElectron) return null;
  const dir = await getAppSetting<string>('projectDir');
  if (!dir) return null;
  try {
    const info = await native.autos.projectRoot(dir);
    return { root: info.root, exists: info.exists, projectDir: dir };
  } catch {
    return null;
  }
}

export async function openProjectFolder(): Promise<boolean> {
  const info = await projectRootInfo();
  if (!info) {
    notify('Choose your FTC project folder in Settings first, or open another folder.', 'warn');
    return false;
  }
  return openLocation({ kind: 'project', root: info.root });
}

export async function openOtherFolder(): Promise<boolean> {
  if (!isElectron) {
    notify('Folders can be opened in the Kinetic desktop app.', 'warn');
    return false;
  }
  const cur = st().location;
  const dir = await native.autos.chooseFolder(cur.kind === 'project' ? cur.root : undefined).catch((e) => {
    notify(`Could not open the folder dialog: ${errText(e)}`, 'err');
    return null;
  });
  if (!dir) return false;
  return openLocation({ kind: 'project', root: dir });
}

export function openRobot(): Promise<boolean> {
  return openLocation({ kind: 'robot' });
}

/** First run: a new project (kinetic.project.json with the field's default no-go areas) saved in a folder. */
export async function createProjectAt(root: string): Promise<boolean> {
  if (!(await confirmDiscard('Creating a project'))) return false;
  const project = await newProjectFromAppDefaults();
  const text = serializeProject(project);
  const ok = await withBusy('Creating the project…', 'Could not create the project', async () => {
    const entry = await native.autos.write(root, AUTO_PROJECT_FILE, text);
    st().loadAll({ kind: 'project', root }, project, text, [], { hashes: { project: entry.hash } });
    return true;
  });
  if (!ok) return false;
  rememberLocation({ kind: 'project', root });
  notify('Created the Auto Builder project. Add a path to start.', 'ok');
  return true;
}

/** First run without a location: an unsaved project in the editor (Save asks where to put it). */
export async function startUnsaved(): Promise<void> {
  if (!(await confirmDiscard('Starting a new project'))) return;
  st().loadAll({ kind: 'none' }, await newProjectFromAppDefaults(), null, []);
  rememberLocation({ kind: 'none' });
}

/** Adds the example paths and autos (renamed when a name is taken) and opens the first auto. */
export function addExamples(): void {
  const s = st();
  const { paths, autos } = examplePathsAndAutos(s.project);
  const pathNames = new Map<string, string>();
  for (const p of paths) {
    const name = uniqueName(st(), 'path', p.name);
    pathNames.set(p.name, name);
    st().addFile({ kind: 'path', name, doc: { ...p, name }, savedJson: null, origin: 'new' });
  }
  let first: FileKey | null = null;
  for (const a of autos) {
    const name = uniqueName(st(), 'auto', a.name);
    const rename = (n: KAuto['command']): KAuto['command'] =>
      n.type === 'path' ? { type: 'path', path: pathNames.get(n.path) ?? n.path } : 'children' in n ? { type: n.type, children: n.children.map(rename) } : n;
    const key = st().addFile({ kind: 'auto', name, doc: { ...a, name, command: rename(a.command) }, savedJson: null, origin: 'new' });
    first = first ?? key;
  }
  const missing = Object.keys(EXAMPLE_COMMANDS).filter((n) => !s.project.namedCommands?.[n]);
  if (missing.length)
    st().editProject((p) => ({ ...p, namedCommands: { ...(p.namedCommands ?? {}), ...Object.fromEntries(missing.map((n) => [n, EXAMPLE_COMMANDS[n]])) } }));
  if (first) st().setActive(first);
  notify(`Added ${EXAMPLE_PATH_NAMES.length} example paths and ${EXAMPLE_AUTO_NAMES.length} autos to the Examples folder. Save to keep them.`, 'ok');
}

// ------------------------------------------------------------------------------------------------ save

/** Where Save goes when nothing is open yet: the project folder, else a chosen folder, else the robot. */
async function chooseSaveLocation(): Promise<StorageLocation | null> {
  const info = await projectRootInfo();
  if (info) return { kind: 'project', root: info.root };
  if (isElectron) {
    const dir = await native.autos.chooseFolder().catch(() => null);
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

async function writeKeys(backend: Backend, keys: HistoryKey[]): Promise<number> {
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

/** Saves every unsaved file (the project first in a folder) to the open location.  Returns false on failure or cancel. */
export async function saveAll(): Promise<boolean> {
  let loc = st().location;
  if (loc.kind === 'none') {
    const chosen = await chooseSaveLocation();
    if (!chosen) return false;
    loc = chosen;
  }
  const keys = await keysForSave(loc, dirtyKeys(), st().location.kind === 'robot');
  if (!keys) return false;
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  const backend = backendFor(loc)!;
  if (!keys.length) {
    notify('Everything is saved.', 'info', { timeoutMs: 2500 });
    return true;
  }
  const n = await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, keys));
  if (n === null) return false;
  clearDrafts();
  notify(`Saved ${n === 1 ? 'one file' : `${n} files`}${loc.kind === 'robot' ? ' on the robot' : ''}.`, 'ok', { timeoutMs: 2500 });
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  return true;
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
  if (!ordered) return false;
  const n = await withBusy('Saving…', 'Could not save', () => writeKeys(backend, ordered));
  return n !== null;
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
  if (st().location.kind === 'none') {
    st().setLocation(loc);
    rememberLocation(loc);
  }
  if (!st().projectEntry.dirty) return true;
  const backend = backendFor(loc)!;
  const n = await withBusy(loc.kind === 'robot' ? 'Saving on the robot…' : 'Saving…', 'Could not save', () => writeKeys(backend, ['project']));
  if (n === null) return false;
  if (!opts.quiet) notify(`Saved ${AUTO_PROJECT_FILE}${loc.kind === 'robot' ? ' on the robot' : ''}.`, 'ok', { timeoutMs: 2500 });
  if (loc.kind === 'robot') markAllRobotSame();
  else if (robotConnected()) void refreshRobot({ quiet: true });
  return true;
}

// ------------------------------------------------------------------------------------------------ robot sync

function markAllRobotSame() {
  const s = st();
  const map: Partial<Record<HistoryKey, RobotSync>> = { project: s.projectEntry.savedJson === null ? 'local-only' : 'same' };
  for (const [k, e] of Object.entries(s.files) as [FileKey, DocEntry][]) map[k] = e.savedJson === null ? 'local-only' : 'same';
  st().setRobotSyncMany(map);
}

/** This connection to a robot, '' when there is none: what a robot said counts only until this changes. */
export const robotLinkKey = (r = useRobot.getState()): string => (r.status === 'connected' && r.source === 'live' ? `${r.host}:${r.port} ${r.connectedSince}` : '');

/** Nothing is known about the robot's copies any more. */
function forgetRobotFiles() {
  const map: Partial<Record<HistoryKey, RobotSync>> = { project: 'unknown' };
  for (const k of Object.keys(st().files) as FileKey[]) map[k] = 'unknown';
  st().setRobotSyncMany(map);
  st().setRobotFiles(null);
}
useRobot.subscribe((r, prev) => {
  if (robotLinkKey(r) !== robotLinkKey(prev)) forgetRobotFiles();
});

let listRun = 0;
/** Lists the robot's files and updates the marks from that list; without an answer, no mark stays. */
async function listAndMark(): Promise<RobotAutoList> {
  const run = ++listRun;
  const link = robotLinkKey();
  // An answer from an earlier connection, or one that a newer list has overtaken, says nothing about the robot now.
  const current = () => run === listRun && link === robotLinkKey();
  try {
    const list = await robotList();
    if (current()) {
      st().setRobotFiles(list);
      markFromList(list);
    }
    return list;
  } catch (e) {
    if (current()) forgetRobotFiles();
    throw e;
  }
}

/** Lists the robot's files and compares them with the saved local copies (conflicts, robot-only files). */
export async function refreshRobot(opts: { quiet?: boolean } = {}): Promise<RobotAutoList | null> {
  try {
    return await listAndMark();
  } catch (e) {
    if (!opts.quiet) notify(`Could not list the robot's autos: ${errText(e)}`, 'err');
    return null;
  }
}

function markFromList(list: RobotAutoList) {
  const s = st();
  if (s.location.kind === 'robot') {
    markAllRobotSame();
    return;
  }
  const keys: HistoryKey[] = ['project', ...(Object.keys(s.files) as FileKey[])];
  const robotHash = new Map(list.files.map((f) => [f.path, f.hash]));
  const { sync } = compareWithRobot(
    keys.map((k) => {
      // Kinetic sends its own formatting, so the robot's copy may match that and not the bytes in the folder; a file that
      // was never saved has only its current text.
      const text = (k === 'project' ? s.projectEntry.savedJson : s.files[k]?.savedJson) ?? textOf(k);
      const hash = text === null ? null : autoFileHash(text);
      const rel = relOf(k);
      return { rel, hash: hash !== null && robotHash.get(rel) === hash ? hash : (s.savedHashes[k] ?? null) };
    }),
    list,
  );
  const map: Partial<Record<HistoryKey, RobotSync>> = {};
  for (const k of keys) map[k] = sync[relOf(k)] ?? 'unknown';
  st().setRobotSyncMany(map);
}

/** Robot files that have no local file (shown in the browser with a "Get" action). */
export function robotOnlyFiles(list: RobotAutoList | null, files: Record<FileKey, DocEntry>): { rel: string; kind: FileKind; name: string }[] {
  if (!list) return [];
  const out: { rel: string; kind: FileKind; name: string }[] = [];
  for (const f of list.files) {
    const m = /^(paths|autos)\/(.+)\.(kpath|kauto)$/.exec(f.path);
    if (!m) continue;
    const kind: FileKind = m[1] === 'paths' ? 'path' : 'auto';
    if (!files[fileKey(kind, m[2])]) out.push({ rel: f.path, kind, name: m[2] });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Robot's copy of a file as canonical text (raw text when it cannot be parsed). */
export async function robotCanonical(key: HistoryKey): Promise<{ raw: string; canonical: string; error: string | null }> {
  const rel = relOf(key);
  const raw = await robotRead(rel);
  if (key === 'project') {
    const r = parseProjectText(raw);
    return r.ok ? { raw, canonical: serializeProject(r.value), error: null } : { raw, canonical: raw, error: r.error };
  }
  const { kind, name } = parseFileKey(key);
  const r = parseDocText(kind, raw, name);
  if (!r.ok) return { raw, canonical: raw, error: r.error };
  return { raw, canonical: serializeDoc(kind, r.value), error: null };
}

/** Conflict action: replaces the local document with the robot's copy (one undoable edit; Save keeps it). */
export async function takeRobotCopy(key: HistoryKey): Promise<boolean> {
  const rel = relOf(key);
  const r = await withBusy('Reading the robot copy…', 'Could not read the robot copy', async () => {
    const raw = await robotRead(rel);
    if (key === 'project') {
      const p = parseProjectText(raw);
      if (!p.ok) throw new Error(p.error);
      st().replaceProject(p.value);
      return true;
    }
    const { kind, name } = parseFileKey(key);
    const p = parseDocText(kind, raw, name);
    if (!p.ok) throw new Error(p.error);
    if (kind === 'path') st().editPath(name, () => p.value as KPath, { select: { kind: 'none' }, replace: true });
    else st().editAuto(name, () => p.value as KAuto, { select: { kind: 'none' } });
    return true;
  });
  if (!r) return false;
  const where = st().location.kind === 'project' ? ' Save to keep it in the project folder.' : '';
  notify(`Loaded the robot's copy of ${rel}.${where} Undo brings your copy back.`, 'ok');
  return true;
}

/** Conflict action: sends this file as it is now (saving it first when the location is a folder). */
export async function sendThisCopy(key: HistoryKey): Promise<boolean> {
  const current = textOf(key);
  if (current === null || !(await confirmSend('', [{ rel: relOf(key), text: current }]))) return false;
  if (key !== 'project' && st().location.kind === 'project' && st().files[key]?.dirty) if (!(await saveOne(key))) return false;
  if (key === 'project' && st().location.kind === 'project' && st().projectEntry.dirty) {
    const n = await withBusy('Saving…', 'Could not save', () => writeKeys(backendFor(st().location)!, ['project']));
    if (n === null) return false;
  }
  const text = textOf(key);
  if (text === null) return false;
  const ok = await withBusy('Sending to the robot…', 'Could not send', () => robotWrite(relOf(key), text));
  if (!ok) return false;
  if (st().location.kind === 'robot') st().markSaved(key, text, ok.hash);
  notify(`Sent ${relOf(key)} to the robot.`, 'ok', { timeoutMs: 2500 });
  await refreshRobot({ quiet: true });
  return true;
}

/** Downloads a file that only the robot has into the editor (unsaved here until Save). */
export async function getFromRobot(rel: string): Promise<boolean> {
  const m = /^(paths|autos)\/(.+)\.(kpath|kauto)$/.exec(rel);
  if (!m) return false;
  const kind: FileKind = m[1] === 'paths' ? 'path' : 'auto';
  const name = m[2];
  const other = nameTakenBy(st(), kind, name, name);
  if (other) {
    notify(`This project already has “${other}”, which differs from “${name}” only by capitals. Rename one of them first.`, 'err');
    return false;
  }
  const r = await withBusy('Reading the robot copy…', `Could not get ${rel}`, async () => {
    const raw = await robotRead(rel);
    const p = parseDocText(kind, raw, name);
    if (!p.ok) throw new Error(p.error);
    return st().addFile({ kind, name, doc: p.value, savedJson: null, origin: 'robot' }, { activate: true });
  });
  if (!r) return false;
  st().setRobotSync(r, 'differs');
  notify(`Got ${name} from the robot. Save to keep it in the project.`, 'ok');
  return true;
}

// ------------------------------------------------------------------------------------------------ send to robot

/** 'save-opened' = a save while the robot's own files are open here; 'save' = any other save to the robot. */
type WriteKind = 'send' | 'save' | 'save-opened';

/**
 * What sending these files would change on the robot (null = nothing to ask).  `stamp` is the robot's file list; when it
 * is still `answered`, the user already answered for exactly these files.
 */
async function checkRobot(
  name: string,
  sending: SendFile[],
  kind: WriteKind,
  answered: string | null,
): Promise<{ review: SendReview | null; stamp: string; files: RobotAutoFile[]; problem?: string }> {
  const { files } = await listAndMark();
  const problem = capitalsProblem(sending.map((f) => f.rel), files);
  if (problem) return { review: null, stamp: '', files, problem };
  const stamp = JSON.stringify([robotAddress(), files.map((f) => [f.path, f.hash])]);
  if (stamp === answered) return { review: null, stamp, files };
  const newProject = addsProject(sending, files.map((f) => f.path));
  // Every file is as it was opened here: the save holds only the user's own edits.
  if (kind === 'save-opened' && !newProject && files.every((f) => seenVersions.has(versionKey(f.path, f.hash)))) return { review: null, stamp, files };
  const hashes = new Map(files.map((f) => [f.path, f.hash]));
  const robotTexts: Record<string, string> = {};
  // A handful at a time, as in openLocation.
  const read = async (rels: string[]) => {
    for (let i = 0; i < rels.length; i += 6)
      await Promise.all(rels.slice(i, i + 6).map(async (rel) => void (robotTexts[rel] = await (await robotFetch(rel)).text())));
  };
  await read(sending.filter((f) => hashes.has(f.rel) && hashes.get(f.rel) !== autoFileHash(f.text)).map((f) => f.rel));
  if (!newProject && Object.entries(robotTexts).every(([rel, text]) => sameMeaning(rel, text, sending.find((f) => f.rel === rel)!.text))) return { review: null, stamp, files };
  // Something changes: which autos it reaches depends on the robot's other files.
  const sent = new Set(sending.map((f) => f.rel));
  await read([...hashes.keys()].filter((rel) => !sent.has(rel)));
  const seen = (rel: string, text: string) => seenVersions.has(versionKey(rel, autoFileHash(text)));
  const isOpen = kind === 'save-opened' ? (rel: string) => seenVersions.has(versionKey(rel, hashes.get(rel) ?? '')) : undefined;
  return { review: reviewSend({ name, sending, robotRels: [...hashes.keys()], robotTexts, seen, isOpen }), stamp, files };
}

/**
 * Asks before a send changes anything the user did not choose to change.  Returns whether the robot keeps its own
 * project file, or null when the user canceled.  The robot is checked again after an answer, in case it changed.
 */
async function confirmSend(name: string, sending: SendFile[], kind: WriteKind = 'send'): Promise<{ keepProject: boolean } | null> {
  let answered: string | null = null;
  let keepProject = false;
  const save = kind !== 'send';
  for (;;) {
    let check: Awaited<ReturnType<typeof checkRobot>>;
    st().setBusy('Checking the robot…');
    try {
      check = await checkRobot(name, sending, kind, answered);
    } catch (e) {
      st().setBusy(null);
      const retry = await askConfirm({
        title: 'Could not check the robot',
        message: `${errText(e)}. Kinetic reads the robot's files first, so it does not change other autos without asking. Nothing was ${save ? 'saved' : 'sent'}.`,
        okLabel: 'Try again',
      });
      if (!retry) return null;
      continue;
    } finally {
      st().setBusy(null);
    }
    if (check.problem) {
      notify(check.problem, 'err', { title: save ? 'Nothing was saved' : 'Nothing was sent', keep: true });
      return null;
    }
    if (!check.review) {
      // The robot is the open location after a save: what the user just agreed to is not asked about on the next one.
      if (save && check.stamp === answered) for (const f of check.files) seenVersions.add(versionKey(f.path, f.hash));
      return { keepProject: keepProject && check.stamp === answered };
    }
    const pick = await askSend(check.review, save);
    if (pick === null) return null;
    keepProject = pick === 'keep';
    answered = check.stamp;
  }
}

/** Sends the open file and everything it needs (project file, the auto's paths), warning first about problems. */
export async function sendActiveToRobot(): Promise<boolean> {
  const s = st();
  const key = s.active;
  if (!key) {
    notify('Open a path or an auto first.', 'info');
    return false;
  }
  const e = s.files[key];
  const paths = allPaths(s);
  const { rels, missing } = filesForSend(e.kind, e.name, e.doc, new Set(Object.keys(paths)));
  // Problems: collisions, command errors, missing paths.
  const robotNames = useRobot.getState().values[AUTO_TOPICS.commands];
  const known = Array.isArray(robotNames) ? new Set((robotNames as unknown[]).filter((x): x is string => typeof x === 'string')) : null;
  const problems: string[] = [];
  if (e.kind === 'path') for (const i of pathIssues(e.doc as KPath, s.project)) problems.push(i.message);
  else {
    const r = autoIssues(e.doc as KAuto, paths, s.project, known);
    for (const i of r.commands) if (i.level === 'error') problems.push(i.message);
    for (const i of r.collisions) problems.push(i.message);
  }
  for (const m of missing) if (!problems.some((p) => p.includes(m))) problems.push(`Path “${m}” does not exist`);
  if (problems.length) {
    const uniq = [...new Set(problems)];
    const ok = await askConfirm({
      title: 'Send with problems?',
      message: `${uniq.slice(0, 4).join('. ')}${uniq.length > 4 ? `, and ${uniq.length - 4} more` : ''}. The robot runs it as drawn${
        s.project.collisionMode === 'refuse' ? ', or refuses to start it because the project is set to refuse collisions' : ''
      }.`,
      okLabel: 'Send anyway',
    });
    if (!ok) return false;
  }
  // The paths first, then the auto, and the project file last: if the link drops partway, the robot's other autos still
  // have the project file they were made with.
  let files = rels
    .map((rel) => ({ rel, key: relToKey(rel) }))
    .flatMap(({ rel, key: k }) => {
      const text = k && textOf(k);
      return k && text ? [{ rel, key: k, text }] : [];
    })
    .reverse();
  const answer = await confirmSend(e.name, files);
  if (!answer) return false;
  if (answer.keepProject) files = files.filter((f) => f.key !== 'project');
  // Save the files being sent first when the location is a folder (folder and robot stay the same).
  const keys = files.map((f) => f.key);
  if (s.location.kind === 'project') {
    const unsaved = keys.filter((k) => (k === 'project' ? st().projectEntry.dirty : st().files[k]?.dirty));
    if (unsaved.length) {
      const n = await withBusy('Saving…', 'Could not save', () => writeKeys(backendFor(st().location)!, unsaved));
      if (n === null) return false;
    }
  }
  let sent = 0;
  st().setBusy('Sending to the robot…');
  try {
    for (const f of files) {
      const r = await robotWrite(f.rel, f.text);
      sent++;
      if (st().location.kind === 'robot') st().markSaved(f.key, f.text, r.hash);
    }
  } catch (err) {
    const all = files.map((f) => f.rel);
    notify(sendStoppedText(errText(err), all.slice(0, sent), all.slice(sent)), 'err', { title: `Could not finish sending ${e.name}`, keep: true });
    void refreshRobot({ quiet: true });
    return false;
  } finally {
    st().setBusy(null);
  }
  notify(`Sent ${e.name} to the robot (${plural(sent, 'file')}).${answer.keepProject ? ' The robot kept its own project file.' : ''} It loads the next time the auto starts.`, 'ok');
  await refreshRobot({ quiet: true });
  return true;
}

function relToKey(rel: string): HistoryKey | null {
  const r = parseRelPath(rel);
  return r === 'project' ? 'project' : r ? fileKey(r.kind, r.name) : null;
}

// ------------------------------------------------------------------------------------------------ file operations

const nameError = (kind: FileKind, current: string | null) => (v: string) => {
  const n = v.trim();
  if (!n) return 'Type a name';
  if (!isValidName(n)) return 'Use letters, digits, spaces, underscores, periods, and hyphens (up to 64 characters), starting with a letter or digit and not ending with a period';
  const other = nameTakenBy(st(), kind, n, current);
  if (other) return other === n ? `A ${kind} with this name already exists` : `“${other}” already exists, and the names differ only by capitals`;
  return null;
};

export async function newFile(kind: FileKind, folder?: string | null): Promise<FileKey | null> {
  const suggested = uniqueName(st(), kind, kind === 'path' ? 'New path' : 'New auto');
  const name = await askText({
    title: kind === 'path' ? 'New path' : 'New auto',
    label: 'Name',
    initial: suggested,
    okLabel: 'Create',
    validate: nameError(kind, null),
  });
  if (name === null) return null;
  const n = name.trim();
  return kind === 'path' ? st().createPath(n, folder ?? null) : st().createAuto(n, folder ?? null);
}

export function duplicateFile(key: FileKey): FileKey | null {
  const e = st().files[key];
  if (!e) return null;
  const name = copyName(e.name, (n) => !!nameTakenBy(st(), e.kind, n) || !isValidName(n));
  const k = st().duplicate(key, name);
  if (k) notify(`Duplicated as ${name}.`, 'ok', { timeoutMs: 2500 });
  return k;
}

/** The robot's own copies, before a rename or delete there: which files it has, and which autos use the path `name`. */
async function robotUses(kind: FileKind, name: string): Promise<{ has: (rel: string) => boolean; asOpened: (rel: string) => boolean; users: string[] } | null> {
  return withBusy('Checking the robot…', 'Could not check the robot, so nothing changed', async () => {
    const hashes = new Map((await robotList()).files.map((f) => [f.path, f.hash]));
    const autos: { name: string; doc: KAuto }[] = [];
    if (kind === 'path')
      for (const rel of hashes.keys()) {
        const at = parseRelPath(rel);
        if (!at || at === 'project' || at.kind !== 'auto') continue;
        const r = parseDocText('auto', await (await robotFetch(rel)).text(), at.name);
        if (r.ok) autos.push({ name: at.name, doc: r.value as KAuto });
      }
    return {
      has: (rel) => [...hashes.keys()].some((r) => r !== relPathFor(kind, name) && r.toLowerCase() === rel.toLowerCase()),
      asOpened: (rel) => !hashes.has(rel) || seenVersions.has(versionKey(rel, hashes.get(rel)!)),
      users: autosUsingPath(autos, name),
    };
  });
}

/** Writes a file and reads it back; throws when the location does not hold exactly this text. */
async function writeChecked(backend: Backend, rel: string, text: string): Promise<string> {
  const hash = await backend.write(rel, text);
  if ((await backend.read(rel)) !== text) throw new Error(`${rel} was not stored as it was written`);
  return hash;
}

/**
 * Renames a stored file; `here` renames it in the editor and returns its new key.  At every moment the location holds a
 * full copy.  An error says what is there.
 */
async function renameStored(backend: Backend, e: DocEntry, newName: string, cleanAutos: string[], here: () => FileKey): Promise<void> {
  const from = relPathFor(e.kind, e.name);
  const rel = relPathFor(e.kind, newName);
  const textAs = (name: string) => serializeDoc(e.kind, { ...e.doc, name });
  const text = textAs(newName);
  let left = '';
  const discard = async (name: string) => {
    const at = relPathFor(e.kind, name);
    await backend.remove(at).catch(async () => {
      const rels = await backend.list().catch(() => null);
      if (!rels || rels.includes(at)) left = `A copy named “${name}” may still be there`;
    });
  };
  /** A new file next to the old one; one that did not arrive whole is removed again. */
  const writeBeside = async (name: string) => {
    try {
      return await writeChecked(backend, relPathFor(e.kind, name), textAs(name));
    } catch (err) {
      await discard(name);
      throw err;
    }
  };
  const saveAutos = () => writeKeys(backend, cleanAutos.map((a) => fileKey('auto', a)).filter((k) => st().files[k]?.dirty));
  try {
    const rels = await backend.list();
    const has = (r: string) => rels.find((x) => x !== from && x.toLowerCase() === r.toLowerCase());
    const other = has(rel);
    if (other) throw new Error(`“${nameOf(other)}” is already there. Choose another name`);

    if (!sameButCapitals(from, rel)) {
      const hash = await writeBeside(newName);
      st().markSaved(here(), text, hash);
      left = `“${newName}” is saved, and “${e.name}” is still there too`;
      await saveAutos();
      // Last, so a rename that stops partway leaves no auto without its path.
      await backend.remove(from);
      return;
    }

    if (backend.rename) {
      const hash = await backend.rename(from, rel);
      const to = here();
      // The renamed file still has its old text.
      st().markSaved(to, e.savedJson ?? '', hash);
      left = `The file is named “${newName}” now, but its new text is not saved. Save to try again`;
      st().markSaved(to, text, await writeChecked(backend, rel, text));
    } else {
      // The robot cannot rename, and one of the two names may replace the other: go through a third one.
      const before = await backend.read(from);
      const copy = copyName(newName, (n) => !!nameTakenBy(st(), e.kind, n) || !isValidName(n) || !!has(relPathFor(e.kind, n)));
      await writeBeside(copy);
      try {
        await backend.remove(from);
      } catch (err) {
        if ((await backend.read(from).catch(() => null)) === before) await discard(copy);
        else {
          here();
          left = `“${newName}” is not saved. A full copy is on the robot as “${copy}”`;
        }
        throw err;
      }
      const to = here();
      left = `“${newName}” is not saved. A full copy is on the robot as “${copy}”. Save to try again`;
      st().markSaved(to, text, await writeChecked(backend, rel, text));
      left = '';
      await discard(copy);
      if (left) notify(`${left}. You can delete it.`, 'warn');
    }
    left = `“${newName}” is saved, but not every auto that uses it. Save to try again`;
    await saveAutos();
  } catch (err) {
    throw new Error(left ? `${errText(err).replace(/\.$/, '')}. ${left}` : errText(err));
  }
}

export async function renameFile(key: FileKey): Promise<FileKey | null> {
  const s = st();
  const e = s.files[key];
  if (!e) return null;
  const name = await askText({ title: `Rename ${e.kind}`, label: 'Name', initial: e.name, okLabel: 'Rename', validate: nameError(e.kind, e.name) });
  if (name === null || name.trim() === e.name) return null;
  const newName = name.trim();
  const wasStored = !!s.savedHashes[key];
  // Autos that use the path and were saved before: saved again with the new reference.
  const cleanAutos =
    e.kind === 'path'
      ? (Object.values(s.files) as DocEntry[])
          .filter((a) => a.kind === 'auto' && !a.dirty && !!s.savedHashes[fileKey('auto', a.name)])
          .map((a) => a.name)
      : [];
  if (wasStored && s.location.kind === 'robot') {
    const robot = await robotUses(e.kind, e.name);
    if (!robot) return null;
    if (robot.has(relPathFor(e.kind, newName))) {
      notify(`The robot already has ${e.kind === 'path' ? 'a path' : 'an auto'} named ${newName}. Choose another name.`, 'err');
      return null;
    }
    const newer = [relOf(key), ...cleanAutos.map((a) => relPathFor('auto', a))].filter((rel) => !robot.asOpened(rel));
    if (newer.length) {
      notify(`${listText(newer)} changed on the robot since you opened ${newer.length === 1 ? 'it' : 'them'}. Open the robot's files again, then rename.`, 'err');
      return null;
    }
    const left = robot.users.filter((a) => !cleanAutos.includes(a));
    if (left.length) {
      const one = left.length === 1;
      const ok = await askConfirm({
        title: `Rename ${e.name} on the robot?`,
        message: `On the robot, ${capped(left.map((a) => `“${a}”`))} still ${one ? 'uses' : 'use'} the old name, and would stop working until you save ${one ? 'it' : 'them'} with the new one.`,
        okLabel: 'Rename anyway',
        danger: true,
        focusCancel: true,
      });
      if (!ok) return null;
    }
  }
  let to: FileKey | null = null;
  const here = () => {
    to = st().renameFile(key, newName);
    if (!to) throw new Error(`${newName} is taken`);
    return to;
  };
  const backend = backendFor(s.location);
  await withBusy('Renaming…', `Could not finish renaming ${e.name}`, async () => (backend && wasStored ? renameStored(backend, st().files[key] ?? e, newName, cleanAutos, here) : void here()));
  return to;
}

export async function deleteFile(key: FileKey): Promise<boolean> {
  const s = st();
  const e = s.files[key];
  if (!e) return false;
  const open = e.kind === 'path' ? autosUsingPath((Object.values(s.files) as DocEntry[]).filter((a) => a.kind === 'auto').map((a) => ({ name: a.name, doc: a.doc as KAuto })), e.name) : [];
  const stored = !!s.savedHashes[key];
  const onRobot = stored && s.location.kind === 'robot';
  const robot = onRobot ? await robotUses(e.kind, e.name) : null;
  if (onRobot && !robot) return false;
  const users = [...new Set([...open, ...(robot?.users ?? [])])].sort((a, b) => a.localeCompare(b));
  const newer = robot && !robot.asOpened(relOf(key)) ? 'The robot’s copy changed since you opened it. ' : '';
  const where =
    !stored ? 'It was never saved, so it cannot be restored.' : s.location.kind === 'robot' ? 'It is removed from the robot.' : `The file goes to the ${osWord('trash')}, where you can restore it.`;
  const ok = await askConfirm({
    title: `Delete ${e.name}?`,
    message: `${users.length ? `Used by ${listText(users)}: ${users.length === 1 ? 'that auto' : 'those autos'} will show a missing path. ` : ''}${newer}${where}`,
    okLabel: 'Delete',
    danger: true,
  });
  if (!ok) return false;
  const backend = backendFor(s.location);
  if (backend && stored) {
    const r = await withBusy('Deleting…', 'Could not delete', async () => {
      await backend.remove(relOf(key));
      return true;
    });
    if (!r) return false;
  }
  st().removeFile(key);
  return true;
}

// ------------------------------------------------------------------------------------------------ import / export

function pickFiles(accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = true;
    input.style.display = 'none';
    let done = false;
    const finish = (f: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      if (isElectron) void native.dialog.fileInput(false).catch(() => undefined);
      resolve(f);
    };
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    if (isElectron) void native.dialog.fileInput(true).catch(() => undefined);
    input.click();
  });
}

/** One .kpath, .kauto, or kinetic.project.json file (renamed when its name is taken). */
async function importKineticText(fileName: string, text: string): Promise<void> {
  const r = parseImported(fileName, text);
  if ('error' in r) {
    notify(`Could not import ${fileName}: ${r.error}`, 'err');
    return;
  }
  if (r.kind === 'project') {
    const ok = await askConfirm({
      title: 'Replace the project settings?',
      message: 'The robot, constraints, field, controller, and no-go area settings are replaced by the imported ones. Undo brings them back.',
      okLabel: 'Replace',
    });
    if (ok) st().replaceProject(r.doc as KProject);
    return;
  }
  const doc = r.doc as KPath | KAuto;
  const stem = baseName(fileName).replace(/\.[^.]+$/, '');
  const base = isValidName(doc.name) ? doc.name : sanitizeName(stem, r.kind === 'path' ? 'Imported path' : 'Imported auto');
  const name = uniqueName(st(), r.kind, base);
  st().addFile({ kind: r.kind, name, doc: { ...doc, name }, savedJson: null, origin: 'import' }, { activate: true });
  notify(name === base ? `Imported ${name}. Save to keep it.` : `Imported as ${name} (the name was taken). Save to keep it.`, 'ok');
  if (r.kind === 'path' && (doc as KPath).frame !== st().project.frame)
    notify(`${name} is drawn in the ${(doc as KPath).frame === 'ftc' ? 'FTC' : 'Pedro'} frame; the project uses the other one. It is converted when the robot runs it.`, 'info');
}

/** The PathPlanner and Choreo files waiting in the import dialog (panels/ImportDialog.tsx), or null when it is closed. */
export const useImportRequest = create<{ id: number; sources: ImportSource[] | null }>(() => ({ id: 0, sources: null }));

export function closeImport(): void {
  useImportRequest.setState({ sources: null });
}

/** What the import dialog's files become with these field options (nothing is applied). */
export function importPlan(sources: readonly ImportSource[], choice: ImportFieldChoice): ImportPlan {
  const s = st();
  return planPathPlannerImport(sources, choice, { project: s.project, taken: (kind, name) => !!nameTakenBy(s, kind, name), hasPath: (name) => !!s.files[fileKey('path', name)] });
}

/**
 * Adds what the import dialog showed: the project changes (robot settings, no-go areas, linked waypoints) as one
 * undoable edit, then the paths and autos as unsaved files (taken names were renamed by the plan, never overwritten).
 * Opens the first auto, else the first path.  Returns false when nothing could be imported.
 */
export function applyImport(sources: readonly ImportSource[], choice: ImportFieldChoice): boolean {
  const plan = importPlan(sources, choice);
  if (!plan.summary) return false;
  if (plan.project) st().replaceProject(plan.project);
  let firstPath: FileKey | null = null;
  let firstAuto: FileKey | null = null;
  let files = 0;
  for (const p of plan.paths) {
    const key = st().addFile({ kind: 'path', name: p.name, doc: p, savedJson: null, origin: 'import' });
    if (key) files++;
    firstPath = firstPath ?? key;
  }
  for (const a of plan.autos) {
    const key = st().addFile({ kind: 'auto', name: a.name, doc: a, savedJson: null, origin: 'import' });
    if (key) files++;
    firstAuto = firstAuto ?? key;
  }
  const open = firstAuto ?? firstPath;
  if (open) st().setActive(open);
  notify(`Imported ${plan.summary} from ${importToolsLabel(sources.map((x) => x.kind))}. Save to keep ${files === 1 && !plan.project ? 'it' : 'them'}.`, 'ok');
  return true;
}

/**
 * Imports the picked files: Kinetic files (.kpath, .kauto, kinetic.project.json) one by one as before; PathPlanner
 * files (.path, .auto, settings.json, navgrid.json) and Choreo files (.chor, .traj) together through the import dialog,
 * which asks how the source field sits on the project's (and how Choreo trajectories come in) and shows what each file
 * becomes before anything changes.  A PathPlanner auto with choreoAuto: true needs its .traj files
 * in the same import.
 */
export async function importFile(): Promise<void> {
  const files = await pickFiles(IMPORT_ACCEPT);
  if (!files.length) return;
  const sources: ImportSource[] = [];
  for (const f of files) {
    if (f.size > 1048576) {
      notify(`${f.name} is larger than 1 MB.`, 'err');
      continue;
    }
    const text = await f.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const kind = detectImportKind(f.name, json);
    if (isKineticKind(kind)) await importKineticText(f.name, text);
    else sources.push({ fileName: f.name, kind, json });
  }
  if (!sources.length) return;
  if (sources.every((x) => importKindProblem(x.kind) !== null)) {
    for (const x of sources) notify(`Could not import ${x.fileName}: ${importKindProblem(x.kind)}`, 'err');
    return;
  }
  useImportRequest.setState((r) => ({ id: r.id + 1, sources }));
}

/** Saves a copy of one file (or the project file) where the user chooses. */
export async function exportFile(key: HistoryKey): Promise<void> {
  const text = textOf(key);
  if (text === null) return;
  const fileName = relOf(key).replace(/^.*\//, '');
  if (isElectron) {
    const ext = fileName.replace(/^.*\./, '');
    const target = await native.dialog
      .saveFile('Export a copy', fileName, [{ name: ext === 'json' ? 'Kinetic project' : ext === 'kpath' ? 'Kinetic path' : 'Kinetic auto', extensions: [ext] }])
      .catch(() => null);
    if (!target) return;
    try {
      await native.fs.writeText(target, text);
      notify(`Exported ${fileName}.`, 'ok', { timeoutMs: 2500 });
    } catch (e) {
      notify(`Could not export: ${errText(e)}`, 'err');
    }
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ------------------------------------------------------------------------------------------------ export for PathPlanner

/** True while the "Export for PathPlanner" dialog (panels/ImportDialog.tsx ExportHost) is open. */
export const useExportRequest = create<{ id: number; open: boolean }>(() => ({ id: 0, open: false }));

export function openPathPlannerExport(): void {
  useExportRequest.setState((r) => ({ id: r.id + 1, open: true }));
}

export function closePathPlannerExport(): void {
  useExportRequest.setState({ open: false });
}

let motorCatalog: ReturnType<typeof parseMotorCatalog>['motors'] | null = null;
const catalogMotors = () => (motorCatalog ??= parseMotorCatalog(catalogJson).motors);

/** The files an export for PathPlanner would write, from the editor as it is (unsaved changes included). */
export function pathPlannerExportPlan(choice: ExportChoice): ExportPlan {
  const s = st();
  return planPathPlannerExport(s.project, Object.values(allPaths(s)), choice, catalogMotors());
}

/** The folder of the last export this session (the folder dialog opens there). */
let lastExportFolder: string | undefined;

/**
 * Writes the export plan's files into a folder the user picks (PathPlanner's own folder, the one that holds
 * settings.json, navgrid.json, and paths/).  Files already there are never replaced without asking: the user replaces
 * them (the old copies go to the trash first), keeps them and writes only the new files, or cancels.  Returns true
 * when the files were written (or the user chose to keep every existing one).
 */
export async function writePathPlannerExport(choice: ExportChoice): Promise<boolean> {
  if (!isElectron) {
    notify('Exporting for PathPlanner writes a folder, which needs the Kinetic desktop app.', 'warn');
    return false;
  }
  const plan = pathPlannerExportPlan(choice);
  const files = plan.files.filter((f) => f.text !== null);
  if (!files.length) return false;
  const dir = await native.dialog.openFolder('Choose the PathPlanner folder', lastExportFolder).catch((e) => {
    notify(`Could not open the folder dialog: ${errText(e)}`, 'err');
    return null;
  });
  if (!dir) return false;
  lastExportFolder = dir;
  const at = (rel: string) => joinPath(dir, rel);
  const found = await withBusy('Checking the folder…', 'Could not read the folder', async () => {
    const out: string[] = [];
    for (const f of files) if (await native.fs.exists(at(f.fileName))) out.push(f.fileName);
    return out;
  });
  if (found === null) return false;
  let replace = false;
  if (found.length) {
    const all = found.length === files.length;
    const names = listText(found.map((n) => `“${n}”`));
    const pick = await askChoice<'replace' | 'keep'>({
      title: found.length === 1 ? 'Replace the existing file?' : `Replace ${found.length} existing files?`,
      message: `${names} ${found.length === 1 ? 'is' : 'are'} already in this folder. Replaced files go to the ${osWord('trash')}.`,
      choices: [{ id: 'replace', label: found.length === 1 ? 'Replace it' : 'Replace them', danger: true }, ...(all ? [] : [{ id: 'keep' as const, label: found.length === 1 ? 'Keep it, write the rest' : 'Keep them, write the rest' }])],
    });
    if (pick === null) return false;
    replace = pick === 'replace';
  }
  const toWrite = replace ? files : files.filter((f) => !found.includes(f.fileName));
  const n = await withBusy('Exporting for PathPlanner…', 'Could not export for PathPlanner', async () => {
    let count = 0;
    for (const f of toWrite) {
      const target = at(f.fileName);
      if (replace && found.includes(f.fileName)) await native.fs.trash(target);
      await native.fs.writeText(target, f.text!);
      count++;
    }
    return count;
  });
  if (n === null) return false;
  const folder = baseName(dir.replace(/[\\/]+$/, '')) || dir;
  const kept = files.length - toWrite.length;
  notify(
    `Exported ${n === 1 ? '1 file' : `${n} files`} for PathPlanner to ${folder}.${kept ? ` ${kept === 1 ? 'One file was' : `${kept} files were`} already there and kept.` : ''}`,
    'ok',
  );
  return true;
}

// ------------------------------------------------------------------------------------------------ recovery drafts

interface Drafts {
  savedAt: number;
  location: StorageLocation;
  project: string | null;
  files: { kind: FileKind; name: string; text: string }[];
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
      files: (Object.values(s.files) as DocEntry[])
        .filter((e) => e.dirty)
        .map((e) => ({ kind: e.kind, name: e.name, text: serializeDoc(e.kind, e.doc) })),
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
function offerDrafts(loc: StorageLocation): void {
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

function restoreDrafts(d: Drafts): void {
  let restored = 0;
  if (d.project) {
    const r = parseProjectText(d.project);
    if (r.ok) {
      st().replaceProject(r.value);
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
    } else {
      const name = nameTakenBy(st(), f.kind, f.name, f.name) ? uniqueName(st(), f.kind, f.name) : f.name;
      st().addFile({ kind: f.kind, name, doc: r.value, savedJson: null, origin: 'new' });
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


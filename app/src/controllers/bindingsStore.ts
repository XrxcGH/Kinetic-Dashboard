// The live bindings (CONTROLLERS-SPEC section 3.4): ControlsSettings in the app setting `controls` (every window shares
// it; it survives reinstalls), migrated from absent to version 1, saved 300 ms after the last edit; the profile and map
// shown; and the project copy controls.json (Q4: read back on page load, a dry run then Apply to save, tombstones for
// deleted profiles, unconfirmed guesses kept on this laptop).  Every edit is a pure function in bindingsModel.ts; the
// file format is bindingsIO.ts.
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { ControlsWriteResult } from '@shared/ipc';
import type { TunableField } from '@shared/protocol';
import type { Binding, ControlMap, ControlProfile, ControlsProjectFile, ControlsSettings } from './types';
import { autoFileHash } from '@shared/protocol';
import { getAppSetting, setAppSetting, useAppSetting, useProjectDir } from '../lib/appSettings';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { plural } from '../lib/text';
import { notify } from '../components/toast';
import { useRobot } from '../robot/store';
import { activeOpModeName } from '../robot/selectors';
import {
  CONTROLS_KEY, CONTROLS_REMOVED_KEY, chooseMap, chooseProfile, deleteBinding as deleteBindingPure, deleteProfile as deleteProfilePure,
  emptySettings, ensureProfile, migrateControls, normalizeRemoved, restoreBinding, upsertBinding, userEdit,
} from './bindingsModel.ts';
import { mergeProjectProfiles, parseProjectFile, projectDiff, projectFileText } from './bindingsIO.ts';
import { isControlEnum, suggestFromTunables, type TunableSuggestion } from './importTunables.ts';
import {
  CONTROL_MAP_ROLE, controlMapTopics, fallbackRobotOpMode, matchRobotMap, mergedView, robotBindings, robotLabeledOpModes, robotMaps, type RobotFallback, type RobotMap,
  type ViewRow,
} from './importRobot.ts';

/** none: no project folder (or not the desktop app); saved; changed: "Not saved to project"; stale: the file changed outside Kinetic. */
export type ProjectStatus = 'none' | 'saved' | 'changed' | 'stale';

export const PROJECT_STATUS_TEXT: Record<Exclude<ProjectStatus, 'none'>, string> = {
  saved: 'Saved to project',
  changed: 'Not saved to project',
  stale: 'Project file changed outside Kinetic',
};

export const SAVE_DEBOUNCE_MS = 300;

interface ProjectState {
  status: ProjectStatus;
  /** The project folder these fields describe. */
  dir: string;
  /** autoFileHash and text of controls.json when Kinetic last read or wrote it (null = no file). */
  hash: string | null;
  text: string | null;
  /** Why the file could not be read or merged, if it could not. */
  error: string | null;
}

interface ControlsState {
  loaded: boolean;
  settings: ControlsSettings;
  /** This laptop's tombstones (profile id → delete time); written into controls.json on the next save. */
  removed: Record<string, number>;
  /** The map chosen in the OpMode picker, per profile (this session). */
  chosenMap: Record<string, string>;
  project: ProjectState;
}

const NO_PROJECT: ProjectState = { status: 'none', dir: '', hash: null, text: null, error: null };

export const useControlsStore = create<ControlsState>(() => ({
  loaded: false,
  settings: emptySettings(),
  removed: {},
  chosenMap: {},
  project: NO_PROJECT,
}));

let loading: Promise<void> | null = null;

/** Loads the app setting once (absent → an empty version 1 setting). */
export function loadControls(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const [raw, removed] = await Promise.all([getAppSetting<unknown>(CONTROLS_KEY), getAppSetting<unknown>(CONTROLS_REMOVED_KEY)]);
    useControlsStore.setState({ loaded: true, settings: migrateControls(raw), removed: normalizeRemoved(removed) });
  })();
  return loading;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const { settings, removed } = useControlsStore.getState();
    void setAppSetting(CONTROLS_KEY, settings);
    void setAppSetting(CONTROLS_REMOVED_KEY, removed);
  }, SAVE_DEBOUNCE_MS);
}

/** Saves a pending edit now (the page calls it on unmount). */
export function flushControls(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const { settings, removed } = useControlsStore.getState();
  void setAppSetting(CONTROLS_KEY, settings);
  void setAppSetting(CONTROLS_REMOVED_KEY, removed);
}

/** File text as Kinetic writes it: no BOM, LF line ends (git for Windows checks files out with CRLF by default). */
export function normalizeFileText(t: string): string {
  return t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function projectStatusFor(p: ProjectState, settings: ControlsSettings, removed: Record<string, number>): ProjectStatus {
  if (!p.dir || p.status === 'none' || p.status === 'stale') return p.status;
  if (p.text == null) return settings.profiles.length ? 'changed' : 'saved';
  return projectFileText(settings, removed) === normalizeFileText(p.text) ? 'saved' : 'changed';
}

/** Applies a pure edit to the live settings and schedules the save. */
export function updateControls(fn: (s: ControlsSettings, removed: Record<string, number>) => { settings: ControlsSettings; removed?: Record<string, number> }): void {
  const st = useControlsStore.getState();
  const r = fn(st.settings, st.removed);
  if (r.settings === st.settings && (r.removed ?? st.removed) === st.removed) return;
  const removed = r.removed ?? st.removed;
  useControlsStore.setState({ settings: r.settings, removed, project: { ...st.project, status: projectStatusFor(st.project, r.settings, removed) } });
  scheduleSave();
}

// ------------------------------------------------------------------------------------------------ hooks

/** The settings (loads them on first use). */
export function useControlsSettings(): ControlsSettings {
  useEffect(() => {
    void loadControls();
  }, []);
  return useControlsStore((s) => s.settings);
}

/** The running OpMode's name (Robot/OpMode), or null. */
export function useActiveOpMode(): string | null {
  return useRobot((s) => activeOpModeName(s.opModeState));
}

/** The connected robot's name (hello.robot.name), or null. */
export function useRobotName(): string | null {
  return useRobot((s) => s.hello?.robot?.name ?? null);
}

/** The profile and map the page shows (section 3.4); null before the first edit creates one. */
export function useActiveSelection(): { profile: ControlProfile | null; map: ControlMap | null; robotName: string | null; activeOpMode: string | null } {
  const settings = useControlsSettings();
  const robotName = useRobotName();
  const activeOpMode = useActiveOpMode();
  const chosen = useControlsStore((s) => s.chosenMap);
  const profile = chooseProfile(settings, robotName);
  const map = chooseMap(profile, profile ? chosen[profile.id] : null, activeOpMode);
  return { profile, map, robotName, activeOpMode };
}

/** App setting: the last labeled OpMode run on each robot (robot name → OpMode name). */
export const LAST_OPMODE_KEY = 'controlsLastOpMode';

// Remember the last OpMode run on each robot whose buttons the robot labels, wherever it was started from, so the page
// can open on its labels while no OpMode runs.  Live connections only (not a replay).
if (typeof window !== 'undefined') {
  let last: string | null = null;
  useRobot.subscribe((s) => {
    const name = s.source === 'live' ? activeOpModeName(s.opModeState) : null;
    const robot = s.hello?.robot?.name;
    if (!name || !robot) {
      // checked again on the next run (the robot may label it by then)
      if (!name) last = null;
      return;
    }
    const key = `${robot}\n${name}`;
    if (key === last) return;
    last = key;
    if (!robotLabeledOpModes(robotMaps(s.topics, s.values)).includes(name)) return;
    // read the saved settings first, so another robot's entry is not lost before they load
    void getAppSetting<Record<string, string>>(LAST_OPMODE_KEY).then((saved) => {
      const all = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
      if (all[robot] !== name) void setAppSetting(LAST_OPMODE_KEY, { ...all, [robot]: name });
    });
  });
}

/** The last labeled OpMode run on this robot, or null. */
export function useLastOpMode(robotName: string | null): string | null {
  const [all] = useAppSetting<Record<string, string> | null>(LAST_OPMODE_KEY, null);
  const v = robotName && all && typeof all === 'object' ? all[robotName] : undefined;
  return typeof v === 'string' && v ? v : null;
}

/** Every control map the robot publishes (Kinetic.controls); re-renders only when one of them changes. */
export function useRobotMaps(): RobotMap[] {
  const topics = useRobot(useShallow((s) => controlMapTopics(s.topics)));
  const values = useRobot(useShallow((s) => topics.map((t) => s.values[t])));
  return useMemo(() => robotMaps(Object.fromEntries(topics.map((t) => [t, { meta: { role: CONTROL_MAP_ROLE } }])), Object.fromEntries(topics.map((t, i) => [t, values[i]]))), [topics, values]);
}

export interface LabelsChoice {
  /** An OpMode the robot labels, picked under Labels (this session); it wins over the running OpMode. */
  pick?: string | null;
  /** Follow the running OpMode (no map picked): with none running, show fallbackRobotOpMode's labels. */
  follow?: boolean;
  lastRun?: string | null;
  /** TeleOps in Driver Station order. */
  teleOps?: readonly string[];
}

/**
 * The rows the page shows for a map (section 3.4): its own bindings, the robot's labels for the same OpMode where the
 * map has none ("From robot"), and unconfirmed guesses.  robot = the matched robot map, for "Import from robot".
 * fallback: the OpMode whose labels show while none runs (the robot sends no map for every OpMode).
 */
export function useMergedView(
  map: ControlMap | null,
  activeOpMode: string | null,
  choice: LabelsChoice = {},
): { rows: ViewRow[]; robot: RobotMap | null; robotMaps: RobotMap[]; fallback: RobotFallback | null } {
  const maps = useRobotMaps();
  const { pick, follow, lastRun, teleOps } = choice;
  return useMemo(() => {
    // a picked robot OpMode does not mix in a saved map that belongs to another OpMode
    const base = pick && map?.opMode && map.opMode !== pick ? null : map;
    const opMode = base?.opMode ?? (pick || activeOpMode || null);
    const fallback = !opMode && follow ? fallbackRobotOpMode(maps, lastRun, teleOps ?? []) : null;
    const robot = matchRobotMap(maps, opMode ?? fallback?.opMode, base?.opMode ? base.name : null);
    return { rows: mergedView(base, robot ? robotBindings(robot) : []), robot, robotMaps: maps, fallback };
  }, [maps, map, activeOpMode, pick, follow, lastRun, teleOps]);
}

/**
 * "Suggest from tunables": suggestions from the robot's gamepad-button enum fields, with each field's Javadoc as the
 * note when a project folder is set in the desktop app (source.fieldDocs; silently none otherwise).
 */
export async function tunableSuggestions(fields: readonly TunableField[], projectDir: string): Promise<TunableSuggestion[]> {
  const candidates = fields.filter(isControlEnum);
  const docs: Record<string, string> = {};
  if (isElectron && projectDir && candidates.length) {
    try {
      const list = await native.source.fieldDocs(projectDir, [...new Set(candidates.map((f) => f.className))]);
      const dots = (s: string) => s.replace(/\$/g, '.');
      const simple = (s: string) => dots(s).split('.').pop() ?? s;
      for (const f of candidates) {
        const d =
          list.find((x) => dots(x.className) === dots(f.className) && x.field === f.name) ??
          list.find((x) => simple(x.className) === simple(f.className) && x.field === f.name);
        if (d?.doc) docs[f.id] = d.doc;
      }
    } catch {
      /* no notes */
    }
  }
  return suggestFromTunables(candidates, docs);
}

/** The OpMode picker's choice for a profile (null = follow the active OpMode). */
export function chooseMapFor(profileId: string, mapId: string | null): void {
  const chosen = { ...useControlsStore.getState().chosenMap };
  if (mapId) chosen[profileId] = mapId;
  else delete chosen[profileId];
  useControlsStore.setState({ chosenMap: chosen });
}

// ------------------------------------------------------------------------------------------------ edits that need context

/**
 * Saves a binding as the user's (source user, confirmed).  With no profile yet, creates "My robot" (or the robot's
 * name) with its "All TeleOps" map first.  Returns where it went.
 */
export function saveUserBinding(target: { profileId?: string | null; mapId?: string | null }, b: Binding, robotName: string | null, activeOpMode: string | null): { profileId: string; mapId: string } {
  let out = { profileId: '', mapId: '' };
  updateControls((s) => {
    const now = Date.now();
    let settings = s;
    let profile = target.profileId ? s.profiles.find((p) => p.id === target.profileId) ?? null : null;
    if (!profile) {
      const e = ensureProfile(s, robotName, now);
      settings = e.settings;
      profile = e.profile;
    }
    const map = (target.mapId && profile.maps.find((m) => m.id === target.mapId)) || chooseMap(profile, null, activeOpMode);
    if (!map) return { settings };
    out = { profileId: profile.id, mapId: map.id };
    return { settings: upsertBinding(settings, profile.id, map.id, userEdit(b), now) };
  });
  return out;
}

/** Deletes a binding with a "Binding deleted · Undo" toast. */
export function deleteBindingWithUndo(profileId: string, mapId: string, bindingId: string): void {
  let removed: { binding: Binding; index: number } | null = null;
  updateControls((s) => {
    const r = deleteBindingPure(s, profileId, mapId, bindingId, Date.now());
    removed = r.removed;
    return { settings: r.settings };
  });
  const gone = removed;
  if (!gone) return;
  notify('Binding deleted', 'info', {
    action: { label: 'Undo', onClick: () => updateControls((s) => ({ settings: restoreBinding(s, profileId, mapId, gone, Date.now()) })) },
  });
}

/** Deletes a profile and records its tombstone. */
export function deleteProfileRecorded(profileId: string): void {
  updateControls((s, removed) => deleteProfilePure(s, removed, profileId, Date.now()));
}

// ------------------------------------------------------------------------------------------------ project copy (Q4)

/** The project folder the page uses for controls.json ('' outside the desktop app or with none set). */
export function useControlsProjectDir(): string {
  const [dir] = useProjectDir();
  return isElectron ? dir : '';
}

function setProject(patch: Partial<ProjectState>): void {
  useControlsStore.setState((s) => ({ project: { ...s.project, ...patch } }));
}

/**
 * Reads controls.json and merges it into the app settings copy (on page mount).  A toast says what changed, only when
 * something did.  No project folder: status none.
 */
let loadSeq = 0;

export async function loadProjectCopy(projectDir: string): Promise<void> {
  // the project folder can change while a read is in flight: only the newest call may set the state
  const token = ++loadSeq;
  await loadControls();
  if (token !== loadSeq) return;
  if (!isElectron || !projectDir) {
    setProject({ ...NO_PROJECT });
    return;
  }
  let read: Awaited<ReturnType<typeof native.controls.read>>;
  try {
    read = await native.controls.read(projectDir);
  } catch (e) {
    if (token !== loadSeq) return;
    // no chip (nothing is known about the file), so say why once instead of leaving the user guessing
    const error = ipcErrorText(e);
    setProject({ status: 'none', dir: projectDir, hash: null, text: null, error });
    notify(`Could not read controls.json: ${error}`, 'warn');
    return;
  }
  if (token !== loadSeq) return;
  if (!read) {
    const { settings, removed } = useControlsStore.getState();
    const project: ProjectState = { status: 'saved', dir: projectDir, hash: null, text: null, error: null };
    useControlsStore.setState({ project: { ...project, status: projectStatusFor(project, settings, removed) } });
    return;
  }
  const parsed = parseProjectFile(read.text);
  if (!parsed.ok) {
    setProject({ status: 'stale', dir: projectDir, hash: read.hash, text: read.text, error: parsed.error });
    notify(parsed.error, 'warn');
    return;
  }
  const st = useControlsStore.getState();
  const merged = mergeProjectProfiles(st.settings, parsed.value, st.removed);
  const project: ProjectState = { status: 'saved', dir: projectDir, hash: read.hash, text: read.text, error: null };
  useControlsStore.setState({
    settings: merged.changed.length ? merged.settings : st.settings,
    removed: merged.removed,
    project: { ...project, status: projectStatusFor(project, merged.changed.length ? merged.settings : st.settings, merged.removed) },
  });
  if (merged.changed.length) {
    scheduleSave();
    notify(`Loaded ${plural(merged.changed.length, 'profile')} from the project (controls.json)`, 'info');
  }
}

/** Re-reads the file's hash: a change Kinetic did not make turns the status to stale. */
export async function checkProjectFile(): Promise<void> {
  const { project } = useControlsStore.getState();
  if (!isElectron || !project.dir) return;
  try {
    const read = await native.controls.read(project.dir);
    const hash = read?.hash ?? null;
    if (hash !== project.hash) setProject({ status: 'stale' });
  } catch {
    /* keep the status */
  }
}

export interface PreparedSave {
  dir: string;
  result: ControlsWriteResult;
  /** The text Apply writes. */
  text: string;
  /** What changes, by profile name. */
  diff: { added: string[]; changed: string[]; removed: string[] };
  /** autoFileHash of the file's bytes the dry run saw (null = no file; from the main process): the stale check for Apply. */
  baseHash: string | null;
  /** Profiles merged in from the file before the preview (changed in the project since the page read it). */
  loaded: string[];
}

/**
 * "Save to project…": the dry run (nothing is written) for ProjectSaveDialog.  The file as it is NOW is merged in first
 * (a teammate's profiles and newer edits that arrived with git since the page read it), so a save never drops them.
 */
export async function prepareProjectSave(projectDir: string): Promise<PreparedSave> {
  const st = useControlsStore.getState();
  let text = projectFileText(st.settings, st.removed);
  let result = await native.controls.write(projectDir, text, { dryRun: true });
  let before: ControlsProjectFile | null = null;
  let loaded: string[] = [];
  if (result.before != null) {
    const p = parseProjectFile(result.before);
    if (p.ok) {
      before = p.value;
      const m = mergeProjectProfiles(st.settings, p.value, st.removed);
      const merged = projectFileText(m.settings, m.removed);
      if (merged !== text) {
        loaded = m.changed;
        const settings = m.changed.length ? m.settings : st.settings;
        useControlsStore.setState({
          settings,
          removed: m.removed,
          project: { status: 'changed', dir: projectDir, hash: result.baseHash, text: result.before, error: null },
        });
        scheduleSave();
        text = projectFileText(settings, m.removed);
        result = await native.controls.write(projectDir, text, { dryRun: true });
        const again = result.before != null ? parseProjectFile(result.before) : null;
        before = again?.ok ? again.value : null;
      }
    }
  }
  const after = parseProjectFile(text);
  const diff = after.ok ? projectDiff(before, after.value) : { added: [], changed: [], removed: [] };
  return { dir: projectDir, result, text, diff, baseHash: result.baseHash, loaded };
}

/**
 * Apply: writes the dry run's text, refused (stale: true, nothing written) when the file changed since the dry run.
 * The old file is kept as controls.json.kinetic-bak by the main process.
 */
export async function applyProjectSave(prepared: PreparedSave): Promise<ControlsWriteResult> {
  const result = await native.controls.write(prepared.dir, prepared.text, { dryRun: false, baseHash: prepared.baseHash });
  if (result.stale) {
    setProject({ status: 'stale' });
    return result;
  }
  if (result.written) {
    const { settings, removed } = useControlsStore.getState();
    const project: ProjectState = { status: 'saved', dir: prepared.dir, hash: autoFileHash(result.after), text: result.after, error: null };
    useControlsStore.setState({ project: { ...project, status: projectStatusFor(project, settings, removed) } });
  }
  return result;
}

/** The project chip's state (re-renders when it changes). */
export function useProjectStatus(): ProjectState {
  return useControlsStore((s) => s.project);
}

// The optimizer panel's state: which file it is open for, the running search, and its result.  Nothing here changes a
// file but `apply`.  A change of any file while a search runs or a result waits (undo, sync, import) throws the result
// away.  The field and the timeline show the result through `shownState`.
import { create } from 'zustand';
import type { KAuto, KPath, KProject } from '@shared/protocol';
import { notify, type ToastKind } from '../../../components/toast';
import { activeSeason } from '../../../lib/season';
import { listText } from '../../../lib/text';
import { nameMap, own } from '../../../lib/own';
import { pathNamesOf } from '../../commandTree';
import { onBatchStep, parseFileKey, useAutoBuilder, type AutoBuilderState, type DocEntry, type FileKey, type HistoryKey } from '../../store';
import { startOptimize } from '../client';
import type { OptimizeOptions, OptimizeProgress, OptimizeRequest, OptimizeResult, OptimizeRun, PoseGroup } from '../types';
import { defaultPose, defaultSettings, loadMemory, rememberDone, saveSettings, type PanelSettings, type PoseChoice } from './memory';

export type OptimizerPhase = 'closed' | 'before' | 'running' | 'result' | 'none';

interface OptimizerState {
  phase: OptimizerPhase;
  target: FileKey | null;
  settings: PanelSettings;
  progress: OptimizeProgress | null;
  /** "Stop and show the best" was clicked. */
  finishing: boolean;
  result: OptimizeResult | null;
  /** The person accepts what the result takes from the commands (`lost`). */
  accepted: boolean;
  /** Why the last result is gone. */
  notice: string | null;
}

/** The search and the messages (replaced in tests). */
export const optimizerDeps = { start: startOptimize, notify };
const say = (text: string, kind: ToastKind) => void optimizerDeps.notify(text, kind);

const CLOSED = { phase: 'closed' as const, target: null, progress: null, finishing: false, result: null, accepted: false, notice: null };

export const useOptimizer = create<OptimizerState>(() => ({ ...CLOSED, settings: defaultSettings() }));

let run: OptimizeRun | null = null;
let phaseAt = 0;
/** What the panel was opened from: it gets the focus back. */
let opener: HTMLElement | null = null;

/** A second click must not land on the button that took the place of the first one. */
const SETTLE_MS = 500;
const settled = () => Date.now() - phaseAt >= SETTLE_MS;

function go(patch: Partial<OptimizerState>) {
  if (patch.phase) phaseAt = Date.now();
  useOptimizer.setState(patch.phase ? { accepted: false, ...patch } : patch);
}

/** A result that takes something from a command needs a yes of its own. */
const needsYes = (o: Pick<OptimizerState, 'result' | 'accepted'>): boolean => !!o.result?.lost?.length && !o.accepted;
export const acceptLosses = (accepted: boolean) => useOptimizer.setState({ accepted });

function stopRun() {
  run?.cancel();
  run = null;
}

/** The result that was on screen when the panel closed: it shows again while the files are the same. */
let kept: { target: FileKey; result: OptimizeResult; files: AutoBuilderState } | null = null;

export const optimizerOpen = (): boolean => useOptimizer.getState().phase !== 'closed';

// ------------------------------------------------------------------------------------------------ open and close

export function openOptimizer(key: FileKey) {
  const s = useAutoBuilder.getState();
  const o = useOptimizer.getState();
  if (!s.files[key] || (o.phase !== 'closed' && o.target === key)) return;
  if (optimizerOpen()) keepResult();
  stopRun();
  if (!optimizerOpen()) opener = document.activeElement as HTMLElement | null;
  if (s.active !== key) s.setActive(key);
  s.setTool('select');
  s.select({ kind: 'none' });
  const again = kept?.target === key && sameDocs(kept.files, useAutoBuilder.getState()) ? kept.result : null;
  if (again) s.setPreview({ playing: false, timeS: 0 });
  go({ ...CLOSED, phase: again ? 'result' : 'before', target: key, settings: loadMemory(s.location).settings, result: again });
}

/** The panel closes with a result that nobody answered: keeps it, and says where it is. */
function keepResult() {
  const { phase, target, result } = useOptimizer.getState();
  if (phase !== 'result' || !result || !target) return;
  kept = { target, result, files: useAutoBuilder.getState() };
  say(`The faster route is not used. Open Optimize on “${parseFileKey(target).name}” to see it again.`, 'info');
}

export function closeOptimizer() {
  if (!optimizerOpen()) return;
  keepResult();
  stopRun();
  go({ ...CLOSED });
  const to = opener;
  opener = null;
  // The path panel's button is mounted again only after this render; the toolbar's is always there.
  requestAnimationFrame(() => {
    const at = document.activeElement;
    if (at && at !== document.body) return;
    (to?.isConnected ? to : document.querySelector<HTMLElement>('.ab-toolbar .ab-optimize-btn'))?.focus();
  });
}

/** The toolbar button: opens the panel, or closes it. */
export function toggleOptimizer(key: FileKey) {
  if (!optimizerOpen()) openOptimizer(key);
  else if (settled()) closeOptimizer();
}

// ------------------------------------------------------------------------------------------------ settings

function setSettings(settings: PanelSettings) {
  useOptimizer.setState({ settings });
  saveSettings(useAutoBuilder.getState().location, settings);
}

export function setOption<K extends keyof OptimizeOptions>(key: K, value: OptimizeOptions[K]) {
  const { settings } = useOptimizer.getState();
  setSettings({ ...settings, options: { ...settings.options, [key]: value } });
}

export function setPose(id: string, patch: Partial<PoseChoice>) {
  const { settings } = useOptimizer.getState();
  setSettings({ ...settings, poses: { ...settings.poses, [id]: { ...(settings.poses[id] ?? defaultPose()), ...patch } } });
}

// ------------------------------------------------------------------------------------------------ the search

function docs(s: Pick<AutoBuilderState, 'files'>): { paths: Record<string, KPath>; autos: Record<string, KAuto> } {
  const paths = nameMap<KPath>();
  const autos = nameMap<KAuto>();
  for (const e of Object.values(s.files) as DocEntry[]) {
    if (e.kind === 'path') paths[e.name] = e.doc as KPath;
    else autos[e.name] = e.doc as KAuto;
  }
  return { paths, autos };
}

/** The search counts tries, not time: a slow computer takes up to twice as long. */
function budgetMs(target: FileKey, autos: Record<string, KAuto>): number {
  const { kind, name } = parseFileKey(target);
  const n = kind === 'auto' && own(autos, name) ? new Set(pathNamesOf(autos[name])).size : 1;
  return Math.min(30000, 5000 * Math.max(1, n));
}

/** Starts the search.  `groups` = the target's poses, so that an old allowance of another pose does not count. */
export function startSearch(groups: PoseGroup[]) {
  const { target, settings, phase } = useOptimizer.getState();
  if (!target || phase === 'running' || !settled()) return;
  const s = useAutoBuilder.getState();
  const { paths, autos } = docs(s);
  const req: OptimizeRequest = {
    project: s.project,
    season: activeSeason().pack,
    paths,
    autos,
    target: parseFileKey(target),
    options: settings.options,
    poses: groups.flatMap((g) => {
      const c = settings.poses[g.id];
      return c?.on && !g.fixedReason ? [{ poseId: g.id, radiusIn: c.radiusIn, heading: c.heading }] : [];
    }),
    budgetMs: budgetMs(target, autos),
  };
  s.setPreview({ playing: false });
  kept = null;
  go({ phase: 'running', progress: null, finishing: false, result: null, notice: null });
  const failed = (e: unknown) => ({ status: 'error', message: `The search failed: ${e instanceof Error ? e.message : String(e)}` }) as OptimizeResult;
  let mine: OptimizeRun;
  try {
    mine = optimizerDeps.start(req, (progress) => {
      if (run === mine) useOptimizer.setState({ progress });
    });
  } catch (e) {
    go({ phase: 'none', result: failed(e) });
    return;
  }
  run = mine;
  const settle = (result: OptimizeResult) => {
    if (run !== mine) return;
    run = null;
    go({ phase: result.status === 'faster' ? 'result' : 'none', result, finishing: false });
    if (result.status === 'faster') useAutoBuilder.getState().setPreview({ playing: false, timeS: 0 });
  };
  mine.done.then(settle, (e) => settle(failed(e)));
}

/** "Stop and show the best". */
export function finishSearch() {
  if (!run || !settled()) return;
  useOptimizer.setState({ finishing: true });
  run.finishNow();
}

/** Back to the settings: Cancel, Discard, and Change settings. */
export function backToSettings(notice: string | null = null) {
  if (!notice && !settled()) return;
  kept = null;
  stopRun();
  go({ phase: 'before', progress: null, finishing: false, result: null, notice });
}

/** "Use this route": one undo step for every file. */
export function applyResult() {
  const o = useOptimizer.getState();
  const { phase, result, target } = o;
  if (phase !== 'result' || !result || !target || !settled() || needsYes(o)) return;
  const s = useAutoBuilder.getState();
  const old = docs(s).paths;
  const head = headline(result, target);
  useOptimizer.setState({ result: null }); // answered: nothing to keep
  closeOptimizer(); // first: the edit below is not a change by somebody else
  s.applyBatch({ target, paths: Object.fromEntries(result.paths.map((c) => [c.name, c.path])), autos: result.autos, project: result.project });
  rememberDone(
    s.location,
    result.project ?? s.project,
    result.paths.filter((c) => own(old, c.name)).map((c) => ({ before: old[c.name], after: c.path, timeS: c.after })),
  );
  const n = result.paths.length;
  say(`${parseFileKey(target).name} now takes ${head.after.toFixed(2)} s, was ${head.before.toFixed(2)} s. Undo brings the old ${n === 1 ? 'route' : 'routes'} back.`, 'ok');
}

/** The old and the new time of the target: an auto's whole length, or the path's. */
export function headline(r: OptimizeResult, target: FileKey): { before: number; after: number } {
  const { kind, name } = parseFileKey(target);
  const own = kind === 'auto' ? r.autoTimes.find((a) => a.name === name) : r.paths.find((p) => p.name === name);
  return own ?? r.paths[0] ?? { before: 0, after: 0 };
}

// ------------------------------------------------------------------------------------------------ the comparison

let overlay: { files: AutoBuilderState['files']; project: KProject; result: OptimizeResult; out: Pick<AutoBuilderState, 'files' | 'project'> } | null = null;

/** The result that waits for an answer, which the field compares with the files. */
export function comparison(): OptimizeResult | null {
  const o = useOptimizer.getState();
  return o.phase === 'result' ? o.result : null;
}

/** Save and Send to robot take the files as they are: says so while a new route waits. */
export function sayRouteWaits(did: 'save' | 'send') {
  if (comparison()) say(`The new route is not ${did === 'save' ? 'saved' : 'sent'}: it is not in your files yet. Click Use this route first.`, 'info');
}

/** The editor's state with the waiting result in place of the files (the same state when there is none). */
export function shownState(s: AutoBuilderState): AutoBuilderState {
  const result = comparison();
  if (!result) return s;
  if (!overlay || overlay.files !== s.files || overlay.project !== s.project || overlay.result !== result) {
    const files = { ...s.files };
    const put = (key: FileKey, doc: KPath | KAuto) => {
      if (files[key]) files[key] = { ...files[key], doc };
    };
    for (const c of result.paths) put(`path:${c.name}`, c.path);
    for (const [name, a] of Object.entries(result.autos)) put(`auto:${name}`, a);
    overlay = { files: s.files, project: s.project, result, out: { files, project: result.project ?? s.project } };
  }
  return { ...s, ...overlay.out };
}

// ------------------------------------------------------------------------------------------------ changes elsewhere

const sameDocs = (a: AutoBuilderState, b: AutoBuilderState): boolean => {
  if (a.project !== b.project) return false;
  if (a.files === b.files) return true;
  const keys = Object.keys(a.files) as FileKey[];
  return keys.length === Object.keys(b.files).length && keys.every((k) => a.files[k].doc === b.files[k]?.doc);
};

useAutoBuilder.subscribe((s, prev) => {
  const { phase, target } = useOptimizer.getState();
  if (phase === 'closed' || !target) return;
  if (s.location !== prev.location) useOptimizer.setState({ settings: loadMemory(s.location).settings });
  if (s.active !== target || !s.files[target]) {
    closeOptimizer();
    if (phase === 'running') say('The search for a faster route stopped, because another file is open.', 'info');
    return;
  }
  if (sameDocs(s, prev)) return;
  if (phase === 'running') backToSettings('A file changed during the search, so the search stopped. Start again.');
  else if (phase === 'result') backToSettings('A file changed, so the faster route was discarded. Start again.');
});

const nameOf = (key: HistoryKey) => (key === 'project' ? 'the project settings' : `“${parseFileKey(key).name}”`);
const quoted = (keys: HistoryKey[]) => listText(keys.map(nameOf));
onBatchStep(({ key, which, moved, edited, kept, later }) => {
  const word = which === 'undo' ? 'Undo' : 'Redo';
  if (!edited.length) {
    if (moved.length > 1) say(`${word} changed ${quoted(moved)} together.`, 'info');
    return;
  }
  const were = edited.length === 1 && edited[0] !== 'project' ? 'was' : 'were';
  const why = `${quoted(edited)} ${were} edited since the optimizer changed them together`;
  if (moved.length) say(`${word} changed only ${nameOf(key)}: ${why}, too often to go back. ${kept.length === 1 ? 'It stays' : `These stay as they are: ${quoted(kept)}. They stay`} with the new route, so check where the routes meet.`, 'warn');
  else say(`${word} changed ${parseFileKey(key as FileKey).kind === 'auto' ? 'no route' : 'nothing'}: ${why}. ${later ? `Use ${word} in ${quoted(edited)} first.` : 'Optimize again for a faster route.'}`, 'warn');
});
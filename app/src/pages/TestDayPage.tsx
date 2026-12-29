// Test Day: runs a markdown checklist (docs/TEST_DAY.md or any other) next to the live robot.
// Each "- [ ]" box gets Pass / Fail / Skip, notes, fill-in blanks, one-click OpMode buttons for the OpModes it names,
// live telemetry for the captions it quotes, and a Capture button that stores the robot's values as evidence.
// Results survive restarts (localStorage) and export as a markdown report into the project's docs/test-results folder.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { checklistText, parseChecklist, type Checklist, type ChecklistItem } from './testday/parse';
import {
  acceptSuggestion, appendCapture, clearSession, emptyResult, freeKey, isStored, isUnstored, loadSession, mergeSessions, moveSession, putOnStep, reportMarkdown, savedSessions, saveSession, stepKeys, suggestionCaptureText, withOthers, withoutGone, type ItemResult,
  type ItemStatus,
  type GoneResult,
  type Session,
} from './testday/session';
import { acceptAllIds, keepSameSuggestions, suggestionsFor, wantsHubReading, type Suggestion } from './testday/suggest';
import { useCheckInput } from './testday/useCheckInput';
import { useSteadyList } from './testday/useSteadyList';
import { useRobot } from '../robot/store';
import { ANY_VALUES, TELEMETRY } from '../robot/contact';
import { batteryTopic, oldSince, useBatteryVolts, useOldSince } from '../robot/selectors';
import { unknownOpModeText, useLastOpMode } from '../robot/lastOpMode';
import { toNumber } from '../robot/history';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { useProjectDir, chooseProjectDir } from '../lib/appSettings';
import { navigate } from '../lib/nav';
import { plural } from '../lib/text';
import { notify, notifyError } from '../components/toast';
import { LastValues } from '../components/LastValues';
import { askChoice, askConfirm } from '../components/Modal';
import { COMPETITION_SETTINGS_PLACE } from '../components/notConnected';
import { browserDownload, fileStamp } from '../lib/files';
import { Icon, type IconName } from '../components/icons';
import { NavIcon } from '../shell/NavIcons';
import { rovingKeyDown, rovingTabIndex, scrollBehavior } from '../lib/a11y';
import { blockHtml, dirOf, handleLink, inlineHtml, joinPath } from './testday/markdown';
import {
  AUTO_NAMES, HAS_BOX, MECH_CHECKS_STEP_RE, PRACTICE_STEP_RE, STARTERS, mechanismBringUpChecklist, starterChecklist, starterFile, type StarterId,
} from './testday/starter';
import { COMPETITION_STEP_RE, selfCheckChecklist } from './testday/selfCheck';
import { MechanismChecks, checksBlankIndexes, checksBlankPatches, newChecksReports, setUpMechanisms } from './testday/MechanismChecks';
import { useMechCards } from './mechanisms/TestCard';
import { GoneResults, goneName } from './testday/GoneResults';
import { ItemCard } from './testday/ItemCard';
import { LivePanel, SwapBar, matchTelemetry, telemetryText } from './testday/LivePanel';
import './testday/unstoredGuard';
import './testday/testday.css';

const TD_FILTERS = ['all', 'todo', 'fail'] as const;

const LAST_FILE_KEY = 'kinetic.testday.file';
/**
 * A checklist without a path: a starter opened without a file (no project folder, or the save dialog cancelled), or a
 * file opened in a browser.  Its text, kept for this app run (or this browser tab), so it is still open after a visit to
 * Practice Match, Drive Tuning, or Mechanisms from the toolbar.
 */
const UNSAVED_KEY = 'kinetic.testday.unsaved';
/** The docs/ file name the unsaved starter is saved as once a project folder is chosen (TEST_DAY.md when missing). */
const UNSAVED_NAME_KEY = 'kinetic.testday.unsavedName';
/**
 * The key of the session of the checklist in UNSAVED_KEY: its file name or title, with a number when another checklist
 * has the same one.  Without it (before 1.9.37), the session is under the title.
 */
const SLOT_KEY = 'kinetic.testday.unsavedSlot';

/** Keeps a checklist without a path open for this app run, or this browser tab. */
function keepOpen(text: string, slot: string, name: string) {
  try {
    sessionStorage.setItem(UNSAVED_KEY, text);
    sessionStorage.setItem(SLOT_KEY, slot);
    sessionStorage.setItem(UNSAVED_NAME_KEY, name);
  } catch {
    // No room: nothing opens by itself later, rather than another checklist's text with these results.
    forgetOpen();
  }
}
function forgetOpen() {
  for (const k of [UNSAVED_KEY, SLOT_KEY, UNSAVED_NAME_KEY]) sessionStorage.removeItem(k);
}

/**
 * The key for the results of a checklist without a path.  Kinetic sees only its name, which the checklist of another
 * robot can have, too: when results are stored for that name, the person says whether they belong to this one.  Null: Cancel.
 */
async function chooseSlot(name: string, title: string): Promise<string | null> {
  // The same title first: that one is the more likely answer.
  const saved = savedSessions(name).sort((a, b) => Number(b.title === title) - Number(a.title === title));
  if (!saved.length) return freeKey(name);
  // Short in a button, which does not wrap: the list above has all of it.
  const label = (s: (typeof saved)[number], max = Infinity) => (s.title.length > max ? `${s.title.slice(0, max - 1).trimEnd()}…` : s.title) + (s.key === name ? '' : s.key.slice(name.length));
  const apart = { id: '', label: 'Start a separate checklist' };
  const go = saved.map((s) => ({ id: s.key, label: `Continue ${label(s, 24)}` }));
  const pick = await askChoice({
    title: 'Continue with saved results?',
    message: (
      <div className="col">
        <span>
          Results are saved for a checklist with the name "{name}". Kinetic cannot tell here whether it is this one or the checklist of another robot. Continue
          only when it is the same checklist of the same robot.
        </span>
        <ul className="td-saved">
          {saved.map((s) => (
            <li key={s.key}>
              <strong>{label(s)}</strong>: {s.results ? plural(s.results, 'step') + ' with results' : 'no results yet'}
              {startedText(s.startedAt)}
            </li>
          ))}
        </ul>
        <span>A separate checklist begins without results, and Kinetic keeps the saved ones.</span>
      </div>
    ),
    // The focus is on the first one, so that Enter never continues with a list of another title.
    choices: saved[0].title === title ? [...go, apart] : [apart, ...go],
  });
  return pick === '' ? freeKey(name) : pick;
}
const startedText = (at: string) => (Number.isNaN(Date.parse(at)) ? '' : `, started ${new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);

const fileName = (path: string) => path.split(/[\\/]/).slice(-2).join('/');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A result that was put on a step, for Undo; kept while Kinetic runs, also after a look at another page. */
interface Put {
  file: string;
  id: string;
  index: number;
  g: GoneResult;
  was: ItemResult;
  now: ItemResult;
}
const puts: Put[] = [];

const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'check', text: 'Pass, Fail, and Skip on every step' },
  { icon: 'pencil', text: 'Notes and fill-in blanks' },
  { icon: 'play', text: 'One-click OpMode controls' },
  { icon: 'camera', text: 'Capture what the robot reported' },
];

/** Whether the first line of a step shows: not above or below the list, nor under the progress card or the bar at the lower edge. */
function stepInView(id: string): boolean {
  const card = document.getElementById(`td-${id}`);
  if (!card) return false;
  const line = (card.querySelector('.testday-item-head') ?? card).getBoundingClientRect();
  let top = document.querySelector('.testday-progress')?.getBoundingClientRect().bottom ?? 0;
  let bottom = document.querySelector('.td-swap-bar')?.getBoundingClientRect().top || window.innerHeight;
  for (let p = card.parentElement; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.display === 'contents' || !/auto|scroll|hidden|clip/.test(s.overflowY)) continue; // contents: no box, in a narrow window
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return line.top >= top - 2 && Math.min(line.bottom, line.top + 24) <= bottom + 2;
}

/** CSS custom properties for the progress bar (the stops of its three segments). */
function barStops(pass: number, fail: number, skip: number, total: number): React.CSSProperties {
  const pct = (n: number) => `${(n / Math.max(total, 1)) * 100}%`;
  return { '--td-a': pct(pass), '--td-b': pct(pass + fail), '--td-c': pct(pass + fail + skip) } as React.CSSProperties;
}

export default function TestDayPage() {
  const [projectDir] = useProjectDir();
  const [file, setFile] = useState<string>(() => (sessionStorage.getItem(UNSAVED_KEY) != null ? '' : localStorage.getItem(LAST_FILE_KEY) || ''));
  const [source, setSource] = useState<string | null>(() => sessionStorage.getItem(UNSAVED_KEY));
  const [slot, setSlot] = useState(() => sessionStorage.getItem(SLOT_KEY) ?? '');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'todo' | 'fail'>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [candidates, setCandidates] = useState<string[]>([]);
  const mainRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const list: Checklist | null = useMemo(() => (source ? parseChecklist(source) : null), [source]);

  // ------------------------------------------------------------------ loading
  const isOpen = useRef(false);
  isOpen.current = !!list;
  const cannotOpen = useCallback((path: string, why: string) => {
    const text = `${fileName(path)} ${why} Your results are kept.`;
    setLoadError(text);
    // The start screen shows it; an open list stays as it was.
    if (isOpen.current) notify(text, 'err');
  }, []);
  const load = useCallback(async (path: string) => {
    if (!path) return;
    try {
      const text = checklistText(await native.fs.readText(path));
      setSource(text);
      setFile(path);
      setSlot('');
      setLoadError(null);
      localStorage.setItem(LAST_FILE_KEY, path);
      forgetOpen();
    } catch (e) {
      const gone = !(await native.fs.exists(path).catch(() => true));
      cannotOpen(path, gone ? 'is not there any more. Put it back, then open it again.' : `cannot be read. ${ipcErrorText(e).replace(/([^.])$/, '$1.')}`);
    }
  }, []);

  // First visit: the project's docs/TEST_DAY.md (or TEST-DAY.md), else the last file used.  An unsaved starter
  // checklist does not stop this: once a project folder is chosen, the project's checklist opens, or the starter is
  // written to docs/TEST_DAY.md (no file is there) with its results, as its notice promised.  An unsaved mechanism
  // bring-up starter goes to its own file (docs/MECHANISM_BRING_UP.md), or that file opens when it is already there.
  useEffect(() => {
    if (!isElectron || (source && file)) return;
    (async () => {
      if (file && (await native.fs.exists(file).catch(() => false))) return load(file);
      if (file) cannotOpen(file, 'is not there any more. Put it back, then open it again.');
      if (!projectDir) return;
      const unsaved = sessionStorage.getItem(UNSAVED_KEY);
      const unsavedName = sessionStorage.getItem(UNSAVED_NAME_KEY) || AUTO_NAMES[0];
      const own = unsaved && unsavedName !== AUTO_NAMES[0] ? joinPath(projectDir, 'docs', unsavedName) : null;
      if (own && (await native.fs.exists(own).catch(() => false))) return load(own);
      if (!own) {
        for (const name of AUTO_NAMES) {
          const p = joinPath(projectDir, 'docs', name);
          if (await native.fs.exists(p).catch(() => false)) return load(p);
        }
      }
      if (!unsaved) return;
      const target = own ?? joinPath(projectDir, 'docs', AUTO_NAMES[0]);
      try {
        // the results move with it, from the key of the unsaved checklist to the path of the file
        const parsed = parseChecklist(unsaved);
        const from = sessionStorage.getItem(SLOT_KEY) || parsed.title;
        const moved = moveSession(from, target, parsed);
        await native.fs.writeText(target, unsaved);
        const stored = saveSession(moved);
        await load(target);
        // The next unsaved list with this title starts without these results.
        if (stored && sessionStorage.getItem(UNSAVED_KEY) === null) clearSession(from);
        notify(`Saved the starter checklist as docs/${unsavedName}.`, 'ok', {
          action: { label: 'Edit the file', onClick: () => void native.shell.openPath(target) },
        });
      } catch (e) {
        notifyError('Could not save the starter checklist', e);
      }
    })();
  }, [projectDir]);

  // Checklists in the project (markdown files with at least one "- [ ]" box), to switch quickly.  READMEs and other
  // docs without boxes are left out: they would open as "no checklist steps".
  useEffect(() => {
    if (!isElectron || !projectDir) return setCandidates([]);
    let alive = true;
    (async () => {
      const files = (await native.fs.findFiles(projectDir, '*.md')).filter((f) => !/[\\/](node_modules|build|\.git|\.gradle)[\\/]/.test(f)).slice(0, 300);
      const out: string[] = [];
      for (let i = 0; i < files.length && out.length < 60; i += 16) {
        const batch = files.slice(i, i + 16);
        const texts = await Promise.all(batch.map((f) => native.fs.readText(f).catch(() => '')));
        batch.forEach((f, j) => HAS_BOX.test(texts[j].slice(0, 64 * 1024)) && out.push(f));
      }
      if (alive) setCandidates(out.slice(0, 60));
    })().catch(() => alive && setCandidates([]));
    return () => {
      alive = false;
    };
  }, [projectDir]);

  /** Opens a checklist without a path. */
  const openText = (text: string, own: string, name: string) => {
    keepOpen(text, own, name);
    setSource(text);
    setFile('');
    setSlot(own);
    setLoadError(null);
  };

  // A starter checklist (the test day one, the mechanism bring-up one with a section per set-up mechanism, or the
  // pre-match self-check with Kinetic's checks on its steps): written to its file in the project's docs folder (never
  // over an existing file), or, with no project folder, saved where the user picks (or opened unsaved when they cancel).
  const createStarter = async (kind: StarterId = 'testday') => {
    const st = useRobot.getState();
    const live = st.status === 'connected' && st.source === 'live';
    const config = live ? st.devices?.configName : undefined;
    const text =
      kind === 'mechanisms' ? mechanismBringUpChecklist(setUpMechanisms(), config) : kind === 'selfCheck' ? selfCheckChecklist() : starterChecklist(live ? st.opModes : [], config);
    const name = starterFile(kind);
    const openUnsaved = async () => {
      const { title } = parseChecklist(text);
      const own = await chooseSlot(title, title);
      if (own === null) return;
      openText(text, own, name);
      notify(
        isElectron
          ? `Starter checklist opened. It is not saved as a file yet; choose a project folder to keep it in docs/${name}.`
          : 'Starter checklist opened. In the browser it stays unsaved and exports as a report; the desktop app keeps it in your project.',
        'info',
      );
    };
    if (!isElectron) return openUnsaved();
    try {
      let target: string | null;
      if (projectDir) {
        target = joinPath(projectDir, 'docs', name);
        if (await native.fs.exists(target).catch(() => false)) {
          notify(`docs/${name} already exists, so it was opened instead.`, 'info');
          return load(target);
        }
      } else {
        target = await native.dialog.saveFile('Save the starter checklist', name, [{ name: 'Markdown', extensions: ['md'] }]);
        if (!target) return openUnsaved();
      }
      await native.fs.writeText(target, text);
      await load(target);
      const saved = target;
      notify(projectDir ? `Created docs/${name}. Edit it to fit your robot.` : 'Checklist saved. Edit it to fit your robot.', 'ok', {
        action: { label: 'Edit the file', onClick: () => void native.shell.openPath(saved) },
      });
    } catch (e) {
      notifyError('Could not create the checklist', e);
    }
  };

  // Before the page is painted: the old results never show beside the steps of the new file.
  const keys = useMemo(() => (list ? stepKeys(list) : null), [list]);
  const lastKeys = useRef(keys);
  const [full, setFull] = useState(false); // the storage could not take the open session
  const notSaved = useRef(false);
  useLayoutEffect(() => {
    if (!list || !keys) return;
    const key = file || slot || list.title;
    // What the storage could not take is only in the open session.
    setSession((s) => loadSession(key, list, s?.file === key && isUnstored(key) ? s : undefined));
    // The selected step stays selected under its new number, so that P, F, and S never mark another one.
    const old = lastKeys.current;
    lastKeys.current = keys;
    if (old && old !== keys) setSelected((id) => (id && list.items.find((it) => keys.get(it.id) === old.get(id))?.id) || null);
  }, [list, file, slot, keys]);

  /** Saves the open session together with what another browser window saved; false when the storage could not be written. */
  const saveOpen = (open: Session, steps: Checklist): boolean => {
    const now = withOthers(open, steps);
    if (now !== open) setSession((s) => s && mergeSessions(s, open, now));
    return saveSession(now);
  };
  const adopted = useRef<Session | null>(null);
  useEffect(() => {
    if (!session || !list || session === adopted.current) return;
    notSaved.current = !saveOpen(session, list);
    setFull(notSaved.current);
  }, [session]);

  // Another browser window with this checklist saved something: it shows here, too.  It is not written again, so that two
  // windows never answer each other.
  useEffect(() => {
    if (!session || !list) return;
    const sync = () => {
      const now = withOthers(session, list);
      if (now === session) return;
      if (!notSaved.current && isStored(now)) adopted.current = now;
      flushSync(() => setSession((s) => s && mergeSessions(s, session, now)));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [session, list]);

  // Battery at the start of the session (first reading).
  const battery = useBatteryVolts();
  const oldAt = useOldSince([ANY_VALUES, TELEMETRY]);
  const robotConnected = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.opModes.length > 0);
  useEffect(() => {
    if (session && typeof battery === 'number' && oldAt == null && session.robot?.batteryStart == null) {
      setSession((s) => s && { ...s, robot: { ...s.robot, batteryStart: s.robot?.batteryStart ?? battery } });
    }
  }, [battery, oldAt, session]);

  const openFile = async () => {
    if (isElectron) {
      const p = await native.dialog.openFile('Open a Markdown checklist', [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }]);
      if (p) await load(p);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.txt';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const text = checklistText(await f.text());
        const own = await chooseSlot(f.name, parseChecklist(text).title);
        if (own !== null) openText(text, own, f.name);
      } catch (e) {
        cannotOpen(f.name, `cannot be read. ${(e as Error).message}`);
      }
    };
    input.click();
  };

  // ------------------------------------------------------------------ results
  const update = useCallback((id: string, patch: Partial<ItemResult>) => {
    setSession((s) => {
      if (!s) return s;
      const prev = s.results[id];
      const next = { ...prev, ...patch };
      if (patch.status && patch.status !== 'todo') next.doneAt = new Date().toISOString();
      if (patch.status === 'todo') delete next.doneAt;
      if (patch.status) {
        delete next.again;
        delete next.mixed;
      }
      return { ...s, results: { ...s.results, [id]: next } };
    });
  }, []);

  const items = list?.items ?? [];
  const counts = useMemo(() => {
    const c = { pass: 0, fail: 0, skip: 0, todo: 0 };
    if (session) for (const it of items) c[session.results[it.id]?.status ?? 'todo']++;
    return c;
  }, [session, items]);
  const done = counts.pass + counts.fail + counts.skip;
  const nextTodo = useMemo(() => items.find((it) => (session?.results[it.id]?.status ?? 'todo') === 'todo')?.id ?? null, [items, session]);

  // ------------------------------------------------------------------ the steps that show
  // A step that shows under a filter stays until somebody chooses a filter again, also when a mark no longer fits it:
  // nothing moves under the pointer.
  const [filterPick, setFilterPick] = useState(0);
  const chooseFilter = (f: 'all' | 'todo' | 'fail') => {
    setFilter(f);
    setFilterPick((n) => n + 1);
  };
  const kept = useRef<{ list: Checklist | null; of: string; ids: Set<string> }>({ list: null, of: '', ids: new Set() });
  const of = `${filter} ${filterPick}`;
  if (kept.current.list !== list || kept.current.of !== of) kept.current = { list, of, ids: new Set() };
  if (session) for (const it of items) if (filter === 'all' || (session.results[it.id]?.status ?? 'todo') === filter) kept.current.ids.add(it.id);
  const q = query.trim().toLowerCase();
  const visible = (it: ChecklistItem) => kept.current.ids.has(it.id) && (!q || `${it.num ?? ''} ${it.text} ${it.body.join(' ')}`.toLowerCase().includes(q));
  /** The steps that show, for the keys: they never select or mark one that does not. */
  const steps = useRef<ChecklistItem[]>([]);
  steps.current = items.filter((it) => visible(it) && !collapsed[it.section]);
  /** Selects a step, and brings it into view with the focus: the focus and the selection never point at two steps. */
  const goTo = useCallback((id: string, block: ScrollLogicalPosition = 'nearest') => {
    setSelected(id);
    requestAnimationFrame(() => {
      const card = document.getElementById(`td-${id}`);
      card?.scrollIntoView({ block, behavior: scrollBehavior() });
      if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
    });
  }, []);
  /** Makes a step show that a filter, the search, or a closed section hides. */
  const reveal = (item: ChecklistItem) => {
    if (steps.current.includes(item)) return;
    chooseFilter('all');
    setQuery('');
    setCollapsed((c) => ({ ...c, [item.section]: false }));
  };
  // See ItemCard's `away`.
  const away = useRef<EventTarget | null>(null);
  useEffect(() => {
    const onBlur = () => (away.current = document.activeElement);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);
  useSteadyList(mainRef, endRef, !!list && !!session);

  const setStatus = useCallback(
    (id: string, status: ItemStatus) => {
      update(id, { status });
      if (status === 'pass' || status === 'skip') {
        // Move the focus to the next open box, like ticking a paper list: the next one below, else the first one left
        // above, scrolled into view.
        const all = steps.current;
        const idx = all.findIndex((i) => i.id === id);
        const open = (i: ChecklistItem) => i.id !== id && (session?.results[i.id]?.status ?? 'todo') === 'todo';
        goTo((all.slice(idx + 1).find(open) ?? all.slice(0, Math.max(idx, 0)).find(open))?.id ?? id);
      } else if (status === 'fail') {
        // A failed step stays selected, so its "This step failed. Follow this:" callout stays in view; "Next open step"
        // in the progress card moves on when the person is ready.
        goTo(id);
      }
    },
    [session, update, goTo],
  );

  // Keyboard: P pass, F fail, S skip, U undo (back to not done), J / K next / previous, C capture.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = e.key.toLowerCase();
      const all = steps.current;
      const idx = all.findIndex((i) => i.id === selected);
      if (!selected || idx < 0) {
        // J and K start at the next open step; the arrow keys scroll the page until a step is selected.
        const first = all.find((i) => (session?.results[i.id]?.status ?? 'todo') === 'todo') ?? all[0];
        if ((k !== 'j' && k !== 'k') || !first) return;
        goTo(first.id);
        e.preventDefault();
        return;
      }
      if (e.repeat && 'pfsu'.includes(k)) return; // a key that is held down marks one step
      // Scrolled away: a key first shows the step that it would mark, and the next press marks it.
      if ('pfsu'.includes(k) && !stepInView(selected)) goTo(selected, 'start');
      else if (k === 'p') setStatus(selected, 'pass');
      else if (k === 'f') setStatus(selected, 'fail');
      else if (k === 's') setStatus(selected, 'skip');
      else if (k === 'u') update(selected, { status: 'todo' });
      else if (k === 'j' || k === 'arrowdown') goTo(all[Math.min(idx + 1, all.length - 1)].id);
      else if (k === 'k' || k === 'arrowup') goTo(all[Math.max(idx - 1, 0)].id);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, session, setStatus, update, goTo]);

  const capture = useCallback(
    (id: string, phrases: string[]) => {
      const tel = useRobot.getState().telemetry;
      const matched = matchTelemetry(tel?.items, phrases);
      const lines = matched.length ? matched : tel?.items ?? [];
      const st = useRobot.getState();
      const rawVolts = st.values[batteryTopic(st.topics)];
      const volts = typeof rawVolts === 'number' || typeof rawVolts === 'string' ? toNumber(rawVolts) : NaN;
      const head = [
        oldSince([ANY_VALUES, TELEMETRY]) != null ? 'Last values, not live: the robot was not responding or not connected' : null,
        st.opModeState?.name && !st.opModeState.name.startsWith('$') ? `OpMode: ${st.opModeState.name} (${st.opModeState.state})` : st.opModeState ? 'OpMode: none' : `OpMode: ${unknownOpModeText(useLastOpMode.getState().last)}`,
        Number.isFinite(volts) ? `Battery: ${volts.toFixed(2)} V` : null,
      ].filter(Boolean) as string[];
      const text = [...head, ...(lines.length ? [telemetryText(lines)] : ['(No telemetry: connect to the robot and run the OpMode)'])].join('\n');
      setSession((s) => {
        if (!s) return s;
        const r = s.results[id];
        return { ...s, results: { ...s.results, [id]: { ...r, captures: [...r.captures, { at: new Date().toISOString(), text }] } } };
      });
      notify(matched.length ? `Captured ${plural(matched.length, 'value')}` : 'Captured the whole telemetry screen', 'ok');
    },
    [],
  );

  // The Mechanism checks card's report and gains, kept as a capture of a step.  The open
  // session is written first (so storage holds exactly what is on screen, even after an earlier write failed), then
  // appendCapture adds to it in storage and the session is read again; when the storage cannot be written, the capture
  // is kept in this session only.
  const addEvidence = useCallback(
    (itemId: string, text: string): boolean => {
      if (!session || !list) return false;
      const key = session.file;
      const saved = saveOpen(session, list);
      if (saved && appendCapture(key, itemId, text, new Date().toISOString(), list.title)) {
        setSession(loadSession(key, list)); // the card says where it went (its status line), so no toast
        return true;
      }
      setSession((s) => {
        if (!s || !s.results[itemId]) return s;
        const r = s.results[itemId];
        return { ...s, results: { ...s.results, [itemId]: { ...r, captures: [...r.captures, { at: new Date().toISOString(), text }] } } };
      });
      return true;
    },
    [session, list],
  );

  // Kinetic's suggestions for the steps with auto-checks.  Accept, one step or all of them,
  // sets the status and saves the evidence as a capture through appendCapture, the way addEvidence does (the open
  // session is written first, then read again); nothing is marked without a click.
  const checkIds = useMemo(() => [...new Set(items.flatMap((it) => it.checks ?? []))], [items]);
  const checkState = useCheckInput(checkIds);
  const lastSuggestions = useRef<Record<string, Suggestion>>({});
  const suggestions = useMemo(() => (lastSuggestions.current = keepSameSuggestions(lastSuggestions.current, suggestionsFor(items, checkState.input))), [items, checkState.input]);
  const acceptable = useMemo(() => (session ? acceptAllIds(items, session.results, suggestions) : []), [items, session, suggestions]);
  const accept = useCallback(
    (picks: { id: string; s: Suggestion }[]): number => {
      if (!session || !list) return 0;
      const key = session.file;
      const at = new Date().toISOString();
      const saved = saveOpen(session, list);
      const kept: { id: string; status: 'pass' | 'fail'; text: string }[] = [];
      for (const { id, s } of picks) {
        if (!s.status) continue;
        if (!saved || !acceptSuggestion(key, id, s.status, s.evidence, at, list.title)) kept.push({ id, status: s.status, text: suggestionCaptureText(s.status, s.evidence) });
      }
      if (saved) setSession(loadSession(key, list));
      if (kept.length) {
        // the browser storage is full: keep the results in this session (written again when storage has room)
        setSession((cur) => {
          if (!cur) return cur;
          const results = { ...cur.results };
          for (const k of kept) {
            const r = results[k.id];
            if (r) results[k.id] = { ...r, status: k.status, doneAt: at, again: undefined, mixed: undefined, captures: [...r.captures.filter((c) => c.at !== at || c.text !== k.text), { at, text: k.text }] };
          }
          return { ...cur, results };
        });
      }
      return picks.filter((p) => p.s.status).length;
    },
    [session, list],
  );
  const acceptOne = useCallback((id: string, s: Suggestion) => void accept([{ id, s }]), [accept]);
  const acceptAll = () => {
    const n = accept(acceptable.map((id) => ({ id, s: suggestions[id] })));
    notify(n ? `Accepted ${plural(n, 'suggestion')}. Each one is saved as a capture of its step.` : 'No suggestions to accept.', n ? 'ok' : 'info');
    // the button goes away with nothing left to accept: keep the focus in the progress panel (next open step) or on
    // the first accepted step, never lost to the page
    const first = acceptable[0];
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const to = document.querySelector<HTMLElement>('.td-next-btn') ?? (first ? document.getElementById(`td-${first}`) : null);
      to?.focus({ preventScroll: true });
    });
  };

  // A finished mechanism checks report fills the "____ passed, ____ failed" blanks of its step in the open checklist
  // (the bring-up starter's step 4) when it arrives, as a new starter does.  Typed blanks are kept; blanks an earlier
  // report filled follow the new one (kept by session file, then by step id).
  const filledChecks = useRef(new Map<string, Map<string, readonly [string, string]>>());
  useEffect(() => {
    if (!list) return;
    let prev = useMechCards.getState().runs;
    return useMechCards.subscribe((st) => {
      const reports = newChecksReports(prev, st.runs);
      prev = st.runs;
      if (!reports.length) return;
      setSession((s) => {
        if (!s) return s;
        const filled = filledChecks.current.get(s.file) ?? new Map<string, readonly [string, string]>();
        const patches = checksBlankPatches(list.items, s.results, reports, filled);
        const ids = Object.keys(patches);
        if (!ids.length) return s;
        const results = { ...s.results };
        for (const id of ids) {
          const at = checksBlankIndexes(list.items.find((it) => it.id === id)!)!;
          filled.set(id, [patches[id][at[0]], patches[id][at[1]]]);
          results[id] = { ...results[id], blanks: patches[id] };
        }
        filledChecks.current.set(s.file, filled);
        return { ...s, results };
      });
    });
  }, [list]);

  // ------------------------------------------------------------------ results whose step is gone
  const goneCount = session?.gone?.length ?? 0;
  const showGone = () => {
    const group = document.getElementById('td-gone');
    group?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
    group?.focus({ preventScroll: true });
  };
  // Undo is there until that step changes, so it takes nothing else away.
  const putOn = (id: string) => session && puts.filter((x) => x.file === session.file && x.id === id && same(session.results[id], x.now)).at(-1);
  const undoOf = (id: string) => {
    const put = putOn(id);
    return put ? () => undoPut(put) : undefined;
  };
  const putGone = (index: number, stepId: string) => {
    const item = items.find((it) => it.id === stepId);
    const g = session?.gone?.[index];
    if (!item || !g || !list) return;
    const was = session.results[stepId];
    const now = putOnStep(was, g, item);
    puts.push({ file: session.file, id: stepId, index, g, was, now });
    setSession((s) => s && { ...s, results: { ...s.results, [stepId]: now }, gone: withoutGone(s.gone, g) });
    reveal(item);
    goTo(stepId, 'center');
  };
  const undoPut = (put: Put) => {
    setSession((s) => s && { ...s, results: { ...s.results, [put.id]: put.was }, gone: [...(s.gone ?? []).slice(0, put.index), put.g, ...(s.gone ?? []).slice(put.index)] });
    puts.splice(puts.indexOf(put), 1);
    requestAnimationFrame(showGone);
  };
  const latest = useRef(session);
  latest.current = session;
  const deleteGone = async (index: number) => {
    const g = session?.gone?.[index];
    if (!g) return;
    const ok = await askConfirm({
      title: 'Delete this result?',
      message: `This deletes the result, notes, and captures of "${goneName(g)}". You cannot undo this.`,
      okLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    // Another window can have saved while the question was open.
    if (!latest.current?.gone?.some((x) => same(x, g))) return notify('This result changed or went away in another window, so nothing was deleted.', 'info');
    setSession((s) => s && { ...s, gone: withoutGone(s.gone, g) });
    requestAnimationFrame(() => (document.getElementById('td-gone') ?? document.querySelector<HTMLElement>('.td-next-btn'))?.focus({ preventScroll: true }));
  };

  // ------------------------------------------------------------------ export
  const exportReport = async () => {
    if (!session || !list) return;
    const s2: Session = {
      ...session,
      robot: {
        ...session.robot,
        batteryEnd: typeof battery === 'number' ? battery : session.robot?.batteryEnd,
        build: (() => {
          const b = useRobot.getState().hello?.build;
          return b?.commit ? `${b.branch ?? '?'}@${b.commit.slice(0, 7)}${b.dirty ? ' (uncommitted changes)' : ''}` : session.robot?.build;
        })(),
      },
    };
    setSession(s2);
    const md = reportMarkdown(s2, list);
    const name = `${fileStamp()}-${list.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'checklist'}.md`;
    try {
      if (isElectron && projectDir) {
        const out = joinPath(projectDir, 'docs', 'test-results', name);
        await native.fs.writeText(out, md);
        notify(`Report saved: docs/test-results/${name}`, 'ok', {
          action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(out) },
        });
      } else if (isElectron) {
        const p = await native.dialog.saveFile('Save the test report', name, [{ name: 'Markdown', extensions: ['md'] }]);
        if (p) {
          await native.fs.writeText(p, md);
          notify('Report saved', 'ok');
        }
      } else {
        browserDownload(name, md, 'text/markdown');
      }
    } catch (e) {
      notifyError('Could not save the report', e);
    }
  };

  const newSession = async () => {
    if (!list) return;
    const ok = await askConfirm({
      title: 'Start a new session?',
      message: 'This clears every Pass, Fail, Skip, note, blank, and capture of this checklist, also the results whose step is gone. Export the report first if you need it.',
      okLabel: 'Clear and start over',
      danger: true,
    });
    if (!ok) return;
    const key = session?.file || list.title;
    clearSession(key);
    setSession(loadSession(key, list));
    setFilterPick((n) => n + 1);
    setSelected(list.items[0]?.id ?? null);
  };

  // ------------------------------------------------------------------ render
  if (!list || !session) {
    const connected = robotConnected;
    /** The project's docs/ already has this starter's file (the file createStarter would open). */
    const hasStarterFile = (id: StarterId) =>
      candidates.some((c) => c.slice(projectDir.length + 1).replace(/\\/g, '/').toLowerCase() === `docs/${starterFile(id)}`.toLowerCase());
    // The starter picker: one labeled group with a button per starter in STARTERS, each
    // hidden when the project already has it (the generic one when the project has any checklist).
    const starterPicker = STARTERS.some((st) => (st.id === 'testday' ? candidates.length === 0 : !hasStarterFile(st.id))) && (
      <div className="col td-starters" role="group" aria-labelledby="td-starters-label">
        <span className="label" id="td-starters-label">
          Starter checklists
        </span>
        <div className="row td-welcome-actions">
          {candidates.length === 0 && (
            <button
              className="btn primary"
              onClick={() => void createStarter()}
              title={
                projectDir
                  ? `Writes a generic checklist to docs/${AUTO_NAMES[0]} in your project, ready to edit`
                  : 'Opens a generic checklist: the battery, hardware names, driving, mechanisms, and autonomous'
              }
            >
              <Icon name="plus" /> Create a starter checklist
            </button>
          )}
          {/* hidden only when the project's docs/ already has it (the file createStarter would open) */}
          {!candidates.some((c) => c.slice(projectDir.length + 1).replace(/\\/g, '/').toLowerCase() === `docs/${starterFile('mechanisms')}`.toLowerCase()) && (
            <button
              className="btn"
              onClick={() => void createStarter('mechanisms')}
              title={`A checklist for bringing up each mechanism: devices, calibrate, directions, the mechanism checks, tuning, and saving${
                projectDir ? `, written to docs/${starterFile('mechanisms')}` : ''
              }`}
              data-testday-starter="mechanisms"
            >
              <Icon name="plus" /> Create a mechanism bring-up checklist
            </button>
          )}
          {/* the pre-match self-check, hidden the same way when docs/ already has it */}
          {!hasStarterFile('selfCheck') && (
            <button
              className="btn"
              onClick={() => void createStarter('selfCheck')}
              title={`The checks before a match: the steps Kinetic can check from the live robot, the Driver Station, the robot, and competition mode${
                projectDir ? `, written to docs/${starterFile('selfCheck')}` : ''
              }`}
              data-testday-starter="selfCheck"
            >
              <Icon name="plus" /> Create a pre-match self-check
            </button>
          )}
        </div>
      </div>
    );
    return (
      <div className="testday-empty-wrap">
        <div className="testday-empty fade-in">
          <div className="page-header">
            <h1>Test Day</h1>
            <span className="page-sub">Work through a checklist beside the live robot.</span>
          </div>
          <div className="panel td-welcome">
            <div className="td-welcome-top">
              <span className="td-welcome-icon" aria-hidden>
                <Icon name="clipboard" size={28} />
              </span>
              <div style={{ minWidth: 0 }}>
                <h2>{candidates.length ? 'Open a checklist to begin' : 'Start a checklist'}</h2>
                <p>
                  {candidates.length ? 'Open one of your checklists, or create a new one below.' : 'Create a checklist below, or open one you already have.'} Mark each
                  step Pass, Fail, or Skip. Your results are saved as you go.
                </p>
              </div>
            </div>
            <ul className="td-features">
              {FEATURES.map((f) => (
                <li key={f.text}>
                  <Icon name={f.icon} />
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
            {loadError && (
              <div className="td-alert" role="alert">
                <Icon name="alert" />
                <span>{loadError}</span>
              </div>
            )}
            {candidates.length === 0 && starterPicker}
            <div className="row td-welcome-actions">
              <button className={`btn ${candidates.length === 0 ? '' : 'primary'}`} onClick={openFile}>
                <Icon name="folder" /> Open a checklist…
              </button>
              <button className="btn ghost" onClick={() => navigate('drivetuning')} title="Drive Tuning: measure the drivetrain and tune its constants, step by step">
                <NavIcon id="drivetuning" size={16} /> Open Drive Tuning
              </button>
              <button className="btn ghost" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a lift, arm, turret, flywheel, roller, or servo">
                <NavIcon id="mechanisms" size={16} /> Open Mechanisms
              </button>
              {isElectron && !projectDir && (
                <button className="btn ghost" onClick={() => void chooseProjectDir()}>
                  <Icon name="folder" /> Choose the project folder…
                </button>
              )}
            </div>
            {candidates.length === 0 && (
              <p className="hint td-welcome-note">
                {projectDir
                  ? `No checklist in this project yet. The starter covers the battery, hardware names, driving, mechanisms, and autonomous${
                      connected ? ", and names this robot's OpModes" : ''
                    }. It is saved as docs/${AUTO_NAMES[0]}, so you can edit it and commit it with your code.`
                  : isElectron
                    ? `The starter covers the battery, hardware names, driving, mechanisms, and autonomous. Choose the project folder to keep it in docs/${AUTO_NAMES[0]}.`
                    : `The starter covers the battery, hardware names, driving, mechanisms, and autonomous. In the browser it opens unsaved and exports as a report; the desktop app keeps it in docs/${AUTO_NAMES[0]} in your project.`}
              </p>
            )}
            {candidates.length > 0 && starterPicker}
            {candidates.length > 0 && (
              <div className="col">
                <span className="label">Checklists in your project</span>
                <div className="testday-candidates stagger">
                  {candidates.map((c) => {
                    // The file name first (it is what tells checklists apart), then its folder, muted.
                    const rel = c.slice(projectDir.length + 1).replace(/\\/g, '/');
                    const cut = rel.lastIndexOf('/');
                    return (
                      <button key={c} className="td-candidate" title={c} onClick={() => void load(c)}>
                        <Icon name="file" />
                        <span className="td-candidate-text">
                          <span className="td-candidate-name">{rel.slice(cut + 1)}</span>
                          {cut > 0 && (
                            <span className="td-candidate-dir truncate" data-audit-allow-truncate="">
                              {rel.slice(0, cut)}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          <MechanismChecks steps={null} defaultOpen />
        </div>
      </div>
    );
  }

  const sectionItems = (sectionId: string) => items.filter((i) => i.section === sectionId);
  const headingText: Record<string, string> = {};
  for (const b of list.blocks) if (b.kind === 'heading') headingText[b.id] = b.text;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const baseDir = file ? dirOf(file) : projectDir;
  const allDone = items.length > 0 && done === items.length;
  const anyVisible = items.some(visible);
  const goToNext = () => {
    const item = items.find((it) => it.id === nextTodo);
    if (!item) return;
    reveal(item);
    goTo(item.id, 'center');
  };

  return (
    <div className="testday-wrap">
      <div className="testday">
        <div className="testday-main" ref={mainRef}>
          <div className="page-header">
            <h1 className="truncate" title={list.title}>
              {list.title}
            </h1>
            <LastValues since={oldAt} className="sp-note lv-gap" />
            <span className="page-sub truncate" title={file || slot}>
              {file ? file.split(/[\\/]/).slice(-2).join('/') : slot !== list.title ? slot : ''}
            </span>
            <div className="toolbar">
              <button className="btn" onClick={openFile} title="Open another checklist file">
                <Icon name="folder" /> Open…
              </button>
              {isElectron && file && (
                <button className="btn" onClick={() => void load(file)} title="Read the file again (after editing it)">
                  <Icon name="refresh" /> Reload
                </button>
              )}
              <button className="btn" onClick={newSession} title="Clear all results of this checklist">
                New session
              </button>
              <button className="btn" onClick={() => navigate('drivetuning')} title="Drive Tuning: measure the drivetrain and tune its constants, step by step">
                <NavIcon id="drivetuning" size={16} /> Open Drive Tuning
              </button>
              <button className="btn" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a lift, arm, turret, flywheel, roller, or servo">
                <NavIcon id="mechanisms" size={16} /> Open Mechanisms
              </button>
              {/* Practice Match: opened for the checklist's practice match step, if it has one,
                  so the saved match's summary attaches to that step as a capture. */}
              <button
                className="btn"
                onClick={() => {
                  const step = items.find((it) => PRACTICE_STEP_RE.test(it.text));
                  navigate('practice', step ? { testday: { file: session.file, itemId: step.id, step: step.num ?? step.text } } : {});
                }}
                title="Practice Match: run a practice match with your season rules; a step that names a practice match gets its summary"
              >
                <Icon name="clock" /> Practice Match
              </button>
              {/* the self-check's last step: Settings' competition mode switch and its confirmation */}
              {items.some((it) => COMPETITION_STEP_RE.test(it.text)) && (
                <button
                  className="btn"
                  onClick={() => navigate('settings', { section: 'competition' })}
                  title={`${COMPETITION_SETTINGS_PLACE}: turn competition mode on before the match. Kinetic then disconnects from the robot, by design.`}
                  data-testday-competition
                >
                  <Icon name="wifi" /> Open competition mode
                </button>
              )}
              <button className="btn primary" onClick={exportReport} title="Write a Markdown report with every result, note, and capture">
                <Icon name="download" /> Export report
              </button>
            </div>
          </div>

          <div className="testday-progress panel" aria-label={`${done} of ${items.length} steps done`}>
            <div className="td-progress-top">
              <div className="td-count">
                <span className="td-count-num">{done}</span>
                <span className="td-count-of">/ {items.length}</span>
                <span className="td-count-label">steps done ({pct}%)</span>
              </div>
              <div className="td-badges">
                <span className="badge ok">✓ {counts.pass} passed</span>
                <span className={`badge ${counts.fail ? 'err' : 'off'}`}>✕ {counts.fail} failed</span>
                <span className="badge off">– {counts.skip} skipped</span>
                {goneCount > 0 && (
                  <button className="btn small ghost td-gone-link" onClick={showGone} title="Results whose step is gone, at the end of the list">
                    <Icon name="alert" size={14} /> {goneCount} without a step
                  </button>
                )}
              </div>
              {acceptable.length > 0 && (
                <button
                  className="btn small td-accept-all"
                  onClick={acceptAll}
                  title="Marks every step that is not done yet and has a Pass, Warning, or Fail suggestion, and saves each one's evidence as a capture"
                >
                  <Icon name="check" size={14} /> Accept all suggestions ({acceptable.length})
                </button>
              )}
              {nextTodo ? (
                <button className="btn primary small td-next-btn" onClick={goToNext} title="Scroll to the next step that is not done yet">
                  Next open step <Icon name="arrowDown" size={14} />
                </button>
              ) : (
                allDone && (
                  <span className={`badge ${counts.fail ? 'warn' : 'ok'} pop-in`}>{counts.fail ? '! Done, with failed steps' : '✓ Checklist complete'}</span>
                )
              )}
            </div>
            <div
              className="testday-bar"
              role="progressbar"
              aria-label="Checklist progress"
              aria-valuemin={0}
              aria-valuemax={items.length}
              aria-valuenow={done}
              style={barStops(counts.pass, counts.fail, counts.skip, items.length)}
            />
            {full && (
              <div className="td-unstored" role="alert">
                <Icon name="alert" size={16} />
                <span>Kinetic's storage is full, so the last results are not saved. They stay only while Kinetic is open. Export the report to keep them.</span>
              </div>
            )}
          </div>

          <div className="testday-filters">
            <div className="seg" role="radiogroup" aria-label="Show" onKeyDown={(e) => rovingKeyDown(e, TD_FILTERS, filter, setFilter)}>
              {TD_FILTERS.map((f, i) => (
                <button key={f} role="radio" aria-checked={filter === f} tabIndex={rovingTabIndex(TD_FILTERS, filter, i)} className={filter === f ? 'active' : ''} onClick={() => chooseFilter(f)}>
                  {f === 'all' ? `All (${items.length})` : f === 'todo' ? `Not done (${counts.todo})` : `Failed (${counts.fail})`}
                </button>
              ))}
            </div>
            <label className="td-search">
              <Icon name="search" />
              <input className="input" type="search" placeholder="Search steps…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search steps" />
            </label>
            <span className="td-keys" aria-label="Keyboard shortcuts">
              <span>
                <span className="kbd">P</span> Pass
              </span>
              <span>
                <span className="kbd">F</span> Fail
              </span>
              <span>
                <span className="kbd">S</span> Skip
              </span>
              <span>
                <span className="kbd">U</span> Undo
              </span>
              <span>
                <span className="kbd">J</span> <span className="kbd">K</span> Next, previous
              </span>
            </span>
          </div>

          <MechanismChecks
            key={session.file}
            steps={items}
            selected={selected}
            defaultOpen={items.some((it) => MECH_CHECKS_STEP_RE.test(it.text))}
            onEvidence={addEvidence}
            style={{ marginBottom: 'var(--space-3, 12px)' }}
          />

          <div className="testday-list">
            {list.blocks.map((block) => {
              if (block.kind === 'heading') {
                const its = sectionItems(block.id);
                const sDone = its.filter((i) => (session.results[i.id]?.status ?? 'todo') !== 'todo').length;
                const sFail = its.some((i) => session.results[i.id]?.status === 'fail');
                if (block.level === 1) return null;
                const isCollapsed = collapsed[block.id];
                return (
                  <button
                    key={block.id}
                    className={`testday-heading level-${block.level}`}
                    onClick={() => setCollapsed({ ...collapsed, [block.id]: !isCollapsed })}
                    aria-expanded={!isCollapsed}
                  >
                    <span className={`chev ${isCollapsed ? '' : 'open'}`} aria-hidden>
                      <Icon name="chevron" size={14} />
                    </span>
                    <span className="truncate td-heading-text" title={block.text.replace(/[*_`]/g, '')} dangerouslySetInnerHTML={{ __html: inlineHtml(block.text) }} />
                    {its.length > 0 && (
                      <span className={`badge ${sFail ? 'err' : sDone === its.length ? 'ok' : 'off'}`}>
                        {sFail ? '✕ ' : sDone === its.length ? '✓ ' : ''}
                        {sDone}/{its.length}
                      </span>
                    )}
                  </button>
                );
              }
              const sectionOf = block.kind === 'item' ? block.section : null;
              const parentCollapsed = (() => {
                // A block belongs to the most recent heading before it.
                const idx = list.blocks.indexOf(block);
                for (let i = idx - 1; i >= 0; i--) {
                  const b = list.blocks[i];
                  if (b.kind === 'heading') return !!collapsed[b.id] && b.level > 1;
                }
                return false;
              })();
              if (parentCollapsed) return null;
              if (block.kind === 'text') {
                if (q || filter !== 'all') return null;
                return (
                  <div key={block.id} className="testday-text markdown" onClick={(e) => handleLink(e, baseDir)}>
                    <div dangerouslySetInnerHTML={{ __html: blockHtml(block.markdown) }} />
                  </div>
                );
              }
              if (!visible(block)) return null;
              void sectionOf;
              return (
                <ItemCard
                  key={keys?.get(block.id) ?? block.id}
                  item={block}
                  result={session.results[block.id] ?? emptyResult(block)}
                  selected={selected === block.id}
                  isNext={nextTodo === block.id}
                  baseDir={baseDir}
                  context={headingText[block.section] ?? ''}
                  onSelect={setSelected}
                  onStatus={setStatus}
                  onUpdate={update}
                  onCapture={capture}
                  suggestion={suggestions[block.id] ?? null}
                  offerRead={!!suggestions[block.id] && checkState.canRead && wantsHubReading(suggestions[block.id], checkState.input)}
                  reading={checkState.reading}
                  onAccept={acceptOne}
                  onReadNow={checkState.readNow}
                  away={away}
                  onUndoPut={undoOf(block.id)}
                />
              );
            })}
            {!anyVisible && (
              <div className="td-none fade-in" role="status">
                <Icon name={q ? 'search' : filter === 'fail' ? 'check' : 'clipboard'} size={28} />
                <strong>
                  {items.length === 0
                    ? 'This file has no checklist steps'
                    : q
                      ? 'No step matches the search'
                      : filter === 'todo'
                        ? 'Every step is done'
                        : 'No failed steps'}
                </strong>
                <span>
                  {items.length === 0
                    ? 'Steps are lines that start with "- [ ]". Open another file, or add steps and press Reload.'
                    : q
                      ? 'Try another word, or clear the search box.'
                      : filter === 'todo'
                        ? 'Export the report to save the results.'
                        : 'Steps you mark as failed show up here.'}
                </span>
                {(q || filter !== 'all') && items.length > 0 && (
                  <button
                    className="btn small"
                    onClick={() => {
                      setQuery('');
                      chooseFilter('all');
                    }}
                  >
                    Show all steps
                  </button>
                )}
              </div>
            )}
            <GoneResults list={list} session={session} onPut={putGone} onDelete={(i) => void deleteGone(i)} />
          </div>
          <div ref={endRef} aria-hidden />
        </div>
        <LivePanel />
        <SwapBar />
      </div>
    </div>
  );
}

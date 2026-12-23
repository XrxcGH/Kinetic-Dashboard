// The 3D Field page's sources (G47 "simple 3D playback", USER DECIDED 2026-12-15): one row in the page header.
// - Source chips: Robot (the robot address the app uses; "Using the simulator" while the link is a simulator, by the
//   hello's sim flag), Sim (this laptop's simulator: Found by itself when a Kinetic host answers on localhost), Log… (a Kinetic .jsonl or a .wpilog, read like Logs > Recordings > Open file…, plus the
//   "Last sim run"), and Hub logs… (Logs > Robot log with its USB list open, the hub's data logs newest first, a match's
//   AUTO and TELEOP as one row; the one chosen replays here and the app comes back to this page: RobotLog's
//   source: 'usb', replayOn: PAGE). Each chip says its state in words. Opening a log replays it on this page: nothing
//   else closes, and the camera stays where it is.
// - Run sim: runs the command the project declares (Settings > Project, per project folder on this laptop; never
//   anything else). The first time, and after any change, it shows the exact command and folder and asks. While it
//   runs: the time and Stop; Kinetic connects to the simulator when it answers. When it ends, its .wpilog is the Last
//   sim run under Log…. No command: a "Set a sim command" link to Settings > Project instead.
// SourceExtras adds what has no control of its own: drop a .wpilog or .jsonl on the window to play it here, the camera
// keys 1 to 6 (views.ts VIEW_PRESET_KEYS, through the camera toolbar's own buttons; the last one is remembered), and
// the wrong-season banner when the robot or recording declares another season than the app's.
// SimCommandSetting is the setting's two fields, shown in Settings > Project (the Project folder card).
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { checkSimLogDir, parseSimCommand, simCommandText, type SimRunStatus } from '@shared/ipc';
import { useRobot } from '../../robot/store';
import { ROBOT_HOSTS } from '../../robot/selectors';
import { isElectron, ipcErrorText, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { peekAppSetting, setAppSetting, useAppSetting, useProjectDir } from '../../lib/appSettings';
import { useActiveSeason } from '../../lib/season';
import { readJSON, writeJSON } from '../../lib/storage';
import { notify, notifyError } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import { Callout } from '../../components/pageKit';
import { Icon } from '../../components/icons';
import { VIEW_PRESET_KEYS, viewPresetKeyOf, type ViewPresetKey } from '../../field/3d/views';
import { beginReplay, displayName, parseRecordingFile, pickRecordingFile } from '../logs/Recordings';
import {
  confirmKey, declaredSeason, isLocalHost, readSimSetting, robotAddress, robotChip, runTimeText, seasonMatches, simChip, simPlan, usingSim,
  SIM_SETTING_KEY, VIEW_ENTRY_NAME, writeSimSetting, type ChipState, type SimSetting,
} from './sourceModel';
import { addField3dAuditStates } from './auditStates';
import './sourceBar.css';

const PAGE = 'field3d';
const SIM_HOST = 'localhost';
/** How often the Sim chip asks localhost (ms): while a run goes, and otherwise. */
const PROBE_RUN_MS = 1000;
const PROBE_IDLE_MS = 3000;
/** The largest file a drop opens (a .wpilog is read whole). */
const DROP_MAX_BYTES = 256 * 1024 * 1024;
/** localStorage: the last camera key (1 to 6) used on this page. */
const VIEW_KEY_KEY = 'kinetic.field3d.viewKey';

// ------------------------------------------------------------------------------------------------ shared state

interface SourceState {
  /** A Kinetic host answers on localhost: true, false, or null before the first answer (or in a browser). */
  simFound: boolean | null;
  run: SimRunStatus | null;
  /** A file is being read or a run is starting. */
  busy: 'log' | 'run' | null;
  /** The UI audit's stand-ins (audit states only). */
  audit: { simFound?: boolean; run?: SimRunStatus; season?: string } | null;
}

const useSources = create<SourceState>(() => ({ simFound: null, run: null, busy: null, audit: null }));

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.closest?.('[role="dialog"]'));
}

const tick = () => new Promise((r) => setTimeout(r, 16));

/** Replays a recording file on this page. */
async function openFile(f: { name: string; text?: string; bytes?: Uint8Array }): Promise<void> {
  useSources.setState({ busy: 'log' });
  try {
    await tick(); // let the busy state paint before a large file is parsed
    const rec = parseRecordingFile(f);
    if (!rec.entries.length) notify(rec.wpilog ? 'That WPILOG file has no entries Kinetic can show.' : 'That file has no readable recording lines.', 'warn');
    else await beginReplay(rec, PAGE);
  } catch (e) {
    notifyError(`Could not open ${displayName(f.name)}`, e);
  } finally {
    useSources.setState({ busy: null });
  }
}

async function pickAndOpen(): Promise<void> {
  try {
    const f = await pickRecordingFile();
    if (f) await openFile(f);
  } catch (e) {
    notifyError('Could not open the file', e);
  }
}

async function openLastRun(path: string): Promise<void> {
  try {
    await openFile({ name: path, bytes: await native.fs.readBinary(path) });
  } catch (e) {
    notifyError('Could not open the last sim run', e);
  }
}

/** Connects to the simulator; on its own, not while a robot runs an OpMode or a recording plays (the Sim chip is left for the user). */
function connectSim(auto: boolean): void {
  const s = useRobot.getState();
  if (s.competitionLocal) return;
  const robotBusy = s.source === 'live' && s.status === 'connected' && !isLocalHost(s.host) && s.opModeState?.state === 'RUNNING';
  // A replay is never ended by itself (opening never closes anything): the user picks Sim when ready.
  if (auto && (robotBusy || s.source === 'replay')) {
    notify(`The simulator is up. Select Sim to connect to it (${robotBusy ? 'the robot is running an OpMode' : 'a recording is playing'}).`, 'info');
    return;
  }
  s.connect(SIM_HOST);
}

// ------------------------------------------------------------------------------------------------ the bar

export function SourceBar() {
  const link = useRobot(useShallow((s) => ({ status: s.status, source: s.source, host: s.host, lastError: s.lastError, notResponding: s.notResponding, sim: s.hello ? !!s.hello.robot.sim : undefined })));
  const competition = useRobot((s) => s.competitionLocal);
  const replaying = link.source === 'replay';
  const replayName = useRobot((s) => s.replay?.name ?? '');
  const { simFound, run, busy, audit } = useSources();
  const found = audit?.simFound ?? simFound;
  const shownRun = audit?.run ?? run;
  const [dir] = useProjectDir();
  const [simRaw] = useAppSetting<unknown>(SIM_SETTING_KEY, undefined);
  const plan = simPlan(dir, readSimSetting(simRaw, dir));
  const running = shownRun?.state === 'running';
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useSimWatch();

  const robot: ChipState = competition ? { tone: 'off', word: 'Competition mode' } : robotChip(link);
  const sim: ChipState = competition ? { tone: 'off', word: 'Competition mode' } : simChip(link, isElectron ? found : null);
  const here = (c: ChipState) => c.tone === 'on' || c.tone === 'quiet';
  const robotHost = robotAddress(link.host, (peekAppSetting<unknown[]>('recentHosts') ?? []) as unknown[], ROBOT_HOSTS[0].addr);
  const lastLog = shownRun?.state === 'exited' ? shownRun.lastLog : null;

  const openLog = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (!lastLog) {
      void pickAndOpen();
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 4 });
  };
  const menuItems: MenuEntry[] = lastLog
    ? [
        { label: 'Open a file…', text: 'Open a file', icon: <Icon name="folder" size={14} />, onSelect: () => void pickAndOpen() },
        { kind: 'sep' },
        {
          label: (
            <span className="f3-src-last">
              <span>Last sim run</span>
              <span className="f3-src-last-name mono">{displayName(lastLog.name)}</span>
            </span>
          ),
          text: 'Last sim run',
          icon: <Icon name="play" size={14} />,
          desc: new Date(lastLog.modified).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
          onSelect: () => void openLastRun(lastLog.path),
        },
      ]
    : [];

  return (
    <div className="f3-sources" role="group" aria-label="Data source">
      <Chip
        name="Robot"
        state={robot}
        disabled={competition}
        current={here(robot)}
        title={competition ? 'Competition mode keeps Kinetic off the robot' : usingSim(link) ? `Switch from the simulator to the robot at ${robotHost}` : `Connect to the robot at ${robotHost}`}
        onClick={() => !here(robot) && useRobot.getState().connect(robotHost)}
      />
      <Chip
        name="Sim"
        state={sim}
        disabled={competition}
        current={here(sim)}
        title={competition ? 'Competition mode keeps Kinetic off the robot' : sim.tone === 'found' ? 'A simulator is running on this laptop: connect to it' : 'Connect to the simulator on this laptop'}
        onClick={() => !here(sim) && connectSim(false)}
      />
      <Chip
        name="Log…"
        state={replaying ? { tone: 'on', word: 'Playing' } : null}
        current={replaying}
        busy={busy === 'log'}
        title={replaying ? `Playing ${replayName}. Open another .wpilog or Kinetic recording` : 'Open a .wpilog or a Kinetic recording and play it here'}
        onClick={openLog}
        hasPopup={!!lastLog}
      />
      <Chip
        name="Hub logs…"
        state={null}
        title="List the hub's data logs over a USB cable, newest first, and play the one you choose here"
        onClick={() => navigate('logs', { tab: 'robot', source: 'usb', replayOn: PAGE })}
      />
      {isElectron ? (
        <RunSim plan={plan} dir={dir} run={shownRun} running={running} />
      ) : (
        <span className="hint f3-run-none">Run sim needs the desktop app.</span>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menuItems} label="Open a log" onClose={() => setMenu(null)} />}
    </div>
  );
}

function Chip({ name, state, title, onClick, disabled, current, busy, hasPopup }: {
  name: string;
  state: ChipState | null;
  title: string;
  onClick(e: ReactMouseEvent<HTMLButtonElement>): void;
  disabled?: boolean;
  current?: boolean;
  busy?: boolean;
  hasPopup?: boolean;
}) {
  return (
    <button
      type="button"
      className={`f3-src${busy ? ' busy' : ''}`}
      data-tone={state?.tone ?? 'none'}
      aria-current={current ? 'true' : undefined}
      aria-haspopup={hasPopup ? 'menu' : undefined}
      disabled={disabled || busy}
      title={title}
      onClick={onClick}
      data-f3-source={name.replace(/…$/, '').toLowerCase().replace(/\s+/g, '-')}
    >
      {state && <span className="f3-src-dot" aria-hidden />}
      <span className="f3-src-name">{name}</span>
      {state && <span className="f3-src-word">{state.word}</span>}
    </button>
  );
}

// ------------------------------------------------------------------------------------------------ Run sim

function RunSim({ plan, dir, run, running }: { plan: ReturnType<typeof simPlan>; dir: string; run: SimRunStatus | null; running: boolean }) {
  const busy = useSources((s) => s.busy === 'run');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running]);

  if (running && run) {
    return (
      <span className="f3-run on" role="status">
        <span className="f3-run-dot" aria-hidden />
        <span className="f3-run-text">
          Sim running <span className="mono">{runTimeText(now - (run.startedAt ?? now))}</span>
        </span>
        <button type="button" className="btn small" onClick={() => void stopRun()} title="Stop the sim run and everything it started">
          <Icon name="stop" size={12} /> Stop
        </button>
      </span>
    );
  }
  if (plan.kind !== 'ok') {
    return (
      <button
        type="button"
        className="btn small ghost f3-run-set"
        onClick={() => navigate('settings', { section: 'project' })}
        title={plan.kind === 'error' ? plan.message : 'Name the command that runs your simulator, in Settings > Project'}
      >
        Set a sim command
      </button>
    );
  }
  return (
    <button type="button" className={`btn small f3-run-btn${busy ? ' busy' : ''}`} disabled={busy} onClick={() => void startRun(dir)} title={`Run ${plan.text} in the project folder`}>
      {!busy && <Icon name="play" size={12} />} Run sim
    </button>
  );
}

async function startRun(dir: string): Promise<void> {
  const raw = peekAppSetting<unknown>(SIM_SETTING_KEY);
  const setting = readSimSetting(raw, dir);
  const plan = simPlan(dir, setting);
  if (plan.kind !== 'ok') return;
  if (!plan.confirmed) {
    const ok = await askConfirm({
      title: 'Run this sim command?',
      message: (
        <div className="f3-run-confirm">
          <p>Kinetic runs the command your project names, in its folder. Run it only if you trust this project.</p>
          <dl>
            <dt>Command</dt>
            <dd className="mono">{plan.text}</dd>
            <dt>Folder</dt>
            <dd className="mono">{dir}</dd>
          </dl>
        </div>
      ),
      okLabel: 'Run',
    });
    if (!ok) return;
    void setAppSetting(SIM_SETTING_KEY, writeSimSetting(peekAppSetting<unknown>(SIM_SETTING_KEY), dir, { ...setting, confirmed: confirmKey(dir, plan.argv) }));
  }
  useSources.setState({ busy: 'run' });
  try {
    const st = await native.simRun.start({ dir, argv: plan.argv, logDir: setting.logDir });
    useSources.setState({ run: st });
  } catch (e) {
    notify(ipcErrorText(e), 'err', { title: 'Could not run the sim' });
  } finally {
    useSources.setState({ busy: null });
  }
}

async function stopRun(): Promise<void> {
  try {
    useSources.setState({ run: await native.simRun.stop() });
  } catch (e) {
    notifyError('Could not stop the sim run', e);
  }
}

/**
 * While the page is open: asks localhost whether a simulator answers (the Sim chip), follows a sim run (connects when
 * the simulator answers, says how it ended), and lists its log when it ends.
 */
function useSimWatch(): void {
  const running = useSources((s) => s.run?.state === 'running');
  const connectedLocal = useRobot((s) => s.source === 'live' && s.status !== 'disconnected' && isLocalHost(s.host));
  const autoConnected = useRef<number | null>(null);

  // the run's state: once on mount, then every second while it runs
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    const read = async () => {
      try {
        const st = await native.simRun.status();
        if (!alive) return;
        const prev = useSources.getState().run;
        useSources.setState({ run: st });
        if (prev?.state === 'running' && st.state === 'exited') ended(st);
      } catch {
        /* an older main process: no Run sim */
      }
    };
    void read();
    if (!running) return () => void (alive = false);
    const id = window.setInterval(() => void read(), PROBE_RUN_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [running]);

  // the Sim chip: is a simulator answering on this laptop? (not asked while connected to it)
  useEffect(() => {
    if (!isElectron || connectedLocal) return;
    let alive = true;
    const ask = async () => {
      const port = await native.simRun.probe().catch(() => null);
      if (!alive) return;
      useSources.setState({ simFound: port != null });
      const st = useSources.getState().run;
      if (port != null && st?.state === 'running' && autoConnected.current !== st.startedAt) {
        autoConnected.current = st.startedAt;
        connectSim(true);
      }
    };
    void ask();
    const id = window.setInterval(() => void ask(), running ? PROBE_RUN_MS : PROBE_IDLE_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [connectedLocal, running]);
}

/** Says how a run ended: its log is ready, it was stopped, or it failed (with its last line of output). */
function ended(st: SimRunStatus): void {
  if (st.lastLog) {
    notify(`${displayName(st.lastLog.name)} is under Log… as the last sim run.`, 'ok', {
      title: st.stopped ? 'Sim run stopped' : 'Sim run finished',
      action: { label: 'Play it', onClick: () => void openLastRun(st.lastLog!.path) },
    });
    return;
  }
  if (st.stopped) return;
  if (st.error || st.exitCode !== 0) {
    void native.simRun.output(3).then(
      (lines) => notify(st.error ?? (lines.filter(Boolean).join('\n') || `It ended with code ${st.exitCode}.`), 'err', { title: 'The sim run failed' }),
      () => notify(st.error ?? `It ended with code ${st.exitCode}.`, 'err', { title: 'The sim run failed' }),
    );
  }
}

// ------------------------------------------------------------------------------------------------ extras

/** The drop target, the camera keys 1 to 6, and the wrong-season banner (see the file comment). */
export function SourceExtras({ pageRef }: { pageRef: RefObject<HTMLElement | null> }) {
  const dragging = useFileDrop();
  useViewKeys(pageRef);
  useSourceAuditStates();
  return (
    <>
      <SeasonBanner />
      {dragging && (
        <div className="f3-drop" aria-hidden>
          <span className="f3-drop-text">
            <Icon name="upload" size={18} /> Drop the .wpilog or .jsonl file to play it here
          </span>
        </div>
      )}
    </>
  );
}

/** Drop a .wpilog or .jsonl anywhere on the window while this page is open: it replays here. */
function useFileDrop(): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      const f = files.find((x) => /\.(wpilog|jsonl)$/i.test(x.name));
      if (!f) {
        notify('Drop a .wpilog file or a Kinetic recording (.jsonl) to play it here.', 'warn');
        return;
      }
      if (f.size > DROP_MAX_BYTES) {
        notify(`${f.name} is too large to open (${Math.round(f.size / 1048576)} MB).`, 'warn');
        return;
      }
      void (async () => {
        try {
          if (/\.wpilog$/i.test(f.name)) await openFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
          else await openFile({ name: f.name, text: await f.text() });
        } catch (err) {
          notifyError(`Could not open ${f.name}`, err);
        }
      })();
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return dragging;
}

/**
 * Shows a view preset through the camera toolbar's own controls (its view buttons and alliance list), so the view,
 * its pressed button, and its saved state stay the toolbar's. false when the toolbar is not ready.
 */
function showViewPreset(root: HTMLElement, p: ViewPresetKey): boolean {
  const button = root.querySelector<HTMLButtonElement>(p.view === 'reset' ? '[data-f3-reset]' : `[data-f3-view="${p.view}"]`);
  if (!button || button.disabled) return false;
  button.click();
  if (p.alliance) {
    const alliance = p.alliance;
    let frames = 0;
    // The alliance list shows once the toolbar is in the Alliance station view (the next render).
    const pick = () => {
      const select = root.querySelector<HTMLSelectElement>('[data-f3-alliance]');
      if (select) {
        if (select.value !== alliance) {
          select.value = alliance;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (++frames < 30) requestAnimationFrame(pick);
    };
    pick();
  }
  return true;
}

/** Keys 1 to 6 show a view; the last one (by key or toolbar) is remembered and shown again when the page opens. */
function useViewKeys(pageRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = pageRef.current;
    if (!root) return;
    let touched = false;
    const remember = (key: string | null) => {
      touched = true;
      writeJSON(VIEW_KEY_KEY, key);
    };
    const onKey = (e: KeyboardEvent) => {
      const p = viewPresetKeyOf(e);
      if (!p || e.defaultPrevented || isTyping(e.target)) return;
      if (showViewPreset(root, p)) {
        e.preventDefault();
        remember(p.key);
      }
    };
    // The toolbar's own choices are remembered the same way (Orbit field and Orbit robot go back to the default).
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.('button[data-f3-view], button[data-f3-reset]');
      if (!el || !e.isTrusted) return;
      if (el.hasAttribute('data-f3-reset')) return remember('1');
      const view = el.getAttribute('data-f3-view');
      const alliance = root.querySelector<HTMLSelectElement>('[data-f3-alliance]')?.value;
      const p = VIEW_PRESET_KEYS.find((k) => k.view === view && (view !== 'driverStation' || k.alliance === alliance));
      remember(p && p.key !== '1' ? p.key : null);
    };
    const onChange = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (!e.isTrusted || !el?.matches?.('[data-f3-alliance]')) return;
      const p = VIEW_PRESET_KEYS.find((k) => k.view === 'driverStation' && k.alliance === (el as HTMLSelectElement).value);
      remember(p?.key ?? null);
    };
    window.addEventListener('keydown', onKey);
    root.addEventListener('click', onClick, true);
    root.addEventListener('change', onChange, true);

    // Show the remembered view once the toolbar is ready (the 3D view loads on demand), unless the user chose first.
    const saved = readJSON<unknown>(VIEW_KEY_KEY, null);
    const preset = VIEW_PRESET_KEYS.find((k) => k.key === saved && k.key !== '1');
    let observer: MutationObserver | null = null;
    let timer = 0;
    const stopWaiting = () => {
      observer?.disconnect();
      observer = null;
      window.clearTimeout(timer);
    };
    if (preset) {
      const tryShow = () => {
        if (touched || showViewPreset(root, preset)) stopWaiting();
      };
      observer = new MutationObserver(tryShow);
      observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
      timer = window.setTimeout(stopWaiting, 15000);
      tryShow();
    }
    return () => {
      stopWaiting();
      window.removeEventListener('keydown', onKey);
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('change', onChange, true);
    };
  }, [pageRef]);
}

/** One line when the robot or the recording declares a season other than the app's; nothing when it declares none. */
function SeasonBanner() {
  // Not per frame: the topics change rarely, and only the view entry's value is watched.
  const topics = useRobot((s) => (s.status === 'connected' ? s.topics : null));
  const viewName = useMemo(
    () => (topics ? (Object.keys(topics).find((n) => n === VIEW_ENTRY_NAME || n.endsWith(`/${VIEW_ENTRY_NAME}`)) ?? null) : null),
    [topics],
  );
  const viewValue = useRobot((s) => (viewName ? s.values[viewName] : undefined));
  const declared = useMemo(
    () => (topics ? declaredSeason(Object.values(topics), (n) => (n === viewName ? viewValue : undefined)) : null),
    [topics, viewName, viewValue],
  );
  const replaying = useRobot((s) => s.source === 'replay');
  const auditSeason = useSources((s) => s.audit?.season);
  const pack = useActiveSeason().pack;
  const season = auditSeason ?? declared;
  if (!season || !pack || seasonMatches(season, pack)) return null;
  return (
    <Callout kind="warn" role="status" className="f3-season">
      <span>
        {replaying ? 'This recording' : 'The robot code'} is for the season <strong>{season}</strong>, and Kinetic is set to{' '}
        <strong>{pack.name}</strong>: the field and match timing may not match.
      </span>
      <button type="button" className="btn small ghost" onClick={() => navigate('settings', { section: 'season' })}>
        Change season
      </button>
    </Callout>
  );
}

// ------------------------------------------------------------------------------------------------ audit states

const AUDIT_RUN: SimRunStatus = {
  state: 'running', dir: '', argv: ['gradlew', 'sim'], startedAt: Date.now() - 7000, endedAt: null, exitCode: null, stopped: false, error: null, lastLog: null,
};

/** The UI audit's states of the source row: Sim found, a run going, the Last sim run menu, and the season banner. */
function useSourceAuditStates(): void {
  useEffect(() => {
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const set = async (audit: SourceState['audit']) => {
      useSources.setState({ audit });
      await frames();
    };
    return addField3dAuditStates('g47-play', [
      { name: 'Sources: simulator found', enter: () => set({ simFound: true }) },
      { name: 'Sources: sim running', enter: () => set({ simFound: true, run: { ...AUDIT_RUN, startedAt: Date.now() - 7000 } }) },
      {
        name: 'Sources: last sim run listed',
        enter: () =>
          set({
            simFound: false,
            run: { ...AUDIT_RUN, state: 'exited', endedAt: Date.now(), exitCode: 0, lastLog: { path: 'sim-run.wpilog', name: 'sim-run.wpilog', size: 1, modified: Date.now() } },
          }),
      },
      { name: 'Sources: wrong-season banner', enter: () => set({ season: 'Another season' }) },
      { name: 'Sources: idle', enter: () => set(null) },
    ]);
  }, []);
}

// ------------------------------------------------------------------------------------------------ setting

/**
 * Settings > Project: the sim command Run sim runs in the project folder, and the folder its .wpilog files go to.
 * Saved on this laptop for this project folder. A changed command asks again before its first run.
 */
export function SimCommandSetting({ dir, row }: { dir: string; row(label: string, hint: ReactNode, id: string, control: ReactNode): ReactNode }) {
  const id = useId();
  const [raw, setRaw] = useAppSetting<unknown>(SIM_SETTING_KEY, undefined);
  const saved = readSimSetting(raw, dir);
  const [command, setCommand] = useState(saved.command);
  const [logDir, setLogDir] = useState(saved.logDir);
  useEffect(() => {
    setCommand(saved.command);
    setLogDir(saved.logDir);
  }, [saved.command, saved.logDir]);
  const parsed = command.trim() ? parseSimCommand(command) : null;
  const cmdError = parsed && 'error' in parsed ? parsed.error : null;
  const dirCheck = checkSimLogDir(logDir);
  const dirError = 'error' in dirCheck ? dirCheck.error : null;
  const commit = () => {
    if (!dir) return;
    const next: SimSetting = { command: command.trim(), logDir: 'dir' in dirCheck ? dirCheck.dir : saved.logDir };
    if (saved.confirmed) next.confirmed = saved.confirmed;
    if (next.command !== saved.command || next.logDir !== saved.logDir) setRaw(writeSimSetting(raw, dir, next));
  };
  const off = !dir || !isElectron;
  const shown = parsed && 'argv' in parsed ? simCommandText(parsed.argv) : '';
  return (
    <>
      {row(
        'Sim command',
        cmdError ?? (off ? 'Choose the project folder first.' : 'Run sim on the 3D Field page runs it in the project folder. Kinetic asks before the first run.'),
        `${id}-cmd`,
        <input
          id={`${id}-cmd`}
          className={`input mono f3-set-input${cmdError ? ' invalid' : ''}`}
          value={command}
          disabled={off}
          spellCheck={false}
          placeholder="gradlew :TeamCode:sim"
          aria-invalid={!!cmdError}
          title={shown || undefined}
          onChange={(e) => setCommand(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />,
      )}
      {row(
        'Sim log folder',
        dirError ?? 'Inside the project folder. The newest .wpilog there after a run is its Last sim run.',
        `${id}-log`,
        <input
          id={`${id}-log`}
          className={`input mono f3-set-input${dirError ? ' invalid' : ''}`}
          value={logDir}
          disabled={off}
          spellCheck={false}
          placeholder="build/sim-runs"
          aria-invalid={!!dirError}
          onChange={(e) => setLogDir(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />,
      )}
    </>
  );
}

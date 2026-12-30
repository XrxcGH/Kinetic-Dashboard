// App-wide robot event handling for the dashboard:
//   - automatic tab switching (the Autonomous / TeleOp / Testing tabs, and the Setup tab for no OpMode, follow
//     the robot's OpMode),
//   - robot notifications: LogMsg src 'notify' -> toast, src 'selectTab' -> switch dashboard tab,
//   - robot marks: LogMsg src 'mark' (Kinetic.mark) -> the live robot mark source (robot/events.ts), drawn on live graphs;
//     a recording already holds the log line, which its reader turns into a mark, so nothing is written to it here,
//   - default cards for what the robot sends (widgetFactory.adaptLayoutToRobot), checked when its topics change.
// startRobotEvents() is called once by App.
import type { LogMsg, OpModeInfo, OpModeStateMsg } from '@shared/protocol';
import type { RobotStore } from '../robot/storeTypes';
import { robotNowMs, useRobot } from '../robot/store';
import { activeOpModeName } from '../robot/selectors';
import { opModeKind } from '../robot/opMode';
import { addRobotLogMarks } from '../robot/events';
import { padNotice, useDriving } from '../robot/drivingStore';
import { modalOpen, onModalsClosed } from '../components/Modal';
import { notify, type ToastKind } from '../components/toast';
import { getAppSetting } from '../lib/appSettings';
import { navigate } from '../lib/nav';
import type { TabMode } from './types';
import { selectTab, useLayout } from './layoutStore';
import { keepStopPlaces } from '../robot/StopButton';
import { scheduleLayoutAdaptation } from './widgetFactory';

// ------------------------------------------------------------------------------------------------ testing patterns

export interface TestingPatterns {
  /** OpMode group has any of these as a whole word or phrase (case-insensitive) -> Testing. */
  groups: string[];
  /** OpMode name has any of these as a whole word or phrase (case-insensitive) -> Testing. */
  names: string[];
}

/** App setting (lib/appSettings.ts) with the user's TestingPatterns; the Settings page edits it. */
export const TESTING_PATTERNS_KEY = 'testingPatterns';

/**
 * Words that mark a test, tuning, or diagnostic OpMode.  They match whole words only, so "Contest Auto", "Fastest
 * Auto", "Deliver TeleOp", and "Checkpoint Auto" stay competition OpModes, while "Flywheel Tuner", "Hardware Check",
 * "Odometry Live", "DriveTest", and "Arm_Tests" are tests.
 */
export const DEFAULT_TESTING_PATTERNS: TestingPatterns = {
  groups: ['Test', 'Testing', 'Diagnostic', 'Tuning', 'Kinetic'],
  names: ['Test', 'Testing', 'Tester', 'Check', 'Tuner', 'Tuning', 'Diagnostic', 'Calibration', 'Live'],
};

let patterns: TestingPatterns = DEFAULT_TESTING_PATTERNS;

export function setTestingPatterns(p: TestingPatterns) {
  patterns = p;
}

/**
 * Text as lower-case words between spaces: camelCase, letters next to digits, underscores, and punctuation all split
 * words ("PIDTuner_v2" -> " pid tuner v 2 ").
 */
function words(text: string): string {
  const spaced = text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return ` ${spaced} `;
}

/** True when `text` has one of the patterns as whole words (a plural "s" is allowed: "Tests", "Checks"). */
export function matchesAny(text: string, list: string[]): boolean {
  if (!text) return false;
  const t = words(text);
  return list.some((p) => {
    const w = words(p).trim();
    return !!w && (t.includes(` ${w} `) || t.includes(` ${w}s `));
  });
}

/** Which tab mode an OpMode state asks for. */
export function modeForOpMode(state: OpModeStateMsg | null, opModes: OpModeInfo[]): TabMode {
  const name = activeOpModeName(state);
  if (name == null) return 'disabled';
  const info = opModes.find((o) => o.name === name);
  const group = info?.group ?? '';
  if (matchesAny(group, patterns.groups) || matchesAny(name, patterns.names)) return 'testing';
  if (info?.flavor === 'SYSTEM') return 'testing';
  // the flavor, else "auto" in the name (robot/opMode.ts; the Field widget uses the same rule)
  return opModeKind(state, opModes) ?? 'disabled';
}

/** Identity of "the current OpMode run": changes when another OpMode starts or the OpMode stops. */
export function opModeKey(state: OpModeStateMsg | null): string | null {
  return activeOpModeName(state);
}

/**
 * True from a lost link until the robot reports its OpMode again, when an OpMode was in INIT or running at the last
 * report (`lastKey`).  Null is "unknown" then, not "no OpMode", so Auto tabs stay on the tab with the last values.
 */
export function holdsTab(s: Pick<RobotStore, 'source' | 'opModeState'>, lastKey: string | null): boolean {
  return s.source === 'live' && s.opModeState == null && lastKey != null;
}

/** The last OpMode the tabs followed (opModeKey); kept while the link is lost. */
let lastKey: string | null = null;

/** An OpMode is in INIT: the tab stays, because START and the auto choices are on the tab where INIT was pressed. */
export function waitsForStart(s: Pick<RobotStore, 'opModeState'>): boolean {
  return s.opModeState?.state === 'INIT' && activeOpModeName(s.opModeState) != null;
}

/** The tab mode the robot asks for now, or null to stay on the current tab (holdsTab, waitsForStart). */
export function autoTabMode(s: Pick<RobotStore, 'source' | 'opModeState' | 'opModes'>): TabMode | null {
  return holdsTab(s, lastKey) || waitsForStart(s) ? null : modeForOpMode(s.opModeState, s.opModes);
}

/** The tab whose change waits: an open dialog can belong to one of its cards and would close with it, on STOP too. */
let waitingTab: string | null = null;

function applyAutoSwitch(force: boolean) {
  const l = useLayout.getState();
  if (!l.autoSwitch || !l.loaded) return;
  if (modalOpen()) {
    waitingTab = l.activeTabId;
    return;
  }
  const r = useRobot.getState();
  if (!force && l.autoSwitchPausedKey != null) return;
  const mode = autoTabMode(r);
  if (mode == null) return;
  const tab = l.layout.tabs.find((t) => t.mode === mode);
  if (!tab || tab.id === l.activeTabId) return;
  keepStopPlaces();
  selectTab(tab.id, false);
}

// ------------------------------------------------------------------------------------------------ notifications

const LEVEL_KIND: Record<string, ToastKind> = { debug: 'info', info: 'info', warn: 'warn', error: 'err' };

function handleLogs(newLogs: LogMsg[]) {
  // A replay seek or a connect backlog can deliver many messages at once: do not flood the screen.
  if (newLogs.length > 12) return;
  const now = robotNowMs();
  for (const m of newLogs) {
    if (m.src !== 'notify' && m.src !== 'selectTab') continue;
    if (now > 0 && now - m.ts > 10000) continue; // old message from a backlog
    // Kinetic turned that gamepad off by itself and said why: "let go to drive again" would be wrong now.
    if (padNotice(m)?.why === 'paused' && useDriving.getState().padSlot == null) continue;
    if (m.src === 'notify') {
      const nl = m.msg.indexOf('\n');
      const title = nl >= 0 ? m.msg.slice(0, nl) : m.msg;
      const body = nl >= 0 ? m.msg.slice(nl + 1) : '';
      notify(body || title, LEVEL_KIND[m.level] ?? 'info', { title: body ? title : undefined, timeoutMs: 5000 });
    } else {
      const name = m.msg.trim().toLowerCase();
      const tab = useLayout.getState().layout.tabs.find((t) => t.name.trim().toLowerCase() === name);
      if (tab) {
        selectTab(tab.id, false);
        navigate('dashboard');
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------ marks

/**
 * Kinetic.mark messages (LogMsg src 'mark') -> live marks of kind `robot`. Every new message counts (a connect backlog
 * too: marks are placed at their robot time and a repeated one is skipped). In replay the recording's own marks are
 * shown instead, so none are added.
 */
function handleMarks(newLogs: LogMsg[]) {
  if (useRobot.getState().source === 'replay') return;
  addRobotLogMarks(newLogs, robotNowMs(), performance.now());
}

// ------------------------------------------------------------------------------------------------ start

let started = false;

export function startRobotEvents() {
  if (started) return;
  started = true;

  void getAppSetting<TestingPatterns>(TESTING_PATTERNS_KEY).then((p) => {
    if (p && Array.isArray(p.groups) && Array.isArray(p.names)) patterns = p;
  });

  lastKey = opModeKey(useRobot.getState().opModeState);
  let lastOpModes = useRobot.getState().opModes;
  let waited = waitsForStart(useRobot.getState());
  let lastLog: LogMsg | undefined = useRobot.getState().logs[useRobot.getState().logs.length - 1];
  // What the robot sends (topics, cameras, tunables): new mechanisms get their default cards (widgetFactory).
  let lastFeatureInputs = featureInputs(useRobot.getState());

  useRobot.subscribe((s) => {
    const inputs = featureInputs(s);
    if (inputs.some((v, i) => v !== lastFeatureInputs[i])) {
      lastFeatureInputs = inputs;
      scheduleLayoutAdaptation();
    }

    // OpMode changes and START -> tab switching.  A lost link is not a change: the next report is compared with the last one.
    const key = holdsTab(s, lastKey) ? lastKey : opModeKey(s.opModeState);
    const started = waited && s.opModeState?.state === 'RUNNING';
    if (s.opModeState) waited = waitsForStart(s);
    if (key !== lastKey) {
      lastKey = key;
      lastOpModes = s.opModes;
      useLayout.setState({ autoSwitchPausedKey: null });
      applyAutoSwitch(true);
    } else if (started) {
      lastOpModes = s.opModes;
      applyAutoSwitch(false); // a tab picked by hand during INIT stays
    } else if (s.opModes !== lastOpModes) {
      lastOpModes = s.opModes;
      // A new OpMode list (sent on every reconnect) only changes the mode of a RUNNING OpMode; with none running the
      // wanted tab is always Setup, so a tab the user picked by hand stays open.
      if (key != null) applyAutoSwitch(false);
    }

    // New log lines -> notifications.
    const logs = s.logs;
    const tail = logs[logs.length - 1];
    if (tail !== lastLog) {
      const fresh: LogMsg[] = [];
      for (let i = logs.length - 1; i >= 0; i--) {
        if (logs[i] === lastLog) break;
        fresh.push(logs[i]);
        if (fresh.length > 50) break;
      }
      lastLog = tail;
      if (fresh.length) {
        fresh.reverse();
        handleMarks(fresh);
        handleLogs(fresh);
      }
    }
  });

  onModalsClosed(() => {
    const same = waitingTab === useLayout.getState().activeTabId; // else the dialog chose a tab
    waitingTab = null;
    if (same) applyAutoSwitch(false);
  });

  // When the layout finishes loading (or auto switch is turned back on), match the current OpMode.
  let wasLoaded = useLayout.getState().loaded;
  let wasAuto = useLayout.getState().autoSwitch;
  let wasName = useLayout.getState().name;
  useLayout.subscribe((l) => {
    if ((l.loaded && !wasLoaded) || (l.autoSwitch && !wasAuto)) applyAutoSwitch(false);
    // A layout that loads (or another one the user switches to) gets the same check against the robot.
    if ((l.loaded && !wasLoaded) || l.name !== wasName) scheduleLayoutAdaptation();
    wasLoaded = l.loaded;
    wasAuto = l.autoSwitch;
    wasName = l.name;
  });
}

/** The parts of the robot state that decide which default cards fit (compared by reference). */
function featureInputs(s: ReturnType<typeof useRobot.getState>): unknown[] {
  return [s.topics, s.hello, s.tunableById, s.status, s.source];
}

/** Key to pass to selectTab() for a manual tab pick (pauses auto switching while this OpMode runs). */
export function currentOpModeKey(): string | null {
  const s = useRobot.getState();
  return holdsTab(s, lastKey) ? lastKey : opModeKey(s.opModeState);
}

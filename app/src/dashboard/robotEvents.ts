// App-wide robot event handling for the dashboard:
//   - automatic tab switching (Autonomous / TeleOp / Testing / Disabled tabs follow the robot's OpMode),
//   - robot notifications: LogMsg src 'notify' -> toast, src 'selectTab' -> switch dashboard tab.
// startRobotEvents() is called once by App.
import type { LogMsg, OpModeInfo, OpModeStateMsg } from '@shared/protocol';
import { robotNowMs, useRobot } from '../robot/store';
import { notify, type ToastKind } from '../components/toast';
import { getAppSetting } from '../components/appSettings';
import { navigate } from '../lib/nav';
import type { TabMode } from './types';
import { selectTab, useLayout } from './layoutStore';

// ------------------------------------------------------------------------------------------------ testing patterns

export interface TestingPatterns {
  /** OpMode group contains any of these (case-insensitive) -> Testing. */
  groups: string[];
  /** OpMode name contains any of these (case-insensitive) -> Testing. */
  names: string[];
}

export const DEFAULT_TESTING_PATTERNS: TestingPatterns = {
  groups: ['Start here', 'Kinetic', 'Test', 'Diagnostic'],
  names: ['Check', 'Tuner', 'Test', 'Diagnostic', 'Live'],
};

let patterns: TestingPatterns = DEFAULT_TESTING_PATTERNS;

export function setTestingPatterns(p: TestingPatterns) {
  patterns = p;
}

function matchesAny(text: string, list: string[]) {
  const t = text.toLowerCase();
  return list.some((p) => p.trim() && t.includes(p.trim().toLowerCase()));
}

/** Which tab mode an OpMode state asks for. */
export function modeForOpMode(state: OpModeStateMsg | null, opModes: OpModeInfo[]): TabMode {
  if (!state || !state.name || state.name.startsWith('$') || state.state === 'STOPPED') return 'disabled';
  const info = opModes.find((o) => o.name === state.name);
  const group = info?.group ?? '';
  if (matchesAny(group, patterns.groups) || matchesAny(state.name, patterns.names)) return 'testing';
  if (info?.flavor === 'SYSTEM') return 'testing';
  if (info?.flavor === 'AUTONOMOUS') return 'auto';
  if (info?.flavor === 'TELEOP') return 'teleop';
  return /auto/i.test(state.name) ? 'auto' : 'teleop';
}

/** Identity of "the current OpMode run": changes when another OpMode starts or the OpMode stops. */
export function opModeKey(state: OpModeStateMsg | null): string | null {
  if (!state || !state.name || state.name.startsWith('$') || state.state === 'STOPPED') return null;
  return state.name;
}

function applyAutoSwitch(force: boolean) {
  const l = useLayout.getState();
  if (!l.autoSwitch || !l.loaded) return;
  const r = useRobot.getState();
  if (!force && l.autoSwitchPausedKey != null) return;
  const mode = modeForOpMode(r.opModeState, r.opModes);
  const tab = l.layout.tabs.find((t) => t.mode === mode);
  if (tab && tab.id !== l.activeTabId) selectTab(tab.id, false);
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

// ------------------------------------------------------------------------------------------------ start

let started = false;

export function startRobotEvents() {
  if (started) return;
  started = true;

  void getAppSetting<TestingPatterns>('testingPatterns').then((p) => {
    if (p && Array.isArray(p.groups) && Array.isArray(p.names)) patterns = p;
  });

  let lastKey = opModeKey(useRobot.getState().opModeState);
  let lastOpModes = useRobot.getState().opModes;
  let lastLog: LogMsg | undefined = useRobot.getState().logs[useRobot.getState().logs.length - 1];

  useRobot.subscribe((s) => {
    // OpMode changes -> tab switching.
    const key = opModeKey(s.opModeState);
    if (key !== lastKey) {
      lastKey = key;
      useLayout.setState({ autoSwitchPausedKey: null });
      applyAutoSwitch(true);
    } else if (s.opModes !== lastOpModes) {
      lastOpModes = s.opModes;
      applyAutoSwitch(false);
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
      if (fresh.length) handleLogs(fresh.reverse());
    }
  });

  // When the layout finishes loading (or auto switch is turned back on), match the current OpMode.
  let wasLoaded = useLayout.getState().loaded;
  let wasAuto = useLayout.getState().autoSwitch;
  useLayout.subscribe((l) => {
    if ((l.loaded && !wasLoaded) || (l.autoSwitch && !wasAuto)) applyAutoSwitch(false);
    wasLoaded = l.loaded;
    wasAuto = l.autoSwitch;
  });
}

/** Key to pass to selectTab() for a manual tab pick (pauses auto switching while this OpMode runs). */
export function currentOpModeKey(): string | null {
  return opModeKey(useRobot.getState().opModeState);
}

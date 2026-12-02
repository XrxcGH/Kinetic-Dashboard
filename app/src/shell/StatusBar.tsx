// Bottom status bar, always visible: connection on the left, robot and OpMode in the middle,
// and latency, battery, and the app version on the right.  The replay bar sits above it.
// Like the connection bar, it fits itself to the width by levels (useFitLevel) instead of cutting text.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PORT } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { UpdateChip } from './update/UpdateChip';
import { useFitLevel } from './ConnectionBar';

/** Battery thresholds (volts), the same ones the connection bar uses. */
const BATTERY_LOW = 12;
const BATTERY_WARN = 12.6;

// Levels, in the order details give way (each one is also in a tooltip or on the connection bar).
const LV_NO_VERSION = 1; // the app version (Settings > About has it)
const LV_NO_ROBOT_NAME = 2; // the robot name in the middle (the connection bar's details have it)
const LV_SHORT_CONN = 3; // "Robot: connected (localhost)" -> "Robot: connected"
const LV_NO_BATTERY = 4; // the battery (the connection bar shows it)
const LV_TIGHT = 5; // last resort: the OpMode name in the middle may shorten (full text in its tooltip)

const OP_STATE: Record<string, { icon: string; word: string }> = {
  RUNNING: { icon: '▶', word: 'Running' },
  INIT: { icon: '◐', word: 'INIT' }, // the FTC state name stays in capitals
  STOPPED: { icon: '■', word: 'Stopped' },
};

function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    native.app
      .info()
      .then((info) => {
        if (alive && info?.version) setVersion(info.version);
      })
      .catch(() => {
        /* The version is a nicety; the bar works without it. */
      });
    return () => {
      alive = false;
    };
  }, []);
  return version;
}

export function StatusBar() {
  const status = useRobot((s) => s.status);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const latencyMs = useRobot((s) => s.latencyMs);
  const source = useRobot((s) => s.source);
  // Rounded in the selector so the bar re-renders when the shown digit changes, not on every sample.
  const battery = useRobot((s) => {
    const v = s.values['Robot/Battery'];
    return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null;
  });
  const version = useAppVersion();
  const barRef = useRef<HTMLElement>(null);

  const replay = source === 'replay';
  const connected = status === 'connected' && !replay;
  const connecting = status === 'connecting' && !replay;
  const addr = `${host}${port !== DEFAULT_PORT ? `:${port}` : ''}`;

  const hasRobot = connected || replay;
  const robotName = hello?.robot.name ? `${hello.robot.name}${hello.robot.sim ? ' (simulator)' : ''}` : replay ? 'Recording' : 'Robot';
  const opName = opModeState?.name && !opModeState.name.startsWith('$') ? opModeState.name : null;
  const opState = opName && opModeState ? OP_STATE[opModeState.state] : undefined;
  const showBattery = battery != null && hasRobot;

  // What is shown, for the fit (the latency and battery readings keep their width: tabular digits).
  const fitKey = [status, source, addr, robotName, opName ?? '', opModeState?.state ?? '', showBattery, version ?? ''].join('|');
  const level = useFitLevel(barRef, LV_TIGHT, fitKey);
  const tight = level >= LV_TIGHT;

  const conn = replay
    ? { tone: 'warn', icon: '⟲', text: 'Replaying a recording', tip: 'The data on every page comes from a recording, not from the robot' }
    : connected
      ? {
          tone: 'ok',
          icon: '✓',
          text: level >= LV_SHORT_CONN ? 'Robot: connected' : `Robot: connected (${addr})`,
          tip: `Connected to the robot at ${addr}`,
        }
      : connecting
        ? {
            tone: 'warn',
            icon: '',
            text: level >= LV_SHORT_CONN ? 'Robot: connecting…' : `Robot: connecting to ${addr}…`,
            tip: `Trying to reach the robot at ${addr}`,
          }
        : { tone: 'err', icon: '✕', text: 'Robot: disconnected', tip: 'Not connected. Enter the robot address in the top bar and press Connect.' };
  const tipWord = opState ? (opModeState?.state === 'INIT' ? 'in INIT' : opState.word.toLowerCase()) : '';
  const centerTip = hasRobot ? `${robotName}: ${opName ? `${opName}${tipWord ? ` (${tipWord})` : ''}` : 'no OpMode is active'}` : 'Waiting for a robot';

  const batteryTone = battery == null ? '' : battery < BATTERY_LOW ? 'text-stop' : battery < BATTERY_WARN ? 'text-warn' : 'text-go';
  const batteryIcon = battery == null ? '' : battery < BATTERY_LOW ? '✕' : battery < BATTERY_WARN ? '!' : '✓';
  const batteryWord = battery == null ? '' : battery < BATTERY_LOW ? 'low: charge it' : battery < BATTERY_WARN ? 'getting low' : 'good';

  return (
    <footer ref={barRef} className={`statusbar${tight ? ' statusbar-tight' : ''}`} aria-label="Status">
      <div className={`statusbar-cell statusbar-conn ${conn.tone}`} role="status" aria-live="polite" title={conn.tip}>
        <span className="statusbar-icon" aria-hidden>
          {connecting ? <span className="spinner" style={{ width: 10, height: 10 }} /> : conn.icon}
        </span>
        <span>{conn.text}</span>
      </div>

      {/* Only the last level shortens the middle; its tooltip has the full text. */}
      <div className="statusbar-cell statusbar-center" title={centerTip} data-audit-allow-truncate={tight ? '' : undefined}>
        {hasRobot ? (
          <>
            {level < LV_NO_ROBOT_NAME && (
              <>
                <span className="statusbar-text">{robotName}</span>
                <span className="statusbar-sep" aria-hidden>
                  ·
                </span>
              </>
            )}
            {opName ? (
              <span className="statusbar-text">
                {opState && <span aria-hidden>{opState.icon} </span>}
                {opName}
                {opState && <span className="muted"> · {opState.word}</span>}
              </span>
            ) : (
              <span className="muted statusbar-text">No OpMode</span>
            )}
          </>
        ) : (
          <span className="muted statusbar-text">Waiting for a robot</span>
        )}
      </div>

      <div className="statusbar-cell statusbar-right">
        <span className="statusbar-item" title="Round-trip time of the last ping to the robot">
          <span className="statusbar-key">Latency</span>
          <span className="mono statusbar-latency">{connected && latencyMs != null ? `${Math.round(latencyMs)} ms` : '– ms'}</span>
        </span>
        {showBattery && battery != null && level < LV_NO_BATTERY && (
          <span className="statusbar-item" title={`Battery ${battery.toFixed(1)} V (${batteryWord})`}>
            <span className="statusbar-key">Battery</span>
            <span className={`mono ${batteryTone}`}>
              <span aria-hidden>{batteryIcon} </span>
              {battery.toFixed(1)} V
            </span>
          </span>
        )}
        <UpdateChip />
        {version && level < LV_NO_VERSION && (
          <span className="statusbar-item" title={`Kinetic desktop app, version ${version}`}>
            <span className="statusbar-key">Kinetic</span>
            <span className="mono">v{version}</span>
          </span>
        )}
      </div>
    </footer>
  );
}

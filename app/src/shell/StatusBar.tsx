// Bottom status bar, always visible: connection on the left, the team label ("Team 12345", from Settings > Network),
// robot, and OpMode in the middle, and latency, battery, and the app version on the right.  The replay bar sits above it.
// Like the connection bar, it fits itself to the width by levels (useFitLevel) instead of cutting text.
import { useRef } from 'react';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { portReasonText } from '../robot/portProbe';
import { addrText, BATTERY, batteryLevel, OP_STATE, useBatteryVolts, useCompetitionOff, visibleOpModeName, type BatteryLevel } from '../robot/selectors';
import { competitionStatusText } from '../robot/competitionStatus';
import { formatVolts } from '../robot/format';
import { competitionLine } from '../components/notConnected';
import { UpdateChip } from './update/UpdateChip';
import { useFitLevel } from './useFitLevel';
import { useAppInfo } from '../lib/hooks';
import { useTeamIdentity } from '../lib/appSettings';
import { teamLabel, teamLine } from '../lib/teamIdentity';
// side effect: the robot health watcher latches app-side faults on every page (this bar is always mounted)
import '../robot/diagWatch';

// Levels, in the order details give way (each one is also in a tooltip or on the connection bar).
const LV_NO_VERSION = 1; // the app version (Settings > About has it)
const LV_NO_ROBOT_NAME = 2; // the robot name in the middle (the connection bar's details have it)
const LV_NO_TEAM = 3; // the team label in the middle (Settings > Network and the middle's tooltip have it)
const LV_SHORT_CONN = 4; // "Robot: connected (localhost)" -> "Robot: connected"
const LV_NO_BATTERY = 5; // the battery (the connection bar shows it)
const LV_TIGHT = 6; // last resort: the OpMode name in the middle may shorten (full text in its tooltip)

/** Text color for each battery level (the thresholds are the connection bar's). */
const BATTERY_TONE: Record<BatteryLevel, string> = { low: 'text-stop', warn: 'text-warn', good: 'text-go' };

export function StatusBar() {
  const status = useRobot((s) => s.status);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const portAuto = useRobot((s) => s.portAuto);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const latencyMs = useRobot((s) => s.latencyMs);
  const source = useRobot((s) => s.source);
  // The battery by role (batteryVolts, else Robot/Battery), in the connection bar's format (robot/format.ts).
  const battery = useBatteryVolts() ?? null;
  const competitionOff = useCompetitionOff();
  const competitionLocal = useRobot((s) => s.competitionLocal);
  const competitionRobot = useRobot((s) => s.competitionRobot);
  const version = useAppInfo()?.version || null;
  const [team] = useTeamIdentity();
  const teamText = teamLabel(team); // '' when no number is set: no label and no separator
  const barRef = useRef<HTMLElement>(null);

  const replay = source === 'replay';
  const connected = status === 'connected' && !replay;
  const connecting = status === 'connecting' && !replay;
  // The effective address ("localhost:5812" only off the default port).  While Kinetic tries both ports, the host alone.
  const addr = connecting && portAuto ? host : addrText(host, port);
  const portReason = connected ? portReasonText(hello?.serverPort, DEFAULT_PORT) : null;
  // Competition mode keeps Kinetic off the robot on purpose: the same status word as the connection bar.
  const comp =
    competitionOff && !connected && !replay
      ? competitionStatusText({ local: competitionLocal, robot: competitionRobot, remembered: false, status, source, host })
      : null;

  const hasRobot = connected || replay;
  const robotName = hello?.robot.name ? `${hello.robot.name}${hello.robot.sim ? ' (simulator)' : ''}` : replay ? 'Recording' : 'Robot';
  const opName = visibleOpModeName(opModeState);
  const opState = opName && opModeState ? OP_STATE[opModeState.state] : undefined;
  const showBattery = battery != null && hasRobot;

  // What is shown, for the fit (the latency and battery readings keep their width: tabular digits).
  const fitKey = [status, source, addr, robotName, opName ?? '', opModeState?.state ?? '', showBattery, version ?? '', teamText, comp?.kind ?? ''].join('|');
  const level = useFitLevel(barRef, LV_TIGHT, fitKey);
  const tight = level >= LV_TIGHT;

  const conn = replay
    ? { tone: 'warn', icon: '⟲', text: 'Replaying a recording', tip: 'The data on every page comes from a recording, not from the robot' }
    : connected
      ? {
          tone: 'ok',
          icon: '✓',
          text: level >= LV_SHORT_CONN ? 'Robot: connected' : `Robot: connected (${addr})`,
          tip: `Connected to the robot at ${addr}${portReason ? `. ${portReason.tip}` : ''}`,
        }
      : comp
        ? { tone: 'off', icon: '⏻', text: level >= LV_SHORT_CONN ? 'Robot: off' : 'Robot: off (competition mode)', tip: comp.long }
        : connecting
        ? {
            tone: 'warn',
            icon: '',
            text: level >= LV_SHORT_CONN ? 'Robot: connecting…' : `Robot: connecting to ${addr}…`,
            tip: portAuto ? `Trying to reach the robot at ${host} on ports ${DEFAULT_PORT} and ${FALLBACK_PORT}` : `Trying to reach the robot at ${addr}`,
          }
        : { tone: 'err', icon: '✕', text: 'Robot: disconnected', tip: 'Not connected. Enter the robot address in the top bar and press Connect.' };
  const tipWord = opState ? (opModeState?.state === 'INIT' ? 'in INIT' : opState.word.toLowerCase()) : '';
  // While competition mode keeps Kinetic off, the middle says so (and where to turn it off) instead of "Waiting for a
  // robot"; the tooltip has the full sentence, as on the connection bar.
  const compLine = comp ? competitionLine(comp.kind === 'local' ? 'local' : 'robot') : null;
  const robotTip = hasRobot
    ? `${robotName}: ${opName ? `${opName}${tipWord ? ` (${tipWord})` : ''}` : 'no OpMode is active'}`
    : comp
      ? comp.long
      : 'Waiting for a robot';
  const centerTip = [teamLine(team), robotTip].filter(Boolean).join(' · ');

  const batteryLvl = battery == null ? null : batteryLevel(battery);
  const batteryTone = batteryLvl ? BATTERY_TONE[batteryLvl] : '';
  const batteryIcon = batteryLvl ? BATTERY[batteryLvl].icon : '';
  const batteryWord = batteryLvl ? BATTERY[batteryLvl].word : '';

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
        {teamText && level < LV_NO_TEAM && (
          <>
            <span className="statusbar-team">{teamText}</span>
            <span className="statusbar-sep" aria-hidden>
              ·
            </span>
          </>
        )}
        {/* the label gives way at the tightest level; screen readers still get it (sr-only takes no width) */}
        {teamText && level >= LV_NO_TEAM && <span className="sr-only">{teamText} · </span>}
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
        ) : compLine ? (
          <span className="muted statusbar-text">{compLine}</span>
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
          <span className="statusbar-item" title={`Battery ${formatVolts(battery)} (${batteryWord})`}>
            <span className="statusbar-key">Battery</span>
            <span className={`mono ${batteryTone}`}>
              <span aria-hidden>{batteryIcon} </span>
              {formatVolts(battery)}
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

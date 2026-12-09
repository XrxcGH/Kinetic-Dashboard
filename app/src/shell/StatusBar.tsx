// Bottom status bar, always visible: connection on the left, the team label ("Team 12345", from Settings > Network),
// robot, and OpMode in the middle, and latency, battery, and the app version on the right.  The replay bar sits above it.
// Like the connection bar, it fits itself to the width by levels (useFitLevel) instead of cutting text.
// While a robot health fault is latched (robot/diagFaults.ts: a possible brownout, a hub not responding, an over-current
// motor, or a Device Tester trip), the right side starts with one fault chip ("Possible brownout 14:02", the newest
// fault): a button that opens the Hubs card on the Hardware page.  It only reads app state, so it shows in competition
// mode too (R704: no robot request).  It is the last part to shorten: icon plus "Fault", full text in title and label.
import { useRef } from 'react';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { useRobot } from '../robot/store';
import { portReasonText } from '../robot/portProbe';
import { addrText, BATTERY, batteryLevel, OP_STATE, useBatteryVolts, useCompetitionOff, visibleOpModeName, type BatteryLevel } from '../robot/selectors';
import { competitionStatusText } from '../robot/competitionStatus';
import { usbLinkTip } from '../robot/link';
import { formatVolts } from '../robot/format';
import { competitionLine } from '../components/notConnected';
import { UpdateChip } from './update/UpdateChip';
import { useFitLevel } from './useFitLevel';
import { useAppInfo } from '../lib/hooks';
import { useTeamIdentity } from '../lib/appSettings';
import { teamLabel, teamLine } from '../lib/teamIdentity';
import { navigate } from '../lib/nav';
import { useDiagFaults, type DiagFault } from '../robot/diagFaults';
import { clockHM, FAULT_LABEL } from '../robot/hubs';
import { plural } from '../lib/text';
import { Icon } from '../components/icons';
import './shell.css';
// side effect: the robot health watcher latches app-side faults on every page (this bar is always mounted)
import '../robot/diagWatch';

// Levels, in the order details give way (each one is also in a tooltip or on the connection bar).
const LV_NO_VERSION = 1; // the app version (Settings > About has it)
const LV_NO_ROBOT_NAME = 2; // the robot name in the middle (the connection bar's details have it)
const LV_NO_TEAM = 3; // the team label in the middle (Settings > Network and the middle's tooltip have it)
const LV_SHORT_CONN = 4; // "Robot: connected (localhost)" -> "Robot: connected"
const LV_NO_BATTERY = 5; // the battery (the connection bar shows it)
const LV_TIGHT = 6; // the OpMode name in the middle may shorten (full text in its tooltip)
const LV_SHORT_FAULT = 7; // last resort: the fault chip says only "Fault" (full text in its title and label)

/**
 * The fault chip's text: the newest fault (named by robot/hubs.ts FAULT_LABEL), its time, and how many more
 * ("Possible brownout 14:02 (+1)").
 */
function faultChipText(faults: readonly DiagFault[]): { text: string; label: string; tip: string } | null {
  const f = faults[faults.length - 1];
  if (!f) return null;
  const more = faults.length - 1;
  const text = `${FAULT_LABEL[f.kind]} ${clockHM(f.at)}${more ? ` (+${more})` : ''}`;
  const moreText = more ? ` ${plural(more, 'more fault')}.` : '';
  const what = f.what.trim() ? `, ${f.what.trim()}` : '';
  return {
    text,
    label: `Fault: ${text}${what}.${moreText} Opens the Hubs card on the Hardware page.`,
    // the message already names the fault and the hub or motor ("Possible brownout: Expansion Hub 2 input fell to ...")
    tip: `At ${clockHM(f.at)}: ${f.message}${moreText} Click to open the Hubs card on the Hardware page.`,
  };
}

/** Text color for each battery level (the thresholds are the connection bar's). */
const BATTERY_TONE: Record<BatteryLevel, string> = { low: 'text-stop', warn: 'text-warn', good: 'text-go' };

/** What the middle of the bar says, in the pieces it is drawn from (the bar drops the team and robot at narrow levels). */
export interface CenterText {
  /** "Team 12345", or '' when no number is set. */
  team: string;
  /** The robot name, or null without a robot (live or replay). */
  robot: string | null;
  /** The OpMode, its state icon, and its state word ("■", "Auto", "Stopped"); null for no OpMode. */
  op: { name: string; icon?: string; word?: string } | null;
  /** The text shown without a robot ("Waiting for a robot", or the competition-mode line). */
  idle: string;
  /** More than the bar shows, for the tooltip only (the team name, the competition-mode sentence). */
  detail?: readonly (string | null | undefined)[];
}

/** The OpMode part as shown: "■ Auto · Stopped", "Auto", or "No OpMode". */
export function centerOpText(op: CenterText['op']): string {
  if (!op) return 'No OpMode';
  return `${op.icon ? `${op.icon} ` : ''}${op.name}${op.word ? ` · ${op.word}` : ''}`;
}

/**
 * The middle's tooltip: exactly the text the middle shows at full width ("Team 12345 · Robot · ■ Auto · Stopped"), so
 * whatever a narrow bar drops or cuts is in it word for word, then any detail on a line of its own.
 */
export function centerTooltip(c: CenterText): string {
  const shown = [c.team, ...(c.robot != null ? [c.robot, centerOpText(c.op)] : [c.idle])].filter(Boolean).join(' · ');
  const more = (c.detail ?? []).map((d) => d?.trim()).filter((d): d is string => !!d && d !== shown);
  return [shown, ...more].join('\n');
}

export function StatusBar() {
  const status = useRobot((s) => s.status);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const portAuto = useRobot((s) => s.portAuto);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const latencyMs = useRobot((s) => s.latencyMs);
  const source = useRobot((s) => s.source);
  const link = useRobot((s) => s.link);
  // The battery by role (batteryVolts, else Robot/Battery), in the connection bar's format (robot/format.ts).
  const battery = useBatteryVolts() ?? null;
  const competitionOff = useCompetitionOff();
  const competitionLocal = useRobot((s) => s.competitionLocal);
  const competitionRobot = useRobot((s) => s.competitionRobot);
  const version = useAppInfo()?.version || null;
  const [team] = useTeamIdentity();
  const teamText = teamLabel(team); // '' when no number is set: no label and no separator
  const barRef = useRef<HTMLElement>(null);
  const faults = useDiagFaults((s) => s.faults);
  const fault = faultChipText(faults);

  const replay = source === 'replay';
  const connected = status === 'connected' && !replay;
  const connecting = status === 'connecting' && !replay;
  // The effective address ("localhost:5812" only off the default port).  While Kinetic tries both ports, the host alone.
  // Over a USB cable: "USB", with the device in the tooltip (Settings > Network > Connect over).
  const usb = (connected || connecting) && link?.kind === 'usb' ? link : null;
  const addr = usb ? 'USB' : connecting && portAuto ? host : addrText(host, port);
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
  const fitKey = [status, source, addr, robotName, opName ?? '', opModeState?.state ?? '', showBattery, version ?? '', teamText, comp?.kind ?? '', fault?.text ?? ''].join('|');
  const level = useFitLevel(barRef, LV_SHORT_FAULT, fitKey);
  const tight = level >= LV_TIGHT;

  const conn = replay
    ? { tone: 'warn', icon: '⟲', text: 'Replaying a recording', tip: 'The data on every page comes from a recording, not from the robot' }
    : connected
      ? {
          tone: 'ok',
          icon: '✓',
          text: level >= LV_SHORT_CONN ? 'Robot: connected' : `Robot: connected (${addr})`,
          tip: `Connected to the robot ${usb ? usbLinkTip(usb) : `at ${addr}`}${portReason ? `. ${portReason.tip}` : ''}`,
        }
      : comp
        ? { tone: 'off', icon: '⏻', text: level >= LV_SHORT_CONN ? 'Robot: off' : 'Robot: off (competition mode)', tip: comp.long }
        : connecting
        ? {
            tone: 'warn',
            icon: '',
            text: level >= LV_SHORT_CONN ? 'Robot: connecting…' : usb ? 'Robot: connecting over USB…' : `Robot: connecting to ${addr}…`,
            tip: usb
              ? `Trying to reach the robot ${usbLinkTip(usb)}`
              : portAuto
                ? `Trying to reach the robot at ${host} on ports ${DEFAULT_PORT} and ${FALLBACK_PORT}`
                : `Trying to reach the robot at ${addr}`,
          }
        : { tone: 'err', icon: '✕', text: 'Robot: disconnected', tip: 'Not connected. Enter the robot address in the top bar and press Connect.' };
  // While competition mode keeps Kinetic off, the middle says so (and where to turn it off) instead of "Waiting for a
  // robot"; the tooltip has the full sentence, as on the connection bar.
  const compLine = comp ? competitionLine(comp.kind === 'local' ? 'local' : 'robot') : null;
  const idleText = compLine ?? 'Waiting for a robot';
  // The tooltip starts with exactly what the middle shows at full width, then the team name and the competition-mode
  // sentence when there are any.
  const fullTeam = teamLine(team);
  const centerTip = centerTooltip({
    team: teamText,
    robot: hasRobot ? robotName : null,
    op: opName ? { name: opName, icon: opState?.icon, word: opState?.word } : null,
    idle: idleText,
    detail: [fullTeam !== teamText ? fullTeam : null, comp?.long],
  });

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
        ) : (
          <span className="muted statusbar-text">{idleText}</span>
        )}
      </div>

      <div className="statusbar-cell statusbar-right">
        {/* announces a new fault (sr-only takes no width); the chip itself is a plain button */}
        <span className="sr-only" role="status">
          {fault ? `Fault: ${fault.text}` : ''}
        </span>
        {fault && (
          <button type="button" className="statusbar-item statusbar-fault" onClick={() => navigate('hardware', { focus: 'hubs' })} title={fault.tip} aria-label={fault.label}>
            <Icon name="alert" size={13} />
            <span>{level >= LV_SHORT_FAULT ? 'Fault' : fault.text}</span>
          </button>
        )}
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

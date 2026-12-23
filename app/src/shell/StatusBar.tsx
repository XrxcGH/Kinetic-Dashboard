// Bottom status bar, always visible: the connection in words on the left (the app's announcer for connection changes),
// the team label ("Team 12345", from Settings > Network) in the middle, and messages and the app version on the right.
// The robot name, OpMode, round trip, and battery are on the connection bar above (with STOP), so they are not repeated
// here.  The replay bar sits above it.  Like the connection bar, it fits itself to the width by levels (useFitLevel)
// instead of cutting text.
// While a robot health fault is latched (robot/diagFaults.ts: a possible brownout, a hub not responding, an over-current
// motor, or a Device Tester trip), the right side starts with one fault chip ("Possible brownout 14:02", the newest
// fault): a button that opens the Hubs card on the Hardware page.  It only reads app state, so it shows in competition
// mode too (R704: no robot request).  It is the last part to shorten: icon plus "Fault", full text in title and label.
import { useRef } from 'react';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { isConnecting, useRobot } from '../robot/store';
import { portReasonText } from '../robot/portProbe';
import { addrText, useCompetitionOff } from '../robot/selectors';
import { competitionStatusText } from '../robot/competitionStatus';
import { usbLinkTip } from '../robot/link';
import { cantReachText, reachChecks, useNotResponding, useUnreachable } from '../robot/reach';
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

// Levels, in the order details give way (each one is also in a tooltip or elsewhere in the app).
const LV_NO_VERSION = 1; // the app version (Settings > About has it)
const LV_NO_TEAM = 2; // the team label in the middle (Settings > Network has it; screen readers still get it)
const LV_SHORT_CONN = 3; // "Robot: connected (localhost)" -> "Robot: connected"
const LV_SHORT_FAULT = 4; // last resort: the fault chip says only "Fault" (full text in its title and label)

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

export function StatusBar() {
  const status = useRobot((s) => s.status);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const portAuto = useRobot((s) => s.portAuto);
  const hello = useRobot((s) => s.hello);
  const source = useRobot((s) => s.source);
  const link = useRobot((s) => s.link);
  const unreachable = useUnreachable();
  const quiet = useNotResponding();
  const noLibrary = useRobot((s) => s.noLibrary);
  const competitionOff = useCompetitionOff();
  const competitionLocal = useRobot((s) => s.competitionLocal);
  const competitionRobot = useRobot((s) => s.competitionRobot);
  const version = useAppInfo()?.version || null;
  const [team] = useTeamIdentity();
  const teamText = teamLabel(team); // '' when no number is set: no label
  const barRef = useRef<HTMLElement>(null);
  const faults = useDiagFaults((s) => s.faults);
  const fault = faultChipText(faults);

  const replay = source === 'replay';
  const connected = status === 'connected' && !replay;
  const connecting = isConnecting(status) && !replay;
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

  // Trying for a while with no answer (the no-library case has its own words on the connection bar).
  const noAnswer = unreachable && connecting && !comp && !noLibrary;
  const cantReach = cantReachText(addr, usb);

  // What is shown, for the fit.
  const fitKey = [status, noAnswer, quiet, source, addr, version ?? '', teamText, comp?.kind ?? '', fault?.text ?? ''].join('|');
  const level = useFitLevel(barRef, LV_SHORT_FAULT, fitKey);

  const conn = replay
    ? { tone: 'warn', icon: '⟲', text: 'Replaying a recording', tip: 'The data on every page comes from a recording, not from the robot' }
    : quiet
      ? { tone: 'warn', icon: '!', text: 'Robot: not responding', tip: `Nothing arrives from the robot. ${reachChecks(host, usb)}` }
    : connected
      ? {
          tone: 'ok',
          icon: '✓',
          text: level >= LV_SHORT_CONN ? 'Robot: connected' : `Robot: connected (${addr})`,
          tip: `Connected to the robot ${usb ? usbLinkTip(usb) : `at ${addr}`}${portReason ? `. ${portReason.tip}` : ''}`,
        }
      : comp
        ? { tone: 'off', icon: '⏻', text: level >= LV_SHORT_CONN ? 'Robot: off' : 'Robot: off (competition mode)', tip: comp.long }
        : noAnswer
        ? {
            tone: 'warn',
            icon: '',
            text: level >= LV_SHORT_CONN ? 'Robot: no answer' : `Robot: ${cantReach.charAt(0).toLowerCase()}${cantReach.slice(1)}`,
            tip: `${cantReach}. ${reachChecks(host, usb)} Kinetic keeps trying.`,
          }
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
  // The team line with the name when it says more than the label ("Team 12345 Example Robotics").
  const fullTeam = teamLine(team);

  return (
    <footer ref={barRef} className="statusbar" aria-label="Status">
      <div className={`statusbar-cell statusbar-conn ${conn.tone}`} role="status" aria-live="polite" title={conn.tip}>
        <span className="statusbar-icon" aria-hidden>
          {connecting ? <span className="spinner" /> : conn.icon}
        </span>
        <span>{conn.text}</span>
      </div>

      <div className="statusbar-cell statusbar-center" title={fullTeam || undefined}>
        {teamText && level < LV_NO_TEAM && <span className="statusbar-team">{teamText}</span>}
        {/* the label gives way at a narrow level; screen readers still get it (sr-only takes no width) */}
        {teamText && level >= LV_NO_TEAM && <span className="sr-only">{teamText}</span>}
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

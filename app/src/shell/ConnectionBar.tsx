import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { isConnecting, useRobot } from '../robot/store';
import { addressProblem, parseAddress, portReasonText, typedAddress } from '../robot/portProbe';
import {
  addrText,
  BATTERY_TEXT,
  buildLabel,
  opStateInfo,
  ROBOT_HOSTS,
  useBatteryStatus,
  useCompetitionOff,
  visibleOpModeName,
} from '../robot/selectors';
import { UNKNOWN_OPMODE_TIP, useLastOpMode } from '../robot/lastOpMode';
import { useEscStops } from '../robot/autoStop';
import { isIdleOpMode } from '../robot/opMode';
import { competitionStatusText } from '../robot/competitionStatus';
import { usbLinkTip } from '../robot/link';
import { formatVolts } from '../robot/format';
import { useTheme } from '../lib/theme';
import { navigate, openDoc, SETUP_DOC } from '../lib/nav';
import { AllianceMark } from '../components/AllianceMark';
import { Icon } from '../components/icons';
import { LINE_ICONS, LineIcon } from '../components/LineIcon';
import { menuBelow, PopupMenu, type MenuEntry, type MenuPlace } from '../components/Menu';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { contact } from '../robot/store';
import { cantReachText, NOT_RESPONDING, reachChecks, useNotResponding, useUnreachable } from '../robot/reach';
import { useRecorder } from '../robot/recorder';
import { formatDuration } from '../lib/format';
import { formatWhen } from '../pages/code/logic';
import { useNow } from '../lib/hooks';
import { StopButton, useStopHeld } from '../robot/StopButton';
import { cssZoomFactor } from '../lib/uiScale';
import { Age } from '../components/Age';
import { notify } from '../components/toast';
import { PRODUCT } from '@shared/names';
import { useFitLevel } from './useFitLevel';
import { setMatchAlliance, startMatchAlliance, useAllianceOldLibrary, useMatchAllianceLocked, useMatchAllianceStore } from '../robot/alliance';
import { allianceWord } from '../robot/allianceRule';
import '../robot/autoNotice'; // watches every run, whatever page is open
import { linkPracticeAlliance } from '../practice/allianceLink';

// Connection bar levels, in the order details give way.  STOP and the alliance stay at every width; the robot name,
// round-trip time, code build, battery, and address move into the "Robot details" popover, and on a phone the connection
// state, the OpMode's state, and the recording, too.
const LV_DETAILS = 1; // the build chip moves into the details popover (and the details button appears)
const LV_NO_LATENCY = 2; // "Kinetic Simulator (simulator) · 22 ms" -> "Kinetic Simulator (simulator)"
const LV_SHORT_STATUS = 3; // -> "Connected"
const LV_COMPACT_ADDR = 4; // the address field shrinks to fit the address
const LV_ICON_STATUS = 5; // the status shows its icon only (the status bar below still says it in words)
const LV_ICON_ALLIANCE = 6; // Red and Blue show their marks only (their tooltips have the words)
const LV_NO_IDLE_OP = 7; // the "No OpMode" badge leaves the bar (the details say it)
const LV_TIGHT = 8; // the OpMode name may shorten (full name in its tooltip and in the details), and the alliance's lock gives it its room
const LV_NO_THEME = 9; // the light and dark switch leaves the bar (Settings > Appearance has it)
const LV_NO_BATTERY = 10; // the battery leaves the bar (the details have it)
const LV_NO_ADDR = 11; // connected: the address leaves the bar (the details have it)
const LV_ICON_DISCONNECT = 12; // "Disconnect" shows its icon only
const LV_DOT_REC = 13; // a recording shows its dot only
const LV_NO_STATUS = 14; // the status icon leaves the bar (the status bar below says it)
const LV_NO_OP = 15; // the OpMode's state leaves the bar (the details say it)
const LV_NO_REC = 16; // last resort: the recording's dot leaves the bar (the details say it); STOP and the alliance never give way

/**
 * Connection bar (48 px, --bar-h; under the title bar), in three groups: connection (address well with the link dot
 * and recent addresses, connect / disconnect, link status), robot (active OpMode with a global STOP, battery, build),
 * and tools (recording / replay status and the theme switch).  It is the one place for the robot name, OpMode, round
 * trip, and battery: the status bar at the bottom does not repeat them.  It degrades by levels as the window narrows (see
 * useFitLevel): nothing is cut or drawn over something else at any width the app supports.
 */
export function ConnectionBar() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const portAuto = useRobot((s) => s.portAuto);
  const status = useRobot((s) => s.status);
  const latencyMs = useRobot((s) => s.latencyMs);
  const hello = useRobot((s) => s.hello);
  const opModeState = useRobot((s) => s.opModeState);
  const lastOp = useLastOpMode((s) => s.last);
  // The rule of Esc: also while the state is unknown or an INIT or START is on its way.
  const canStop = useEscStops();
  const stopHeld = useStopHeld();
  const lastError = useRobot((s) => s.lastError);
  const noLibrary = useRobot((s) => s.noLibrary);
  const source = useRobot((s) => s.source);
  const linkWasLost = useRobot((s) => s.linkWasLost);
  const link = useRobot((s) => s.link);
  const batteryNow = useBatteryStatus();
  const battery = batteryNow?.volts;
  const competitionOff = useCompetitionOff();
  const competitionLocal = useRobot((s) => s.competitionLocal);
  const competitionRobot = useRobot((s) => s.competitionRobot);
  const recording = useRecorder((s) => s.recording);
  const recStarted = useRecorder((s) => s.startedAt);
  const unreachable = useUnreachable();
  // Connected, but the robot went silent: the bar says so, and what it still shows of the robot is old.
  const quiet = useNotResponding();
  const { theme, toggle } = useTheme();
  // The field shows the address as the user typed it (the host alone when Kinetic picks the port: 5810, then 5812), or
  // the draft of a new one, which no retry touches.
  const typedAddr = typedAddress(host, port, portAuto);
  const [draft, setDraft] = useState<string | null>(null);
  const addr = draft ?? typedAddr;
  const [recent, setRecent] = useState<string[]>([]);
  const [menuAt, setMenuAt] = useState<MenuPlace | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const barRef = useRef<HTMLElement>(null);
  const addrRef = useRef<HTMLDivElement>(null);
  const addrInputRef = useRef<HTMLInputElement>(null);
  /** Enter was pressed and nothing typed since: the box still has the focus, and the next click selects the address as the first one did. */
  const entered = useRef(false);
  const detailsRef = useRef<HTMLButtonElement>(null);

  // Another address was chosen elsewhere (the Robot menu, Settings): a draft left in the box gives way.
  useEffect(() => {
    if (document.activeElement !== addrInputRef.current) setDraft(null);
  }, [typedAddr]);
  // The match-wide alliance (the chip below): load the saved choice, keep it in step with the robot and Practice.
  useEffect(() => {
    startMatchAlliance();
    linkPracticeAlliance();
  }, []);
  useEffect(() => {
    void getAppSetting<string[]>('recentHosts').then((r) => Array.isArray(r) && setRecent(r.filter((x) => typeof x === 'string')));
  }, []);

  // Remember addresses that connected, as the user typed them (no port in automatic mode).
  useEffect(() => {
    if (status !== 'connected' || source === 'replay') return;
    const a = typedAddress(host, port, portAuto);
    setRecent((r) => {
      const next = [a, ...r.filter((x) => x !== a)].slice(0, 6);
      void setAppSetting('recentHosts', next);
      return next;
    });
  }, [status, host, port, portAuto, source]);

  // No port typed: automatic (null), so Kinetic tries 5810, then 5812.
  const connectTo = (text: string) => {
    const problem = addressProblem(text);
    if (problem) {
      notify(problem, 'warn');
      return;
    }
    const { host: h, port: p } = parseAddress(text, DEFAULT_PORT);
    setDraft(null);
    useRobot.getState().connect(h, p);
  };

  const replay = source === 'replay';
  const connected = status === 'connected';
  // The reconnect loop reads as connecting: the bar holds "Connecting…" and Disconnect between tries.
  const connecting = isConnecting(status);
  const hasRobot = connected || replay;
  // Competition mode keeps Kinetic off the robot on purpose (the app setting, or the robot's announcement): not an error.
  const compOff = competitionOff && !connected && !replay;
  const comp = compOff ? competitionStatusText({ local: competitionLocal, robot: competitionRobot, remembered: false, status, source, host }) : null;
  // The robot app answered on port 8080 but Kinetic did not: the robot's code has no Kinetic library.
  const missingLib = noLibrary && !connected && !replay && !compOff;
  // Connecting for a while with no answer: the bar says so, when it last heard from the robot, and what to check.
  const noAnswer = unreachable && connecting && !replay && !compOff && !missingLib;
  const cantReach = cantReachText(portAuto ? host : addrText(host, port), link);
  const checks = reachChecks(host, link);
  const lastContact = noAnswer || quiet ? contact.last(host) : null;
  const dot = replay ? 'info' : quiet ? 'warn' : connected ? 'ok' : compOff ? 'off' : connecting ? 'warn live' : 'err';
  const opName = visibleOpModeName(opModeState);
  // Not connected, and an OpMode was in INIT or running at the last report: it may still run.
  const lostOp = !hasRobot && !compOff && lastOp && lastOp.state !== 'STOPPED' && !isIdleOpMode(lastOp.name) ? lastOp : null;
  const lostWord = lostOp?.state === 'RUNNING' ? 'running' : 'in INIT';
  // A lost robot keeps STOP on the bar, whatever it last reported: it may run an OpMode that Kinetic never heard of.
  const lost = !!lostOp || (!hasRobot && !compOff && (linkWasLost || (connecting && !!hello)));
  const robotName = `${hello?.robot.name ?? 'Robot'}${hello?.robot.sim ? ' (simulator)' : ''}`;
  const latencyText = quiet ? 'No answer' : `${latencyMs != null ? Math.round(latencyMs) : '–'} ms`;
  // Over a USB cable (Settings > Network > Connect over): a "USB" chip in the address well, the device in its tooltip.
  const usbLink = !replay && status !== 'disconnected' && link?.kind === 'usb' ? link : null;
  const usbTip = usbLink ? `${connected ? 'Connected' : 'Connecting'} to the robot ${usbLinkTip(usbLink)}. The address is used for Wi-Fi.` : '';
  const build = buildLabel(hello?.build);
  // In the laptop's time zone; the robot's own UTC string is in the tooltips.
  const buildTime = hello?.build?.time;
  const buildTip = hello?.build?.commit
    ? `Code on the robot: ${hello.build.branch ?? ''} ${hello.build.commit}${buildTime ? ` built ${formatWhen(buildTime)}` : ''}${hello.build.dirty ? ' with uncommitted changes' : ''}${buildTime ? `\nBuild time: ${buildTime}` : ''}`
    : '';
  // The one battery level (Battery card and Test Day too); while an OpMode runs, a neutral "under load" when it was good at rest, red at a brownout.
  const batteryInfo = batteryNow ? BATTERY_TEXT[batteryNow.status] : null;
  const batteryWord = batteryInfo?.word ?? '';
  const underLoad = batteryNow?.status === 'load';

  // What is shown, for the fit: a change here measures the bar again from the full form.
  const fitKey = [
    status,
    source,
    missingLib,
    compOff,
    noAnswer,
    quiet,
    robotName,
    // The reading has a fixed slot for up to "999 ms" (.connbar-latency), so only a longer one needs a new fit.
    latencyMs != null && Math.round(latencyMs) >= 1000,
    opName ?? '',
    opModeState?.state ?? 'unknown',
    canStop,
    lostOp ? `${lostWord} ${lostOp.name}` : '',
    lost,
    typeof battery === 'number',
    underLoad,
    build ?? '',
    recording,
    addr.length,
    !!usbLink,
  ].join('|');
  // While the details popover is open, the bar keeps its level (the button it hangs from must stay mounted), and so it
  // does during a press on STOP.
  const level = useFitLevel(barRef, LV_NO_REC, fitKey, detailsOpen || stopHeld);
  // The fit only applies while the robot group is on the bar; without it the bar is short.
  const lv = hasRobot || lost ? level : Math.min(level, LV_COMPACT_ADDR);

  const fullStatus = replay
    ? 'Replaying a recording (not connected)'
    : quiet
      ? NOT_RESPONDING
    : connected
      ? `${robotName} · ${latencyText}`
      : comp
        ? comp.full
        : missingLib
        ? `No ${PRODUCT} library on the robot`
        : noAnswer
          ? cantReach
          : connecting
          ? 'Connecting…'
          : 'Not connected';
  const statusText = replay
    ? lv >= LV_SHORT_STATUS
      ? 'Replaying'
      : fullStatus
    : connected && !quiet
      ? lv >= LV_SHORT_STATUS
        ? 'Connected'
        : lv >= LV_NO_LATENCY
          ? robotName
          : fullStatus
      : comp && lv >= LV_SHORT_STATUS
        ? comp.short
        : missingLib && lv >= LV_SHORT_STATUS
          ? `No ${PRODUCT} library`
          : fullStatus;
  // On screen, the round trip sits in a fixed-width slot so the bar does not jump (or need a new fit) as it changes.
  const statusShown =
    connected && !replay && !quiet && lv < LV_NO_LATENCY ? (
      // One inline run (a flex container would drop the space before the slot).
      <span>
        {robotName} · <span className="connbar-latency">{latencyText}</span>
      </span>
    ) : (
      statusText
    );
  // The checks give way first on a narrow bar, then the last contact; the tooltip keeps both.
  const reachShown = (noAnswer || quiet) && (
    <span className="connbar-reach">
      <span>
        <strong>{quiet ? NOT_RESPONDING : cantReach}</strong>
        {lv < LV_SHORT_STATUS && (
          <>
            {' · '}
            {lastContact != null ? (
              <>
                Last contact <Age since={lastContact} /> ago
              </>
            ) : (
              'No contact yet'
            )}
          </>
        )}
      </span>
      {noAnswer && lv < LV_NO_LATENCY && <span className="connbar-reach-checks">{checks}</span>}
    </span>
  );
  const robotGroup = hasRobot || lost;
  const iconOnly = robotGroup && lv >= LV_ICON_STATUS;
  const showDetails = hasRobot && lv >= LV_DETAILS;
  const showBuild = !!build && lv < LV_DETAILS;
  const compactAddr = lv >= LV_COMPACT_ADDR;
  // With no OpMode the badge has no name to shorten, so it gives way whole, before the tight level (where the robot
  // group may shrink and the bar can no longer measure what does not fit).
  const showOp = lv < (opName ? LV_NO_OP : LV_NO_IDLE_OP);
  const showRec = recording && !(showDetails && lv >= LV_NO_REC);
  const tight = lv >= LV_TIGHT;
  // To type another address, disconnect first: then the box is back.
  const showAddr = !(((connected && !replay && showDetails) || lost) && lv >= LV_NO_ADDR);
  const iconDisconnect = (connected || lost) && lv >= LV_ICON_DISCONNECT;

  useEffect(() => {
    if (!showDetails) setDetailsOpen(false);
  }, [showDetails]);

  // Recent addresses that are not already in the preset list.
  const otherRecent = recent.filter((r) => !ROBOT_HOSTS.some((p) => p.addr === r));
  const recentItems: MenuEntry[] = [
    { kind: 'title', label: 'Robot addresses' },
    ...ROBOT_HOSTS.map((p) => ({ label: p.addr, text: p.addr, desc: `${p.label} · ${p.hint}`, checked: addr === p.addr, onSelect: () => connectTo(p.addr) })),
    ...(otherRecent.length
      ? [{ kind: 'title' as const, label: 'Recent' }, ...otherRecent.map((r) => ({ label: r, text: r, checked: addr === r, onSelect: () => connectTo(r) }))]
      : []),
  ];

  // Connecting: the small Kinetic loader (the mark drawing in), in the status's amber.
  const statusIcon = replay ? '⟲' : quiet ? '!' : connected ? '✓' : compOff ? '⏻' : missingLib ? '!' : connecting ? <span className="spinner" /> : '✕';
  const statusTone = quiet ? 'text-warn' : connected && !replay ? 'text-go' : replay ? 'text-accent' : compOff ? 'muted' : missingLib || connecting ? 'text-warn' : 'muted';
  // Why the robot is on its port, when it is not the usual one (fallback 5812, or the robot's own setting).
  const portReason = connected && !replay ? portReasonText(hello?.serverPort, DEFAULT_PORT) : null;
  // The tooltip names the two ways back while competition mode keeps Kinetic off.
  const statusTip = comp
    ? comp.long
    : [portReason ? `${fullStatus}\nPort ${portReason.short}: ${portReason.tip}` : lastError ?? fullStatus, noAnswer ? `${checks} Kinetic keeps trying.` : quiet ? `Nothing arrives from the robot. ${checks}` : '', usbTip].filter(Boolean).join('\n');
  const stopOff = (
    <button type="button" className="btn stop small connbar-stop-off" disabled title={hasRobot ? 'No OpMode is running' : 'Not connected: use the Driver Station to stop the robot'}>
      <span aria-hidden>■</span> STOP
    </button>
  );
  const themeLabel = `Switch to the ${theme === 'dark' ? 'light' : 'dark'} mode`;
  const opWord = opModeState?.state ?? '';
  const opTip = opName ? `${opWord}: ${opName}` : opModeState ? 'No OpMode is running' : UNKNOWN_OPMODE_TIP;

  const detailRows: { k: string; v: string; title?: string }[] = hasRobot
    ? [
        { k: replay ? 'Source' : 'Robot', v: replay ? 'A recording (not connected)' : robotName },
        ...(connected && !replay ? [{ k: 'Address', v: usbLink ? `USB (serial ${usbLink.serial})` : `${host}:${port}` }] : []),
        ...(portReason ? [{ k: 'Port', v: portReason.short }] : []),
        ...(connected && !replay ? [{ k: 'Round trip', v: latencyText }] : []),
        { k: 'OpMode', v: opName ? `${opWord}: ${opName}` : opModeState ? 'None running' : 'Unknown' },
        ...(recording && !showRec ? [{ k: 'Recording', v: 'On' }] : []),
        ...(typeof battery === 'number' ? [{ k: 'Battery', v: `${formatVolts(battery)} (${batteryWord})` }] : []),
        ...(build ? [{ k: 'Code on the robot', v: `${build}${buildTime ? `, built ${formatWhen(buildTime)}` : ''}`, title: buildTime }] : []),
      ]
    : [];

  return (
    // A <section>, not a <header>: the title bar is the page's one banner landmark.
    <section ref={barRef} className={`connbar${tight ? ' connbar-tight' : ''}`} aria-label="Robot connection">
      {/* First, and there with a robot or a lost one: whatever the bar says, STOP is in one place. */}
      {((hasRobot && !replay) || lost) && <StopButton className="connbar-stop" off={stopOff} />}
      <div className="connbar-group">
        {showAddr && (
          <div className="connbar-addr" ref={addrRef}>
            <span className={`dot ${dot}`} aria-hidden />
            {usbLink && (
              <span className="chip" style={{ flex: 'none' }} title={usbTip}>
                USB<span className="sr-only">: {usbTip}</span>
              </span>
            )}
            <input
              ref={addrInputRef}
              className="input mono"
              value={addr}
              onChange={(e) => {
                entered.current = false;
                setDraft(e.target.value);
              }}
              onClick={(e) => {
                // Once the click is over: Chromium drops the selection of a selected text after the click event.
                const el = e.currentTarget;
                if (entered.current) setTimeout(() => el.select());
                entered.current = false;
              }}
              onFocus={(e) => e.currentTarget.select()}
              // Connected: there is no Connect button to press, so the box goes back to the address in use.
              onBlur={() => connected && setDraft(null)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                connectTo(addr);
                entered.current = true;
                e.currentTarget.select();
              }}
              aria-label="Robot address"
              title={`Robot address (Control Hub Wi-Fi: 192.168.43.1). Kinetic tries ${DEFAULT_PORT}, then ${FALLBACK_PORT}. Add :port only if your robot uses another one.`}
              spellCheck={false}
              // Compact: as wide as the address (the font is monospaced), at least "localhost" wide.
              style={compactAddr ? { width: `${Math.min(Math.max(addr.length, 9), 21) + 1}ch` } : undefined}
            />
            <button
              className="btn ghost icon small connbar-recent"
              aria-label="Recent robot addresses"
              aria-haspopup="menu"
              aria-expanded={!!menuAt}
              title="Recent and common robot addresses"
              onClick={() => addrRef.current && setMenuAt(menuBelow(addrRef.current, 6))}
            >
              <Icon name="chevronDown" size={14} />
            </button>
          </div>
        )}
        {status === 'disconnected' || replay ? (
          <button
            className="btn primary"
            onClick={() => connectTo(addr)}
            disabled={replay || competitionLocal}
            title={
              replay
                ? 'Exit the replay first'
                : competitionLocal
                  ? 'Competition mode is on. Turn it off in Settings > Network or on the banner.'
                  : 'Connect to the robot'
            }
          >
            Connect
          </button>
        ) : (
          <button
            className={`btn${iconDisconnect ? ' icon' : ''}`}
            onClick={() => useRobot.getState().disconnect()}
            aria-label={iconDisconnect ? (connected ? 'Disconnect' : 'Stop trying') : undefined}
            title={connected ? 'Disconnect from the robot and stop reconnecting' : 'Stop trying to connect to the robot'}
          >
            {iconDisconnect ? <LineIcon className="" d={LINE_ICONS.plug} size={18} /> : connected ? 'Disconnect' : 'Stop trying'}
          </button>
        )}
      </div>
      {/* The status bar at the bottom of the window announces connection changes (aria-live), so this copy stays quiet. */}
      {missingLib ? (
        // Same look as the status text, but it opens the setup guide.  The status bar announces the change.
        <button
          type="button"
          className="connbar-status connbar-status-link"
          title={`${lastError ?? fullStatus}\nClick for how to add it.`}
          onClick={() => void openDoc(SETUP_DOC)}
        >
          <span className={`connbar-status-icon ${statusTone}`} aria-hidden>
            {statusIcon}
          </span>
          {statusText}
        </button>
      ) : robotGroup && lv >= LV_NO_STATUS ? null : (
        <span className={`connbar-status${iconOnly ? ' icon-only' : ''}`} title={statusTip}>
          <span className={`connbar-status-icon ${statusTone}`} aria-hidden>
            {statusIcon}
          </span>
          {iconOnly ? <span className="sr-only">{statusText}</span> : reachShown || statusShown}
        </span>
      )}
      {lostOp && lv < LV_NO_OP && (
        <>
          <div className="sep" />
          <div className="connbar-group connbar-robot old" data-fit={tight ? '' : undefined}>
            <span className="badge connbar-op" data-fit={tight ? '' : undefined} title={`Unknown, last seen: ${lostOp.name} (${lostWord})\n${UNKNOWN_OPMODE_TIP}`}>
              <span aria-hidden>?</span>
              <span>Unknown, last seen: </span>
              <span className={`connbar-op-name${tight ? ' truncate' : ''}`} data-audit-allow-truncate={tight ? '' : undefined}>
                {lostOp.name}
              </span>
              <span> ({lostWord})</span>
            </span>
          </div>
        </>
      )}
      {hasRobot && (
        <>
          <div className="sep" />
          <div
            className={`connbar-group connbar-robot${quiet ? ' old' : ''}`}
            data-fit={tight ? '' : undefined}
            role={quiet ? 'group' : undefined}
            aria-label={quiet ? 'Last known, the robot is not responding' : undefined}
          >
            {showOp && (
              <span
                className={`badge ${opStateInfo(opModeState?.state).tone} connbar-op`}
                data-fit={tight ? '' : undefined}
                title={opTip}
              >
                {opName ? (
                  <>
                    <span aria-hidden>{opStateInfo(opModeState?.state).icon}</span>
                    <strong>{opWord}</strong>
                    {/* Shortened only on the last level, with the full name in the badge's tooltip and the details. */}
                    <span className={`connbar-op-name${tight ? ' truncate' : ''}`} data-audit-allow-truncate={tight ? '' : undefined} title={tight ? opName : undefined}>
                      {opName}
                    </span>
                  </>
                ) : (
                  <span>{opModeState ? 'No OpMode' : 'OpMode unknown'}</span>
                )}
              </span>
            )}
            {typeof battery === 'number' && (lv < LV_NO_BATTERY || !showDetails) && (
              <span className={`badge ${batteryInfo?.tone} connbar-battery`} title={`Battery ${formatVolts(battery)} (${batteryWord})`}>
                <span aria-hidden>{batteryInfo?.icon}</span> {formatVolts(battery)}
                {/* The words give way once the bar is tight; the tooltip and the details keep them. */}
                {underLoad && lv < LV_COMPACT_ADDR ? ' under load' : <span className="sr-only">, {batteryWord}</span>}
              </span>
            )}
            {showBuild && (
              <span className="chip connbar-build" title={buildTip}>
                {build}
              </span>
            )}
            {showDetails && (
              <button
                ref={detailsRef}
                className="btn ghost icon connbar-more"
                aria-label="Robot details"
                aria-haspopup="dialog"
                aria-expanded={detailsOpen}
                title="Robot details: name, round trip, battery, and the code on the robot"
                onClick={() => setDetailsOpen((v) => !v)}
              >
                <Icon name="more" />
              </button>
            )}
          </div>
        </>
      )}
      <div className="spacer" />
      <div className="connbar-group">
        <AllianceChip iconOnly={robotGroup && lv >= LV_ICON_ALLIANCE} showLock={!tight} />
        {showRec && <RecIndicator startedAt={recStarted} dotOnly={lv >= LV_DOT_REC} />}
        {replay && (
          <span className="badge info pulse" title="The data on every page comes from a recording">
            <span aria-hidden>⟲</span> Replay
          </span>
        )}
        {lv < LV_NO_THEME && (
          <button className="btn ghost icon" onClick={toggle} aria-label={themeLabel} title={themeLabel}>
            <span key={theme} className="connbar-theme-icon" aria-hidden>
              {theme === 'dark' ? <MoonIcon /> : <SunIcon />}
            </span>
          </button>
        )}
      </div>
      {menuAt && <PopupMenu {...menuAt} items={recentItems} onClose={() => setMenuAt(null)} label="Robot addresses" minWidth={260} />}
      {detailsOpen && showDetails && detailsRef.current && (
        <DetailsPopover anchor={detailsRef.current} rows={detailRows} onClose={() => setDetailsOpen(false)} />
      )}
    </section>
  );
}

/*
 * Theme switch icons: drawn in SVG, since the text glyphs (☀ ☾) depend on the font and the sun reads as an asterisk
 * at 16 px.  They show the current theme; the button's aria-label says what a click does.  Stroked in currentColor,
 * so they follow the button's text color in both themes.
 */
function SunIcon() {
  const rays = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <svg className="connbar-theme-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" focusable="false">
      <circle cx="12" cy="12" r="4" />
      {rays.map((a) => (
        <line key={a} x1="12" y1="2.5" x2="12" y2="5" transform={`rotate(${a} 12 12)`} />
      ))}
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg className="connbar-theme-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" focusable="false">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}

/**
 * The details that give way on a narrow bar, in a small popover under the "Robot details" button.  Escape, a click
 * outside, or moving the focus out closes it; the focus goes back to the button.
 */
function DetailsPopover({ anchor, rows, onClose }: { anchor: HTMLElement; rows: { k: string; v: string; title?: string }[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Right-aligned under the button, kept inside the window.  Viewport px -> CSS px (only differs from 1 in a plain
  // browser, where the UI scale is CSS zoom), like PopupMenu.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const z = cssZoomFactor();
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth * z;
    const left = Math.max(6, Math.min(a.right - w, window.innerWidth - w - 6));
    setPos({ left: left / z, top: (a.bottom + 6) / z });
  }, [anchor, rows.length]);

  // Focus moves in once it is placed and visible (a hidden element cannot take the focus), so Escape works at once.
  const placed = pos != null;
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      onClose();
    };
    const onResize = () => onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onResize);
    };
    // Set up once per opening: onClose only flips a flag in the bar, so a new function each render changes nothing.
  }, [anchor]);

  return createPortal(
    <div
      ref={ref}
      className="menu connbar-details"
      role="dialog"
      aria-label="Robot details"
      tabIndex={-1}
      style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          anchor.focus();
        } else if (e.key === 'Tab') {
          // The popover lives at the end of the page; Tab goes on from its button, as if it sat right after it.
          onClose();
          anchor.focus();
        }
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !e.currentTarget.contains(to) && !anchor.contains(to)) onClose();
      }}
    >
      <div className="menu-title">Robot details</div>
      <dl className="connbar-details-list">
        {rows.map((r) => (
          <div key={r.k} className="connbar-details-row">
            <dt>{r.k}</dt>
            <dd title={r.title}>{r.v}</dd>
          </div>
        ))}
      </dl>
    </div>,
    document.body,
  );
}

const ALLIANCES = ['red', 'blue'] as const;

/**
 * The match-wide alliance: Red and Blue side by side (a circle for red, a square for blue, and the word), for the Field
 * cards, Practice, Shooter, and the robot.  A solid outline and a filled mark: somebody picked it and the robot has it.
 * A dashed outline and a hollow mark: it is only remembered here, or an OpMode's default, and a click picks it.  A
 * dashed outline and a filled mark: the pick waits for the robot.  While the connected robot runs an OpMode it is locked (it says why when pressed).  On the icon-only level of a narrow bar
 * the words move into the labels and the tooltips.
 */
function AllianceChip({ iconOnly, showLock }: { iconOnly: boolean; showLock: boolean }) {
  const { alliance, set, isDefault, ask, unused, waiting } = useMatchAllianceStore();
  const locked = useMatchAllianceLocked();
  const oldLibrary = useAllianceOldLibrary();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const state = unused
    ? `in use, since this OpMode is fixed to it; the pick, ${unused}, stays for the next OpMode`
    : set
      ? 'set on the robot'
      : waiting
        ? 'your pick, not on the robot yet'
        : isDefault
          ? "the OpMode's default, nobody picked it"
          : 'not set on the robot';
  const note = locked
    ? '\nLocked while the OpMode runs: stop it, or change the alliance in INIT.'
    : oldLibrary && !set
      ? "\nThe robot's Kinetic library is older, so a pick may reach it only in INIT. Check it here before START."
      : waiting && !connected
        ? '\nKinetic sends it when the robot is connected and stopped, or asks you when somebody picked there.'
        : '';
  return (
    <div className={`connbar-alliance${set ? ' set' : waiting ? ' waiting' : ''}${locked ? ' locked' : ''}${iconOnly ? ' icon-only' : ''}`} role="group" aria-label="Alliance">
      {ALLIANCES.map((a) => {
        const word = allianceWord(a);
        const shown = a === alliance;
        const what = shown ? `${word} alliance, ${state}` : a === ask ? `${word} alliance, your pick, not set on the robot` : `${word} alliance`;
        const action = locked ? '' : shown && (set || (waiting && !connected)) ? '' : `\nClick to set ${a} everywhere${connected ? ' and on the robot' : ''}.`;
        return (
          <button
            key={a}
            type="button"
            className={`connbar-alliance-btn ${a}${shown ? ' shown' : ''}${a === ask ? ' ask' : ''}`}
            aria-label={what}
            aria-pressed={shown && set}
            aria-disabled={locked || undefined}
            title={what + action + note}
            onClick={() => void setMatchAlliance(a)}
          >
            <AllianceMark alliance={a} />
            {!iconOnly && <span>{word}</span>}
          </button>
        );
      })}
      {locked && showLock && <Icon name="lock" size={12} />}
    </div>
  );
}
function RecIndicator({ startedAt, dotOnly }: { startedAt: number | null; dotOnly: boolean }) {
  useNow(1000); // re-render every second for the elapsed time
  return (
    <button
      className={`btn small connbar-rec${dotOnly ? ' icon' : ''}`}
      onClick={() => navigate('logs')}
      aria-label={dotOnly ? 'Recording' : undefined}
      title="Recording every robot message. Open Logs & Recordings to stop."
    >
      <span className="rec-dot pulse" aria-hidden />
      {!dotOnly && (
        <>
          <span>REC</span>
          <span className="mono connbar-rec-time">{startedAt ? formatDuration(Date.now() - startedAt) : ''}</span>
        </>
      )}
    </button>
  );
}

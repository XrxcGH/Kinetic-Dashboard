// The robot connection and everything the robot tells us, as one zustand store.
// Every page and widget reads robot state from here (useRobot(selector)) and sends commands through its actions.
//
// Replay mode: startReplay(name, entries) disconnects from the robot and feeds a recording's messages through the
// same handle() path with their original timing, so every page and widget shows the recorded data as if live.
// While replaying: source === 'replay', status === 'connected' (so widgets render data), send() returns false, and
// request() rejects.  Check `source` (or isReplaying()) when you need to know whether the data is live.
//
// The status (robot/connStatus.ts): the automatic reconnect loop is 'reconnecting', steady from the first failed or lost
// connection until the robot connects or the loop stops; it never flips to 'disconnected' between tries.  send() and
// request() refuse until the status is 'connected'.  A robot that goes silent without closing the socket is
// `notResponding` first, still connected so that STOP goes out, and then a lost link like any other (robot/silence.ts).
//
// Laptop link statistics (robot/linkStats.ts): `linkStats` below is fed from the handlers that already exist (the 1 Hz
// ping, pong, the socket opening and closing, and values messages; no timer of its own), and each round trip also goes
// into robot/history.ts under LINK_LATENCY_KEY without moving the graphs' right edge.
import { create } from 'zustand';
import type {
  ClientMsg, CompetitionMsg, DevicesMsg, GamepadStatusMsg, HelloMsg, LogMsg, OpModeInfo, OpModeRun, OpModeStateMsg, ResultMsg,
  ServerConfigInfo, ServerMsg, TelemetryMsg, TestProgressMsg, TestResultMsg, TestSamplesMsg, TopicInfo, TopicValue, TunableField,
  TunableGroup, TunablesManifestExtras,
} from '@shared/protocol';
import { COMPETITION_SETTING_KEY, DEFAULT_PORT, DEFAULT_ROBOT_HOST, FALLBACK_PORT, PROTOCOL_VERSION } from '@shared/protocol';
import { clearHistory, endValues, getSeries, pushSample, shiftSeries, toNumber } from './history';
import { createLinkStats, LINK_LATENCY_KEY, type LinkTime } from './linkStats';
import { notify } from '../components/toast';
import { COMPETITION_HOSTS_KEY, readJSON, writeJSON } from '../lib/storage';
import {
  COMPETITION_LOCAL_ERROR,
  COMPETITION_ROBOT_DEFAULT,
  competitionOffHint,
  forgetHost,
  isLocalHost,
  isRememberedHost,
  rememberHost,
} from './competitionStatus';
import { HELLO_WAIT_MS, isKineticHello, portCandidates, portsText, rememberedPort, rememberPort, ROBOT_PORTS_KEY } from './portProbe';
import type { ConnectOver } from '../../shared/ipc.ts';
import { autoNeedsStatus, chooseLink, robotUrlVia, routeRobot, usbForwardPorts, usbLinkTip, wifiFailureHint, type RobotLink } from './link';
import { usbBridge, usbLinkAvailable } from './usbBridge';
import { isSdkPortal, userDevices } from './deviceLinks';
import type { ConnStatus } from './connStatus';
import { ANY_VALUES, createContact, LOGS, OPMODE, TELEMETRY, TUNABLES } from './contact';
import { createSilence, LOOK_MS } from './silence';
import { clearLostNotice, noteOpModeState, otherRun, showLostNotice, showPausedStart, watchStop } from './stopNotice';
import { isIdleState, OFF_NOT_RESPONDING } from './opMode';
import { refusedWhileSilent } from './silentGate';
import { checkServerMsg } from './messageCheck';

export type { ConnStatus } from './connStatus';
export { isConnecting } from './connStatus';

/** Where the robot data comes from: the live robot connection, or a recording being replayed. */
export type DataSource = 'live' | 'replay';

/** One recorded server message: lt = local performance.now() ms when it arrived, m = the message. */
export interface ReplayEntry {
  lt: number;
  m: ServerMsg;
}

export interface ReplayInfo {
  name: string;
  durationMs: number;
  /** Current position in ms from the start of the recording (updated about 10 times a second). */
  positionMs: number;
  playing: boolean;
  speed: number;
}

export const REPLAY_BLOCKED_MESSAGE = 'Replay mode: not connected to the robot';

/** Port of the FTC Robot Controller app's own web server (the RC console, OnBot Java, Blocks). */
export const RC_CONSOLE_PORT = 8080;

/** Where the app looked: "ws://host:port/ws" for one port, "host (ports 5810 and 5812)" when it tried both. */
function whereText(h: string, ports: number[]) {
  return ports.length === 1 ? `ws://${h}:${ports[0]}/ws` : `${h} (${portsText(ports)})`;
}
/**
 * Why nothing answered.  Over USB: the device and the ports.  On Wi-Fi: `netHint` (robot/link.ts wifiFailureHint: which
 * laptop adapter is on the robot network, or that none is) replaces the question about the robot Wi-Fi when known.
 */
function unreachableText(h: string, ports: number[], link?: RobotLink | null, netHint?: string | null) {
  const lib = 'The robot also needs the Kinetic robot library in its code (Help: Put Kinetic in your robot code).';
  if (link?.kind === 'usb') return `Cannot reach Kinetic ${usbLinkTip(link)} on ${portsText(ports)}. Is the robot app running? ${lib}`;
  return isLocalHost(h)
    ? `Cannot reach ${whereText(h, ports)}. Is the simulator running on this laptop?`
    : `Cannot reach ${whereText(h, ports)}. ${netHint ?? 'Is the laptop on the robot Wi-Fi and the robot app running?'} ${lib}`;
}
function noLibraryText(h: string, ports: number[]) {
  return (
    `The Robot Controller app answers at ${h}, but Kinetic does not (${portsText(ports)}), so the robot's code does not include the Kinetic robot library. ` +
    'Add it from Code & Deploy (Install Kinetic), then build and deploy. Plain telemetry, Blocks, and OnBot Java code ' +
    'show telemetry on the Driver Station, not in Kinetic; the Robot Controller console is on the Robot Web Apps page. ' +
    'If competition mode is on, the server stays off on purpose.'
  );
}

export interface RobotStore {
  host: string;
  /**
   * The EFFECTIVE port: the one connected (or being tried) on `host`.  robotHttpUrl and every robot HTTP request use it.
   * hello.serverPort says why the robot is on it.
   */
  port: number;
  /**
   * true when the user typed no port: connect() tries the port this address answered on last time, then the other of
   * 5810 (DEFAULT_PORT) and 5812 (FALLBACK_PORT).  false = only `port` is tried.
   */
  portAuto: boolean;
  status: ConnStatus;
  /** Connected, but nothing has arrived from the robot for a while (robot/silence.ts).  STOP still goes out; what can start or keep motion does not (robot/silentGate.ts). */
  notResponding: boolean;
  autoReconnect: boolean;
  lastError: string | null;
  /**
   * true when the last failed connection found the FTC Robot Controller app answering on its own web server (port
   * 8080) but nothing on the Kinetic port: the robot's code does not include the Kinetic robot library (plain
   * telemetry, Blocks, OnBot Java, or an Android Studio project without it).  Pages show setup help instead of
   * "connect".  Reset by a successful connection or a new address.
   */
  noLibrary: boolean;
  /** Settings > Network > Connect over (saved with the connection). */
  connectOver: ConnectOver;
  /** The USB device picked for Connect over: USB cable; null = the only one plugged in. */
  usbSerial: string | null;
  /**
   * The route of the current (or last) connection attempt: Wi-Fi at `host`, or USB through adb forwards to 127.0.0.1.
   * null before the first attempt.  Robot URLs go through it (robotUrl, robotEndpoint, robotHttpUrl).
   */
  link: RobotLink | null;
  latencyMs: number | null;
  connectedSince: number | null;
  hello: HelloMsg | null;

  topics: Record<string, TopicInfo>;
  /**
   * true once the robot's full topic list (the 'topics' message) arrived for the current connection or replay.  Until
   * then a topic missing from `topics` may still come; after it, a missing topic is not published by this robot.
   */
  topicsListed: boolean;
  values: Record<string, TopicValue>;
  /** Robot time (ms) of the last value update per topic. */
  valueTs: Record<string, number>;

  opModes: OpModeInfo[];
  opModeState: OpModeStateMsg | null;
  telemetry: TelemetryMsg | null;
  logs: LogMsg[];
  tunables: TunableGroup[];
  tunableById: Record<string, TunableField>;
  /** The tuning manifest's extra fields (protocol, overrides, snapshot) from the last TunablesMsg; {} before one. */
  tunablesInfo: TunablesManifestExtras;
  devices: DevicesMsg | null;
  gamepadStatus: GamepadStatusMsg | null;

  /** Mirror of the app setting COMPETITION_SETTING_KEY: while true, the app makes no robot connection. */
  competitionLocal: boolean;
  /** The robot's last CompetitionMsg this session for the current host; null when none. */
  competitionRobot: CompetitionMsg | null;

  /** 'live' = robot connection, 'replay' = a recording is being played back (see startReplay). */
  source: DataSource;
  /** Replay transport state; null when live. */
  replay: ReplayInfo | null;

  /**
   * true while a Drive Tuning test runs (set by robot/testSession.ts): UPDATER-SPEC defers its pop-up then
   * (shell/update/updateStore.ts useRobotBusy), and the page asks before navigating away.
   */
  driveTuningActive: boolean;
  setDriveTuningActive(on: boolean): void;

  /**
   * Connects to `host` (default: the current one).  port: undefined keeps the current mode (automatic or the typed
   * port), null = automatic (5810, then 5812), a number = only that port.
   */
  connect(host?: string, port?: number | null): void;
  /** Saves the robot server's port settings on the robot (the serverConfig command); used after the robot app restarts. */
  setServerConfig(cfg: ServerConfigInfo): Promise<ResultMsg>;
  /**
   * Settings > Network > Connect over: Automatic (USB when exactly one Control Hub is plugged in, else the address),
   * Wi-Fi, or USB cable (`usbSerial`: the device picked, null = the only one).  Saved with the connection; reconnects
   * when connected or connecting.  Leaving USB removes Kinetic's adb forwards.
   */
  setConnectOver(over: ConnectOver, usbSerial?: string | null): void;
  disconnect(): void;
  setAutoReconnect(on: boolean): void;
  send(msg: ClientMsg): boolean;
  /** Sends a command with a req id and resolves with the robot's ResultMsg (rejects on timeout / not connected). */
  request(msg: ClientMsg, timeoutMs?: number): Promise<ResultMsg>;
  setTopic(name: string, value: TopicValue): Promise<ResultMsg>;
  tune(id: string, value: unknown): Promise<ResultMsg>;
  tuneSave(ids?: string[]): Promise<ResultMsg>;
  tuneRevert(ids?: string[]): Promise<ResultMsg>;
  /**
   * STOP always goes out.  INIT and START are refused while the robot is not responding (robot/silentGate.ts).
   * `run`: only for a STOP that nobody pressed, which must not end another run.
   */
  opMode(action: 'init' | 'start' | 'stop', name?: string, run?: OpModeRun): Promise<ResultMsg>;
  clearLogs(): void;
  /** Sets competitionLocal (the app setting's mirror). */
  setCompetitionLocal(on: boolean): void;

  /** Disconnects from the robot (remembering whether to reconnect later) and plays the recording back. */
  startReplay(name: string, entries: ReplayEntry[]): void;
  replayPlay(): void;
  replayPause(): void;
  /** Jumps to ms from the start of the recording (state is rebuilt by fast-forwarding from the start). */
  replaySeek(ms: number): void;
  replaySetSpeed(speed: number): void;
  /** Leaves replay mode, clears the replayed data, and reconnects if we were connected before. */
  exitReplay(): void;
}

// ------------------------------------------------------------------------------------------------
// Raw message listeners (recorder, test-day auto capture...).  Called for every server message.
// Not called for replayed messages.
// ------------------------------------------------------------------------------------------------
type Listener = (msg: ServerMsg, localTime: number) => void;
const listeners = new Set<Listener>();
export function onRobotMessage(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// ------------------------------------------------------------------------------------------------
// Tuning-test messages (testProgress, testResult, testSamples) go to robot/testSession.ts through this sink.  Only
// live messages: a replayed test is history, not the test running now.  (onRobotMessage listeners get them too.)
// ------------------------------------------------------------------------------------------------
export type TestServerMsg = TestProgressMsg | TestResultMsg | TestSamplesMsg;
type TestListener = (msg: TestServerMsg) => void;
const testListeners = new Set<TestListener>();
export function onTestMessage(cb: TestListener): () => void {
  testListeners.add(cb);
  return () => testListeners.delete(cb);
}
function routeTestMessage(msg: TestServerMsg) {
  for (const l of testListeners) {
    try {
      l(msg);
    } catch (e) {
      console.error(e);
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Replay engine state (module level so robotNowMs() can read it without touching React state).
// ------------------------------------------------------------------------------------------------
let replayActive = false;
let rEntries: ReplayEntry[] = [];
/** ms from the first entry, per entry. */
let rRel: number[] = [];
/** Index of the next entry to feed. */
let rIdx = 0;
let rPlaying = false;
let rSpeed = 1;
/** Position (ms) at wall time rAnchor. */
let rPos = 0;
let rAnchor = 0;
let rDuration = 0;
/** Robot ts of the last fed message that carries the robot's current time, and its replay position. */
let rLastTs: number | null = null;
let rLastTsRel = 0;
let rTimer: number | null = null;
let rLastUiUpdate = 0;
/** Reconnect when replay ends? (we were connected or auto-reconnecting when it started) */
let rPrevReconnect = false;
let lastBlockedToast = 0;

function replayPosition(): number {
  if (!rPlaying) return rPos;
  return Math.min(rDuration, rPos + (performance.now() - rAnchor) * rSpeed);
}

/** true while a recording is being replayed. */
export function isReplaying(): boolean {
  return replayActive;
}

function replayBlocked() {
  const now = performance.now();
  if (now - lastBlockedToast > 3000) {
    lastBlockedToast = now;
    notify(REPLAY_BLOCKED_MESSAGE, 'warn');
  }
}

/** Estimated robot clock (ms) right now: robot ts - local performance.now(), best (max) offset seen. */
let clockOffset: number | null = null;
export function robotNowMs(): number {
  if (replayActive) return rLastTs == null ? 0 : rLastTs + (replayPosition() - rLastTsRel);
  return clockOffset == null ? 0 : performance.now() + clockOffset;
}

/** The live robot's wall clock (ms) at robot time ts, from its hello or a later clock message. */
let robotWall: { ts: number; wallMs: number } | null = null;
/** The robot's wall clock (ms) at robot time ts; undefined when the robot did not send it. */
export function robotWallMsAt(ts: number): number | undefined {
  return robotWall ? robotWall.wallMs + (ts - robotWall.ts) : undefined;
}

/**
 * The laptop link record (robot/linkStats.ts): round trips, missed pongs, lost links, and values messages per second
 * of the live connection (never of a replay).  The Link and power card and widget read it.
 */
export const linkStats = createLinkStats();

/** When each value last came from the live robot (robot/contact.ts): the Dashboard's "Last value, 0:20 ago". */
export const contact = createContact();

/** A hello whose clock differs from the last one by more than this (ms) comes from a robot that restarted its clock. */
const CLOCK_JUMP_MS = 2000;
/** The robot clock offset (robot ms - performance.now()) the link record's robot times are on; null before a live hello. */
let linkClockOffset: number | null = null;
/** A hello this much (ms) later by the laptop's clock than the last one is a restart, not a slow link (a link silent for LOST_MS is closed). */
const RESTART_MS = 10_000;
/** The server the live data in the store came from: its port, its robot's name, its newest time (ms), and the clock offset of its last hello.  null: no live data. */
let dataFrom: { port: number; name: string | undefined; ts: number; offset: number } | null = null;

/**
 * Whether this hello is from another server than the data in the store: another port, another robot name (every Control
 * Hub has the same address), or a clock that went back (the robot restarted).
 */
function isNewServer(port: number, name: string | undefined, ts: number, offset: number): boolean {
  return !!dataFrom && (port !== dataFrom.port || name !== dataFrom.name || ts < dataFrom.ts - CLOCK_JUMP_MS || dataFrom.offset - offset > RESTART_MS);
}

/** Now on the link record's three clocks (robot NaN before the first hello: no robot clock yet). */
function linkNow(): LinkTime {
  return { mono: performance.now(), wall: Date.now(), robot: clockOffset == null ? NaN : robotNowMs() / 1000 };
}

/**
 * The one gate for robot requests (API-DESIGN 8.6, FTC rules R704 and R904): true while the competition mode setting is
 * on, when the app makes no robot connection.  connect() refuses then, and every robot HTTP request that is not already
 * conditioned on a live connection checks this first and shows its usual "not connected" state.  Also a store
 * selector: useRobot(robotRequestsBlocked).
 */
export function robotRequestsBlocked(s: Pick<RobotStore, 'competitionLocal'> = useRobot.getState()): boolean {
  return s.competitionLocal;
}

/** Remembers that `host` turned Kinetic off for competition mode (its connection failures then say so). */
export function rememberCompetitionHost(host: string): void {
  writeJSON(COMPETITION_HOSTS_KEY, rememberHost(readJSON<unknown>(COMPETITION_HOSTS_KEY, []), host));
}

/** A URL on the Kinetic server (the connected port), over the current route (USB forwards or the robot address). */
export function robotHttpUrl(path: string): string {
  const s = useRobot.getState();
  if (/^https?:\/\//.test(path)) return routeRobotUrl(path, s);
  return robotUrlVia(s.link, s.host, s.port, path);
}

/**
 * A full URL as reached now: one on the robot address (a camera URL the robot sent, a custom URL typed with the
 * robot's address) goes through the USB forward of its port; any other URL is returned as it is.
 */
export function routeRobotUrl(url: string, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): string {
  if (s.link?.kind !== 'usb') return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname.replace(/^\[|\]$/g, '') !== s.host.replace(/^\[|\]$/g, '')) return url;
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  return robotUrl(port, `${u.pathname}${u.search}${u.hash}`, u.protocol.replace(/:$/, ''), s);
}

/**
 * A URL on any robot port ("http://192.168.43.1:8080/", or "http://127.0.0.1:53121/" over USB).  Every page that opens
 * a robot web page, stream, or REST endpoint builds it here.  Over USB a port with no forward yet gets one (ensureRobotPort)
 * and the URL is the robot address until it exists; the store change re-renders useRobotUrl readers.
 */
export function robotUrl(port: number, path = '/', scheme = 'http', s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): string {
  ensureRobotPort(port, s);
  return robotUrlVia(s.link, s.host, port, path, scheme);
}

/** Where robot port `port` is reached now, for main-process calls that take a host and a port (downloads, tuners). */
export function robotEndpoint(port: number, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): { host: string; port: number } {
  ensureRobotPort(port, s);
  const r = routeRobot(s.link, s.host, port);
  return { host: r.host, port: r.port };
}

/**
 * robotEndpoint for an address typed on a page (Drive Tuning's Road Runner import and Pedro bridge): the robot address
 * goes through the route (the USB forward of `port`); any other address is used as typed.
 */
export function robotEndpointAt(host: string, port: number, s: Pick<RobotStore, 'host' | 'link'> = useRobot.getState()): { host: string; port: number } {
  const h = host.trim();
  return h === s.host.trim() ? robotEndpoint(port, s) : { host: h, port };
}

/**
 * The Kinetic server for main-process downloads (robot code, log files): its host and port over the current route, and
 * rcPort, where the same host reaches the Robot Controller console (the "library is missing" check after a failed
 * download), or 0 when it does not (the console's port has no forward yet), so that check is skipped.
 */
export function robotServerEndpoint(s: Pick<RobotStore, 'host' | 'link' | 'port'> = useRobot.getState()): { host: string; port: number; rcPort: number } {
  const ep = robotEndpoint(s.port, s);
  const rc = robotEndpoint(RC_CONSOLE_PORT, s);
  return { ...ep, rcPort: rc.host === ep.host ? rc.port : 0 };
}

/** robotUrl as a hook: re-renders when the address or the route changes. */
export function useRobotUrl(port: number, path = '/', scheme = 'http'): string {
  const host = useRobot((s) => s.host);
  const link = useRobot((s) => s.link);
  return robotUrl(port, path, scheme, { host, link });
}

const ensuring = new Set<string>();
/** Over a USB link, forwards robot port `port` when it has no forward yet (a camera's custom port, say). */
export function ensureRobotPort(port: number, s: Pick<RobotStore, 'link'> = useRobot.getState()): void {
  const link = s.link;
  if (link?.kind !== 'usb' || link.ports[port] != null || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const key = `${link.serial}:${port}`;
  if (ensuring.has(key)) return;
  ensuring.add(key);
  void usbBridge
    .open(link.serial, [port], false)
    .then((info) => {
      const now = useRobot.getState().link;
      if (now?.kind === 'usb' && now.serial === info.serial) useRobot.setState({ link: { ...now, ports: { ...now.ports, ...info.ports } } });
    })
    .catch(() => undefined)
    .finally(() => setTimeout(() => ensuring.delete(key), 5000));
}

const MAX_LOGS = 3000;
let ws: WebSocket | null = null;
let reconnectTimer: number | null = null;
/** Set by the reconnect loop just before its connect(): that try keeps the status 'reconnecting'. */
let loopTry = false;
let pingTimer: number | null = null;
/** Looks for a robot that went silent while connected. */
let silenceTimer: number | null = null;
const silence = createSilence();
/** Automatic port mode: closes a socket that opened but sent no Kinetic hello in time, so the next port is tried. */
let helloTimer: number | null = null;
let reqCounter = 1;
let gamepadsHeldOff = false;
/** Refuses every laptop gamepad value, from any page, until the next connection (robot/competition.ts).  Turning a gamepad off still goes out. */
export function holdOffGamepads(): void {
  gamepadsHeldOff = true;
}
const pending = new Map<number, { resolve: (r: ResultMsg) => void; reject: (e: Error) => void; timer: number }>();
const pingSent = new Map<number, number>();

/** The last INIT or START, until the robot answers it or a STOP follows it. */
let unansweredStart: { answer: Promise<ResultMsg>; action: 'init' | 'start'; name?: string } | null = null;
/** An INIT or START that a pause of the connection ended with a STOP: said once the STOP worked or the link is back. */
let pausedStart: { action: 'init' | 'start'; at: number; relinkedAt?: number } | null = null;
/** After a reconnect, the late STOP can take this long to end its OpMode. */
const PAUSED_START_MS = 10_000;
/** A link that was gone for longer than this is no pause: the person knows by then. */
const PAUSE_MAX_MS = 60_000;

// Value batches are applied to React state at most once per animation frame.
let pendingValues: Record<string, TopicValue> | null = null;
let pendingTs: Record<string, number> | null = null;
/** The time of the last live message with pending values (contact.at()). */
let pendingAt = 0;
let flushScheduled = false;
let frameQueued = false;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let applyValues = () => {};
/** Applies the values that wait for the next frame, for code that reads the store at once (the recorder's start). */
export function flushRobotValues(): void {
  applyValues();
}
/** Without a frame for this long, the values are applied anyway. */
const HIDDEN_FLUSH_MS = 250;

/**
 * When non-null, handle() writes state changes here instead of calling set() (used to fast-forward a replay
 * without re-rendering for every message).  Committed with one set().
 */
let draft: Partial<RobotStore> | null = null;

/**
 * The competition mode setting as last saved on this computer (lib/appSettings.ts keeps a localStorage copy), so the
 * store starts blocked before the settings file has loaded; robot/competition.ts loadCompetitionSetting() confirms it.
 * Read here by key rather than through lib/appSettings.ts, which would pull lib/ipc.ts (it reads `window` on load) into
 * every node test that bundles this store.
 */
function savedCompetitionLocal(): boolean {
  const v = readJSON<Record<string, unknown> | null>('kinetic.appSettings', null);
  return !!v && typeof v === 'object' && v[COMPETITION_SETTING_KEY] === true;
}

/** localStorage key of the saved connection ({host, port, auto}). */
const CONNECTION_KEY = 'kinetic.connection';

/**
 * The saved connection, {host, port, auto}.  A record from before the fallback port has no `auto`: it is automatic
 * when its port is DEFAULT_PORT (the user typed none) and a typed port otherwise.
 */
function loadSaved(): { host: string; port: number; auto: boolean; over: ConnectOver; serial: string | null } {
  const s = readJSON<Record<string, unknown> | null>(CONNECTION_KEY, null);
  if (!s || typeof s !== 'object') return { host: DEFAULT_ROBOT_HOST, port: DEFAULT_PORT, auto: true, over: 'auto', serial: null };
  const port = typeof s.port === 'number' && Number.isInteger(s.port) && s.port > 0 && s.port < 65536 ? s.port : DEFAULT_PORT;
  return {
    host: typeof s.host === 'string' && s.host.trim() ? s.host : DEFAULT_ROBOT_HOST,
    port,
    auto: typeof s.auto === 'boolean' ? s.auto : port === DEFAULT_PORT,
    // A record from before Connect over: Automatic.
    over: s.over === 'wifi' || s.over === 'usb' ? s.over : 'auto',
    serial: typeof s.serial === 'string' && s.serial ? s.serial : null,
  };
}

export const useRobot = create<RobotStore>((set, get) => {
  function saveConnection(h: string, p: number, auto: boolean) {
    const s = get();
    writeJSON(CONNECTION_KEY, { host: h, port: p, auto, over: s.connectOver, serial: s.usbSerial });
  }

  function flushValues() {
    flushScheduled = false;
    clearTimeout(flushTimer);
    if (!pendingValues) return;
    const v = pendingValues;
    const ts = pendingTs!;
    pendingValues = null;
    pendingTs = null;
    if (!replayActive) {
      contact.stamp(Object.keys(v), pendingAt);
      contact.stamp([ANY_VALUES], pendingAt);
    }
    set((s) => ({ values: { ...s.values, ...v }, valueTs: { ...s.valueTs, ...ts } }));
  }

  applyValues = flushValues;

  function indexTunables(groups: TunableGroup[]) {
    const byId: Record<string, TunableField> = {};
    for (const g of groups) for (const f of g.fields) byId[f.id] = f;
    return byId;
  }

  /** The current state including uncommitted draft changes. */
  function view(): RobotStore {
    return draft ? ({ ...get(), ...draft } as RobotStore) : get();
  }

  /** set(), or a write into the draft while fast-forwarding a replay. */
  function apply(patch: Partial<RobotStore> | ((s: RobotStore) => Partial<RobotStore>)) {
    const p = typeof patch === 'function' ? patch(view()) : patch;
    if (draft) Object.assign(draft, p);
    else set(p);
  }

  /** What the live message being handled brings is fresh. */
  function stampLive(name: string) {
    if (!replayActive && !draft) contact.stamp([name], contact.at());
  }

  /** The types of message that the log already said were wrong, since the last hello. */
  const saidBad = new Set<string>();

  /**
   * Checks and handles one message, live or recorded; returns it without what was wrong in it, or null when nothing of
   * it was used.  The log says once per type that the robot sent something wrong.
   */
  function receive(raw: unknown): ServerMsg | null {
    const { msg, bad } = checkServerMsg(raw);
    let what = bad;
    try {
      if (msg) handle(msg);
    } catch (e) {
      console.error('Bad robot message', e);
      what ??= msg!.t;
    }
    if (what && !saidBad.has(what)) {
      saidBad.add(what);
      handle({ t: 'log', ts: robotNowMs(), level: 'warn', src: 'kinetic', msg: `Kinetic could not read part of a message from the robot (${what}) and left it out.` });
    }
    return msg;
  }

  function handle(msg: ServerMsg) {
    switch (msg.t) {
      case 'hello':
        saidBad.clear();
        if (msg.protocol !== PROTOCOL_VERSION) {
          apply({ lastError: `The robot speaks protocol ${msg.protocol}, and this app speaks ${PROTOCOL_VERSION}. Update one of them.` });
        }
        const offset = msg.ts - performance.now();
        if (!replayActive && !draft) {
          // The robot restarted its clock (its app restarted): the laptop link record moves onto the new clock with it.
          if (linkClockOffset != null && Math.abs(offset - linkClockOffset) > CLOCK_JUMP_MS) {
            const dt = (offset - linkClockOffset) / 1000;
            linkStats.rebase(dt);
            shiftSeries(LINK_LATENCY_KEY, dt);
          }
          linkClockOffset = offset;
          const { port } = get();
          const name = msg.robot?.name;
          if (isNewServer(port, name, msg.ts, offset)) {
            // What the last server said is over; the laptop's own latency series stays.
            const link = getSeries(LINK_LATENCY_KEY);
            resetRobotData({ hello: msg });
            link?.t.forEach((t, i) => pushSample(LINK_LATENCY_KEY, t, link.v[i], false));
            contact.message(get().host, contact.at()); // this hello
          }
          dataFrom = { port, name, ts: msg.ts, offset };
          const wallMs = msg.robot?.wallMs;
          robotWall = typeof wallMs === 'number' ? { ts: msg.ts, wallMs } : null;
        }
        clockOffset = offset;
        // A new connection, live or in a recording: nothing is known about the values between the last message and now.
        endValues();
        // The robot replays its recent log right after hello on every new connection: start the list fresh so lines
        // are not shown twice after a reconnect.
        stampLive(LOGS);
        apply({ hello: msg, logs: [], topicsListed: false });
        break;
      case 'topics': {
        const topics: Record<string, TopicInfo> = {};
        for (const t of msg.topics) topics[t.name] = t;
        apply({ topics, topicsListed: true });
        break;
      }
      case 'announce':
        apply((s) => {
          const topics = { ...s.topics };
          for (const t of msg.topics) topics[t.name] = t;
          return { topics };
        });
        break;
      case 'unannounce':
        endValues(msg.names);
        apply((s) => {
          const topics = { ...s.topics };
          const values = { ...s.values };
          for (const n of msg.names) {
            delete topics[n];
            delete values[n];
          }
          return { topics, values };
        });
        break;
      case 'values': {
        if (!replayActive && !draft) {
          linkStats.values(performance.now());
          if (dataFrom && msg.ts > dataFrom.ts) dataFrom.ts = msg.ts;
        }
        pendingAt = contact.at();
        const off = msg.ts - performance.now();
        if (clockOffset == null || off > clockOffset) clockOffset = off;
        if (!pendingValues) {
          pendingValues = {};
          pendingTs = {};
        }
        for (const name in msg.v) {
          const value = msg.v[name];
          pendingValues[name] = value;
          pendingTs![name] = msg.ts;
          const hist = msg.h?.[name];
          if (hist) {
            for (const [ts, val] of hist) pushSample(name, ts / 1000, val);
          } else {
            const n = toNumber(value);
            if (Number.isFinite(n)) pushSample(name, msg.ts / 1000, n);
          }
        }
        if (!flushScheduled && !draft) {
          flushScheduled = true;
          // A hidden window draws no frames, and the recorder, the notices, and the like still read the values.
          flushTimer = setTimeout(flushValues, HIDDEN_FLUSH_MS);
          if (!frameQueued) {
            frameQueued = true;
            requestAnimationFrame(() => {
              frameQueued = false;
              flushValues();
            });
          }
        }
        break;
      }
      case 'opmodes':
        apply({ opModes: msg.list });
        break;
      case 'opmodeState':
        if (!replayActive && !draft && isIdleState(msg)) contact.forget(OPMODE);
        else stampLive(OPMODE);
        apply({ opModeState: msg });
        if (pausedStart?.relinkedAt != null) {
          if (performance.now() - pausedStart.relinkedAt > PAUSED_START_MS) pausedStart = null;
          else if (isIdleState(msg)) sayPausedStart();
        }
        break;
      case 'telemetry':
        stampLive(TELEMETRY);
        apply({ telemetry: msg });
        break;
      case 'log':
        if (draft) {
          // Fast-forward: append in place, trim once in a while.
          if (!draft.logs) draft.logs = get().logs.slice();
          draft.logs.push(msg);
          if (draft.logs.length > MAX_LOGS * 2) draft.logs.splice(0, draft.logs.length - MAX_LOGS);
          break;
        }
        set((s) => {
          const logs = s.logs.length >= MAX_LOGS ? s.logs.slice(s.logs.length - MAX_LOGS + 1) : s.logs.slice();
          logs.push(msg);
          return { logs };
        });
        break;
      case 'tunables':
        stampLive(TUNABLES);
        apply({
          tunables: msg.groups,
          tunableById: indexTunables(msg.groups),
          tunablesInfo: { protocol: msg.protocol, overrides: msg.overrides, snapshot: msg.snapshot },
        });
        break;
      case 'tunable':
        apply((s) => {
          const groups = s.tunables.map((g) =>
            g.name === msg.field.group ? { ...g, fields: g.fields.map((f) => (f.id === msg.field.id ? msg.field : f)) } : g,
          );
          return { tunables: groups, tunableById: { ...s.tunableById, [msg.field.id]: msg.field } };
        });
        break;
      case 'devices':
        // without the SDK's "Control Hub Portal" entries that older libraries list (robot/deviceLinks.ts)
        apply({ devices: msg.devices.some(isSdkPortal) ? { ...msg, devices: userDevices(msg.devices) } : msg });
        break;
      case 'gamepadStatus':
        apply({ gamepadStatus: msg });
        break;
      case 'result': {
        const p = pending.get(msg.re);
        if (p) {
          clearTimeout(p.timer);
          pending.delete(msg.re);
          p.resolve(msg);
        }
        break;
      }
      case 'competition': {
        // The robot is about to stop its Kinetic server.  A recording's message is history, not the robot's state now.
        if (replayActive || draft || !msg.enabled) break;
        const s = get();
        rememberCompetitionHost(s.host);
        // The reconnect loop pauses until the user presses Connect.
        if (reconnectTimer != null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        set({ competitionRobot: msg, autoReconnect: false });
        // Its server closes in a moment, and a library before 1.9.14 then keeps the last gamepad values.
        holdOffGamepads();
        get().send({ t: 'gamepad', slot: 1, enabled: false });
        get().send({ t: 'gamepad', slot: 2, enabled: false });
        // Once per announcement, and not when this app turned it on (Settings already said so).
        if (s.competitionRobot == null && !s.competitionLocal) notify((msg.message || COMPETITION_ROBOT_DEFAULT).trim(), 'info');
        break;
      }
      case 'testProgress':
      case 'testResult':
      case 'testSamples':
        if (!replayActive && !draft) routeTestMessage(msg);
        break;
      case 'clock':
        if (!replayActive && !draft) robotWall = { ts: msg.ts, wallMs: msg.wallMs };
        break;
      case 'pong': {
        const sent = pingSent.get(msg.id);
        if (sent != null) {
          pingSent.delete(msg.id);
          set({ latencyMs: Math.round(performance.now() - sent) });
        }
        if (!replayActive && !draft) {
          const at = linkNow();
          const sample = linkStats.pong(msg.id, at);
          if (sample && clockOffset != null) pushSample(LINK_LATENCY_KEY, at.robot, sample.ms, false);
          // A hello that was slow to arrive leaves the offset behind, and an idle robot sends few values.
          const off = msg.ts - performance.now();
          if (clockOffset != null && off > clockOffset) clockOffset = off;
        }
        break;
      }
    }
  }

  // ---- Why did the connection fail?  "Not reachable" vs. "the robot app runs, but without the Kinetic library".
  // The Robot Controller app answers on 8080 a few seconds before the Kinetic server is up (app restart, deploy), so
  // "no library" needs the RC console up and Kinetic down for a while: 20 s, or 60 s for an address that connected
  // before in this session (a robot that had the library is most likely restarting).
  let probeHost = '';
  let probeAt = 0;
  let probing = false;
  let rcUpSince: number | null = null;
  const connectedHosts = new Set<string>();
  /** The address the link record (linkStats) belongs to. */
  let linkHost: string | null = null;
  function explainFailure(h: string, ports: number[]) {
    // A robot that announced competition mode keeps its server off on purpose: say so, and do not probe it.
    if (isRememberedHost(readJSON<unknown>(COMPETITION_HOSTS_KEY, []), h)) {
      set({ lastError: competitionOffHint(h), noLibrary: false });
      return;
    }
    const s = get();
    const link = s.link;
    const known = s.noLibrary && probeHost === h;
    set({ lastError: known ? noLibraryText(h, ports) : unreachableText(h, ports, link, netHintFor(h, link)) });
    // On Wi-Fi in the desktop app: which laptop adapter is on the robot network (or that none is), for the message.
    if (!known && link?.kind !== 'usb') refreshNetHint(h, ports);
    // The simulator and other local servers are not Robot Controllers (and port 8080 may be anything there).
    if (isLocalHost(h) || probing || robotRequestsBlocked(s) || (probeHost === h && Date.now() - probeAt < 10_000)) return;
    if (probeHost !== h) rcUpSince = null;
    probing = true;
    probeHost = h;
    probeAt = Date.now();
    void fetch(robotUrlVia(link, h, RC_CONSOLE_PORT, '/'), { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(2500) })
      .then(
        () => true, // an opaque response still means something answered
        () => false,
      )
      .then((up) => {
        probing = false;
        const now = get();
        if (now.status === 'connected' || now.host !== h || now.source === 'replay' || robotRequestsBlocked(now)) return;
        if (!up) rcUpSince = null;
        else rcUpSince ??= Date.now();
        const settle = connectedHosts.has(h) ? 60_000 : 20_000;
        const noLib = up && rcUpSince != null && Date.now() - rcUpSince >= settle;
        const l = get().link;
        set({ noLibrary: noLib, lastError: noLib ? noLibraryText(h, ports) : unreachableText(h, ports, l, netHintFor(h, l)) });
      });
  }

  // ---- The robot network (two networks at once): the laptop adapters, read at most every 5 s while Wi-Fi fails.
  let netAdapters: { at: number; host: string; hint: string | null } | null = null;
  let netReading = false;
  function netHintFor(h: string, link: RobotLink | null): string | null {
    if (link?.kind === 'usb' || !netAdapters || netAdapters.host !== h) return null;
    return netAdapters.hint;
  }
  function refreshNetHint(h: string, ports: number[]) {
    if (!usbLinkAvailable() || isLocalHost(h) || netReading || (netAdapters?.host === h && Date.now() - netAdapters.at < 5000)) return;
    netReading = true;
    void usbBridge
      .adapters()
      .then((list) => {
        const hint = wifiFailureHint(list, h);
        const changed = netAdapters?.host !== h || netAdapters.hint !== hint;
        netAdapters = { at: Date.now(), host: h, hint };
        const now = get();
        if (!changed || now.status === 'connected' || now.host !== h || now.noLibrary || now.link?.kind === 'usb') return;
        if (now.lastError && now.lastError.startsWith('Cannot reach')) set({ lastError: unreachableText(h, ports, now.link, hint) });
      })
      .catch(() => undefined)
      .finally(() => {
        netReading = false;
      });
  }

  // ---- The route (Settings > Network > Connect over).  Each connect() bumps linkGen; an answer for an older one is dropped.
  let linkGen = 0;
  /** Picks the route, then opens the socket on it.  Synchronous when no adb answer is needed (Wi-Fi, the browser build). */
  function startLink(h: string, ports: number[]) {
    const gen = ++linkGen;
    const s = get();
    const desktop = usbLinkAvailable();
    const stale = () => gen !== linkGen || replayActive || get().competitionLocal;
    const fail = (message: string) => {
      if (stale()) return;
      // A USB cable plugged in again is found by the next attempt, a few seconds later.
      set({ status: lostStatus(), lastError: message, connectedSince: null });
    };
    const go = (link: RobotLink) => {
      if (stale()) return;
      if (link.kind === 'wifi' && s.link?.kind === 'usb') void usbBridge.close().catch(() => undefined);
      set({ link });
      openSocket(h, ports, 0);
    };
    const openUsb = (serial: string | null, hubOnly: boolean, orWifi: boolean) =>
      usbBridge.open(serial, usbForwardPorts(ports), hubOnly).then(
        (info) => go({ kind: 'usb', serial: info.serial, model: info.model, ports: info.ports }),
        (e) => (orWifi ? go({ kind: 'wifi' }) : fail(e instanceof Error ? e.message : String(e))),
      );
    if (autoNeedsStatus(s.connectOver, desktop, h)) {
      void usbBridge.status().then(
        (status) => {
          if (stale()) return;
          const plan = chooseLink('auto', { desktop, host: h, status });
          if (plan.kind === 'usb') void openUsb(plan.serial, true, true);
          else go({ kind: 'wifi' });
        },
        () => go({ kind: 'wifi' }),
      );
      return;
    }
    const plan = chooseLink(s.connectOver, { desktop, host: h, serial: s.usbSerial });
    if (plan.kind === 'error') fail(plan.message);
    else if (plan.kind === 'usb') void openUsb(plan.serial, plan.hubOnly, false);
    else go({ kind: 'wifi' });
  }

  /** Schedules the next try of the reconnect loop; false when the loop is off (no try will come). */
  function scheduleReconnect(): boolean {
    if (!get().autoReconnect || replayActive) return false;
    if (reconnectTimer != null) return true;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (get().autoReconnect && get().status === 'reconnecting' && !replayActive) {
        loopTry = true;
        get().connect();
      }
    }, 1500);
    return true;
  }

  /**
   * The status after a failed or lost connection: 'reconnecting' (steady, with the next try scheduled) while the loop
   * runs, else 'disconnected'.
   */
  function lostStatus(): ConnStatus {
    return scheduleReconnect() ? 'reconnecting' : 'disconnected';
  }

  function clearHelloTimer() {
    if (helloTimer != null) {
      clearTimeout(helloTimer);
      helloTimer = null;
    }
  }

  function cleanupSocket() {
    clearHelloTimer();
    // The app closed the socket (or the close below already counted a lost link): pending pings are not missed.
    linkStats.idle();
    // Every way a connection ends comes through here, before the status changes: what it brought is old from now on.
    contact.lost();
    if (pingTimer != null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (silenceTimer != null) {
      clearInterval(silenceTimer);
      silenceTimer = null;
    }
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('Disconnected from the robot'));
    }
    pending.clear();
  }

  /**
   * An INIT or START with no answer may wait in a dead link, and the laptop delivers it when the link comes back, even
   * after the socket was closed.  A STOP right behind it in the same stream ends that OpMode as it arrives.
   */
  function stopLateStart() {
    if (!unansweredStart) return null;
    const { answer, action, name } = unansweredStart;
    const stop = get().opMode('stop', undefined, name ? { name } : undefined);
    stop.catch(() => undefined);
    return { answer, action, stop };
  }

  /** The link went silent behind an unanswered INIT or START: STOP follows it, and the person hears why it ended. */
  function stopPausedStart() {
    const late = stopLateStart();
    if (!late) return;
    const paused = (pausedStart = { action: late.action, at: performance.now() });
    const drop = () => {
      if (pausedStart === paused) pausedStart = null;
    };
    late.answer.then((r) => !r.ok && drop(), () => undefined); // refused: its sender says why
    late.stop.then((r) => (r.ok && !otherRun(r) && pausedStart === paused ? sayPausedStart() : drop()), () => undefined);
  }

  function sayPausedStart() {
    if (!pausedStart) return;
    showPausedStart(pausedStart.action);
    pausedStart = null;
  }

  /** Closes the socket without triggering a reconnect. */
  function closeSocketQuietly() {
    stopLateStart();
    pausedStart = null;
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      const s = ws;
      ws = null;
      s.onclose = null;
      s.onerror = null;
      s.onmessage = null;
      try {
        s.close();
      } catch {
        /* ignore */
      }
    }
    cleanupSocket();
  }

  /** Forgets everything the robot (or a replay) told us.  `also` changes in the same step. */
  function resetRobotData(also: Partial<RobotStore> = {}) {
    pendingValues = null;
    pendingTs = null;
    clockOffset = null;
    dataFrom = null;
    contact.reset();
    clearHistory();
    set({
      hello: null,
      topics: {},
      topicsListed: false,
      values: {},
      valueTs: {},
      opModes: [],
      opModeState: null,
      telemetry: null,
      logs: [],
      tunables: [],
      tunableById: {},
      tunablesInfo: {},
      devices: null,
      gamepadStatus: null,
      latencyMs: null,
      ...also,
    });
  }

  /** The socket opened on a Kinetic server: connected. */
  function markConnected(h: string) {
    connectedHosts.add(h);
    gamepadsHeldOff = false;
    rcUpSince = null;
    // Kinetic answers again: the robot left competition mode.
    const remembered = readJSON<unknown>(COMPETITION_HOSTS_KEY, []);
    if (isRememberedHost(remembered, h)) writeJSON(COMPETITION_HOSTS_KEY, forgetHost(remembered, h));
    set({ status: 'connected', lastError: null, noLibrary: false, connectedSince: Date.now() });
    clearLostNotice();
    if (pausedStart) {
      const now = performance.now();
      if (linkHost === h && now - pausedStart.at < PAUSE_MAX_MS) pausedStart.relinkedAt = now;
      else pausedStart = null;
    }
    // Another robot address starts the link record over; the same robot keeps it, so a lost link shows as one.
    // Its clock is not the last robot's either, so its first hello is not read as a clock restart.
    if (linkHost != null && linkHost !== h) {
      linkStats.reset();
      linkClockOffset = null;
    }
    linkHost = h;
    linkStats.connected(linkNow());
    pingTimer = window.setInterval(() => {
      const id = reqCounter++;
      pingSent.set(id, performance.now());
      linkStats.ping(id, linkNow());
      get().send({ t: 'ping', id });
      if (pingSent.size > 20) pingSent.clear();
    }, 1000);
    silence.heard(performance.now());
    silenceTimer = window.setInterval(() => {
      const hearing = silence.look(performance.now());
      if (hearing === 'lost') giveUp();
      else if (hearing === 'quiet' && !get().notResponding) {
        contact.silent();
        set({ notResponding: true });
        stopPausedStart();
      }
    }, LOOK_MS);
  }

  /** The connected socket is gone: the link is lost, and the reconnect loop takes over. */
  function linkLost() {
    ws = null;
    linkStats.disconnected(linkNow());
    cleanupSocket();
    const { opModeState: op, competitionRobot } = get();
    // A robot that turned competition mode on closed the link on purpose.
    if (op?.name && !isIdleState(op) && !competitionRobot) showLostNotice(op.name, op.state === 'RUNNING');
    set({ status: lostStatus(), notResponding: false, connectedSince: null, latencyMs: null, opModeState: null, topicsListed: false });
  }

  /** Silent for too long: closes the socket, which would stay open for minutes, and goes on as when it closes itself. */
  function giveUp() {
    const s = ws;
    if (!s) return;
    s.onopen = null;
    s.onmessage = null;
    s.onerror = null;
    s.onclose = null;
    try {
      s.close();
    } catch {
      /* ignore */
    }
    linkLost();
  }

  /**
   * Opens the WebSocket to ports[i] (portCandidates order).  A socket that never opens moves on to the next port at
   * once.  While another port is left (automatic mode), a socket that opens but does not send Kinetic's hello first,
   * within HELLO_WAIT_MS, is another program's server: it is closed and the next port is tried.  After the last port,
   * the failure text and the reconnect timer (the reconnect starts the list again).
   */
  function openSocket(h: string, ports: number[], i: number) {
    const p = ports[i];
    const last = i >= ports.length - 1;
    if (get().port !== p) set({ port: p });
    let opened = false;
    let kinetic = false;
    let sock: WebSocket;
    try {
      sock = new WebSocket(robotUrlVia(get().link, h, p, '/ws', 'ws'));
    } catch (e) {
      if (!last) {
        openSocket(h, ports, i + 1);
        return;
      }
      set({ status: lostStatus(), lastError: String(e) });
      return;
    }
    ws = sock;
    const tryNext = () => {
      if (ws !== sock) return;
      ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close();
      } catch {
        /* ignore */
      }
      clearHelloTimer();
      openSocket(h, ports, i + 1);
    };
    sock.onopen = () => {
      if (ws !== sock) return;
      opened = true;
      if (last) {
        markConnected(h);
        return;
      }
      helloTimer = window.setTimeout(() => {
        helloTimer = null;
        if (!kinetic) tryNext();
      }, HELLO_WAIT_MS);
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      const now = performance.now();
      silence.heard(now);
      if (get().notResponding) {
        if (kinetic) contact.message(h, now);
        set({ notResponding: false });
      }
      let raw: unknown;
      try {
        raw = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
      } catch {
        if (!last && !kinetic) tryNext();
        return;
      }
      if (!kinetic) {
        if (isKineticHello(raw)) {
          kinetic = true;
          // The port that answered for this address is tried first next time.
          writeJSON(ROBOT_PORTS_KEY, rememberPort(readJSON<unknown>(ROBOT_PORTS_KEY, {}), h, p));
          saveConnection(h, p, get().portAuto);
          if (!last) {
            clearHelloTimer();
            markConnected(h);
          }
        } else if (!last) {
          tryNext();
          return;
        }
      }
      if (kinetic) contact.message(h, now);
      const msg = receive(raw);
      if (!msg) return;
      // Nothing runs any more: a STOP that was never answered needs no one at the Driver Station.
      if (msg.t === 'opmodeState') noteOpModeState(isIdleState(msg), msg.ts);
      for (const l of listeners) {
        try {
          l(msg, now);
        } catch (e) {
          console.error(e);
        }
      }
    };
    sock.onerror = () => {
      if (ws !== sock) return;
      // Only a connection that never opened says anything about reachability, and only the last port's.
      if (!opened && last) explainFailure(h, ports);
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      // Never opened, or opened without Kinetic's hello: the next port.
      if (!last && !kinetic) {
        tryNext();
        return;
      }
      // Closed on its own after it connected: the link is lost (a socket that never connected was never up).
      linkLost();
    };
  }

  // ---------------------------------------------------------------------------------------- replay engine

  /** Feeds every entry whose position is <= pos.  Large batches are applied with one set(). */
  function feedUntil(pos: number, forceDraft = false) {
    let end = rIdx;
    while (end < rEntries.length && rRel[end] <= pos) end++;
    if (end === rIdx) return;
    const useDraft = forceDraft || end - rIdx > 200;
    if (useDraft) draft = {};
    try {
      for (let i = rIdx; i < end; i++) {
        const m = rEntries[i].m;
        if (!m || typeof m !== 'object' || m.t === 'pong' || m.t === 'result') continue;
        const ts = (m as { ts?: unknown }).ts;
        if (typeof ts === 'number' && Number.isFinite(ts) && m.t !== 'opmodeState') {
          rLastTs = ts;
          rLastTsRel = rRel[i];
        }
        receive(m);
      }
    } finally {
      rIdx = end;
      if (useDraft) {
        const d = draft!;
        draft = null;
        if (d.logs && d.logs.length > MAX_LOGS) d.logs = d.logs.slice(d.logs.length - MAX_LOGS);
        set(d);
        flushValues();
      }
    }
  }

  function seekTo(ms: number) {
    const target = Math.max(0, Math.min(rDuration, Number.isFinite(ms) ? ms : 0));
    resetRobotData();
    rIdx = 0;
    rLastTs = null;
    rLastTsRel = 0;
    feedUntil(target, true);
    rPos = target;
    rAnchor = performance.now();
    const r = get().replay;
    if (r) set({ replay: { ...r, positionMs: target, playing: rPlaying } });
  }

  function tick() {
    if (!replayActive || !rPlaying) return;
    const pos = replayPosition();
    feedUntil(pos);
    const r = get().replay;
    if (!r) return;
    if (pos >= rDuration) {
      rPos = rDuration;
      rPlaying = false;
      set({ replay: { ...r, positionMs: rDuration, playing: false } });
      return;
    }
    const now = performance.now();
    if (now - rLastUiUpdate > 100) {
      rLastUiUpdate = now;
      set({ replay: { ...r, positionMs: pos } });
    }
  }

  /** Stops replaying and clears its data.  reconnect = reconnect if we were connected before the replay. */
  function stopReplay(reconnect: boolean) {
    if (!replayActive) return;
    replayActive = false;
    rPlaying = false;
    if (rTimer != null) {
      clearInterval(rTimer);
      rTimer = null;
    }
    rEntries = [];
    rRel = [];
    rIdx = 0;
    rLastTs = null;
    resetRobotData();
    set({ source: 'live', replay: null, status: 'disconnected', connectedSince: null, autoReconnect: rPrevReconnect, lastError: null });
    if (reconnect && rPrevReconnect) get().connect();
  }

  const saved = loadSaved();

  return {
    host: saved.host,
    port: saved.port,
    portAuto: saved.auto,
    connectOver: saved.over,
    usbSerial: saved.serial,
    link: null,
    status: 'disconnected',
    notResponding: false,
    autoReconnect: true,
    lastError: null,
    noLibrary: false,
    latencyMs: null,
    connectedSince: null,
    hello: null,
    topics: {},
    topicsListed: false,
    values: {},
    valueTs: {},
    opModes: [],
    opModeState: null,
    telemetry: null,
    logs: [],
    tunables: [],
    tunableById: {},
    tunablesInfo: {},
    devices: null,
    gamepadStatus: null,
    competitionLocal: savedCompetitionLocal(),
    competitionRobot: null,
    source: 'live',
    replay: null,
    driveTuningActive: false,

    setDriveTuningActive(on) {
      if (!!on !== get().driveTuningActive) set({ driveTuningActive: !!on });
    },

    connect(host, port) {
      // The reconnect loop's try keeps the status 'reconnecting', so it does not flip between tries.
      const retry = loopTry;
      loopTry = false;
      const h = (host ?? get().host).trim() || DEFAULT_ROBOT_HOST;
      // undefined keeps the mode (the reconnect timer, App.tsx, codeStore.ts), null = automatic, a number = that port only.
      const auto = port === undefined ? get().portAuto : port === null;
      const typed = auto ? null : (port ?? get().port);
      const ports = portCandidates(typed, rememberedPort(readJSON<unknown>(ROBOT_PORTS_KEY, {}), h), DEFAULT_PORT, FALLBACK_PORT);
      const p = ports[0];
      const moved = h !== get().host;
      // Competition mode (the app setting): no robot connection at all.  The address is kept; no reconnect is scheduled.
      if (get().competitionLocal) {
        saveConnection(h, p, auto);
        const to = { host: h, port: p, portAuto: auto };
        if (!moved) set(to);
        else if (replayActive) set({ ...to, noLibrary: false, competitionRobot: null });
        else resetRobotData({ ...to, noLibrary: false, competitionRobot: null });
        if (!replayActive) {
          closeSocketQuietly();
          set({ status: 'disconnected', notResponding: false, connectedSince: null, latencyMs: null, topicsListed: false, lastError: COMPETITION_LOCAL_ERROR });
        }
        return;
      }
      // Connecting to a robot ends any replay.
      if (replayActive) stopReplay(false);
      saveConnection(h, p, auto);
      if (ws) {
        stopLateStart();
        ws.onclose = null;
        ws.close();
        ws = null;
      }
      cleanupSocket();
      // This try replaces a scheduled one.
      if (reconnectTimer != null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      // Every try clears the robot's competition message: the loop's tries too, since the loop pauses after that message
      // until the user presses Connect.
      const status: ConnStatus = retry ? 'reconnecting' : 'connecting';
      const next: Partial<RobotStore> = { host: h, port: p, portAuto: auto, status, notResponding: false, autoReconnect: true, topicsListed: false, competitionRobot: null };
      // Another robot: nothing the last one said is true of it.  One step, so nobody sees the new address with the old data.
      if (moved) resetRobotData({ ...next, noLibrary: false, lastError: null });
      else set(next);
      startLink(h, ports);
    },

    setConnectOver(over, usbSerial) {
      const s = get();
      const serial = usbSerial === undefined ? s.usbSerial : usbSerial || null;
      if (over === s.connectOver && serial === s.usbSerial) return;
      set({ connectOver: over, usbSerial: serial });
      saveConnection(s.host, s.port, s.portAuto);
      // Leaving USB: Kinetic's forwards go now (other programs' forwards stay).
      if (over === 'wifi' && s.link?.kind === 'usb') {
        void usbBridge.close().catch(() => undefined);
        set({ link: { kind: 'wifi' } });
      }
      if (!replayActive && !s.competitionLocal && (s.status !== 'disconnected' || s.autoReconnect)) get().connect();
    },

    setServerConfig(cfg) {
      return get().request({ t: 'serverConfig', port: cfg.port, fallbackPort: cfg.fallbackPort, nextFtc: cfg.nextFtc });
    },

    disconnect() {
      if (replayActive) stopReplay(false);
      linkGen++;
      set({ autoReconnect: false });
      if (reconnectTimer != null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        stopLateStart();
        const s = ws;
        ws = null;
        s.onclose = null;
        s.close();
      }
      cleanupSocket();
      clearLostNotice();
      pausedStart = null;
      // Nobody watches the OpMode any more: its state is unknown, as after a lost link.
      set({ status: 'disconnected', notResponding: false, connectedSince: null, latencyMs: null, opModeState: null, topicsListed: false });
    },

    setAutoReconnect(on) {
      set({ autoReconnect: on });
      if (on) {
        if (get().status === 'disconnected' && !replayActive) get().connect();
        return;
      }
      // Off during the reconnect loop: the scheduled try is dropped (disconnected); a try already under way finishes
      // as a plain connect and is not followed by another.
      if (reconnectTimer != null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
        if (get().status === 'reconnecting') set({ status: 'disconnected' });
      } else if (get().status === 'reconnecting') set({ status: 'connecting' });
    },

    send(msg) {
      if (replayActive) {
        replayBlocked();
        return false;
      }
      // Nothing goes out before Kinetic's hello (connecting, the reconnect loop, another program's server on a port).
      if (get().status !== 'connected' || !ws || ws.readyState !== WebSocket.OPEN) return false;
      if (get().notResponding && refusedWhileSilent(msg)) return false;
      if (gamepadsHeldOff && msg.t === 'gamepad' && msg.enabled) return false;
      ws.send(JSON.stringify(msg));
      return true;
    },

    request(msg, timeoutMs = 5000) {
      return new Promise<ResultMsg>((resolve, reject) => {
        if (replayActive) {
          reject(new Error(REPLAY_BLOCKED_MESSAGE));
          return;
        }
        const refused = get().status === 'connected' && get().notResponding ? refusedWhileSilent(msg) : null;
        if (refused) {
          resolve({ t: 'result', re: -1, ok: false, error: `${OFF_NOT_RESPONDING}, so ${refused} was not sent` });
          return;
        }
        const req = reqCounter++;
        const withReq = { ...msg, req } as ClientMsg;
        if (!get().send(withReq)) {
          reject(new Error('Not connected to the robot'));
          return;
        }
        const timer = window.setTimeout(() => {
          pending.delete(req);
          reject(new Error('The robot did not answer in time'));
        }, timeoutMs);
        pending.set(req, { resolve, reject, timer });
      });
    },

    setTopic(name, value) {
      return get().request({ t: 'set', name, value });
    },
    tune(id, value) {
      return get().request({ t: 'tune', id, value });
    },
    tuneSave(ids) {
      return get().request({ t: 'tuneSave', ids });
    },
    tuneRevert(ids) {
      return get().request({ t: 'tuneRevert', ids });
    },
    opMode(action, name, run) {
      const silent = get().notResponding;
      const sentTs = action === 'stop' || clockOffset == null ? undefined : robotNowMs();
      const answer = get().request({ t: 'opmode', action, name, run, sentTs }, 10000);
      unansweredStart = action === 'stop' ? null : { answer, action, name };
      if (action !== 'stop') pausedStart = null;
      const settled = () => {
        if (unansweredStart?.answer === answer) unansweredStart = null;
      };
      answer.then(settled, settled);
      if (action === 'stop') {
        watchStop(answer, silent, () => {
          const { status, source, opModeState } = get();
          return status === 'connected' && source === 'live' && !isIdleState(opModeState) ? opModeState : null;
        }, run);
      }
      return answer;
    },
    clearLogs() {
      set({ logs: [] });
    },

    setCompetitionLocal(on) {
      const v = !!on;
      if (v === get().competitionLocal) return;
      set({ competitionLocal: v });
      if (v) {
        // On: drop the robot connection now (a replay reads a file and keeps going), and Kinetic's USB forwards with it.
        linkGen++;
        if (get().link?.kind === 'usb') {
          void usbBridge.close().catch(() => undefined);
          set({ link: null });
        }
        if (!replayActive) {
          closeSocketQuietly();
          set({ status: 'disconnected', notResponding: false, connectedSince: null, latencyMs: null, opModeState: null, topicsListed: false, lastError: COMPETITION_LOCAL_ERROR });
        }
      } else if (get().lastError === COMPETITION_LOCAL_ERROR) {
        // Off: no automatic connect here (the banner's Turn off connects once; Settings leaves it to the user).
        set({ lastError: null });
      }
    },

    // ------------------------------------------------------------------------------------ replay
    startReplay(name, entries) {
      const list = (entries ?? []).filter(
        (e) => e && typeof e.lt === 'number' && Number.isFinite(e.lt) && e.m && typeof e.m === 'object' && typeof e.m.t === 'string',
      );
      if (!list.length) {
        notify('This recording has no messages to replay.', 'warn');
        return;
      }
      list.sort((a, b) => a.lt - b.lt);
      if (!replayActive) {
        const s = get();
        rPrevReconnect = s.status !== 'disconnected' || s.autoReconnect;
      }
      closeSocketQuietly();
      if (rTimer != null) clearInterval(rTimer);
      replayActive = true;
      rEntries = list;
      const t0 = list[0].lt;
      rRel = list.map((e) => e.lt - t0);
      rDuration = rRel[rRel.length - 1];
      rSpeed = 1;
      rPlaying = true;
      rLastUiUpdate = 0;
      set({
        source: 'replay',
        status: 'connected',
        notResponding: false,
        autoReconnect: false,
        lastError: null,
        latencyMs: null,
        connectedSince: Date.now(),
        replay: { name, durationMs: rDuration, positionMs: 0, playing: true, speed: 1 },
      });
      seekTo(0);
      rTimer = window.setInterval(tick, 16);
    },

    replayPlay() {
      if (!replayActive) return;
      if (replayPosition() >= rDuration) seekTo(0);
      rPos = replayPosition();
      rAnchor = performance.now();
      rPlaying = true;
      const r = get().replay;
      if (r) set({ replay: { ...r, playing: true, positionMs: rPos } });
    },

    replayPause() {
      if (!replayActive) return;
      rPos = replayPosition();
      rPlaying = false;
      const r = get().replay;
      if (r) set({ replay: { ...r, playing: false, positionMs: rPos } });
    },

    replaySeek(ms) {
      if (!replayActive) return;
      seekTo(ms);
    },

    replaySetSpeed(speed) {
      if (!replayActive) return;
      const sp = Math.max(0.05, Math.min(16, Number.isFinite(speed) ? speed : 1));
      rPos = replayPosition();
      rAnchor = performance.now();
      rSpeed = sp;
      const r = get().replay;
      if (r) set({ replay: { ...r, speed: sp, positionMs: rPos } });
    },

    exitReplay() {
      stopReplay(true);
    },
  };
});

/** Subscribe to one topic's latest value. */
export function useTopicValue<T = TopicValue>(name: string | undefined): T | undefined {
  return useRobot((s) => (name ? (s.values[name] as T | undefined) : undefined));
}
export function useTopicInfo(name: string | undefined): TopicInfo | undefined {
  return useRobot((s) => (name ? s.topics[name] : undefined));
}

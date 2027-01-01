// What the robot store holds and the actions it offers (robot/store.ts), and a recording's entries.
import type {
  ClientMsg,
  CompetitionMsg,
  DevicesMsg,
  GamepadStatusMsg,
  HelloMsg,
  LogMsg,
  OpModeInfo,
  OpModeRun,
  OpModeStateMsg,
  ResultMsg,
  ServerConfigInfo,
  ServerMsg,
  TelemetryMsg,
  TopicInfo,
  TopicValue,
  TunableField,
  TunableGroup,
  TunablesManifestExtras,
} from '@shared/protocol';
import type { ConnectOver } from '../../shared/ipc.ts';
import type { RobotLink } from './link';
import type { ConnStatus } from './connStatus';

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
  /** A connection to this robot was lost, and none has come since.  The person's own Disconnect is not a loss. */
  linkWasLost: boolean;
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
  /** The last INIT, START, or STOP a person sent from this window (robot/initGuard.ts). */
  opModeSent: { action: 'init' | 'start' | 'stop'; name: string | null } | null;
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
   * true while a Drive Tuning test runs (set by robot/testSession.ts): the update pop-up waits then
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

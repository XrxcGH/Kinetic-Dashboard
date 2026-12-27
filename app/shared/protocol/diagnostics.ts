// The Device Tester and robot health: limits, results, sensor watch, snapshots, and faults.

/** Name of the built-in Device Tester OpMode registered by the robot library (KineticCore.DEVICE_TESTER_OPMODE). */
export const DEVICE_TESTER_OPMODE = 'Kinetic Device Tester';

/**
 * Device Tester check limits (KineticDeviceTester's constants; a parity test keeps them equal).  Sign check: power range,
 * run time, the encoder ticks that count as motion, and the mean current that, with no motion and the current checks on,
 * reads as a jam.  Pair nudge: power range (either sign), run time, and the divergence that stops it (the larger of
 * divergeTicks and divergeFraction of the larger move).  Servo PWM range limits and the SDK default, in µs.
 */
export const DEVICE_TESTER_CHECKS = {
  signMinPower: 0.15,
  signMaxPower: 0.25,
  signMs: 300,
  minTicks: 5,
  stallAmps: 1.0,
  pairMinPower: 0.05,
  pairMaxPower: 0.4,
  pairMs: 300,
  divergeTicks: 20,
  divergeFraction: 0.05,
  pwmMinUs: 500,
  pwmMaxUs: 2500,
  pwmDefaultLowUs: 600,
  pwmDefaultHighUs: 2400,
} as const;

/** The texts of testerTopic(motor, 'SignCheck'); empty while a check runs or when it was interrupted. */
export const SIGN_CHECK_RESULTS = ['ok', 'reversed', 'no encoder change', 'current with no motion'] as const;
export type SignCheckResult = (typeof SIGN_CHECK_RESULTS)[number];

/** The pair nudge's result topic: '<status>: <sentence>', empty while it runs or when it was interrupted. */
export const TESTER_PAIR_RESULT_TOPIC = 'Tester/Pair/Result';
/** ok = moved together; diverged; opposite = the encoders counted in opposite directions; no encoder change. */
export const PAIR_NUDGE_STATUSES = ['ok', 'diverged', 'opposite', 'no encoder change'] as const;
export type PairNudgeStatus = (typeof PAIR_NUDGE_STATUSES)[number];

/** The hwSet name of a pair nudge: both motor names joined by a line break, which an RC configuration name cannot contain. */
export function pairNudgeName(a: string, b: string): string {
  return `${a}\n${b}`;
}

/** The status of a TESTER_PAIR_RESULT_TOPIC text, or null when it is empty or not one of PAIR_NUDGE_STATUSES. */
export function pairNudgeStatus(text: string | null | undefined): PairNudgeStatus | null {
  if (!text) return null;
  const i = text.indexOf(': ');
  const head = i < 0 ? text : text.slice(0, i);
  return (PAIR_NUDGE_STATUSES as readonly string[]).includes(head) ? (head as PairNudgeStatus) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Robot health.  Topics published only while the server runs; none in competition mode.
// ---------------------------------------------------------------------------------------------------------------

/** Fixed diagnostics topic names (role hubWarnings on hubWarnings, role loopTime on loopMs). */
export const DIAG_TOPICS = {
  hubWarnings: 'Robot/HubWarnings', // string[]: the SDK's hub warnings, de-duplicated, 1 Hz while a client is connected
  loopMs: 'Robot/LoopMs', // ms, one OpMode loop (mean over the last second)
  loopMsP95: 'Robot/LoopMsP95',
  loopMsMax: 'Robot/LoopMsMax',
  loopHz: 'Robot/LoopHz',
  monitorMs: 'Kinetic/MonitorMs', // ms, one hardware monitor pass
  heapUsedMB: 'Robot/HeapUsedMB',
  heapMaxMB: 'Robot/HeapMaxMB',
  testerFault: 'Tester/Fault', // string, empty when none: the Device Tester's latched PowerGuard trip
  testerMinV: 'Tester/MinV', // V, lowest hub input voltage while the Device Tester drove a device
} as const;

/** Per-hub readings: HW/<hub>/<prop>.  inputV, minInputV, auxV in V; currentA, gpioA, i2cA in A; tempC in °C. */
export type HubTopicProp = 'inputV' | 'minInputV' | 'currentA' | 'auxV' | 'gpioA' | 'i2cA' | 'tempC' | 'notResponding' | 'bulkMode';
/** The topic of one hub reading, e.g. hubTopic('Control Hub', 'inputV') = "HW/Control Hub/inputV". */
export function hubTopic(hub: string, prop: HubTopicProp): string {
  return `HW/${hub}/${prop}`;
}
/**
 * Device Tester topics per motor: the statistics (A), e.g. testerTopic('lift', 'peakA') = "Tester/lift/peakA", and the
 * sign check's text (SIGN_CHECK_RESULTS), testerTopic('lift', 'SignCheck') = "Tester/lift/SignCheck".
 */
export function testerTopic(motor: string, prop: 'peakA' | 'meanA' | 'SignCheck'): string {
  return `Tester/${motor}/${prop}`;
}

// Robot Check sensor watch (built on the robot and in the
// app).  The app sends hwSet {name, prop: 'watch', value: 1} for each watched sensor every TESTER_WATCH_RESEND_MS, and
// value 0 to end it.  While watched, the Device Tester reads the sensor on its OpMode thread at most 10 Hz and publishes
// testerSensorTopic(name, field).  At most TESTER_WATCH_MAX sensors at once; a watch ends TESTER_WATCH_TTL_MS after the
// last resend, and on OpMode stop.  A field the SDK does not report is never published ("Not reported by this SDK").

/** Prefix of the Robot Check sensor topics: Tester/Sensor/<name>/<field>. */
export const TESTER_SENSOR_PREFIX = 'Tester/Sensor/';
/** The most sensors watched at once. */
export const TESTER_WATCH_MAX = 4;
/** A watch ends this long after the app's last resend (ms). */
export const TESTER_WATCH_TTL_MS = 2000;
/** The app resends each watch this often (ms). */
export const TESTER_WATCH_RESEND_MS = 500;
/**
 * What a watched sensor publishes.  IMU: yaw (deg) and angularVelocity (yaw rate, deg/s).
 * DistanceSensor: distance (mm).  TouchSensor and DigitalChannel: state (boolean: pressed, or the channel reads high).
 * NormalizedColorSensor: red, green, blue, alpha (normalized 0 to 1).
 */
export type TesterSensorField = 'yaw' | 'angularVelocity' | 'distance' | 'state' | 'red' | 'green' | 'blue' | 'alpha';
/** The units of each TesterSensorField ('' = none). */
export const TESTER_SENSOR_UNITS: Readonly<Record<TesterSensorField, string>> = {
  yaw: 'deg',
  angularVelocity: 'deg/s',
  distance: 'mm',
  state: '',
  red: '',
  green: '',
  blue: '',
  alpha: '',
};
/** The topic of one watched sensor field, e.g. testerSensorTopic('imu', 'yaw') = "Tester/Sensor/imu/yaw". */
export function testerSensorTopic(name: string, field: TesterSensorField): string {
  return `${TESTER_SENSOR_PREFIX}${name}/${field}`;
}

// Device Tester settings snapshot .  On request the
// Device Tester publishes Tester/Snapshot/<device> once: a JSON string of TesterSnapshot.  The app shows it with "Copy
// as Java" and never stores it.

/** Prefix of the settings snapshot topics: Tester/Snapshot/<device>. */
export const TESTER_SNAPSHOT_PREFIX = 'Tester/Snapshot/';
/** The snapshot topic of one device, e.g. testerSnapshotTopic('lift') = "Tester/Snapshot/lift". */
export function testerSnapshotTopic(device: string): string {
  return `${TESTER_SNAPSHOT_PREFIX}${device}`;
}
/** PIDF coefficients as the SDK reports them for one run mode. */
export interface TesterPidf {
  p: number;
  i: number;
  d: number;
  f: number;
}
/**
 * The value of Tester/Snapshot/<device> (JSON).  Every setting is optional: one the device or SDK does not report is
 * left out.  mode: the DcMotor RunMode name; direction: the configured direction; zeroPower: the ZeroPowerBehavior
 * name; pidf: per RunMode name (RUN_USING_ENCODER, RUN_TO_POSITION), when readable (DcMotorEx); positionTolerance:
 * ticks (RUN_TO_POSITION); pwm: a servo's PWM range in µs.  t: robot time (ms) when it was read.
 */
export interface TesterSnapshot {
  device: string;
  /** The DeviceInfo type of the device (DcMotor, Servo, CRServo, ...). */
  type: string;
  mode?: string;
  direction?: 'FORWARD' | 'REVERSE';
  zeroPower?: 'BRAKE' | 'FLOAT' | 'UNKNOWN';
  pidf?: Partial<Record<string, TesterPidf>>;
  positionTolerance?: number;
  pwm?: { low: number; high: number };
  t: number;
}

/**
 * One latched PowerGuard trip, on TestProgressMsg and TestResultMsg.  what = the hub name
 * (brownout, hubUnresponsive), the motor name (overCurrent, stall), the SDK warning (hubReset), or "".  value = the volts
 * or amps that tripped it (0 when there is none).  message = one sentence for the app.
 */
export interface TestFault {
  kind: 'brownout' | 'overCurrent' | 'stall' | 'hubUnresponsive' | 'hubReset' | 'noBattery';
  what: string;
  value: number;
  message: string;
}

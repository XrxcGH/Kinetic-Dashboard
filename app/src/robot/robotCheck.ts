// The Robot check (DIAGNOSTICS-SPEC §4.11; item 11 S20): sensor self-tests the student runs by hand while the Kinetic
// Device Tester OpMode reads the sensors (hwSet watch; Tester/Sensor/<name>/<field>, app/shared/protocol.ts).  This file
// is the pure part, shared by the Hardware page's card (pages/hardware/RobotCheckCard.tsx) and Test Day's robot-check
// step (pages/testday/autoChecks.ts):
//   - which configured sensors the check offers (from the active configuration, the team's expected names first; never
//     a built-in name), and which of them are watched (at most TESTER_WATCH_MAX at once);
//   - the watch schedule (each watched sensor resent every TESTER_WATCH_RESEND_MS while the check may send);
//   - one verdict per test from the samples it collected: IMU sign (yaw rises by 60° to 120° after a counterclockwise
//     turn, seen from above; it fails when yaw falls), IMU drift at rest (information: degrees per minute), switch (the
//     state changes both ways within 10 s), distance (finite and changes by more than 20 %), and color (the values
//     change; both readings are kept);
//   - the session's last report (its time, each test, and its values) in a small store Test Day reads.
// Pure and node-loadable: relative .ts imports only, no window or robot request at load (the Hardware page is bundled in
// node by the tester tests, so this file is too).
import { TESTER_WATCH_MAX, TESTER_WATCH_RESEND_MS, type DeviceInfo, type DeviceType, type TesterSensorField } from '../../shared/protocol.ts';
import { listText } from '../lib/text.ts';

// ------------------------------------------------------------------------------------------------ sensors

/** What kind of sensor a test reads. */
export type RobotCheckKind = 'imu' | 'switch' | 'distance' | 'color';

/** The configured device types the Robot check reads, and their kind. */
export const ROBOT_CHECK_KIND: Readonly<Partial<Record<DeviceType, RobotCheckKind>>> = Object.freeze({
  IMU: 'imu',
  TouchSensor: 'switch',
  DigitalChannel: 'switch',
  DistanceSensor: 'distance',
  ColorSensor: 'color',
});

/** The words for each kind, as the card shows them. */
export const ROBOT_CHECK_KIND_LABEL: Readonly<Record<RobotCheckKind, string>> = Object.freeze({
  imu: 'IMU',
  switch: 'Switch',
  distance: 'Distance sensor',
  color: 'Color sensor',
});

export interface RobotCheckSensor {
  /** The configuration name (the watch and the topics use it). */
  name: string;
  type: DeviceType;
  kind: RobotCheckKind;
  /** On the team's expected names list (robot/nameCheck.ts pickExpectedNames). */
  expected: boolean;
}

/**
 * The sensors the Robot check offers: the active configuration's devices of a kind it reads, those on the team's
 * expected names list first (in the list's order), then the rest in configuration order.  Only configured names: an
 * expected name the configuration lacks is the Expected names card's business, and no built-in name is assumed.
 */
export function robotCheckSensors(devices: readonly DeviceInfo[] | null | undefined, expected: readonly string[] = []): RobotCheckSensor[] {
  const out: RobotCheckSensor[] = [];
  const seen = new Set<string>();
  const want = new Set(expected);
  for (const d of devices ?? []) {
    const kind = ROBOT_CHECK_KIND[d.type];
    if (!kind || seen.has(d.name)) continue;
    seen.add(d.name);
    out.push({ name: d.name, type: d.type, kind, expected: want.has(d.name) });
  }
  const rank = new Map(out.map((s, i) => [s.name, s.expected ? expected.indexOf(s.name) : expected.length + i]));
  return out.sort((a, b) => rank.get(a.name)! - rank.get(b.name)!);
}

/**
 * The sensors watched when the student has not picked any: one of each kind first (in the sensors' order), then the
 * rest, at most `max`.
 */
export function defaultWatched(sensors: readonly RobotCheckSensor[], max: number = TESTER_WATCH_MAX): string[] {
  const out: string[] = [];
  const kinds = new Set<RobotCheckKind>();
  for (const s of sensors) {
    if (out.length >= max) break;
    if (kinds.has(s.kind)) continue;
    kinds.add(s.kind);
    out.push(s.name);
  }
  for (const s of sensors) {
    if (out.length >= max) break;
    if (!out.includes(s.name)) out.push(s.name);
  }
  return out;
}

/** The watched names that are still configured sensors, without repeats, at most `max`. */
export function watchTargets(watched: readonly string[], sensors: readonly RobotCheckSensor[], max: number = TESTER_WATCH_MAX): string[] {
  const names = new Set(sensors.map((s) => s.name));
  const out: string[] = [];
  for (const n of watched) if (names.has(n) && !out.includes(n) && out.length < max) out.push(n);
  return out;
}

/** `watched` with `name` added (when fewer than `max` are watched) or removed. */
export function toggleWatched(watched: readonly string[], name: string, max: number = TESTER_WATCH_MAX): string[] {
  if (watched.includes(name)) return watched.filter((n) => n !== name);
  return watched.length >= max ? [...watched] : [...watched, name];
}

// ------------------------------------------------------------------------------------------------ the watch schedule

/** One hwSet watch message: value 1 starts or keeps a watch, 0 ends it. */
export interface WatchMessage {
  name: string;
  value: 0 | 1;
}

/** What the card has sent: the names, and when it last sent them (ms; null before the first send). */
export interface WatchState {
  names: string[];
  sentAt: number | null;
}

export const NO_WATCH: WatchState = Object.freeze({ names: [], sentAt: null }) as WatchState;

/** true when the watches are due again: never sent, or TESTER_WATCH_RESEND_MS (or more) since the last send. */
export function resendDue(sentAt: number | null, now: number, every: number = TESTER_WATCH_RESEND_MS): boolean {
  return sentAt == null || now - sentAt >= every;
}

/**
 * One tick of the watch schedule.  `allowed`: the Device Tester runs (INIT or RUNNING) and the app may send (connected,
 * live, and not in competition mode: R704).  While allowed: a changed list ends the dropped watches (value 0) and sends
 * every watched name at once; otherwise every name is resent when it is due.  While not allowed nothing is sent (the
 * robot ends a watch 2 s after its last resend and when the tester stops) and the state is cleared.
 */
export function watchTick(prev: WatchState, names: readonly string[], allowed: boolean, now: number, every: number = TESTER_WATCH_RESEND_MS): { send: WatchMessage[]; state: WatchState } {
  if (!allowed) return { send: [], state: NO_WATCH };
  const changed = names.length !== prev.names.length || names.some((n, i) => n !== prev.names[i]);
  if (!changed && !resendDue(prev.sentAt, now, every)) return { send: [], state: prev };
  const send: WatchMessage[] = [
    ...prev.names.filter((n) => !names.includes(n)).map((name) => ({ name, value: 0 as const })),
    ...names.map((name) => ({ name, value: 1 as const })),
  ];
  return { send, state: { names: [...names], sentAt: now } };
}

// ------------------------------------------------------------------------------------------------ the tests

export type RobotCheckTestId = 'imuSign' | 'imuDrift' | 'switch' | 'distance' | 'color';

/**
 * A finished test's result, shown as an icon and a word.  info is drift: a number, not a verdict.  warn: try again (also
 * when no reading came, which may be the SDK or the watch rather than the sensor).
 */
export type RobotCheckStatus = 'pass' | 'warn' | 'fail' | 'info';

/** A running test's verdict so far: a result, or still waiting for what the student does. */
export type LiveStatus = RobotCheckStatus | 'waiting';

/** The limits of the tests (DIAGNOSTICS-SPEC §4.11). */
export const ROBOT_CHECK_LIMITS = Object.freeze({
  /** The IMU sign test passes when yaw rises by this much (degrees) ... */
  signMinDeg: 60,
  /** ... up to this much. */
  signMaxDeg: 120,
  /** It fails when yaw falls by this much or more (noise and a nudge stay under it). */
  signFallDeg: 20,
  /** The IMU sign test ends on Done, or after this long. */
  signMs: 30_000,
  /** The drift test reads the IMU at rest this long ... */
  driftMs: 10_000,
  /** ... and needs at least this long of readings for a number. */
  driftMinMs: 5_000,
  /** The switch must change both ways within this long. */
  switchMs: 10_000,
  /** The distance reading must change by more than this fraction ... */
  distanceChange: 0.2,
  /** ... within this long. */
  distanceMs: 15_000,
  /** A color channel counts as changed when it moves by more than this fraction of the larger reading ... */
  colorChange: 0.2,
  /** ... and by at least this much (normalized 0 to 1). */
  colorMinStep: 0.01,
  /** The color test ends on Done, or after this long. */
  colorMs: 15_000,
});

export interface RobotCheckTest {
  id: RobotCheckTestId;
  kind: RobotCheckKind;
  /** The test's name. */
  label: string;
  /** The fields it reads. */
  fields: readonly TesterSensorField[];
  /** It ends by itself after this long (ms). */
  limitMs: number;
  /** It ends as soon as it passes. */
  endsOnPass: boolean;
  /** It has a Done button (the student says when the move is finished). */
  hasDone: boolean;
  /** The step-by-step guide. */
  steps: readonly string[];
}

const L = ROBOT_CHECK_LIMITS;

export const ROBOT_CHECK_TESTS: Readonly<Record<RobotCheckTestId, RobotCheckTest>> = Object.freeze({
  imuSign: {
    id: 'imuSign',
    kind: 'imu',
    label: 'IMU sign',
    fields: ['yaw'],
    limitMs: L.signMs,
    endsOnPass: false,
    hasDone: true,
    steps: [
      'Put the robot flat on the floor, wheels free to turn by hand.',
      'Press Start, then turn the robot about 90° counterclockwise, seen from above.',
      'Hold it still and press Done.',
    ],
  },
  imuDrift: {
    id: 'imuDrift',
    kind: 'imu',
    label: 'IMU drift at rest',
    fields: ['yaw'],
    limitMs: L.driftMs,
    endsOnPass: false,
    hasDone: false,
    steps: ['Leave the robot still on the floor.', `Press Start and do not touch it for ${L.driftMs / 1000} s.`],
  },
  switch: {
    id: 'switch',
    kind: 'switch',
    label: 'Switch',
    fields: ['state'],
    limitMs: L.switchMs,
    endsOnPass: true,
    hasDone: false,
    steps: ['Press Start.', `Press the switch and let it go within ${L.switchMs / 1000} s.`],
  },
  distance: {
    id: 'distance',
    kind: 'distance',
    label: 'Distance',
    fields: ['distance'],
    limitMs: L.distanceMs,
    endsOnPass: true,
    hasDone: false,
    steps: ['Point the sensor at open space and press Start.', 'Hold a hand or a card close in front of it, then take it away.'],
  },
  color: {
    id: 'color',
    kind: 'color',
    label: 'Color',
    fields: ['red', 'green', 'blue'],
    limitMs: L.colorMs,
    endsOnPass: false,
    hasDone: true,
    steps: ['Press Start with a colored card close in front of the sensor.', 'Swap the card for a plain surface, then press Done.'],
  },
});

/** The tests of each kind, in the order the card lists them. */
export const TESTS_FOR_KIND: Readonly<Record<RobotCheckKind, readonly RobotCheckTestId[]>> = Object.freeze({
  imu: ['imuSign', 'imuDrift'],
  switch: ['switch'],
  distance: ['distance'],
  color: ['color'],
});

/** One reading: the robot's time of the value (ms) and the value (a switch: 1 on, 0 off). */
export interface Sample {
  t: number;
  v: number;
}

/** The readings a test collected, by field. */
export type SensorSamples = Partial<Record<TesterSensorField, readonly Sample[]>>;

/** A topic value as a sample value: a number as is (finite or not), a boolean as 1 or 0, a numeric string; else undefined. */
export function readingValue(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isNaN(n) && !/^nan$/i.test(v.trim()) ? undefined : n;
  }
  return undefined;
}

/**
 * `samples` with one more reading of each field at time `t` (one clock for every sample: the card uses the app's).  The
 * robot sends a topic only when its value changes, so the card adds a reading when the test starts, whenever a field
 * changes, and when it ends: a value that stayed the same still counts for the time it held.  A field without a value
 * is skipped.
 */
export function addReading(samples: SensorSamples, reading: Partial<Record<TesterSensorField, unknown>>, t: number): SensorSamples {
  const out: SensorSamples = { ...samples };
  for (const [f, raw] of Object.entries(reading) as [TesterSensorField, unknown][]) {
    const v = readingValue(raw);
    if (v === undefined) continue;
    out[f] = [...(samples[f] ?? []), { t, v }];
  }
  return out;
}

export interface TestVerdict {
  status: LiveStatus;
  /** The short result, or what to do next while it runs. */
  text: string;
  /** The values behind it, in one line ('' while there are none): kept with the result. */
  detail: string;
  /** The numbers behind it (kept with the result). */
  values: Record<string, number>;
}

/** One decimal, with "+" for a rise: 88.04 -> "+88.0". */
function signed(n: number): string {
  return `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}`;
}
const deg = (n: number) => `${Math.abs(n).toFixed(0)}°`;

/** The change from yaw a to yaw b (degrees), across the ±180° wrap: the short way round. */
export function yawStep(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** The total yaw change over the samples (each step the short way round, so a 90° turn across 180° adds up). */
export function yawChange(samples: readonly Sample[]): number {
  let sum = 0;
  for (let i = 1; i < samples.length; i++) sum += yawStep(samples[i - 1].v, samples[i].v);
  return sum;
}

const finite = (s: readonly Sample[] | undefined) => (s ?? []).filter((x) => Number.isFinite(x.v) && Number.isFinite(x.t));

const NO_READING = 'No reading: this SDK may not report it, or the robot did not accept the watch';

/** IMU sign: pass when yaw rose by 60° to 120° (a counterclockwise turn seen from above is positive); fail when it fell. */
export function imuSignVerdict(samples: readonly Sample[] | undefined, final: boolean): TestVerdict {
  const s = finite(samples);
  if (s.length < 2) return { status: final ? 'warn' : 'waiting', text: final ? NO_READING : 'Waiting for the yaw reading', detail: '', values: {} };
  const d = yawChange(s);
  const detail = `Yaw ${s[0].v.toFixed(1)}° to ${s[s.length - 1].v.toFixed(1)}° (${signed(d)}°)`;
  const values = { from: s[0].v, to: s[s.length - 1].v, change: d };
  if (d <= -L.signFallDeg) {
    return { status: 'fail', text: `Yaw fell by ${deg(d)} for a counterclockwise turn: check the IMU's orientation in the robot code`, detail, values };
  }
  if (d >= L.signMinDeg && d <= L.signMaxDeg) return { status: 'pass', text: `Yaw rose by ${deg(d)}: the sign is right`, detail, values };
  if (!final) {
    const text = d > L.signMaxDeg ? `Yaw rose by ${deg(d)}: turn it back to about 90°` : `Yaw changed ${signed(d)}° so far: keep turning to about 90°`;
    return { status: 'waiting', text, detail, values };
  }
  const text =
    d > L.signMaxDeg
      ? `Yaw rose by ${deg(d)}, more than ${L.signMaxDeg}°: turn about 90° and try again`
      : `Yaw changed only ${signed(d)}°: turn about 90° counterclockwise and try again`;
  return { status: 'warn', text, detail, values };
}

/** IMU drift at rest: information only, in degrees per minute (needs at least driftMinMs of readings). */
export function imuDriftVerdict(samples: readonly Sample[] | undefined, final: boolean): TestVerdict {
  const s = finite(samples);
  const span = s.length >= 2 ? s[s.length - 1].t - s[0].t : 0;
  if (span < L.driftMinMs) {
    if (!final) return { status: 'waiting', text: `Measuring: keep the robot still (${(span / 1000).toFixed(0)} of ${L.driftMs / 1000} s)`, detail: '', values: {} };
    return { status: 'warn', text: s.length < 2 ? NO_READING : `Too short to measure: ${(span / 1000).toFixed(1)} s of readings`, detail: '', values: {} };
  }
  const d = yawChange(s);
  const perMin = (d / span) * 60_000;
  const detail = `${signed(d)}° in ${(span / 1000).toFixed(1)} s`;
  const values = { change: d, seconds: span / 1000, degPerMin: perMin };
  if (!final) return { status: 'waiting', text: `Measuring: ${Math.abs(perMin).toFixed(1)}°/min so far`, detail, values };
  return { status: 'info', text: `Drifts ${Math.abs(perMin).toFixed(1)}° per minute at rest`, detail, values };
}

const onOff = (v: number) => (v ? 'on' : 'off');

/** Switch: pass when the state changed both ways (on to off and off to on). */
export function switchVerdict(samples: readonly Sample[] | undefined, final: boolean): TestVerdict {
  const s = finite(samples);
  if (!s.length) return { status: final ? 'warn' : 'waiting', text: final ? NO_READING : 'Waiting for the switch reading', detail: '', values: {} };
  const states: number[] = [];
  for (const x of s) {
    const v = x.v ? 1 : 0;
    if (states[states.length - 1] !== v) states.push(v);
  }
  const ups = states.filter((v, i) => i > 0 && v === 1).length;
  const downs = states.filter((v, i) => i > 0 && v === 0).length;
  const seq = states.map(onOff).join(', ');
  const detail = seq.charAt(0).toUpperCase() + seq.slice(1);
  const values = { changes: states.length - 1 };
  if (ups && downs) return { status: 'pass', text: 'Changed both ways', detail, values };
  if (!final) {
    const now = states[states.length - 1];
    const text = states.length === 1 ? `Reads ${onOff(now)}: press the switch` : `Now ${onOff(now)}: let it go`;
    return { status: 'waiting', text, detail, values };
  }
  const text =
    states.length === 1
      ? `No change in ${L.switchMs / 1000} s (always ${onOff(states[0])}): check the wiring and the port`
      : `Changed only one way (${seq}): check the wiring and the port`;
  return { status: 'fail', text, detail, values };
}

/** Distance: pass when the readings are finite and change by more than 20 % of the larger one. */
export function distanceVerdict(samples: readonly Sample[] | undefined, final: boolean): TestVerdict {
  const all = samples ?? [];
  const s = finite(all).filter((x) => x.v >= 0);
  if (!s.length) {
    // readings that are all NaN or infinite are the sensor's fault; no reading at all may be the SDK or the watch
    if (!final) return { status: 'waiting', text: 'Waiting for the distance reading', detail: '', values: {} };
    return all.length ? { status: 'fail', text: 'No finite reading: check the sensor and its I2C port', detail: '', values: {} } : { status: 'warn', text: NO_READING, detail: '', values: {} };
  }
  const vs = s.map((x) => x.v);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const change = hi > 0 ? (hi - lo) / hi : 0;
  const pct = `${Math.round(change * 100)}%`;
  const detail = `${Math.round(s[0].v)} mm at first, ${Math.round(lo)} mm to ${Math.round(hi)} mm (${pct})`;
  const values = { first: s[0].v, min: lo, max: hi, change };
  if (change > L.distanceChange) return { status: 'pass', text: `Changed by ${pct}`, detail, values };
  if (!final) return { status: 'waiting', text: `Changed by ${pct} so far: bring a hand or card close to it`, detail, values };
  return { status: 'fail', text: `Changed by only ${pct} (needs more than ${Math.round(L.distanceChange * 100)}%): check the sensor and what it points at`, detail, values };
}

/** One color reading: the normalized red, green, and blue. */
export interface ColorReading {
  t: number;
  r: number;
  g: number;
  b: number;
}

/** The color readings that have all three channels at the same robot time, in time order. */
export function colorReadings(samples: SensorSamples): ColorReading[] {
  const g = new Map(finite(samples.green).map((x) => [x.t, x.v]));
  const b = new Map(finite(samples.blue).map((x) => [x.t, x.v]));
  const out: ColorReading[] = [];
  for (const r of finite(samples.red)) {
    if (g.has(r.t) && b.has(r.t)) out.push({ t: r.t, r: r.v, g: g.get(r.t)!, b: b.get(r.t)! });
  }
  return out;
}

const colorText = (c: ColorReading) => `red ${c.r.toFixed(3)}, green ${c.g.toFixed(3)}, blue ${c.b.toFixed(3)}`;

/** true when one channel moved by more than colorChange of the larger reading, and by at least colorMinStep. */
export function colorChanged(a: ColorReading, b: ColorReading): boolean {
  return (['r', 'g', 'b'] as const).some((k) => {
    const d = Math.abs(a[k] - b[k]);
    return d >= L.colorMinStep && d > L.colorChange * Math.max(a[k], b[k]);
  });
}

/** Color: pass when the values changed; the first reading and the one most unlike it are kept as evidence. */
export function colorVerdict(samples: SensorSamples, final: boolean): TestVerdict {
  const c = colorReadings(samples);
  if (!c.length) return { status: final ? 'warn' : 'waiting', text: final ? NO_READING : 'Waiting for the color reading', detail: '', values: {} };
  const first = c[0];
  let most = first;
  let far = 0;
  for (const x of c) {
    const d = Math.abs(x.r - first.r) + Math.abs(x.g - first.g) + Math.abs(x.b - first.b);
    if (d > far) {
      far = d;
      most = x;
    }
  }
  const changed = most !== first && colorChanged(first, most);
  const firstText = colorText(first);
  const detail = changed ? `First ${firstText}; then ${colorText(most)}` : firstText.charAt(0).toUpperCase() + firstText.slice(1);
  const values = { firstRed: first.r, firstGreen: first.g, firstBlue: first.b, thenRed: most.r, thenGreen: most.g, thenBlue: most.b };
  if (changed) return { status: final ? 'pass' : 'waiting', text: final ? 'The values changed: both readings are kept for your thresholds' : 'The values changed. Press Done to keep both readings.', detail, values };
  if (!final) return { status: 'waiting', text: 'No change yet: swap the card for a plain surface', detail, values };
  return { status: 'fail', text: 'The values did not change: hold a colored card close to it, then a plain surface', detail, values };
}

/** A test's verdict from its samples; `final` when it has ended (Done, its time limit, or a pass that ends it). */
export function testVerdict(id: RobotCheckTestId, samples: SensorSamples, final: boolean): TestVerdict {
  switch (id) {
    case 'imuSign':
      return imuSignVerdict(samples.yaw, final);
    case 'imuDrift':
      return imuDriftVerdict(samples.yaw, final);
    case 'switch':
      return switchVerdict(samples.state, final);
    case 'distance':
      return distanceVerdict(samples.distance, final);
    case 'color':
      return colorVerdict(samples, final);
  }
}

/** true when a running test ends by itself: its time is up, or it passed and ends on a pass. */
export function testEnds(id: RobotCheckTestId, live: Pick<TestVerdict, 'status'>, elapsedMs: number): boolean {
  const t = ROBOT_CHECK_TESTS[id];
  return elapsedMs >= t.limitMs || (t.endsOnPass && live.status === 'pass');
}

// ------------------------------------------------------------------------------------------------ the report

/** One finished test. */
export interface RobotCheckResult {
  test: RobotCheckTestId;
  sensor: string;
  status: RobotCheckStatus;
  text: string;
  detail: string;
  values: Record<string, number>;
  /** When it ended (ms since 1970). */
  at: number;
}

/** The session's last Robot check: every test run this app session (the latest of each test on each sensor). */
export interface RobotCheckReport {
  /** When the last test ended (ms since 1970). */
  at: number;
  results: readonly RobotCheckResult[];
}

/** A finished test's result from its final verdict ('waiting' cannot be final; it counts as a warning). */
export function finishTest(id: RobotCheckTestId, sensor: string, samples: SensorSamples, at: number): RobotCheckResult {
  const v = testVerdict(id, samples, true);
  return { test: id, sensor, status: v.status === 'waiting' ? 'warn' : v.status, text: v.text, detail: v.detail, values: v.values, at };
}

/** `report` with `result` added (it replaces the same test on the same sensor). */
export function withResult(report: RobotCheckReport | null, result: RobotCheckResult): RobotCheckReport {
  const rest = (report?.results ?? []).filter((r) => !(r.test === result.test && r.sensor === result.sensor));
  return { at: Math.max(report?.at ?? 0, result.at), results: [...rest, result] };
}

/** The words for each result. */
export const STATUS_WORD: Readonly<Record<LiveStatus, string>> = Object.freeze({
  pass: 'Pass',
  warn: 'Try again',
  fail: 'Fail',
  info: 'Information',
  waiting: 'Running',
});

/** Hours and minutes in local time: "09:05". */
export function clockText(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "IMU sign (imu)". */
export function resultName(r: Pick<RobotCheckResult, 'test' | 'sensor'>): string {
  return `${ROBOT_CHECK_TESTS[r.test].label} (${r.sensor})`;
}

/** One result in one line: "IMU sign (imu): Pass, Yaw rose by 88°: the sign is right [Yaw 1.0° to 89.0° (+88.0°)]". */
export function resultLine(r: RobotCheckResult): string {
  return `${resultName(r)}: ${STATUS_WORD[r.status]}, ${r.text}${r.detail ? ` [${r.detail}]` : ''}`;
}

/** The report as Test Day evidence: a heading line with the time, then one line per test. */
export function reportText(report: RobotCheckReport): string {
  return [`Robot check, ${clockText(report.at)}`, ...report.results.map((r) => `- ${resultLine(r)}`)].join('\n');
}

/**
 * The Test Day robot-check suggestion (DIAGNOSTICS-SPEC §4.8) from the session's last report: pass when no test failed
 * or needs a retry, warn when one needs a retry, fail when one failed (the items listed); null when none ran.
 */
export function robotCheckSuggestion(report: RobotCheckReport | null | undefined): { verdict: 'pass' | 'warn' | 'fail'; text: string; evidence: string } | null {
  const results = report?.results ?? [];
  if (!report || !results.length) return null;
  const evidence = `Robot check at ${clockText(report.at)}: ${results.map(resultLine).join('; ')}`;
  const failed = results.filter((r) => r.status === 'fail').map(resultName);
  if (failed.length) return { verdict: 'fail', text: `Failed: ${listText(failed)}`, evidence };
  const retry = results.filter((r) => r.status === 'warn').map(resultName);
  if (retry.length) return { verdict: 'warn', text: `Try again: ${listText(retry)}`, evidence };
  const n = results.length;
  const one = results[0];
  // drift is information, so one drift result is named as such rather than "passed"
  const text = n > 1 ? `${n} tests, none failed` : one.status === 'pass' ? `${resultName(one)} passed` : `${resultName(one)}: ${STATUS_WORD[one.status]}`;
  return { verdict: 'pass', text, evidence };
}

// ------------------------------------------------------------------------------------------------ the session store

let last: RobotCheckReport | null = null;
const listeners = new Set<() => void>();

/** The session's last Robot check report (null when none ran this app session). */
export function getRobotCheckReport(): RobotCheckReport | null {
  return last;
}

/** Calls `f` when the report changes; returns the unsubscribe (useSyncExternalStore's shape). */
export function subscribeRobotCheck(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Adds a finished test to the session's report. */
export function addRobotCheckResult(result: RobotCheckResult): void {
  last = withResult(last, result);
  for (const f of listeners) f();
}

/** Clears the session's report (the card's Clear results). */
export function clearRobotCheckReport(): void {
  last = null;
  for (const f of listeners) f();
}

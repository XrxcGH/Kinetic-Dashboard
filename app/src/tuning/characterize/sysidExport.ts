// "Export for SysId" (MECHANISM-TOOLS-SPEC §4.4.5; plan item 10 S25): one WPILOG file per Measure automatically run,
// written with lib/wpilog.ts, for WPILib's SysId app.  Pure module (no React, no store, no DOM), tested in node.
//
//   What goes in: every sample of the run's recordings (the quasistatic ramp each way and the dynamic steps, with the
//     coasts between them), no decimation, in recording order.  Each sample writes four records at its own time: the
//     test state (a string), the applied volts, the position, and the velocity (doubles).  A value that is not a number
//     (a missing encoder reading) skips that one record and is counted; a sample without a time is skipped and counted.
//   Test state: quasistatic-forward, quasistatic-reverse, dynamic-forward, and dynamic-reverse for the four tests, and
//     none for the coasts and anything outside a test.  A recording that ends inside a test gets one closing none record
//     1 µs after its last sample, so SysId sees each test end.
//   Units: SI.  Volts as is; position in meters (a lift in inches, or in ticks with a spool diameter and the encoder's
//     ticks per turn) or radians (an arm, turret, flywheel, or roller, from degrees, revolutions, or ticks with the
//     ticks per turn); velocity in meters or radians per second.  An arm's position is its angle from horizontal (the
//     Horizontal mark, scaled by fromAngleRad so an arm in ticks is right too), the angle SysId's arm model takes the
//     cosine of; without the mark, the zeroed position.
//     Velocity is the position difference over Kinetic's 50 ms window (the sample's windowVelocity), else the hub's.
//   Time: microseconds.  The first recording keeps its own times; each later one starts GAP_S after the one before it
//     ends, so the three runs never overlap in one file.
//   Name sets: 'advantagekit' (ships): the string entry /RealOutputs/SysIdTestState (AdvantageKit's verified
//     SysIdTestState key, under the RealOutputs table as AdvantageKit logs outputs) and the doubles
//     /RealOutputs/<mechanism>/Voltage, /Position, and /Velocity.  'wpilib' (UNVERIFIED, MECHANISM-TOOLS-SPEC Run D): the
//     string sysid-test-state-<mechanism> and the doubles voltage-<motor>-<mechanism>, position-<motor>-<mechanism>, and
//     velocity-<motor>-<mechanism>.  The WPILib set stays behind the developer flag SYSID_WPILIB_NAMES_FLAG (off, never
//     shown in the app) until a person loads both files in the real SysId app (plan item 10 S61 H2).
//   Metadata: each entry's is a JSON object {"source":"kinetic", "units"?} ("V", "m", "rad", "m/s", or "rad/s").
import { WpilogWriter } from '../../lib/wpilog.ts';
import type { MechanismType, MechanismUnits } from '../../mechanisms/types';
import { unitsPerRadian, type CharPart, type PreparedRecording } from './preprocess.ts';

/** The test-state strings SysId reads (§4.4.5). */
export const SYSID_STATES = ['quasistatic-forward', 'quasistatic-reverse', 'dynamic-forward', 'dynamic-reverse', 'none'] as const;
export type SysIdState = (typeof SYSID_STATES)[number];

/** The two entry-name sets: AdvantageKit's ships; WPILib's is UNVERIFIED and stays behind the developer flag. */
export type SysIdNameSet = 'advantagekit' | 'wpilib';

/** localStorage key of the developer flag: '1' adds a second file with the WPILib names (UNVERIFIED) to each export. */
export const SYSID_WPILIB_NAMES_FLAG = 'kinetic.dev.sysidWpilibNames';

/** Seconds between the end of one recording and the start of the next in the file. */
export const GAP_S = 1;

/** Meters per inch (exact). */
const M_PER_IN = 0.0254;

/** True when the developer flag is set to '1' in `storage` (false without storage, or when reading it throws). */
export function sysidWpilibNamesOn(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  try {
    return storage?.getItem(SYSID_WPILIB_NAMES_FLAG) === '1';
  } catch {
    return false;
  }
}

/** The name sets an export writes: AdvantageKit's, plus WPILib's when the developer flag is on. */
export function sysidNameSets(wpilibFlag: boolean): SysIdNameSet[] {
  return wpilibFlag ? ['advantagekit', 'wpilib'] : ['advantagekit'];
}

/** The SysId test state of a sample's part: the four tests by name, and none for a coast or no part. */
export function sysidState(part: CharPart | null): SysIdState {
  return part && (SYSID_STATES as readonly string[]).includes(part) ? (part as SysIdState) : 'none';
}

// ------------------------------------------------------------------------------------------------ units

/** How mechanism units become SI. */
export interface SysIdScale {
  quantity: 'linear' | 'angular';
  /** Meters or radians per mechanism unit. */
  siPerUnit: number;
  positionUnits: 'm' | 'rad';
  velocityUnits: 'm/s' | 'rad/s';
  /**
   * Radians (SI) per radian of a recording's angleRad.  preprocess computes angleRad as if ticks were degrees
   * (unitsPerRadian has no ticks case), so an arm in ticks needs this factor; degrees and revolutions give 1.
   */
  fromAngleRad: number;
}

export interface SysIdUnitsInput {
  type: MechanismType;
  units: MechanismUnits;
  /** Encoder ticks per mechanism unit (1 for ticks). */
  ticksPerUnit: number | null;
  /** Encoder ticks per turn of the mechanism (the motor's counts per turn times the gearing), when known. */
  ticksPerTurn?: number | null;
  /** A lift's spool diameter in inches, when known. */
  spoolDiameterIn?: number | null;
}

export type SysIdScaleResult = { ok: true; scale: SysIdScale } | { ok: false; reason: string };

const pos = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;

const linear = (siPerUnit: number): SysIdScaleResult => ({
  ok: true,
  scale: { quantity: 'linear', siPerUnit, positionUnits: 'm', velocityUnits: 'm/s', fromAngleRad: NaN },
});
const angular = (siPerUnit: number, units: MechanismUnits): SysIdScaleResult => ({
  ok: true,
  scale: { quantity: 'angular', siPerUnit, positionUnits: 'rad', velocityUnits: 'rad/s', fromAngleRad: unitsPerRadian(units) * siPerUnit },
});

/**
 * Meters or radians per mechanism unit.  A lift moves in meters (from inches; from ticks with the spool diameter and
 * the ticks per turn), or in radians of its drum when its units are degrees or revolutions; everything else turns, in
 * radians (from degrees or revolutions; from ticks with the ticks per turn).  Refused, with the reason in plain words,
 * when the units cannot become SI.
 */
export function sysidScale(input: SysIdUnitsInput): SysIdScaleResult {
  const { type, units } = input;
  if (units === 'deg') return angular(Math.PI / 180, units);
  if (units === 'rev') return angular(2 * Math.PI, units);
  if (units === 'in') {
    if (type === 'lift') return linear(M_PER_IN);
    return { ok: false, reason: 'Export for SysId needs this mechanism in degrees, revolutions, or ticks, not inches.' };
  }
  const tpu = pos(input.ticksPerUnit) ? input.ticksPerUnit : 1;
  if (!pos(input.ticksPerTurn)) {
    return {
      ok: false,
      reason: 'Export for SysId needs the encoder ticks per turn: pick the motor and gearing in the Devices step, or set the units to degrees or revolutions.',
    };
  }
  if (type === 'lift') {
    if (!pos(input.spoolDiameterIn)) return { ok: false, reason: 'Export for SysId needs the spool diameter from the Devices step, or the units set to inches.' };
    return linear((tpu / input.ticksPerTurn) * Math.PI * input.spoolDiameterIn * M_PER_IN);
  }
  return angular((tpu / input.ticksPerTurn) * 2 * Math.PI, units);
}

// ------------------------------------------------------------------------------------------------ names

export interface SysIdNames {
  state: string;
  voltage: string;
  position: string;
  velocity: string;
}

/** The entry names of a name set for one mechanism and the motor whose encoder measures it. */
export function sysidEntryNames(set: SysIdNameSet, mechanism: string, motor: string): SysIdNames {
  if (set === 'wpilib') {
    return {
      state: `sysid-test-state-${mechanism}`,
      voltage: `voltage-${motor}-${mechanism}`,
      position: `position-${motor}-${mechanism}`,
      velocity: `velocity-${motor}-${mechanism}`,
    };
  }
  return {
    state: '/RealOutputs/SysIdTestState',
    voltage: `/RealOutputs/${mechanism}/Voltage`,
    position: `/RealOutputs/${mechanism}/Position`,
    velocity: `/RealOutputs/${mechanism}/Velocity`,
  };
}

/** The file name: kinetic-<mechanism>-sysid-<stamp>.wpilog (the WPILib set adds -wpilib before the stamp). */
export function sysidFileName(mechanism: string, set: SysIdNameSet, stamp: string): string {
  const safe = mechanism.replace(/[^\w-]+/g, '_');
  return `kinetic-${safe}-sysid${set === 'wpilib' ? '-wpilib' : ''}-${stamp}.wpilog`;
}

// ------------------------------------------------------------------------------------------------ export

export interface SysIdExportOptions {
  nameSet: SysIdNameSet;
  /** The mechanism's name (in the entry names). */
  mechanism: string;
  /** The motor whose encoder measures the mechanism (in the WPILib names). */
  motor: string;
  /** From sysidScale. */
  scale: SysIdScale;
  /** The mechanism type: an arm's position is its angle from horizontal when the recording has it. */
  type?: MechanismType;
  /** Seconds between recordings (default GAP_S). */
  gapS?: number;
}

export interface SysIdExportResult {
  bytes: Uint8Array;
  names: SysIdNames;
  /** Samples written (each with a state record). */
  samples: number;
  /** Samples skipped for a missing time. */
  skippedSamples: number;
  /** Double records skipped for a value that is not a number, per entry. */
  missing: { voltage: number; position: number; velocity: number };
  /** Samples per test state (the closing none records are not samples). */
  states: Record<SysIdState, number>;
  /** Closing none records written after a recording that ended inside a test. */
  closingNone: number;
  /** The first and last timestamps written, in microseconds. */
  firstUs: number;
  lastUs: number;
}

/**
 * The WPILOG bytes of one run for SysId: every sample of `prepared` (the panel's preprocessed recordings), in SI, with
 * microsecond timestamps and the test-state string entry.  See the header for the name sets and units.
 */
export function sysidWpilog(prepared: readonly PreparedRecording[], opts: SysIdExportOptions): SysIdExportResult {
  const names = sysidEntryNames(opts.nameSet, opts.mechanism, opts.motor);
  const { scale } = opts;
  const gapUs = Math.round((opts.gapS ?? GAP_S) * 1e6);
  const w = new WpilogWriter(`Kinetic SysId export (${opts.nameSet} names)`);
  const md = (units?: string) => (units ? { source: 'kinetic', units } : { source: 'kinetic' });
  const ids = {
    state: w.start(names.state, 'string', md()),
    voltage: w.start(names.voltage, 'double', md('V')),
    position: w.start(names.position, 'double', md(scale.positionUnits)),
    velocity: w.start(names.velocity, 'double', md(scale.velocityUnits)),
  };
  const states = Object.fromEntries(SYSID_STATES.map((s) => [s, 0])) as Record<SysIdState, number>;
  const missing = { voltage: 0, position: 0, velocity: 0 };
  let samples = 0;
  let skippedSamples = 0;
  let closingNone = 0;
  let firstUs = NaN;
  let lastUs = 0;
  let cursorUs = 0;
  const angleOk = opts.type === 'arm' && scale.quantity === 'angular';

  for (const rec of prepared) {
    const timed = rec.samples.filter((s) => Number.isFinite(s.t));
    skippedSamples += rec.samples.length - timed.length;
    if (!timed.length) continue;
    const t0Us = Math.round(timed[0].t * 1e6);
    const shiftUs = Math.max(0, cursorUs - t0Us);
    const useAngle = angleOk && timed.some((s) => Number.isFinite(s.angleRad));
    let last: SysIdState = 'none';
    for (const s of timed) {
      // never earlier than the record before it (a repeated or backward time keeps the file in order)
      const us = Math.max(Math.round(s.t * 1e6) + shiftUs, lastUs);
      const state = sysidState(s.part);
      w.append(ids.state, state, us);
      states[state]++;
      samples++;
      last = state;
      const volts = s.appliedVolts;
      if (Number.isFinite(volts)) w.append(ids.voltage, volts, us);
      else missing.voltage++;
      const p = useAngle ? s.angleRad * scale.fromAngleRad : s.position * scale.siPerUnit;
      if (Number.isFinite(p)) w.append(ids.position, p, us);
      else missing.position++;
      const v = Number.isFinite(s.windowVelocity) ? s.windowVelocity : s.hubVelocity;
      if (Number.isFinite(v)) w.append(ids.velocity, v * scale.siPerUnit, us);
      else missing.velocity++;
      if (Number.isNaN(firstUs)) firstUs = us;
      lastUs = us;
    }
    if (last !== 'none') {
      lastUs += 1;
      w.append(ids.state, 'none', lastUs);
      closingNone++;
    }
    cursorUs = lastUs + gapUs;
  }
  return {
    bytes: w.toBytes(),
    names,
    samples,
    skippedSamples,
    missing,
    states,
    closingNone,
    firstUs: Number.isNaN(firstUs) ? 0 : firstUs,
    lastUs,
  };
}

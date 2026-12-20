// FTC motor catalog loader (MECHANISM-TOOLS-SPEC §3.9 and D15, T26 app side; item 7 plan P10).
// The rows live in app/shared/motorCatalog.json: one JSON array, every row read from its vendor page (`source`) and
// tagged with its provenance (`datasheet` or `estimate`).  Torque is stored in N·m; the app shows kg·cm and in·lb as
// the vendors do.  Encoder counts are per revolution of the OUTPUT shaft.
// Readers: the Mechanisms wizard's Devices step, the Auto Builder (timing), the simulator's plants (through
// --motor-catalog, Java side), and Drive Tuning (the PUSH_FORWARD ticks-per-inch cross-check and the VMAX expected free
// speed, DRIVE-TUNING-SPEC §3.5).
// Pure module: no JSON import here.  The renderer imports the JSON through Vite and passes it to parseMotorCatalog;
// node tests read it with fs.  Erasable TypeScript only (node runs it by type stripping).

export type MotorProvenance = 'datasheet' | 'estimate';

/** One catalog motor (a motor plus its gearbox, as the vendor sells it). */
export interface CatalogMotor {
  /** Stable id, e.g. "gobilda-5203-312". */
  id: string;
  vendor: string;
  model: string;
  /** Motor turns per output turn as the vendor states it (1 for a bare motor).  Optional in the file. */
  gearRatio?: number;
  /** Free (no-load) speed of the output shaft, RPM at nominalVolts. */
  freeRpm: number;
  /** Stall torque at the output shaft, N·m at nominalVolts. */
  stallTorqueNm: number;
  stallCurrentA: number;
  freeCurrentA: number;
  /** 12 for every FTC motor. */
  nominalVolts: number;
  /** Encoder counts per revolution of the output shaft (ticks per output turn). */
  encoderCountsPerRev: number;
  /** The vendor page the numbers were read from. */
  source: string;
  provenance: MotorProvenance;
  /** Free text: the vendor's own figures and units, and how a derived number was computed. */
  notes?: string;
}

export interface MotorCatalog {
  motors: CatalogMotor[];
  /** Rows that were skipped, one sentence each ("Row 3 (gobilda-x): freeRpm must be a positive number."). */
  errors: string[];
}

const NUMBER_FIELDS = ['freeRpm', 'stallTorqueNm', 'stallCurrentA', 'freeCurrentA', 'nominalVolts', 'encoderCountsPerRev'] as const;
const STRING_FIELDS = ['id', 'vendor', 'model', 'source'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function positive(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/**
 * Validates the catalog JSON.  Bad rows are skipped with a message (the rest still load); a duplicate id keeps the
 * first row.  Never throws.
 */
export function parseMotorCatalog(raw: unknown): MotorCatalog {
  const motors: CatalogMotor[] = [];
  const errors: string[] = [];
  if (!Array.isArray(raw)) return { motors, errors: ['The motor catalog must be a JSON array of motors.'] };
  const seen = new Set<string>();
  raw.forEach((row, i) => {
    const where = `Row ${i + 1}`;
    if (!isRecord(row)) {
      errors.push(`${where}: not an object.`);
      return;
    }
    const label = typeof row.id === 'string' && row.id ? `${where} (${row.id})` : where;
    for (const k of STRING_FIELDS) {
      if (typeof row[k] !== 'string' || !(row[k] as string).trim()) {
        errors.push(`${label}: ${k} must be a nonempty string.`);
        return;
      }
    }
    for (const k of NUMBER_FIELDS) {
      if (!positive(row[k])) {
        errors.push(`${label}: ${k} must be a positive number.`);
        return;
      }
    }
    if (row.gearRatio !== undefined && !positive(row.gearRatio)) {
      errors.push(`${label}: gearRatio must be a positive number when present.`);
      return;
    }
    if (row.provenance !== 'datasheet' && row.provenance !== 'estimate') {
      errors.push(`${label}: provenance must be "datasheet" or "estimate".`);
      return;
    }
    if (!/^https:\/\/\S+$/.test(row.source as string)) {
      errors.push(`${label}: source must be the vendor page's https URL.`);
      return;
    }
    if (row.notes !== undefined && typeof row.notes !== 'string') {
      errors.push(`${label}: notes must be text when present.`);
      return;
    }
    const id = row.id as string;
    if (seen.has(id)) {
      errors.push(`${label}: duplicate id; the first row with this id is used.`);
      return;
    }
    seen.add(id);
    const m: CatalogMotor = {
      id,
      vendor: row.vendor as string,
      model: row.model as string,
      freeRpm: row.freeRpm as number,
      stallTorqueNm: row.stallTorqueNm as number,
      stallCurrentA: row.stallCurrentA as number,
      freeCurrentA: row.freeCurrentA as number,
      nominalVolts: row.nominalVolts as number,
      encoderCountsPerRev: row.encoderCountsPerRev as number,
      source: row.source as string,
      provenance: row.provenance as MotorProvenance,
    };
    if (row.gearRatio !== undefined) m.gearRatio = row.gearRatio as number;
    if (row.notes !== undefined) m.notes = row.notes as string;
    motors.push(m);
  });
  return { motors, errors };
}

/** The motor with this id, or null. */
export function motorById(catalog: MotorCatalog | CatalogMotor[], id: string): CatalogMotor | null {
  const list = Array.isArray(catalog) ? catalog : catalog.motors;
  return list.find((m) => m.id === id) ?? null;
}

// ------------------------------------------------------------------------------------------------ units

/** 1 kg·cm in N·m (standard gravity). */
export const NM_PER_KG_CM = 0.0980665;
/** 1 in·lb in N·m. */
export const NM_PER_IN_LB = 0.1129848290276167;
/** 1 oz·in in N·m. */
export const NM_PER_OZ_IN = NM_PER_IN_LB / 16;
/** 1 kg·m² in lb·in² (MECHANISM-TOOLS-SPEC §3.9 inertia helper). */
export const LB_IN2_PER_KG_M2 = 3417.17;

export const nmToKgCm = (nm: number): number => nm / NM_PER_KG_CM;
export const kgCmToNm = (kgCm: number): number => kgCm * NM_PER_KG_CM;
export const nmToInLb = (nm: number): number => nm / NM_PER_IN_LB;
export const inLbToNm = (inLb: number): number => inLb * NM_PER_IN_LB;
export const ozInToNm = (ozIn: number): number => ozIn * NM_PER_OZ_IN;
export const rpmToRadPerS = (rpm: number): number => (rpm * 2 * Math.PI) / 60;

// ------------------------------------------------------------------------------------------------ motor model

// The simulator's DC motor model at the output shaft (robot/sim MotorModel.java, MECHANISM-TOOLS-SPEC §5.1), one motor:
// I = (V - w / kV) / R and T = kT * I - kT * Ifree * sign(w), with R = Vnominal / Istall, kT = Tstall / Istall, and
// kV = wfree / (Vnominal - Ifree * R).  At nominal volts the motor stalls at exactly the stall torque and current and
// spins freely at exactly the free speed and current; the free-current term is the gearbox's friction.
// app/tests/plantGolden.test.mjs checks these against the Java model (app/tests/fixtures/plants/motor-golden.json).

/** Winding resistance (ohm), torque per amp (N·m/A), and speed per volt (rad/s per V); NaN when free >= stall current. */
export function motorConstants(motor: CatalogMotor): { resistanceOhm: number; ktNmPerAmp: number; kvRadPerSPerVolt: number } {
  const resistanceOhm = motor.nominalVolts / motor.stallCurrentA;
  const headroom = motor.nominalVolts - motor.freeCurrentA * resistanceOhm;
  return {
    resistanceOhm,
    ktNmPerAmp: motor.stallTorqueNm / motor.stallCurrentA,
    kvRadPerSPerVolt: headroom > 0 ? rpmToRadPerS(motor.freeRpm) / headroom : NaN,
  };
}

/**
 * Output-shaft free speed in rad/s.  With volts: kV · (|V| − Ifree·R), never negative (the free current takes the first
 * volts, so a motor below Ifree·R does not turn).  Without: the catalog's free speed at nominalVolts.
 */
export function freeSpeedRadPerS(motor: CatalogMotor, volts?: number): number {
  if (volts === undefined) return rpmToRadPerS(motor.freeRpm);
  const { resistanceOhm, kvRadPerSPerVolt } = motorConstants(motor);
  return kvRadPerSPerVolt * Math.max(0, Math.abs(volts) - motor.freeCurrentA * resistanceOhm);
}

/** Current of one motor (A, signed) at volts with the output shaft turning at shaftRadPerS. */
export function motorCurrentA(motor: CatalogMotor, volts: number, shaftRadPerS: number): number {
  const { resistanceOhm, kvRadPerSPerVolt } = motorConstants(motor);
  return (volts - shaftRadPerS / kvRadPerSPerVolt) / resistanceOhm;
}

/** Output-shaft torque of one motor (N·m, signed), less the gearbox friction the free current implies. */
export function motorTorqueNm(motor: CatalogMotor, volts: number, shaftRadPerS: number): number {
  const { ktNmPerAmp } = motorConstants(motor);
  return ktNmPerAmp * motorCurrentA(motor, volts, shaftRadPerS) - ktNmPerAmp * motor.freeCurrentA * Math.sign(shaftRadPerS);
}

/**
 * Wheel-surface free speed in in/s: the motor's output free speed through an external reduction (motor output turns
 * per wheel turn, 1 = direct drive) on a wheel of this diameter.  The VMAX card shows it beside the measured value.
 * Optional volts gives the free speed at that voltage as the simulator's motor model does, kV · (|V| − Ifree·R)
 * (freeSpeedRadPerS), so it is not quite proportional to the voltage; without volts it is the catalog's free speed.
 */
export function freeSpeedInPerS(motor: CatalogMotor, wheelDiameterIn: number, externalRatio = 1, volts?: number): number {
  if (!positive(wheelDiameterIn) || !positive(externalRatio)) return NaN;
  if (volts === undefined) return (motor.freeRpm / 60 / externalRatio) * Math.PI * wheelDiameterIn;
  return ((freeSpeedRadPerS(motor, volts) / externalRatio) * wheelDiameterIn) / 2;
}

/**
 * Encoder ticks per inch of wheel travel for a drive-encoder robot: output-shaft counts per revolution times the
 * external reduction, over the wheel circumference.  The PUSH_FORWARD card compares it with the measured value (warns
 * over 5%).  inPerTick is its inverse.
 */
export function ticksPerInch(motor: CatalogMotor, wheelDiameterIn: number, externalRatio = 1): number {
  if (!positive(wheelDiameterIn) || !positive(externalRatio)) return NaN;
  return (motor.encoderCountsPerRev * externalRatio) / (Math.PI * wheelDiameterIn);
}

/** Percent difference of measured from expected (signed), or NaN when expected is not a positive number. */
export function percentOff(measured: number, expected: number): number {
  if (!positive(expected) || !Number.isFinite(measured)) return NaN;
  return ((measured - expected) / expected) * 100;
}

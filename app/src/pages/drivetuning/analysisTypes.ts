// The types of the Drive Tuning result analysis (analyze.ts): one run, what the analysis needs beside it, and its result.
import type { DriveLocalizerKind, DriveTestKind, HubFacing } from '@shared/protocol';
import type { DriveKind, ProfileId } from '../../tuning/drive/targetMap.ts';
import type { ResultKey } from '../../tuning/drive/order.ts';
import type { TunerIdentity } from '../../tuning/drive/estimators.ts';
import type { DriveCatalogRef } from '../../lib/templateSetup.ts';

/** One value a test measured, in the units its target expects. */
export interface MeasuredValue {
  /** The target map's result name (DriveTarget.result, else its member): "kV", "xPodOffset", "headingFeedback.kP". */
  key: string;
  label: string;
  value: number | string | boolean;
  /** Units as written (the target's own units). */
  units: string;
  /** The value in inches (or in/s, V per in/s), when that reads differently from `value`. */
  inches?: string;
  /** Which estimator produced the written value. */
  estimator: string;
  /** R² of the fit behind it, when there is one. */
  r2?: number;
  /** Spread over trials, as a fraction ((max − min) / mean), when there were several. */
  spread?: number;
  /** Trials or points behind it. */
  n?: number;
  /** A suggestion (RR maxWheelVel, Kinetic maxWheelSpeedIn), not a measured constant. */
  suggestion?: boolean;
}

/** The scatter behind a fit (shown with ScatterFit: box select, E and I, residuals). */
export interface ScatterSpec {
  x: number[];
  y: number[];
  xLabel: string;
  yLabel: string;
  model: 'line' | 'origin';
  slopeLabel?: string;
  interceptLabel?: string;
}

export interface TestAnalysis {
  test: DriveTestKind;
  ok: boolean;
  /** Why nothing can be accepted from this run (one or two sentences); null when ok. */
  reason: string | null;
  values: MeasuredValue[];
  /** The order.ts results this run gives once accepted. */
  produces: ResultKey[];
  /** Kinetic checks and verdicts, one sentence each. */
  notes: string[];
  /** Warnings the student should read before accepting. */
  warnings: string[];
  scatter?: ScatterSpec;
  /** The catalog cross-check (PUSH_FORWARD and VMAX on a starter template with a catalog motor or pod). */
  checks?: CatalogCheck[];
  /** Inch and volt values later tests reuse ("inPerTick", "kS.V", "kV.Vin", "kA.Vin2", "trackWidthIn", ...). */
  canon: Record<string, number>;
}

/**
 * A measured value beside the value Kinetic's motor catalog (or the SDK's pod data) gives for the selected hardware.
 */
export interface CatalogCheck {
  label: string;
  measured: number;
  catalog: number;
  units: string;
  /** The catalog motor or pod id the value came from. */
  basis: string;
  /** Signed fraction, (measured − catalog) / catalog. */
  diff: number;
  /** Over the 5% ticks threshold (THEORY_TOLERANCE): a wrong catalog id, wheel, or pulley.  Speeds are never flagged. */
  flag: boolean;
}

/** What the analysis needs besides the run itself. */
export interface AnalyzeContext {
  profile: ProfileId;
  drive: DriveKind;
  localizer: DriveLocalizerKind | null;
  /** Canonical values accepted earlier or read from the team's code (see TestAnalysis.canon). */
  known?: Record<string, number>;
  /** kinetic.project.json controller.feedforward.units ("power" by default). */
  ffUnits?: 'power' | 'volts';
  /** The IMU orientation the Setup step sends (IMU test). */
  imu?: { logo: HubFacing; usb: HubFacing };
  /** The motor directions the Setup step sends, by corner (DIRECTIONS test). */
  motorDirections?: Partial<Record<'fl' | 'fr' | 'bl' | 'br', 'FORWARD' | 'REVERSE'>>;
  /** The tape-measure distance of a push or an OTOS linear run, in inches (default: the localizer's distance). */
  typedDistanceIn?: number;
  /** The params sent with the test (direction, mode, turns, ...). */
  params?: Record<string, unknown>;
  /** Gains the student typed for FEEDBACK (result key → value). */
  typedGains?: Record<string, number>;
  /** The starter template's catalog values for the PUSH_FORWARD and VMAX cross-check (driveData templateCatalogRef). */
  catalog?: DriveCatalogRef | null;
  /** Variants of this test already accepted this session ("left"), so a result does not ask for one again. */
  doneVariants?: readonly string[];
  /**
   * The team's Pedro Quickstart tuner copy (its ALPHA and fingerprint; pedroAutoTune.ts teamTunerIdentity), which picks
   * the Foresight α values (estimators.ts resolveFollowerConstants).  Absent or null: not identified.
   */
  tuner?: TunerIdentity | null;
}

/** The run: the robot's testResult values and the sample rows. */
export interface TestRun {
  test: DriveTestKind;
  /** testResult.ok */
  ok: boolean;
  /** testResult.message (a stop or fault reason). */
  message?: string | null;
  values: Record<string, unknown>;
  columns: string[] | null;
  rows: number[][];
}

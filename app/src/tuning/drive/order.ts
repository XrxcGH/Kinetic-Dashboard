// Drive Tuning test order and gating.  The wizard blocks a step until its inputs exist
// and says which result is missing and which test gives it.  Road Runner 1.0's FEEDBACK is a Kinetic run through the
// team's own drive (Phase 2, item 10 S46: follower "rr1", 64 in out and back, the gains applied live as RR's
// ManualFeedbackTuner does), refused while the localizer's wheel positions are all still at Road Runner's defaults.
// Pedro Pathing 2.x has two sub-modes: PIDF (the translational, heading, and drive loops) or Predictive Braking, which
// replaces those loop steps.
// Pure module (node tests import it): `import type` only from @shared.
import type { DriveLocalizerKind, DriveTestKind } from '@shared/protocol';
import { listWords, type DriveKind, type ProfileId } from './targetMap.ts';
import { RR_WHEEL_POSITION_DEFAULTS } from './profiles/rr1.ts';

/** What a test produces and later tests need.  One key can be produced by several tests (the first one listed wins). */
export type ResultKey =
  | 'imu'
  | 'directions'
  | 'otos'
  | 'inPerTick'
  | 'lateralInPerTick'
  | 'podOffsets'
  | 'kS'
  | 'kV'
  | 'kA'
  | 'trackWidth'
  | 'wheelPositions'
  | 'vmax'
  | 'decel'
  | 'headingBrake'
  | 'headingId'
  | 'brake'
  | 'translationalId'
  | 'feedback'
  | 'pidf'
  | 'predictiveBraking'
  | 'centripetal'
  | 'odometryCheck'
  | 'localization'
  | 'validation'
  | 'moi';

/** Words for a result in a "Needs ..." message. */
export const RESULT_LABELS: Record<ResultKey, string> = {
  imu: 'the IMU orientation',
  directions: 'motor and encoder directions',
  otos: 'the OTOS scalars and offsets',
  inPerTick: 'inches per tick',
  lateralInPerTick: 'lateral inches per tick',
  podOffsets: 'the pod offsets',
  kS: 'kS',
  kV: 'kV',
  kA: 'kA',
  trackWidth: 'the track width',
  wheelPositions: 'the wheel positions',
  vmax: 'the top speeds',
  decel: 'the coast decelerations',
  headingBrake: 'the heading braking curve',
  headingId: 'the heading gain',
  brake: 'the braking curves',
  translationalId: 'the translational gains',
  feedback: 'the feedback gains',
  pidf: 'the PIDF gains',
  predictiveBraking: 'the predictive braking curve',
  centripetal: 'the centripetal scaling',
  odometryCheck: 'the odometry check',
  localization: 'the localization check',
  validation: 'a validation run',
  moi: 'the moment of inertia',
};

/** Test names as the page shows them. */
export const TEST_LABELS: Record<DriveTestKind, string> = {
  IMU: 'IMU orientation',
  DIRECTIONS: 'Directions',
  PUSH_FORWARD: 'Forward push',
  PUSH_LATERAL: 'Lateral push',
  SPIN_OFFSETS: 'Spin for offsets',
  OTOS: 'OTOS calibration',
  RAMP_FORWARD: 'Forward ramp',
  RAMP_LATERAL: 'Lateral ramp',
  RAMP_ANGULAR: 'Angular ramp',
  VMAX: 'Top speed',
  DECEL: 'Coast deceleration',
  HEADING_BRAKE: 'Heading braking',
  HEADING_ID: 'Heading response',
  BRAKE: 'Braking distance',
  TRANSLATIONAL_ID: 'Translational response',
  FF_CHECK: 'Feedforward check',
  FEEDBACK: 'Feedback tuning',
  ODOMETRY_CHECK: 'Odometry check',
  LOCALIZATION: 'Localization test',
  VALIDATE: 'Confirm and try it',
  PREDICTIVE_BRAKE: 'Predictive braking',
  PIDF_LOOP: 'PIDF loops',
  CENTRIPETAL: 'Centripetal scaling',
  OCTOQUAD: 'OctoQuad calibration',
};

export interface OrderStep {
  test: DriveTestKind;
  /** Results that must exist before the step can start. */
  needs: ResultKey[];
  /** Results the step gives. */
  produces: ResultKey[];
  /** Optional steps never block later ones. */
  optional?: boolean;
  /** Manual step: the student runs the library's own tuner and types the values (no profile has one today). */
  manual?: string;
  /**
   * The step runs through the team's own follower or drive (testStart params.follower; DriveFollowTests.ByFollower):
   * Road Runner 1.0's FEEDBACK is "rr1".  Absent: Kinetic's own procedure.
   */
  follower?: 'rr1';
  /** A later phase: listed with this sentence, not offered yet. */
  later?: string;
  /**
   * Optional variants run on the same card (testPlan.ts TestVariant with the same id), each with what it needs and
   * gives: the Kinetic follower's FF_CHECK turn.  A variant never blocks the step or later ones, and the
   * step's list entry, selection, and done state stay keyed by the test kind (DriveTestKind is contract).
   */
  variants?: OrderVariant[];
}

/** One optional variant of an order step (OrderStep.variants). */
export interface OrderVariant {
  id: string;
  needs: ResultKey[];
  produces: ResultKey[];
}

/**
 * FF_CHECK's turn variant (Phase 3, D15; DRIVE-TUNING-SPEC §3.4 "(Phase 3) FF_CHECK turn (angular kA, MOI)"): after the
 * linear check, for the Kinetic follower only (Road Runner, Pedro, and Measure only have no MOI target).  It needs the
 * linear kA and gives robot.moiLbIn2 (the robot's mass comes from the project).
 */
export const FF_TURN_VARIANT: OrderVariant = { id: 'turn', needs: ['kS', 'kV', 'kA'], produces: ['moi'] };

export interface OrderContext {
  profile: ProfileId;
  drive: DriveKind;
  localizer: DriveLocalizerKind | null;
  /**
   * The team's localizer uses the hub IMU (detect.ts DetectResult.usesImu).  Adds the IMU step for the Kinetic follower
   * and for Pedro 3's three-wheel IMU config; Road Runner always has it, and Pedro 3's two-wheel config always needs it.
   */
  usesImu?: boolean;
  /** Pedro Pathing 2.x sub-mode (detect.ts DetectResult.pedro2Mode); null or absent: PIDF. */
  pedro2Mode?: 'pidf' | 'predictiveBraking' | null;
}

const s = (test: DriveTestKind, needs: ResultKey[], produces: ResultKey[], extra: Partial<OrderStep> = {}): OrderStep => ({ test, needs, produces, ...extra });

/** The checks every profile offers after the localizer is set (optional). */
function checks(after: ResultKey[]): OrderStep[] {
  return [
    s('ODOMETRY_CHECK', after, ['odometryCheck'], { optional: true }),
    s('LOCALIZATION', after, ['localization'], { optional: true }),
  ];
}

function rr1Order(ctx: OrderContext): OrderStep[] {
  const tank = ctx.drive === 'tank';
  const loc = ctx.localizer ?? 'driveEncoders';
  // A Kinetic run through the team's Road Runner drive (DriveTeamFollowTests.TeamFeedback): the six gains (four for tank)
  // are applied live while it runs, and the ones in effect at the end are the result.
  const feedback = s('FEEDBACK', ['kS', 'kV', 'kA', 'trackWidth'], ['feedback'], { follower: 'rr1' });
  const validate = s('VALIDATE', ['feedback'], ['validation']);
  if (loc === 'driveEncoders') {
    return [
      s('IMU', [], ['imu']),
      s('DIRECTIONS', ['imu'], ['directions']),
      s('PUSH_FORWARD', ['directions'], ['inPerTick']),
      ...(tank ? [] : [s('PUSH_LATERAL', ['inPerTick'], ['lateralInPerTick'])]),
      s('RAMP_ANGULAR', tank ? ['inPerTick'] : ['inPerTick', 'lateralInPerTick'], ['kS', 'kV', 'trackWidth']),
      s('FF_CHECK', ['kS', 'kV'], ['kA']),
      ...checks(['inPerTick']),
      feedback,
      validate,
    ];
  }
  const otos = loc === 'otos';
  const wheelPositions = !otos;
  return [
    ...(otos ? [s('OTOS', [], ['otos', 'inPerTick'])] : []),
    s('IMU', otos ? ['otos'] : [], ['imu']),
    s('DIRECTIONS', ['imu'], ['directions']),
    ...(otos ? [] : [s('PUSH_FORWARD', ['directions'], ['inPerTick'])]),
    s('RAMP_FORWARD', ['directions', 'inPerTick'], ['kS', 'kV']),
    ...(tank ? [] : [s('RAMP_LATERAL', ['kS', 'kV'], ['lateralInPerTick'])]),
    s('RAMP_ANGULAR', ['kS', 'kV'], wheelPositions ? ['trackWidth', 'wheelPositions'] : ['trackWidth']),
    s('FF_CHECK', ['kS', 'kV'], ['kA']),
    ...checks(['inPerTick']),
    { ...feedback, needs: wheelPositions ? [...feedback.needs, 'wheelPositions'] : feedback.needs },
    validate,
  ];
}

/** Pedro 3 localizer steps (Pinpoint, OTOS, two- or three-wheel, OctoQuad). */
function pedro3Localizer(loc: DriveLocalizerKind | null, usesImu: boolean): OrderStep[] {
  switch (loc) {
    case 'pinpoint':
      return [
        s('PUSH_FORWARD', ['directions'], ['inPerTick'], { optional: true }),
        s('SPIN_OFFSETS', ['directions'], ['podOffsets']),
      ];
    case 'otos':
      return [s('OTOS', ['directions'], ['otos', 'podOffsets'])];
    case 'deadWheels2':
      return [
        s('IMU', ['directions'], ['imu']),
        s('PUSH_FORWARD', ['directions'], ['inPerTick']),
        s('PUSH_LATERAL', ['directions'], ['lateralInPerTick']),
        s('SPIN_OFFSETS', ['inPerTick', 'lateralInPerTick'], ['podOffsets']),
      ];
    case 'deadWheels3':
      return [
        ...(usesImu ? [s('IMU', ['directions'], ['imu'])] : []),
        s('PUSH_FORWARD', ['directions'], ['inPerTick']),
        s('PUSH_LATERAL', ['directions'], ['lateralInPerTick']),
        s('SPIN_OFFSETS', ['inPerTick', 'lateralInPerTick'], ['podOffsets']),
      ];
    case 'octoquad':
      // OCTOQUAD: each pod's direction and ticks per inch from a push forward and a push to the left.  It
      // reports them without a writable value (Pedro's OctoQuadConfig targets stay at phase 3 until a robot run checks
      // them), so it gives no result a later step needs and never blocks one.  Not yet hub-tested with an OctoQuad.
      return [s('OCTOQUAD', ['directions'], [], { optional: true }), s('SPIN_OFFSETS', ['directions'], ['podOffsets'])];
    default:
      return [s('PUSH_FORWARD', ['directions'], ['inPerTick']), s('PUSH_LATERAL', ['directions'], ['lateralInPerTick']), s('SPIN_OFFSETS', ['directions'], ['podOffsets'])];
  }
}

function pedro3Order(ctx: OrderContext): OrderStep[] {
  const localizer = pedro3Localizer(ctx.localizer, Boolean(ctx.usesImu));
  const done: ResultKey[] = ['directions', 'podOffsets'];
  return [
    s('DIRECTIONS', [], ['directions']),
    ...localizer,
    ...checks(done),
    s('VMAX', done, ['vmax']),
    s('DECEL', ['vmax'], ['decel']),
    s('HEADING_BRAKE', ['decel'], ['headingBrake']),
    s('HEADING_ID', ['headingBrake'], ['headingId']),
    s('BRAKE', ['headingBrake', 'headingId'], ['brake']),
    s('TRANSLATIONAL_ID', ['brake'], ['translationalId']),
    s('VALIDATE', ['translationalId'], ['validation']),
  ];
}

/**
 * Pedro 2.x localizer steps: as Pedro 3's (two- or three-wheel, OTOS, drive encoders), except that a Pinpoint takes its
 * pod type or resolution as set (no push) and there is no OctoQuad localizer.
 */
function pedro2Localizer(loc: DriveLocalizerKind | null, usesImu: boolean): OrderStep[] {
  if (loc === 'pinpoint') return [s('SPIN_OFFSETS', ['directions'], ['podOffsets'])];
  return pedro3Localizer(loc === 'octoquad' ? null : loc, usesImu);
}

/**
 * Pedro 2.x: Setup (mass in kg and the motors: DIRECTIONS) → localizer → VMAX (xVelocity, yVelocity) → ZPA
 * (DECEL, the zero-power accelerations) → the PIDF loops (translational, heading, and drive, in one PIDF_LOOP step) or
 * Predictive Braking → centripetal → validation.  The robot mass is typed on the Setup step, not measured.
 */
function pedro2Order(ctx: OrderContext): OrderStep[] {
  const localizer = pedro2Localizer(ctx.localizer, Boolean(ctx.usesImu));
  const done: ResultKey[] = ['directions', 'podOffsets'];
  const braking = ctx.pedro2Mode === 'predictiveBraking';
  return [
    s('DIRECTIONS', [], ['directions']),
    ...localizer,
    ...checks(done),
    s('VMAX', done, ['vmax']),
    s('DECEL', ['vmax'], ['decel']),
    braking ? s('PREDICTIVE_BRAKE', ['decel'], ['predictiveBraking']) : s('PIDF_LOOP', ['decel'], ['pidf']),
    s('CENTRIPETAL', [braking ? 'predictiveBraking' : 'pidf'], ['centripetal']),
    s('VALIDATE', ['centripetal'], ['validation']),
  ];
}

function kineticOrder(ctx: OrderContext): OrderStep[] {
  const imu = ctx.usesImu ? [s('IMU', [], ['imu'])] : [];
  const loc = ctx.localizer;
  const pushes: OrderStep[] =
    loc === 'otos'
      ? [s('OTOS', ['directions'], ['otos', 'podOffsets'])]
      : [
          s('PUSH_FORWARD', ['directions'], ['inPerTick']),
          ...(ctx.drive === 'tank' ? [] : [s('PUSH_LATERAL', ['directions'], ['lateralInPerTick'])]),
          // Drive encoders have no pods, so there are no offsets to find.
          ...(loc === 'driveEncoders' ? [] : [s('SPIN_OFFSETS', ['directions'], ['podOffsets'])]),
        ];
  const located: ResultKey[] = loc === 'otos' ? ['otos'] : loc === 'driveEncoders' ? ['inPerTick'] : ['inPerTick', 'podOffsets'];
  return [
    ...imu,
    s('DIRECTIONS', ctx.usesImu ? ['imu'] : [], ['directions']),
    ...pushes,
    ...checks(located),
    s('RAMP_FORWARD', located, ['kS', 'kV']),
    s('RAMP_ANGULAR', ['kS', 'kV'], ['trackWidth'], { optional: true }),
    s('FF_CHECK', ['kS', 'kV'], ['kA'], { variants: [FF_TURN_VARIANT] }),
    s('VMAX', ['kA'], ['vmax']),
    s('FEEDBACK', ['kS', 'kV', 'kA', 'vmax'], ['feedback']),
    s('VALIDATE', ['feedback'], ['validation']),
  ];
}

/** Measure only: every Phase 1 test, in any order. */
function measureOrder(ctx: OrderContext): OrderStep[] {
  const holo = ctx.drive !== 'tank';
  const kinds: DriveTestKind[] = [
    'IMU',
    'DIRECTIONS',
    'PUSH_FORWARD',
    ...(holo ? (['PUSH_LATERAL'] as DriveTestKind[]) : []),
    'SPIN_OFFSETS',
    'OTOS',
    'RAMP_FORWARD',
    ...(holo ? (['RAMP_LATERAL'] as DriveTestKind[]) : []),
    'RAMP_ANGULAR',
    'VMAX',
    'DECEL',
    'HEADING_BRAKE',
    'HEADING_ID',
    'BRAKE',
    'TRANSLATIONAL_ID',
    'ODOMETRY_CHECK',
    'LOCALIZATION',
  ];
  return kinds.map((k) => s(k, [], [], { optional: true }));
}

/**
 * Road Runner 0.5.x: the Measure-only list plus the feedforward check, which is the only test that fits its kA
 * (DriveConstants.kA, measuredBy FF_CHECK), right after the ramps, as the Kinetic follower and Road Runner 1.0 run it.
 * The forward ramp names kS and kV so a blocked check says where they come from.
 */
function rr05Order(ctx: OrderContext): OrderStep[] {
  const steps = measureOrder(ctx).map((st) => (st.test === 'RAMP_FORWARD' ? { ...st, produces: ['kS', 'kV'] as ResultKey[] } : st));
  const at = steps.findIndex((st) => st.test === 'RAMP_ANGULAR') + 1;
  steps.splice(at, 0, s('FF_CHECK', ['kS', 'kV'], ['kA'], { optional: true }));
  return steps;
}

/** The ordered steps for a profile, drive, and localizer.  Later-phase profiles get the Measure-only list. */
export function testOrder(ctx: OrderContext): OrderStep[] {
  switch (ctx.profile) {
    case 'rr1':
      return rr1Order(ctx);
    case 'pedro3':
      return pedro3Order(ctx);
    case 'pedro2':
      return pedro2Order(ctx);
    case 'kinetic':
    case 'template': // the starter template drives with the Kinetic follower
      return kineticOrder(ctx);
    case 'rr05':
      return rr05Order(ctx);
    default:
      return measureOrder(ctx);
  }
}

/** The optional variants a profile's order offers on a test's card (none for most tests and profiles). */
export function stepVariants(ctx: OrderContext, test: DriveTestKind): OrderVariant[] {
  return testOrder(ctx).find((st) => st.test === test)?.variants ?? [];
}

export type StepState = 'done' | 'ready' | 'blocked' | 'manual' | 'later';

export interface GatedStep extends OrderStep {
  state: StepState;
  /** Results still missing (blocked steps). */
  missing: ResultKey[];
  /** One or two sentences: why it is blocked, the manual instructions, or the later-phase note. */
  message?: string;
}

export interface GateInput extends OrderContext {
  /** Results accepted so far (from tests, typed values, or values already in the team's code). */
  results: Iterable<ResultKey>;
  /** Tests that finished (for steps that produce nothing, such as checks and validation). */
  done?: Iterable<DriveTestKind>;
  /** Current values by target id (read from source or the robot), for the RR wheel-position default check. */
  values?: Record<string, unknown>;
}

/** "Needs kS and kV from Forward ramp, kA from Feedforward check, and the top speeds from Top speed." */
export function missingMessage(missing: readonly ResultKey[], steps: readonly OrderStep[]): string {
  const bySource = new Map<string, ResultKey[]>();
  for (const k of missing) {
    const from = steps.find((st) => st.produces.includes(k) && !st.later);
    const label = from ? TEST_LABELS[from.test] : '';
    bySource.set(label, [...(bySource.get(label) ?? []), k]);
  }
  const parts = [...bySource].map(([label, keys]) => {
    const what = listWords(keys.map((k) => RESULT_LABELS[k]), 'and');
    return label ? `${what} from ${label}` : what;
  });
  return `Needs ${listWords(parts, 'and')}.`;
}

/** True when every wheel-position value Kinetic knows for this localizer still equals Road Runner's default. */
export function rrWheelPositionsAtDefaults(localizer: DriveLocalizerKind | null, values: Record<string, unknown> | undefined): boolean {
  if (localizer !== 'deadWheels2' && localizer !== 'deadWheels3' && localizer !== 'pinpoint') return false;
  const defaults = RR_WHEEL_POSITION_DEFAULTS[localizer];
  if (!defaults || !values) return false;
  const ids = Object.keys(defaults);
  if (!ids.every((id) => typeof values[id] === 'number')) return false;
  return ids.every((id) => values[id] === defaults[id]);
}

/** Every step with its state and, when blocked, the missing results in words. */
export function gateSteps(input: GateInput): GatedStep[] {
  const steps = testOrder(input);
  const have = new Set<ResultKey>(input.results);
  const done = new Set<DriveTestKind>(input.done ?? []);
  return steps.map((st) => {
    if (st.later) return { ...st, state: 'later', missing: [], message: st.later };
    const finished = done.has(st.test) || (st.produces.length > 0 && st.produces.every((k) => have.has(k)));
    if (finished) return { ...st, state: 'done', missing: [] };
    const missing = st.needs.filter((k) => !have.has(k));
    // RR refuses FEEDBACK while the wheel positions are still its defaults, even when a value was accepted earlier.
    if (input.profile === 'rr1' && st.test === 'FEEDBACK' && rrWheelPositionsAtDefaults(input.localizer, input.values) && !missing.includes('wheelPositions')) {
      missing.push('wheelPositions');
    }
    if (missing.length) {
      let message = missingMessage(missing, steps);
      if (missing.includes('wheelPositions') && input.profile === 'rr1') {
        message += ' Road Runner refuses feedback tuning while the wheel positions are still its defaults.';
      }
      return { ...st, state: 'blocked', missing, message };
    }
    if (st.manual) return { ...st, state: 'manual', missing: [], message: st.manual };
    return { ...st, state: 'ready', missing: [] };
  });
}

/**
 * Validation paths.  The Kinetic follower drives Line, Strafe, Square, and Turn; the team's own followers take
 * the shapes DriveTeamFollowTests.TeamValidate reads (FollowerBridge.runsFor): Pedro Pathing 3 Line, Curve, Interpolation,
 * and Hold; Pedro Pathing 2.x Line, Hold, Circle, and Triangle; Road Runner 1.0 Line and RR spline.
 */
export type ValidationRun = 'Line' | 'Strafe' | 'Square' | 'Turn' | 'Curve' | 'Interpolation' | 'Hold' | 'Circle' | 'Triangle' | 'RR spline';

/** Phase 1 validation runs, through the Kinetic follower over the team's localizer.  Strafe and Square need a holonomic drive. */
export function validationRuns(drive: DriveKind): ValidationRun[] {
  return drive === 'tank' ? ['Line', 'Turn'] : ['Line', 'Strafe', 'Square', 'Turn'];
}

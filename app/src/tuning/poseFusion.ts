// Fusion replay math: a TypeScript port of
// robot/src/com/kinetic/KineticPoseEstimator.java, step for step, so the Replay what-if (pages/logs/FusionReplay.tsx)
// can rerun a recording with changed std devs and gates.  It adds what the Java estimator does not publish:
// each frame's innovation (the vision pose minus the fused pose at capture time),
// its d² under the estimator's own diagonal model, and a what-if chi-square gate on d² that the library does not have.
// Pure: no imports, so node tests load this file.
//
// Parity: app/tests/vision/poseFusion.test.mjs replays robot/test/fixtures/vision/*.json and must match
// parity-expected.json in that folder, which robot/test/com/kinetic/KineticPoseEstimatorParityTest.java writes from the
// Java estimator (exact reason codes, poses, innovation, and d² within 1e-6, the same distance factor at 60 in).  Change
// the Java math, then regenerate that file, then change this port.
//
// d²: per axis (x, y, heading) the estimator uses q = odometryStd² × (1 + seconds since the last accepted capture) and
// r = visionStd².  With the innovation e, d² = Σ e² / (q + r), the squared Mahalanobis distance for a diagonal
// covariance.  Under that model d² follows a chi-square distribution with 3 degrees of freedom, so the what-if gate
// takes a chi-square quantile (CHI_SQUARE_3DOF).  q is the estimator's steady-state guess, not a filtered covariance, so
// d² is a guide to how surprising a frame is, not an exact probability.
//
// Units: inches and radians, heading counterclockwise and wrapped to -π..π.  Times are nanoseconds on one clock (the
// robot's System.nanoTime()), as plain numbers: exact up to 2^53 ns, about 104 days of uptime.

/** Decisions, the same codes as KineticPoseEstimator's constants. */
export const ACCEPTED = 0;
export const NO_TAGS = 1;
export const STALE = 2;
export const TOO_OLD_FOR_BUFFER = 3;
export const OUT_OF_ORDER = 4;
export const JUMP = 5;
export const SPINNING = 6;
export const MOVING = 7;
export const LOW_AREA = 8;
export const TAG_NOT_ALLOWED = 9;
export const HIGH_STDDEV = 10;
export const OUT_OF_FIELD = 11;
export const RATE_LIMIT = 12;
export const DISABLED = 13;
/** The what-if chi-square gate (app only): d² over FusionConfig.chiSquareGate.  The library has no code 14 yet. */
export const CHI_SQUARE = 14;

/** The library's 14 decisions (ACCEPTED to DISABLED). */
export const LIBRARY_REASON_COUNT = 14;
/** Every decision this port can return, the what-if gate included. */
export const REASON_COUNT = 15;
/** Each decision's name: KineticPoseEstimator.reasonName for 0 to 13, then the what-if gate. */
export const REASON_NAMES = [
  'accepted',
  'noTags',
  'stale',
  'tooOldForBuffer',
  'outOfOrder',
  'jump',
  'spinning',
  'moving',
  'lowArea',
  'tagNotAllowed',
  'highStdDev',
  'outOfField',
  'rateLimit',
  'disabled',
  'chiSquare',
] as const;

/** The name of a decision, or null for anything else (KineticPoseEstimator.reasonName, plus 14). */
export function reasonName(reason: number): string | null {
  return Number.isInteger(reason) && reason >= 0 && reason < REASON_COUNT ? REASON_NAMES[reason] : null;
}

/** Modes: SHADOW computes the fused pose with corrections that read 0; APPLY returns the real corrections. */
export const SHADOW = 0;
export const APPLY = 1;

/**
 * Chi-square quantiles for 3 degrees of freedom: a frame from a model that is right has d² under the value this share
 * of the time.  0.99 (11.345) is a reasonable first gate.
 */
export const CHI_SQUARE_3DOF: Readonly<Record<'p90' | 'p95' | 'p99' | 'p999', number>> = {
  p90: 6.251,
  p95: 7.815,
  p99: 11.345,
  p999: 16.266,
};

export type FieldFrame = 'pedro' | 'ftc';
export type Vec3 = [number, number, number];

/** Every setting of the estimator, named after its configuration methods.  Build one with fusionConfig(...). */
export interface FusionConfig {
  /** SHADOW (default) or APPLY. */
  mode: number;
  /** Odometry poses and the output ("pedro" by default, as when Kinetic.setFieldFrame was never called). */
  frame: FieldFrame;
  /** The vision poses (default "ftc", what the Limelight and AprilTag adapters publish). */
  visionFrame: FieldFrame;
  bufferSeconds: number;
  odometryStdDevs: Vec3;
  visionStdDevs: Vec3;
  multiTagScale: number;
  distanceScaleIn2: number;
  maxRangeIn: number;
  maxAgeMs: number;
  maxJumpIn: number;
  recoverFrames: number;
  /** Degrees; 0 = off. Robot libraries before 1.9.26 have no heading gate. */
  maxHeadingJumpDeg: number;
  maxSpinDegPerSec: number;
  maxSpeedInPerSec: number;
  minArea: number;
  allowedTags: number[] | null;
  /** [halfWidthIn, halfLengthIn, marginIn] in the FTC frame, or null (off). */
  fieldBounds: Vec3 | null;
  /** The field size (inches, one side) for frame conversion; null = 2 × halfWidthIn of fieldBounds, else 144. */
  fieldSizeIn: number | null;
  minIntervalMs: number;
  /** What-if: a frame with d² over this is CHI_SQUARE (0 = off, the default; app only). */
  chiSquareGate: number;
}

/** A config as it comes from a file or a form: any subset, values checked by fusionConfig. */
export type FusionConfigInput = {
  [K in keyof FusionConfig]?: K extends 'frame' | 'visionFrame'
    ? string | null
    : K extends 'odometryStdDevs' | 'visionStdDevs' | 'fieldBounds' | 'allowedTags'
      ? readonly number[] | null
      : K extends 'fieldSizeIn'
        ? number | null
        : number;
};

/** KineticPoseEstimator's defaults. */
export const DEFAULT_FUSION_CONFIG: Readonly<FusionConfig> = Object.freeze({
  mode: SHADOW,
  frame: 'pedro',
  visionFrame: 'ftc',
  bufferSeconds: 1.5,
  odometryStdDevs: [1, 1, 0.05] as Vec3,
  visionStdDevs: [8, 8, 0.5] as Vec3,
  multiTagScale: 0.25,
  distanceScaleIn2: 46500,
  maxRangeIn: 120,
  maxAgeMs: 250,
  maxJumpIn: 12,
  recoverFrames: 3,
  maxHeadingJumpDeg: 30,
  maxSpinDegPerSec: 180,
  maxSpeedInPerSec: 0,
  minArea: 0,
  allowedTags: null,
  fieldBounds: null,
  fieldSizeIn: null,
  minIntervalMs: 0,
  chiSquareGate: 0,
});

const DEFAULT_S = 144;
const TWO_PI = 2 * Math.PI;
const RAD_TO_DEG = 180 / Math.PI;
/** Odometry rates (SPINNING, MOVING) use the poses this far either side of the capture. */
const RATE_WINDOW_NS = 50_000_000;
/** Ring buffer entries per second of bufferSeconds. */
const BUFFER_HZ = 100;
/** APPLY: inches that one radian of heading counts as when the estimator looks for an applied correction. */
const HEADING_IN_PER_RAD = 10;
/** APPLY: a correction smaller than this (inches, heading counted as above) is never looked for. */
const APPLIED_MIN_IN = 0.002;
/** APPLY: how closely the odometry's jump must match the correction, as a share of the correction's size. */
const APPLIED_TOLERANCE = 0.2;
/** JUMP recovery on a robot that moved, away from a pose that vision had confirmed: this many times the frames. */
const MOVING_RECOVERY = 3;
/** JUMP recovery: a robot that went or turned less than this during the run of frames stood still. */
const STILL_IN = 1;
const STILL_RAD = 3 / RAD_TO_DEG;

const nonNegative = (v: unknown): v is number => typeof v === 'number' && v >= 0;
const finite = (v: number) => Number.isFinite(v);
const normalizeFrame = (f: string): FieldFrame => (f.toLowerCase() === 'ftc' ? 'ftc' : 'pedro');

/** Heading wrapped to -π..π, the same arithmetic as KineticPoseEstimator.wrap. */
export function wrap(r: number): number {
  if (r >= -Math.PI && r <= Math.PI) return r;
  r = r % TWO_PI;
  if (r > Math.PI) r -= TWO_PI;
  if (r < -Math.PI) r += TWO_PI;
  return r;
}

/** The vision std dev factor for an average tag range: 1 + d² / kd (KineticPoseEstimator.distanceFactor). */
export function distanceFactor(rangeIn: number, kd: number = DEFAULT_FUSION_CONFIG.distanceScaleIn2): number {
  return 1 + (rangeIn * rangeIn) / kd;
}

/** The per-axis gain q / (q + sqrt(q r)): 1 when r is 0 (vision is exact), 0 when q is 0 (odometry is exact). */
export function gain(q: number, r: number): number {
  if (!(r > 0)) return 1;
  if (!(q > 0)) return 0;
  return q / (q + Math.sqrt(q * r));
}

/**
 * d² = Σ e² / (q + r) over the three axes.  An axis with q + r = 0 adds 0 when its innovation is 0 and Infinity
 * otherwise (a frame that disagrees with two exact sources).
 */
export function mahalanobis2(innovation: readonly number[], q: readonly number[], r: readonly number[]): number {
  let d2 = 0;
  for (let i = 0; i < 3; i++) {
    const s = q[i] + r[i];
    const e = innovation[i];
    d2 += s > 0 ? (e * e) / s : e === 0 ? 0 : Infinity;
  }
  return d2;
}

/**
 * The config with every value of `input` that KineticPoseEstimator's setters would take; the rest keep the defaults.
 * Like the setters, a value that is not allowed is ignored, not clamped.
 */
export function fusionConfig(input: FusionConfigInput = {}): FusionConfig {
  const c: FusionConfig = {
    ...DEFAULT_FUSION_CONFIG,
    odometryStdDevs: [...DEFAULT_FUSION_CONFIG.odometryStdDevs] as Vec3,
    visionStdDevs: [...DEFAULT_FUSION_CONFIG.visionStdDevs] as Vec3,
  };
  if (input.mode === SHADOW || input.mode === APPLY) c.mode = input.mode;
  if (typeof input.frame === 'string') c.frame = normalizeFrame(input.frame);
  if (typeof input.visionFrame === 'string') c.visionFrame = normalizeFrame(input.visionFrame);
  const b = input.bufferSeconds;
  if (typeof b === 'number' && b > 0 && b !== Infinity) c.bufferSeconds = b;
  const triple = (v: readonly number[] | null | undefined): Vec3 | null =>
    v && v.length >= 3 && nonNegative(v[0]) && nonNegative(v[1]) && nonNegative(v[2]) ? [v[0], v[1], v[2]] : null;
  c.odometryStdDevs = triple(input.odometryStdDevs) ?? c.odometryStdDevs;
  c.visionStdDevs = triple(input.visionStdDevs) ?? c.visionStdDevs;
  if (nonNegative(input.multiTagScale)) c.multiTagScale = input.multiTagScale;
  const kd = input.distanceScaleIn2;
  if (typeof kd === 'number' && kd > 0 && kd !== Infinity) c.distanceScaleIn2 = kd;
  if (nonNegative(input.maxRangeIn)) c.maxRangeIn = input.maxRangeIn;
  if (nonNegative(input.maxAgeMs)) c.maxAgeMs = input.maxAgeMs;
  if (nonNegative(input.maxJumpIn)) c.maxJumpIn = input.maxJumpIn;
  const rf = input.recoverFrames;
  if (typeof rf === 'number' && rf >= 0 && rf <= 2147483647) c.recoverFrames = Math.trunc(rf);
  if (nonNegative(input.maxHeadingJumpDeg)) c.maxHeadingJumpDeg = input.maxHeadingJumpDeg;
  if (nonNegative(input.maxSpinDegPerSec)) c.maxSpinDegPerSec = input.maxSpinDegPerSec;
  if (nonNegative(input.maxSpeedInPerSec)) c.maxSpeedInPerSec = input.maxSpeedInPerSec;
  if (nonNegative(input.minArea)) c.minArea = input.minArea;
  const at = input.allowedTags;
  if (at === null || Array.isArray(at)) c.allowedTags = at === null ? null : [...at];
  const fs = input.fieldSizeIn;
  if (typeof fs === 'number' && fs > 0 && finite(fs)) c.fieldSizeIn = fs;
  const fb = input.fieldBounds;
  if (fb && fb.length >= 3) {
    const [hw, hl, m] = fb;
    if (finite(hw) && finite(hl) && nonNegative(m)) c.fieldBounds = hw > 0 && hl > 0 ? [hw, hl, m] : null;
  }
  if (nonNegative(input.minIntervalMs)) c.minIntervalMs = input.minIntervalMs;
  if (nonNegative(input.chiSquareGate)) c.chiSquareGate = input.chiSquareGate;
  return c;
}

/** What happened to one vision frame. */
export interface FrameResult {
  decision: number;
  /**
   * Vision minus the fused pose at capture time (in, in, rad; heading wrapped), in the estimator's frame.  Set for every
   * frame that reached the jump check (ACCEPTED, JUMP, and CHI_SQUARE); null for frames refused before it.
   */
  innovation: Vec3 | null;
  /** Σ e² / (q + r), set with innovation. */
  d2: number | null;
  /** The vision std devs the frame got (caller's, or scaled by range and tag count), set with innovation. */
  stdDevs: Vec3 | null;
  /** The odometry variance q per axis at the capture, set with innovation. */
  q: Vec3 | null;
  /** How far the frame moved the fused pose (g × e per axis); null unless ACCEPTED. */
  correction: Vec3 | null;
  /** True when the frame was accepted by JUMP recovery (the what-if gate never refuses such a frame). */
  recovered: boolean;
}

const pending = (): FrameResult => ({
  decision: -1,
  innovation: null,
  d2: null,
  stdDevs: null,
  q: null,
  correction: null,
  recovered: false,
});

/**
 * KineticPoseEstimator in TypeScript (math only: no publishing and no tunables).  Feed it as robot code would:
 * reset(start), then every loop addOdometry(...), and for each vision frame visionTags(...) (optional) and
 * addVision(...).  Every method mirrors the Java method of the same name.
 */
export class PoseFusion {
  readonly config: FusionConfig;
  private readonly rt: Float64Array;
  private readonly rx: Float64Array;
  private readonly ry: Float64Array;
  private readonly rh: Float64Array;
  private head = -1;
  private size = 0;

  /** fused = the odometry pose turned by oh (about the origin), then moved by ox and oy. */
  private ox = 0;
  private oy = 0;
  private oh = 0;
  private cosOh = 1;
  private sinOh = 0;
  private resetPending = false;
  private resetX = 0;
  private resetY = 0;
  private resetH = 0;
  private corrBase = 0;
  private hasAccepted = false;
  private lastAccepted = 0;
  private jumpRun = 0;
  private jumpX = 0;
  private jumpY = 0;
  private jumpH = 0;
  /** The fused pose at that frame's capture. */
  private jumpFx = 0;
  private jumpFy = 0;
  private jumpFh = 0;
  /** The fused pose at the capture of the run's first JUMP frame, and whether the robot moved since. */
  private runFx = 0;
  private runFy = 0;
  private runFh = 0;
  private runMoved = false;
  /** The run left out its one frame that did not agree. */
  private runStray = false;
  /** Clear matches minus clear misses of applied corrections, from -3 to 3. */
  private applied = 0;
  /** Frames accepted since the last recovery or reset, up to recoverFrames. */
  private confirmed = 0;
  private tagIds: readonly number[] | null = null;
  private tagCount = 0;
  private tagsSet = false;
  private cx = 0;
  private cy = 0;
  private ch = 0;
  private corrected = false;
  private decision = -1;
  private on = true;
  private readonly counts: number[] = new Array<number>(REASON_COUNT).fill(0);
  private last: FrameResult = pending();
  private readonly pt: [number, number] = [0, 0];
  private readonly a: Vec3 = [0, 0, 0];
  private readonly b: Vec3 = [0, 0, 0];

  constructor(config: FusionConfigInput = {}) {
    this.config = fusionConfig(config);
    const cap = Math.max(2, Math.min(100000, Math.ceil(BUFFER_HZ * this.config.bufferSeconds - 1e-9)));
    this.rt = new Float64Array(cap);
    this.rx = new Float64Array(cap);
    this.ry = new Float64Array(cap);
    this.rh = new Float64Array(cap);
  }

  /** False refuses every frame with DISABLED until enabled again (KineticPoseEstimator.enabled). */
  enabled(on: boolean): this {
    this.on = on;
    return this;
  }

  /** The localizer's own pose and when it was read.  A non-finite pose, or a time before the newest pose, is ignored. */
  addOdometry(xIn: number, yIn: number, headingRad: number, nanoTime: number): void {
    if (!finite(xIn) || !finite(yIn) || !finite(headingRad) || !finite(nanoTime)) return;
    const h = wrap(headingRad);
    if (this.size > 0 && nanoTime <= this.rt[this.head]) {
      if (nanoTime === this.rt[this.head]) {
        this.rx[this.head] = xIn;
        this.ry[this.head] = yIn;
        this.rh[this.head] = h;
      }
      return;
    }
    if (this.resetPending) {
      this.offsetTo(wrap(this.resetH - h), xIn, yIn, this.resetX, this.resetY);
      this.resetPending = false;
      this.corrBase = nanoTime;
    } else if (this.size === 0) {
      this.corrBase = nanoTime;
    } else if (this.corrected && this.config.mode === APPLY) {
      this.absorbApplied(xIn, yIn, h, nanoTime);
    }
    this.cx = 0;
    this.cy = 0;
    this.ch = 0;
    this.corrected = false;
    this.push(nanoTime, xIn, yIn, h);
  }

  /** The tag ids in view for the next addVision (the first `count`).  Optional: TAG_NOT_ALLOWED needs it. */
  visionTags(ids: readonly number[] | null, count: number): void {
    this.tagIds = ids;
    this.tagCount = ids === null ? 0 : Math.max(0, Math.min(Math.trunc(count), ids.length));
    this.tagsSet = true;
  }

  /**
   * A vision pose (in config.visionFrame) captured at `captureNanoTime`.  Pass `std` [xIn, yIn, headingRad] for the
   * Java ten-argument form (used as is); leave it out for the seven-argument form.  Returns ACCEPTED or a reason.
   */
  addVision(
    xIn: number,
    yIn: number,
    headingRad: number,
    captureNanoTime: number,
    tagCount: number,
    avgRangeIn: number,
    area: number,
    std?: readonly number[] | null,
  ): number {
    const r = pending();
    const d = this.decide(
      xIn,
      yIn,
      headingRad,
      captureNanoTime,
      tagCount,
      avgRangeIn,
      area,
      std ? std[0] : 0,
      std ? std[1] : 0,
      std ? std[2] : 0,
      !!std,
      r,
    );
    this.tagsSet = false;
    this.decision = d;
    this.counts[d]++;
    r.decision = d;
    this.last = r;
    return d;
  }

  /** Sets the fused pose and clears the buffer, the JUMP run, and the newest accepted frame; the counts are kept. */
  reset(xIn: number, yIn: number, headingRad: number): void {
    if (!finite(xIn) || !finite(yIn) || !finite(headingRad)) return;
    this.resetX = xIn;
    this.resetY = yIn;
    this.resetH = wrap(headingRad);
    this.resetPending = true;
    this.size = 0;
    this.head = -1;
    this.offsetTo(0, 0, 0, 0, 0);
    this.hasAccepted = false;
    this.jumpRun = 0;
    this.confirmed = 0;
    this.tagsSet = false;
    this.cx = 0;
    this.cy = 0;
    this.ch = 0;
    this.corrected = false;
    this.decision = -1;
    this.last = pending();
  }

  x(): number {
    if (this.resetPending || this.size === 0) return this.resetPending ? this.resetX : 0;
    return this.fusedX(this.rx[this.head], this.ry[this.head]);
  }

  y(): number {
    if (this.resetPending || this.size === 0) return this.resetPending ? this.resetY : 0;
    return this.fusedY(this.rx[this.head], this.ry[this.head]);
  }

  heading(): number {
    if (this.resetPending || this.size === 0) return this.resetPending ? this.resetH : 0;
    return wrap(this.rh[this.head] + this.oh);
  }

  /** This loop's correction [dx, dy, dHeading] in APPLY; zeros in SHADOW. */
  correction(): Vec3 {
    return this.config.mode === APPLY ? [this.cx, this.cy, this.ch] : [0, 0, 0];
  }

  /** True in APPLY when a frame was accepted since the last addOdometry. */
  correctedThisLoop(): boolean {
    return this.config.mode === APPLY && this.corrected;
  }

  /** The latest frame's decision, or -1 before the first frame. */
  lastDecision(): number {
    return this.decision;
  }

  /** The latest frame's detail (decision, innovation, d², std devs, q, and correction). */
  lastFrame(): FrameResult {
    return this.last;
  }

  /** Frames per decision so far (0 for an unknown one). */
  count(reason: number): number {
    return Number.isInteger(reason) && reason >= 0 && reason < REASON_COUNT ? this.counts[reason] : 0;
  }

  /** A copy of the counts, indexed by decision (REASON_COUNT entries). */
  allCounts(): number[] {
    return [...this.counts];
  }

  // ------------------------------------------------------------------------------------------------ math

  private decide(
    vx0: number,
    vy0: number,
    vh0: number,
    capture: number,
    tags: number,
    range: number,
    area: number,
    sx: number,
    sy: number,
    sh: number,
    callerStd: boolean,
    out: FrameResult,
  ): number {
    const c = this.config;
    // 1. DISABLED, NO_TAGS
    if (!this.on) return DISABLED;
    if (!(tags > 0)) return NO_TAGS;

    // 2. the vision pose in the estimator's frame (before every other gate)
    const est = c.frame;
    const s = this.fieldSize();
    let vx = vx0;
    let vy = vy0;
    let vh = vh0;
    if (c.visionFrame !== est) {
      const p = this.pt;
      toPedroInto(c.visionFrame, s, vx0, vy0, p);
      fromPedroInto(est, s, p[0], p[1], p);
      vx = p[0];
      vy = p[1];
      const hp = c.visionFrame === 'ftc' ? vh0 - Math.PI / 2 : vh0;
      vh = est === 'ftc' ? hp + Math.PI / 2 : hp;
    }
    if (!finite(vx) || !finite(vy) || !finite(vh)) return OUT_OF_FIELD;
    vh = wrap(vh);

    // 3. STALE, TOO_OLD_FOR_BUFFER, OUT_OF_ORDER
    if (this.size === 0) return TOO_OLD_FOR_BUFFER;
    const newest = this.rt[this.head];
    const ageMs = (newest - capture) / 1e6;
    if (c.maxAgeMs > 0 && ageMs > c.maxAgeMs) return STALE;
    if (!(capture >= this.rt[this.oldest()]) || Math.abs(ageMs) > c.bufferSeconds * 1000) return TOO_OLD_FOR_BUFFER;
    if (this.hasAccepted && capture <= this.lastAccepted) return OUT_OF_ORDER;

    // 4. SPINNING, MOVING: odometry rates over RATE_WINDOW_NS either side of the capture
    if (c.maxSpinDegPerSec > 0 || c.maxSpeedInPerSec > 0) {
      const t0 = Math.max(capture - RATE_WINDOW_NS, this.rt[this.oldest()]);
      const t1 = Math.min(capture + RATE_WINDOW_NS, newest);
      if (t1 > t0) {
        const a = this.a;
        const b = this.b;
        this.interpolate(t0, a);
        this.interpolate(t1, b);
        const dt = (t1 - t0) / 1e9;
        const spin = (Math.abs(wrap(b[2] - a[2])) * RAD_TO_DEG) / dt;
        const speed = Math.hypot(b[0] - a[0], b[1] - a[1]) / dt;
        if (c.maxSpinDegPerSec > 0 && spin > c.maxSpinDegPerSec) return SPINNING;
        if (c.maxSpeedInPerSec > 0 && speed > c.maxSpeedInPerSec) return MOVING;
      }
    }

    // 5. LOW_AREA, TAG_NOT_ALLOWED
    if (c.minArea > 0 && !(area >= c.minArea)) return LOW_AREA;
    if (this.tagsSet && c.allowedTags !== null && this.strayTag(c.allowedTags)) return TAG_NOT_ALLOWED;

    // 6. HIGH_STDDEV: a far single tag, or std devs that cannot be used
    if (!finite(range)) return HIGH_STDDEV;
    if (c.maxRangeIn > 0 && tags === 1 && range > c.maxRangeIn) return HIGH_STDDEV;
    let stdX: number;
    let stdY: number;
    let stdH: number;
    if (callerStd) {
      if (!nonNegative(sx) || !nonNegative(sy) || !nonNegative(sh)) return HIGH_STDDEV;
      stdX = sx;
      stdY = sy;
      stdH = sh;
    } else {
      const f = distanceFactor(range, c.distanceScaleIn2) * (tags >= 2 ? c.multiTagScale : 1);
      stdX = c.visionStdDevs[0] * f;
      stdY = c.visionStdDevs[1] * f;
      stdH = c.visionStdDevs[2] * f;
      if (!finite(stdX) || !finite(stdY) || !finite(stdH)) return HIGH_STDDEV;
    }

    // 7. OUT_OF_FIELD (bounds in the FTC frame), RATE_LIMIT
    const fb = c.fieldBounds;
    if (fb) {
      let fx = vx;
      let fy = vy;
      if (est !== 'ftc') {
        fromPedroInto('ftc', s, vx, vy, this.pt);
        fx = this.pt[0];
        fy = this.pt[1];
      }
      if (Math.abs(fx) > fb[0] + fb[2] || Math.abs(fy) > fb[1] + fb[2]) return OUT_OF_FIELD;
    }
    if (c.minIntervalMs > 0 && this.hasAccepted && (capture - this.lastAccepted) / 1e6 < c.minIntervalMs) {
      return RATE_LIMIT;
    }

    // 8. the innovation and d², then JUMP against the fused pose at capture time, with recovery
    const a = this.a;
    this.interpolate(Math.min(capture, newest), a);
    const fx = this.fusedX(a[0], a[1]);
    const fy = this.fusedY(a[0], a[1]);
    const fh = wrap(a[2] + this.oh);
    const grow = 1 + Math.max(0, capture - this.corrBase) / 1e9;
    const o = c.odometryStdDevs;
    const q: Vec3 = [o[0] * o[0] * grow, o[1] * o[1] * grow, o[2] * o[2] * grow];
    const r: Vec3 = [stdX * stdX, stdY * stdY, stdH * stdH];
    const e: Vec3 = [vx - fx, vy - fy, wrap(vh - fh)];
    const d2 = mahalanobis2(e, q, r);
    out.innovation = e;
    out.q = q;
    out.stdDevs = [stdX, stdY, stdH];
    out.d2 = d2;

    let recovered = false;
    const maxTurn = stdH <= Math.PI && c.odometryStdDevs[2] > 0 ? c.maxHeadingJumpDeg / RAD_TO_DEG : 0;
    const jumps = (dx: number, dy: number, dh: number) =>
      (c.maxJumpIn > 0 && Math.hypot(dx, dy) > c.maxJumpIn) || (maxTurn > 0 && Math.abs(wrap(dh)) > maxTurn);
    if (jumps(vx - fx, vy - fy, vh - fh)) {
      let agrees = false;
      if (this.jumpRun > 0) {
        // the robot moved between the two captures: move the older frame's pose along with it
        const mx = fx - this.jumpFx;
        const my = fy - this.jumpFy;
        const turn = maxTurn > 0 ? this.jumpH - this.jumpFh : 0;
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        agrees = !jumps(
          vx - (this.jumpX + mx * cos - my * sin),
          vy - (this.jumpY + mx * sin + my * cos),
          vh - (this.jumpH + fh - this.jumpFh),
        );
      }
      const moved = () => Math.hypot(fx - this.runFx, fy - this.runFy) > STILL_IN || Math.abs(wrap(fh - this.runFh)) > STILL_RAD;
      // one wrong frame does not end the long run of a moving robot; a second one does, also right after it
      if (!agrees && this.jumpRun > 1 && !this.runStray && this.confirmed >= c.recoverFrames && (this.runMoved || moved())) {
        this.runStray = true;
        return JUMP;
      }
      if (!agrees) {
        this.runStray = false;
        this.runFx = fx;
        this.runFy = fy;
        this.runFh = fh;
        this.runMoved = false;
      }
      if (moved()) this.runMoved = true;
      const need = this.runMoved && this.confirmed >= c.recoverFrames ? MOVING_RECOVERY * c.recoverFrames : c.recoverFrames;
      if (!(agrees && c.recoverFrames > 0 && this.jumpRun >= need)) {
        this.jumpRun = agrees ? this.jumpRun + 1 : 1;
        this.jumpX = vx;
        this.jumpY = vy;
        this.jumpH = vh;
        this.jumpFx = fx;
        this.jumpFy = fy;
        this.jumpFh = fh;
        return JUMP;
      }
      recovered = true;
    }
    this.jumpRun = 0;
    out.recovered = recovered;

    // 8b. the what-if chi-square gate (app only; never on a JUMP recovery frame, so recoverFrames still works)
    if (c.chiSquareGate > 0 && !recovered && d2 > c.chiSquareGate) return CHI_SQUARE;

    this.confirmed = recovered ? 0 : Math.min(this.confirmed + 1, c.recoverFrames);

    // 9. ACCEPTED: per-axis gain, then the correction at capture time added to the current pose
    const gx = gain(q[0], r[0]);
    const gy = gain(q[1], r[1]);
    const gh = gain(q[2], r[2]);
    const dx = gx * e[0];
    const dy = gy * e[1];
    const dh = gh * e[2];
    const px = this.rx[this.head];
    const py = this.ry[this.head];
    this.offsetTo(wrap(this.oh + dh), px, py, this.fusedX(px, py) + dx, this.fusedY(px, py) + dy);
    this.cx += dx;
    this.cy += dy;
    this.ch += dh;
    this.corrected = true;
    this.hasAccepted = true;
    this.lastAccepted = capture;
    this.corrBase = capture;
    out.correction = [dx, dy, dh];
    return ACCEPTED;
  }

  private fusedX(x: number, y: number): number {
    return x * this.cosOh - y * this.sinOh + this.ox;
  }

  private fusedY(x: number, y: number): number {
    return x * this.sinOh + y * this.cosOh + this.oy;
  }

  /** Sets the offset: headings turn by `turn`, and the odometry position (x, y) becomes the fused (toX, toY). */
  private offsetTo(turn: number, x: number, y: number, toX: number, toY: number): void {
    this.oh = turn;
    this.cosOh = Math.cos(turn);
    this.sinOh = Math.sin(turn);
    this.ox = toX - (x * this.cosOh - y * this.sinOh);
    this.oy = toY - (x * this.sinOh + y * this.cosOh);
  }

  /**
   * APPLY: when the new odometry pose shows the team applied the last correction, turn and move the buffer and shrink
   * the offset.
   */
  private absorbApplied(x: number, y: number, h: number, t: number): void {
    const { rt, rx, ry, rh, a, b } = this;
    const cap = rt.length;
    const i2 = this.head;
    const i1 = (this.head - 1 + cap) % cap;
    const i0 = (this.head - 2 + cap) % cap;
    const u = (t - rt[i2]) / 1e9;
    a[0] = rx[i2];
    a[1] = ry[i2];
    a[2] = rh[i2];
    if (this.size >= 2) {
      const s1 = (rt[i1] - rt[i2]) / 1e9;
      a[0] += ((rx[i1] - rx[i2]) * u) / s1;
      a[1] += ((ry[i1] - ry[i2]) * u) / s1;
      a[2] = wrap(a[2] + (wrap(rh[i1] - rh[i2]) * u) / s1);
    }
    b[0] = a[0];
    b[1] = a[1];
    b[2] = a[2];
    if (this.size >= 3) {
      const s1 = (rt[i1] - rt[i2]) / 1e9;
      const s0 = (rt[i0] - rt[i2]) / 1e9;
      const l0 = (u * (u - s1)) / (s0 * (s0 - s1));
      const l1 = (u * (u - s0)) / (s1 * (s1 - s0));
      const l2 = ((u - s0) * (u - s1)) / (s0 * s1);
      b[0] = l0 * rx[i0] + l1 * rx[i1] + l2 * rx[i2];
      b[1] = l0 * ry[i0] + l1 * ry[i1] + l2 * ry[i2];
      b[2] = wrap(rh[i2] + l0 * wrap(rh[i0] - rh[i2]) + l1 * wrap(rh[i1] - rh[i2]));
    }
    const { oh, cx, cy, ch } = this;
    // the localizer after setPose drives where its new heading points: this loop's correction turns by ch about the
    // newest pose (px, py), then moves by (cx, cy)
    const px = rx[i2];
    const py = ry[i2];
    const fx = this.fusedX(px, py);
    const fy = this.fusedY(px, py);
    let c = Math.cos(ch);
    let sn = Math.sin(ch);
    let lx = px + cx - (px * c - py * sn);
    let ly = py + cy - (px * sn + py * c);
    const full = poseDistance(fx - px, fy - py, oh);
    const loop = poseDistance(cx, cy, ch);
    const eFull = Math.min(
      poseDistance(x - this.fusedX(a[0], a[1]), y - this.fusedY(a[0], a[1]), h - a[2] - oh),
      poseDistance(x - this.fusedX(b[0], b[1]), y - this.fusedY(b[0], b[1]), h - b[2] - oh),
    );
    const eLoop = Math.min(
      poseDistance(x - (a[0] * c - a[1] * sn + lx), y - (a[0] * sn + a[1] * c + ly), h - a[2] - ch),
      poseDistance(x - (b[0] * c - b[1] * sn + lx), y - (b[0] * sn + b[1] * c + ly), h - b[2] - ch),
    );
    let fullFits = full >= APPLIED_MIN_IN && eFull <= APPLIED_TOLERANCE * full;
    let loopFits = loop >= APPLIED_MIN_IN && eLoop <= APPLIED_TOLERANCE * loop;
    const none = Math.min(poseDistance(x - a[0], y - a[1], h - a[2]), poseDistance(x - b[0], y - b[1], h - b[2]));
    if (fullFits || loopFits) {
      if (this.applied < 3) this.applied++;
    } else if (loop >= APPLIED_MIN_IN && none <= APPLIED_TOLERANCE * loop) {
      if (this.applied > -3) this.applied--; // no jump: the team did not apply this correction
      return;
    } else if (this.applied >= 2) {
      // lost in noise or a sharp start: a team that applies its corrections did so again
      fullFits = eFull <= eLoop;
      loopFits = !fullFits;
    }
    let sh: number;
    if (fullFits && (!loopFits || eFull <= eLoop)) {
      c = this.cosOh;
      sn = this.sinOh;
      lx = this.ox;
      ly = this.oy;
      sh = oh;
    } else if (loopFits) {
      sh = ch;
    } else {
      return;
    }
    for (let k = 0; k < this.size; k++) {
      const i = (((this.head - k) % cap) + cap) % cap;
      const x0 = rx[i];
      const y0 = ry[i];
      rx[i] = x0 * c - y0 * sn + lx;
      ry[i] = x0 * sn + y0 * c + ly;
      rh[i] = wrap(rh[i] + sh);
    }
    this.offsetTo(wrap(oh - sh), rx[this.head], ry[this.head], fx, fy); // the fused pose stays where it was
  }

  /** The odometry pose at time t (clamped to the buffer), heading on the short way, into out. */
  private interpolate(t: number, out: Vec3): void {
    const { rt, rx, ry, rh } = this;
    const cap = rt.length;
    let i = this.head;
    if (t >= rt[i]) {
      out[0] = rx[i];
      out[1] = ry[i];
      out[2] = rh[i];
      return;
    }
    for (let k = 1; k < this.size; k++) {
      const j = (i - 1 + cap) % cap;
      if (rt[j] <= t) {
        const u = (t - rt[j]) / (rt[i] - rt[j]);
        out[0] = rx[j] + (rx[i] - rx[j]) * u;
        out[1] = ry[j] + (ry[i] - ry[j]) * u;
        out[2] = wrap(rh[j] + wrap(rh[i] - rh[j]) * u);
        return;
      }
      i = j;
    }
    out[0] = rx[i];
    out[1] = ry[i];
    out[2] = rh[i];
  }

  private strayTag(allowed: readonly number[]): boolean {
    const ids = this.tagIds;
    if (!ids) return false;
    for (let k = 0; k < this.tagCount; k++) {
      if (!allowed.includes(ids[k])) return true;
    }
    return false;
  }

  private fieldSize(): number {
    const fb = this.config.fieldBounds;
    return this.config.fieldSizeIn ?? (fb ? 2 * fb[0] : DEFAULT_S);
  }

  private oldest(): number {
    const cap = this.rt.length;
    return (((this.head - this.size + 1) % cap) + cap) % cap;
  }

  private push(t: number, x: number, y: number, h: number): void {
    this.head = (this.head + 1) % this.rt.length;
    this.rt[this.head] = t;
    this.rx[this.head] = x;
    this.ry[this.head] = y;
    this.rh[this.head] = h;
    if (this.size < this.rt.length) this.size++;
  }
}

function poseDistance(dx: number, dy: number, dh: number): number {
  return Math.hypot(dx, dy) + HEADING_IN_PER_RAD * Math.abs(wrap(dh));
}

/** KineticFrames.toPedroInto: a point in `frame` to the Pedro frame (field size s). */
function toPedroInto(frame: FieldFrame, s: number, x: number, y: number, out: [number, number]): void {
  if (frame === 'ftc') {
    out[0] = y + s / 2;
    out[1] = s / 2 - x;
  } else {
    out[0] = x;
    out[1] = y;
  }
}

/** KineticFrames.fromPedroInto: a Pedro point to `frame`. */
function fromPedroInto(frame: FieldFrame, s: number, x: number, y: number, out: [number, number]): void {
  if (frame === 'ftc') {
    out[0] = s / 2 - y;
    out[1] = x - s / 2;
  } else {
    out[0] = x;
    out[1] = y;
  }
}

// ------------------------------------------------------------------------------------------------ replay

/** One vision frame of a stream (the fields of a fixture frame in robot/test/fixtures/vision). */
export interface VisionFrameInput {
  /** Loop time when the frame reached the code: it is fed after the newest odometry row at or before this time. */
  t: number;
  capture: number;
  x: number;
  y: number;
  heading: number;
  tagCount: number;
  /** Tag ids in view; when present, visionTags(tags, tagCount) is called first. */
  tags?: readonly number[] | null;
  rangeIn: number;
  area: number;
  /** Caller std devs [xIn, yIn, headingRad], or null for the base std devs scaled by range and tag count. */
  std?: readonly number[] | null;
  /** enabled(...) before this frame (default true). */
  enabled?: boolean;
}

/** Odometry rows [tNs, xIn, yIn, headingRad] in time order, and vision frames in arrival order. */
export interface FusionStream {
  /** reset(...) before the first row; null or missing = no reset (the fused pose starts at odometry). */
  start?: readonly number[] | null;
  odometry: readonly (readonly number[])[];
  vision: readonly VisionFrameInput[];
}

export interface ReplayOptions {
  /**
   * APPLY only: act like team code that calls setPose(fused) whenever correctedThisLoop() is true, by turning and moving
   * every later odometry row by what it applied.  Use it on odometry that was never corrected (a SHADOW recording or a fixture).
   */
  simulateSetPose?: boolean;
}

export interface FusionReplay {
  /** One result per vision frame, in input order. */
  frames: FrameResult[];
  /** The fused pose after each odometry row (its frames included). */
  fused: Vec3[];
  /** Frames per decision (REASON_COUNT entries). */
  counts: number[];
}

/**
 * Replays a stream through a new PoseFusion (robot/test/fixtures/vision/README.md "Replay"): reset(start), then for
 * each odometry row addOdometry(...), then every frame that arrived by that row's time and before the next row.
 * Frames that arrive before the first row go before it.
 */
export function replayFusion(
  stream: FusionStream,
  config: FusionConfigInput = {},
  options: ReplayOptions = {},
): FusionReplay {
  const est = new PoseFusion(config);
  const apply = !!options.simulateSetPose && est.config.mode === APPLY;
  const start = stream.start;
  if (start && start.length >= 3) est.reset(start[0], start[1], start[2]);
  const rows = stream.odometry;
  const frames: FrameResult[] = [];
  const fused: Vec3[] = [];
  let next = 0;
  const feed = (until: number) => {
    while (next < stream.vision.length && stream.vision[next].t < until) {
      const v = stream.vision[next];
      est.enabled(v.enabled !== false);
      if (v.tags) est.visionTags(v.tags, v.tagCount);
      est.addVision(v.x, v.y, v.heading, v.capture, v.tagCount, v.rangeIn, v.area, v.std ?? null);
      frames.push(est.lastFrame());
      next++;
    }
  };
  // the localizer drives where its own heading points: each row turned by sh, then moved by sx and sy
  let sx = 0;
  let sy = 0;
  let sh = 0;
  const turned = (x: number, y: number): [number, number] => [
    x * Math.cos(sh) - y * Math.sin(sh),
    x * Math.sin(sh) + y * Math.cos(sh),
  ];
  if (rows.length > 0) feed(rows[0][0]);
  for (let i = 0; i < rows.length; i++) {
    const [t, ox, oy, oh] = rows[i];
    const [rx, ry] = turned(ox, oy);
    est.addOdometry(rx + sx, ry + sy, wrap(oh + sh), t);
    feed(i + 1 < rows.length ? rows[i + 1][0] : Infinity);
    if (apply && est.correctedThisLoop()) {
      // follower.setPose(new Pose(est.x(), est.y(), est.heading())): the localizer jumps to the fused pose
      sh = wrap(est.heading() - oh);
      const [x, y] = turned(ox, oy);
      sx = est.x() - x;
      sy = est.y() - y;
    }
    fused.push([est.x(), est.y(), est.heading()]);
  }
  feed(Infinity);
  return { frames, fused, counts: est.allCounts() };
}

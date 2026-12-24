// The Replay what-if's data (PS3 amendment R40): reads a recording's
// odometry pose, camera pose, and camera readings into the stream tuning/poseFusion.ts replays, works out the starting
// settings the recording shows, and compares two replays (the fused path, the decision counts with JUMP recovery, the
// position error against the actual pose, and the sim-only NEES).  FusionReplay.tsx draws it.  Pure: node tests load
// this file (relative .ts imports only).
//
// What the recording gives, and how it is read:
//   - Time: the robot clock of each values batch (`ts`, ms), made to run forward across a robot restart.  One odometry
//     row per values batch once the odometry pose has been seen (the robot sends a pose only when it changes, so the
//     last one is held).  The recording keeps the newest value of each batch, so the replay sees fewer loops and
//     frames than the robot did.
//   - Frames: each new camera pose (role visionPose; a zero pose is a Limelight's "no pose" and is skipped), with the
//     camera's tag count (the pose's fourth number, else the tagCount topic, else 1), the nearest tag's range for the
//     average range (targetRange), the target area (ta), and the capture age (visionCaptureAge).  A simulator recording
//     uses an age of 0: the sim's camera pose is the true pose of the loop it was made in, and its estimator
//     (robot/sim/.../SimFusion.java) is fed it at that loop's time.
//   - Frames use the estimator's own std devs (the seven-argument addVision), never the camera's, so changing the
//     vision std devs changes the result.
//   - Starting settings: KineticPoseEstimator's defaults, then what the recording has: the frames of the poses, the
//     odometry std devs ("<estimator>/stdDevs"), the base vision std devs (the first "<estimator>/stdDevs" when the
//     robot's counts show no accepted frame yet: after one it carries that frame's scaled std devs), the tunable gates
//     ("<estimator>/maxJumpIn" and the rest; min area stays off without a recorded target area), and for the Kinetic
//     simulator's estimator ("Fused"), its field bounds.  "<estimator>/fieldSizeIn" is the field size it converts with.
//
// NEES (sim only): with the actual pose ("Field/Truth"), e = actual minus fused after each loop, and
// NEES = Σ e² / q over x, y, and heading, where q = odometryStd² × (1 + seconds since the last accepted capture), the
// estimator's own model of how far its pose may have drifted.  When that model is right, NEES averages about 3 (3
// degrees of freedom); well above means the estimator is surer of its pose than its error shows.
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol.ts';
import { estimatePoseTopic, mainPoseTopic, truthPoseTopic } from '../../robot/poseRank.ts';
import {
  ACCEPTED,
  CHI_SQUARE,
  CHI_SQUARE_3DOF,
  REASON_COUNT,
  SHADOW,
  fusionConfig,
  replayFusion,
  wrap,
  type FieldFrame,
  type FusionConfig,
  type FusionConfigInput,
  type FusionReplay,
  type FusionStream,
  type Vec3,
  type VisionFrameInput,
} from '../../tuning/poseFusion.ts';
import type { ParsedRecording } from './recording';

type TopicMap = Record<string, TopicInfo>;

/** The Kinetic simulator's estimator name and field (robot/sim SimFusion.NAME, KineticSim.FIELD, FIELD_MARGIN_IN). */
export const SIM_ESTIMATOR_NAME = 'Fused';
export const SIM_FIELD_IN = 141.348;
export const SIM_FIELD_MARGIN_IN = 6;

/** The estimator's tunable gates (KineticPoseEstimator.tunable), read from the recording when it has them. */
export const TUNABLE_LEAVES = [
  'maxAgeMs',
  'maxRangeIn',
  'maxJumpIn',
  'recoverFrames',
  'maxSpinDegPerSec',
  'maxSpeedInPerSec',
  'minArea',
  'minIntervalMs',
  'multiTagScale',
  'distanceScaleIn2',
  'maxHeadingJumpDeg',
] as const;

/** NEES has 3 degrees of freedom here (x, y, and heading): a right model averages about this. */
export const NEES_DOF = 3;
/** Mean NEES from NEES_DOF × this to NEES_DOF × NEES_HIGH reads as about right. */
export const NEES_LOW = 0.5;
export const NEES_HIGH = 2;

/** Plain words for each decision (poseFusion REASON_NAMES order), for the counts table. */
export const REASON_LABELS: readonly string[] = [
  'Accepted',
  'No tags',
  'Stale',
  'Older than the buffer',
  'Out of order',
  'Jump',
  'Spinning',
  'Moving',
  'Low area',
  'Tag not allowed',
  'High std dev',
  'Out of field',
  'Rate limit',
  'Disabled',
  'Chi-square gate',
];

/** The chi-square gate choices: off, then the 3-degree-of-freedom quantiles; 99% is the one to start with. */
export const CHI_SQUARE_CHOICES: readonly { value: number; label: string }[] = [
  { value: 0, label: 'Off' },
  { value: CHI_SQUARE_3DOF.p90, label: `90% (${CHI_SQUARE_3DOF.p90})` },
  { value: CHI_SQUARE_3DOF.p95, label: `95% (${CHI_SQUARE_3DOF.p95})` },
  { value: CHI_SQUARE_3DOF.p99, label: `99% (${CHI_SQUARE_3DOF.p99})` },
  { value: CHI_SQUARE_3DOF.p999, label: `99.9% (${CHI_SQUARE_3DOF.p999})` },
];
/** The preset the gate starts at when it is turned on. */
export const CHI_SQUARE_PRESET = CHI_SQUARE_3DOF.p99;

// ------------------------------------------------------------------------------------------------ topics

/** The newest TopicInfo of each recorded topic (topics and announce messages). */
export function recordedTopicMap(rec: ParsedRecording): TopicMap {
  const out: TopicMap = {};
  for (const { m } of rec.entries) {
    if (m.t !== 'topics' && m.t !== 'announce') continue;
    for (const t of m.topics ?? []) out[t.name] = t;
  }
  return out;
}

const roleOf = (t: TopicInfo | undefined) => roleMetaOf(t).role;
const isPose = (t: TopicInfo | undefined) => t?.kind === 'pose';

/** The poses and estimator a what-if can use; null when the recording has no camera pose or no odometry pose. */
export interface FusionSources {
  /** The odometry pose (never a vision, fused, or actual pose). */
  odometry: string;
  /** Camera poses (role visionPose), sorted. */
  cameras: string[];
  /** The actual pose (the simulator's Field/Truth), or null. */
  truth: string | null;
  /** The robot's estimator pose (role fusedPose), or null. */
  fused: string | null;
  /** The robot's estimator name (its topics are "<name>/..."), or null. */
  estimator: string | null;
}

export function fusionSources(topics: TopicMap): FusionSources | null {
  const names = Object.keys(topics).sort();
  const cameras = names.filter((n) => isPose(topics[n]) && roleOf(topics[n]) === 'visionPose');
  if (!cameras.length) return null;
  const truth = truthPoseTopic(topics) ?? null;
  const odometry = truth ? estimatePoseTopic(topics, truth) : mainPoseTopic(topics);
  const r = odometry ? roleOf(topics[odometry]) : undefined;
  if (!odometry || r === 'visionPose' || r === 'visionPoseAlt' || r === 'fusedPose') return null;
  const fusedAll = names.filter((n) => isPose(topics[n]) && roleOf(topics[n]) === 'fusedPose');
  const fused = fusedAll.find((n) => n === `Field/${SIM_ESTIMATOR_NAME}`) ?? fusedAll[0] ?? null;
  const estimator = fused && fused.startsWith('Field/') && fused.length > 6 ? fused.slice(6) : null;
  return { odometry, cameras, truth, fused, estimator };
}

/** A camera pose topic's camera name: its meta.group, else the leaf of "Field/<name>". */
export function cameraName(topics: TopicMap, pose: string): string {
  const g = roleMetaOf(topics[pose]).group;
  if (typeof g === 'string' && g.trim()) return g.trim();
  return pose.startsWith('Field/') ? pose.slice(6) : pose;
}

/** The camera's topic with a role (in its group), else "<camera>/<leaf>" when the recording has it. */
function cameraTopic(topics: TopicMap, camera: string, role: string, leaf: string): string | null {
  for (const n of Object.keys(topics).sort()) {
    const m = roleMetaOf(topics[n]);
    if (m.role === role && typeof m.group === 'string' && m.group.trim().toLowerCase() === camera.toLowerCase()) return n;
  }
  return topics[`${camera}/${leaf}`] ? `${camera}/${leaf}` : null;
}

function frameOf(t: TopicInfo | undefined): FieldFrame | null {
  const f = t?.meta?.frame;
  return f === 'ftc' || f === 'pedro' ? f : null;
}

// ------------------------------------------------------------------------------------------------ frames

/** A pose [x, y, heading] in `from` as the same pose in `to` (field size s), like KineticFrames. */
export function convertPose(p: readonly number[], from: FieldFrame, to: FieldFrame, s: number): Vec3 {
  if (from === to) return [p[0], p[1], wrap(p[2])];
  if (from === 'ftc') return [p[1] + s / 2, s / 2 - p[0], wrap(p[2] - Math.PI / 2)]; // ftc -> pedro
  return [s / 2 - p[1], p[0] - s / 2, wrap(p[2] + Math.PI / 2)]; // pedro -> ftc
}

/** The field size the estimator converts frames with: its own, 2 × halfWidthIn when field bounds are set, else 144. */
export function fieldSizeOfConfig(c: FusionConfig): number {
  return c.fieldSizeIn ?? (c.fieldBounds ? 2 * c.fieldBounds[0] : 144);
}

// ------------------------------------------------------------------------------------------------ the recording

export interface RecordedFusion {
  sources: FusionSources;
  /** The camera pose topic used and its camera name. */
  camera: string;
  cameraName: string;
  /** Odometry rows [tNs, x, y, heading] (estimator frame) and frames, for replayFusion. */
  stream: FusionStream;
  /** Seconds from the start of the recording for each odometry row (the plots' time axis). */
  rowT: number[];
  /** The actual pose after each row, in the estimator frame; null without one. */
  truth: (Vec3 | null)[] | null;
  /** The settings the recording shows (SHADOW). */
  starting: FusionConfig;
  /** A Kinetic simulator recording. */
  sim: boolean;
  /** The robot's estimator was in APPLY: the odometry already has its corrections. */
  applied: boolean;
  /** Frames per decision the robot's own estimator counted during the recording (two counts samples or more). */
  robotCounts: number[] | null;
  /** Which camera readings the recording has. */
  has: { range: boolean; area: boolean; age: boolean; visionStd: boolean };
}

/** [x, y, heading, tags?] from a pose value; null when it is not a pose. */
function readPose(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const x = Number(v[0]);
  const y = Number(v[1]);
  const h = Number(v[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(h)) return null;
  const tags = v.length > 3 ? Number(v[3]) : NaN;
  return [x, y, h, tags];
}

const samePose = (a: readonly number[] | null, b: readonly number[]) =>
  !!a && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && (a[3] === b[3] || (Number.isNaN(a[3]) && Number.isNaN(b[3])));

/**
 * The recording as a replayable stream for one camera (the first camera pose when `camera` is not given or not
 * found); null when it has no camera pose, no odometry pose, or no odometry row.
 */
export function recordedFusion(rec: ParsedRecording, camera?: string | null): RecordedFusion | null {
  const topics = recordedTopicMap(rec);
  const sources = fusionSources(topics);
  if (!sources || !rec.entries.length) return null;
  const cam = camera && sources.cameras.includes(camera) ? camera : sources.cameras[0];
  const camName = cameraName(topics, cam);
  const tagCountTopic = cameraTopic(topics, camName, 'tagCount', 'tagCount');
  const rangeTopic = cameraTopic(topics, camName, 'targetRange', 'rangeIn');
  const areaTopic = cameraTopic(topics, camName, 'ta', 'ta');
  const ageTopic = cameraTopic(topics, camName, 'visionCaptureAge', 'captureAgeMs');
  const est = sources.estimator;
  const stdTopic = est ? `${est}/stdDevs` : null;
  const countsTopic = est ? `${est}/counts` : null;
  const modeTopic = est ? `${est}/mode` : null;
  const tunableTopics = est ? TUNABLE_LEAVES.map((l) => `${est}/${l}`) : [];

  const frame: FieldFrame = frameOf(topics[sources.odometry]) ?? (sources.fused ? frameOf(topics[sources.fused]) : null) ?? 'pedro';
  const visionFrame: FieldFrame = frameOf(topics[cam]) ?? 'ftc';
  const truthFrame: FieldFrame = (sources.truth ? frameOf(topics[sources.truth]) : null) ?? frame;
  const fusedFrame: FieldFrame = (sources.fused ? frameOf(topics[sources.fused]) : null) ?? frame;

  let sim = false;
  for (const { m } of rec.entries) if (m.t === 'hello' && m.robot?.sim) sim = true;

  // The starting settings (the field size and bounds first: they set how the poses are converted).
  const input: FusionConfigInput = { mode: SHADOW, frame, visionFrame };
  if (sim && est === SIM_ESTIMATOR_NAME) input.fieldBounds = [SIM_FIELD_IN / 2, SIM_FIELD_IN / 2, SIM_FIELD_MARGIN_IN];
  const sizeTopic = est ? `${est}/fieldSizeIn` : null; // robot libraries before 1.9.26 do not send it, and use 144
  const sizes = sizeTopic ? rec.entries.map(({ m }) => (m.t === 'values' ? m.v?.[sizeTopic] : undefined)) : [];
  input.fieldSizeIn = sizes.find((x): x is number => typeof x === 'number' && x > 0) ?? null;
  if (input.fieldSizeIn === null) input.maxHeadingJumpDeg = 0; // those libraries have no heading gate either

  const numeric = [tagCountTopic, rangeTopic, areaTopic, ageTopic, ...tunableTopics].filter((n): n is string => !!n);
  const latest = new Map<string, number>();
  const first = new Map<string, number>();
  const t0 = rec.entries[0].lt;
  const rows: number[][] = [];
  const rowT: number[] = [];
  const truthRows: (Vec3 | null)[] = [];
  const frames: VisionFrameInput[] = [];
  let odo: number[] | null = null;
  let truth: number[] | null = null;
  let fused: number[] | null = null;
  let lastVision: number[] | null = null;
  let start: Vec3 | null = null;
  let odoStd: Vec3 | null = null;
  let visionStd: Vec3 | null = null;
  let firstCounts: number[] | null = null;
  let lastCounts: number[] | null = null;
  let countSamples = 0;
  let applied = false;
  let off = 0;
  let prevTs = NaN;
  let prevLt = NaN;
  let prevRobot = NaN;
  const s = fieldSizeOfConfig(fusionConfig(input));

  for (const { lt, m } of rec.entries) {
    if (m.t !== 'values') continue;
    // the robot clock, running forward across a restart (a missing clock follows the laptop's)
    const ts = typeof m.ts === 'number' && Number.isFinite(m.ts) ? m.ts : NaN;
    let robotMs: number;
    if (Number.isFinite(ts)) {
      if (Number.isFinite(prevTs) && ts < prevTs) off += prevTs - ts + Math.max(1, lt - prevLt);
      robotMs = ts + off;
      prevTs = ts;
    } else {
      robotMs = Number.isFinite(prevRobot) ? prevRobot + Math.max(0, lt - prevLt) : lt;
    }
    if (Number.isFinite(prevRobot) && robotMs < prevRobot) robotMs = prevRobot;
    prevRobot = robotMs;
    prevLt = lt;

    const v = m.v ?? {};
    for (const name of numeric) {
      let x = NaN;
      if (name in v) x = Number(v[name]);
      else {
        const h = m.h?.[name];
        if (h?.length) x = Number(h[h.length - 1][1]);
      }
      if (!Number.isFinite(x)) continue;
      latest.set(name, x);
      if (!first.has(name)) first.set(name, x);
    }
    if (countsTopic && Array.isArray(v[countsTopic])) {
      const a = (v[countsTopic] as unknown[]).map(Number);
      if (a.every(Number.isFinite)) {
        if (!firstCounts) firstCounts = a;
        lastCounts = a;
        countSamples++;
      }
    }
    if (stdTopic && !odoStd && Array.isArray(v[stdTopic])) {
      const a = (v[stdTopic] as unknown[]).map(Number);
      const ok = (b: number[]) => b.every((x) => Number.isFinite(x) && x >= 0);
      if (a.length >= 6 && ok(a.slice(3, 6))) {
        odoStd = [a[3], a[4], a[5]];
        // the vision half is the base std devs only before the first accepted frame (counts show none accepted yet)
        if (lastCounts && lastCounts[0] === 0 && ok(a.slice(0, 3))) visionStd = [a[0], a[1], a[2]];
      }
    }
    if (modeTopic && v[modeTopic] === 'apply') applied = true;
    const o = readPose(v[sources.odometry]);
    if (o) odo = o;
    if (sources.truth) {
      const t = readPose(v[sources.truth]);
      if (t) truth = t;
    }
    if (sources.fused) {
      const f = readPose(v[sources.fused]);
      if (f) fused = f;
    }
    if (!odo) {
      const vp = readPose(v[cam]);
      if (vp) lastVision = vp;
      continue;
    }
    const tNs = robotMs * 1e6;
    if (!rows.length && fused) start = convertPose(fused, fusedFrame, frame, s);
    rows.push([tNs, odo[0], odo[1], wrap(odo[2])]);
    rowT.push((lt - t0) / 1000);
    truthRows.push(truth ? convertPose(truth, truthFrame, frame, s) : null);

    const vp = readPose(v[cam]);
    if (vp && !samePose(lastVision, vp)) {
      lastVision = vp;
      if (vp[0] === 0 && vp[1] === 0 && vp[2] === 0) continue; // a Limelight's "no pose"
      const poseTags = vp[3];
      const topicTags = tagCountTopic ? latest.get(tagCountTopic) : undefined;
      const tagCount = Number.isFinite(poseTags) && poseTags >= 0 ? poseTags : topicTags !== undefined ? topicTags : 1;
      const age = ageTopic ? latest.get(ageTopic) : undefined;
      const ageMs = !sim && age !== undefined && age >= 0 ? age : 0;
      frames.push({
        t: tNs,
        capture: tNs - ageMs * 1e6,
        x: vp[0],
        y: vp[1],
        heading: vp[2],
        tagCount,
        rangeIn: (rangeTopic ? latest.get(rangeTopic) : undefined) ?? 0,
        area: (areaTopic ? latest.get(areaTopic) : undefined) ?? 0,
      });
    }
  }
  if (!rows.length) return null;

  if (odoStd) input.odometryStdDevs = odoStd;
  if (visionStd) input.visionStdDevs = visionStd;
  if (est) {
    TUNABLE_LEAVES.forEach((leaf) => {
      const x = first.get(`${est}/${leaf}`);
      if (x !== undefined) (input as Record<string, unknown>)[leaf] = x;
    });
  }
  // Without a recorded target area every frame has area 0, so a min area would refuse them all: the gate stays off.
  if (!areaTopic) input.minArea = 0;
  const robotCounts =
    firstCounts && lastCounts && countSamples >= 2 ? lastCounts.map((x, i) => Math.max(0, x - (firstCounts![i] ?? 0))) : null;
  return {
    sources,
    camera: cam,
    cameraName: camName,
    stream: { start, odometry: rows, vision: frames },
    rowT,
    truth: sources.truth && truthRows.some((t) => t) ? truthRows : null,
    starting: fusionConfig(input),
    sim,
    applied,
    robotCounts,
    has: { range: !!rangeTopic, area: !!areaTopic, age: !!ageTopic && !sim, visionStd: !!visionStd },
  };
}

// ------------------------------------------------------------------------------------------------ replay and compare

/** Replays the recording with `config`, always in SHADOW (the odometry rows are the localizer's own poses). */
export function replayRecorded(rf: RecordedFusion, config: FusionConfigInput): FusionReplay {
  return replayFusion(rf.stream, { ...config, mode: SHADOW });
}

/** Accepted frames that JUMP recovery let through (the chi-square gate never refuses one). */
export function recoveredCount(r: FusionReplay): number {
  let n = 0;
  for (const f of r.frames) if (f.decision === ACCEPTED && f.recovered) n++;
  return n;
}

export interface CountRow {
  /** A decision code, or -1 for the "by JUMP recovery" line under Accepted. */
  reason: number;
  label: string;
  starting: number;
  whatIf: number;
}

/**
 * The counts table: every decision either replay had, the chi-square gate whenever either run has it on, and under
 * Accepted the frames JUMP recovery let through (shown with the gate on, or when there are any).
 */
export function countRows(starting: FusionReplay, whatIf: FusionReplay, gateOn: boolean): CountRow[] {
  const out: CountRow[] = [];
  for (let r = 0; r < REASON_COUNT; r++) {
    const a = starting.counts[r] ?? 0;
    const b = whatIf.counts[r] ?? 0;
    if (a || b || (r === CHI_SQUARE && gateOn)) out.push({ reason: r, label: REASON_LABELS[r], starting: a, whatIf: b });
    if (r === ACCEPTED) {
      const ra = recoveredCount(starting);
      const rb = recoveredCount(whatIf);
      if (ra || rb || gateOn) out.push({ reason: -1, label: 'By JUMP recovery', starting: ra, whatIf: rb });
    }
  }
  return out;
}

/** "+3", "−2" (a minus sign), or "0". */
export function changeText(d: number): string {
  return d > 0 ? `+${d.toLocaleString('en-US')}` : d < 0 ? `\u2212${(-d).toLocaleString('en-US')}` : '0';
}

/** Distance (in) from each pose to the actual pose of the same row; null where either is missing. */
export function positionErrors(poses: readonly (readonly number[])[], truth: readonly (Vec3 | null)[] | null): (number | null)[] {
  return poses.map((p, i) => {
    const t = truth?.[i];
    return t && p ? Math.hypot(p[0] - t[0], p[1] - t[1]) : null;
  });
}

/** Root mean square of the numbers (nulls skipped); null when there are none. */
export function rms(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) continue;
    sum += v * v;
    n++;
  }
  return n ? Math.sqrt(sum / n) : null;
}

/** The largest distance between two paths of the same rows (in), and its RMS. */
export function pathDifference(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): { max: number; rms: number } {
  const d: number[] = [];
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) d.push(Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]));
  return { max: d.length ? Math.max(...d) : 0, rms: rms(d) ?? 0 };
}

export interface NeesResult {
  /** NEES after each row (null without an actual pose there or with q = 0 on an axis). */
  values: (number | null)[];
  /** Mean NEES over the rows that have one; null when none does. */
  mean: number | null;
  /** Rows with a NEES. */
  n: number;
  /** Share of those rows over the 95% chi-square value for 3 degrees of freedom. */
  over95: number;
}

/**
 * The sim-only NEES of a replay: Σ e² / q over x, y, and heading after each row, e = actual minus fused, q the
 * odometry variance the estimator assumed at that time (odometryStd² × (1 + seconds since the last accepted capture)).
 */
export function nees(rf: RecordedFusion, replay: FusionReplay, config: FusionConfigInput): NeesResult {
  const values: (number | null)[] = [];
  const truth = rf.truth;
  const rows = rf.stream.odometry;
  const vision = rf.stream.vision;
  if (!truth || !rows.length) return { values: rows.map(() => null), mean: null, n: 0, over95: 0 };
  const o = fusionConfig(config).odometryStdDevs;
  let corrBase = rows[0][0];
  let fi = 0;
  while (fi < vision.length && vision[fi].t < rows[0][0]) fi++;
  let sum = 0;
  let n = 0;
  let over = 0;
  for (let i = 0; i < rows.length; i++) {
    const next = i + 1 < rows.length ? rows[i + 1][0] : Infinity;
    while (fi < vision.length && vision[fi].t < next) {
      if (replay.frames[fi]?.decision === ACCEPTED) corrBase = vision[fi].capture;
      fi++;
    }
    const t = truth[i];
    const f = replay.fused[i];
    if (!t || !f) {
      values.push(null);
      continue;
    }
    const grow = 1 + Math.max(0, rows[i][0] - corrBase) / 1e9;
    const e = [t[0] - f[0], t[1] - f[1], wrap(t[2] - f[2])];
    let x = 0;
    let ok = true;
    for (let k = 0; k < 3; k++) {
      const q = o[k] * o[k] * grow;
      if (!(q > 0)) {
        ok = false;
        break;
      }
      x += (e[k] * e[k]) / q;
    }
    if (!ok) {
      values.push(null);
      continue;
    }
    values.push(x);
    sum += x;
    n++;
    if (x > CHI_SQUARE_3DOF.p95) over++;
  }
  return { values, mean: n ? sum / n : null, n, over95: n ? over / n : 0 };
}

/** How a mean NEES reads: 'low' (the estimator is less sure than it needs to be), 'ok', or 'high' (too sure). */
export function neesLevel(mean: number): 'low' | 'ok' | 'high' {
  if (mean > NEES_DOF * NEES_HIGH) return 'high';
  if (mean < NEES_DOF * NEES_LOW) return 'low';
  return 'ok';
}

// ------------------------------------------------------------------------------------------------ drawing

/** At most `max` evenly spaced row indexes (always the first and the last), for drawing a long path. */
export function sampleIndexes(n: number, max: number): number[] {
  if (n <= 0) return [];
  if (n <= max || max < 2) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const step = (n - 1) / (max - 1);
  for (let k = 0; k < max; k++) out.push(Math.round(k * step));
  return out;
}

/** The field square the paths are drawn in: [minX, minY, size] in the estimator frame. */
export function fieldBox(config: FusionConfig): [number, number, number] {
  const s = fieldSizeOfConfig(config);
  return config.frame === 'ftc' ? [-s / 2, -s / 2, s] : [0, 0, s];
}

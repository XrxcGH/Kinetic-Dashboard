// Vision accuracy test: pick a tag layout, a tag, and marks in
// front of it (default 24, 48, 72, and 96 in at 0 and 30 degrees), place the robot on each mark, and record N frames of
// the robot's vision pose (role visionPose).  It shows bias, std dev, and dropout per mark next to the §10 pinhole
// estimate, suggests std devs for KineticPoseEstimator.visionStdDevs, and exports the table as CSV (lib/files
// saveTextFile).  The math is tuning/visionAccuracy.ts (pure).
//
// Layout: the active season pack's tagLayout, else its field preset's (field/tagLayouts.ts defaultTagLayoutId), shown in
// Kinetic's FTC frame with the team-measured tags from the tag map, as TagMapEditor.tsx does.  The vision pose is turned
// into the FTC frame from its topic's frame (the Field widget's frame setting when the topic names none).
//
// Placing the robot: on a robot, the student puts it on the mark, facing the tag, and presses Record in 5 s.  The simulator's
// simDrag command (hello.features.simDrag) holds a mechanism, not the robot, so in the simulator the student drives the
// robot to the mark too; the robot readout (odometry) says how far it is from the mark.
//
// The UI audit fills the dialog with made-up frames through accuracyAuditSeed.dev.ts (dev builds, while
// globalThis.__kineticAudit is set): nothing moves the robot and nothing is written.
//
// One person: 4 marks by default (2 distances x 2 angles; "More marks" adds the rest), each
// in floor words ("48 in straight out from tag 12, facing it"; x and y under Details).  Each mark's button, "Record in 5 s",
// counts down (useCountdown: ticks, "Step out of the camera's view"; any key or click cancels it), then waits until the vision pose
// is steady for 1 s (steadyPose), records, chimes, and selects the next mark.  The run view (RunOverlay) shows each
// step from across the room; while it is open, Esc stops it instead of closing the dialog.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { Modal } from '../../components/Modal';
import { Callout } from '../../components/pageKit';
import { Icon, type IconName } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { resolveRoleTopic, topicsByRole } from '@shared/protocol';
import { fieldPreset } from '../../field/presets';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame } from '../../field/routePlan';
import {
  TAG_LAYOUT_IDS,
  TEAM_TAGS_KEY,
  defaultTagLayoutId,
  readTeamTags,
  tagFacing,
  tagLayout,
  withTeamTags,
  type TagLayout,
  type TagLayoutId,
} from '../../field/tagLayouts';
import { fileStamp, saveTextFile } from '../../lib/files';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { useActiveSeason } from '../../lib/season';
import { readJSON } from '../../lib/storage';
import { plural } from '../../lib/text';
import { mainPoseTopic } from '../../robot/poseRank';
import { robotNowMs, useRobot, type RobotStore } from '../../robot/store';
import {
  ANGLE_RANGE_DEG,
  DEFAULT_ANGLES_DEG,
  DEFAULT_DISTANCES_IN,
  DEFAULT_SAMPLES,
  DISTANCE_RANGE_IN,
  ESTIMATOR_KD_IN2,
  FIT_MIN_SPAN_IN,
  FRAMES_PER_SAMPLE_LIMIT,
  MAX_MARKS,
  MIN_SAMPLES,
  SAMPLES_RANGE,
  SAMPLE_PERIOD_MS,
  accuracyCsv,
  buildMarks,
  classifyFrame,
  distanceFactor,
  distanceScaleSnippet,
  expectedError,
  fitDistanceScale,
  markOnField,
  markStats,
  parseNumberList,
  stdDevSnippet,
  suggestStdDevs,
  suggestionKd,
  type DistanceScaleFit,
  type FrameSample,
  type Mark,
  type MarkStats,
  type TagSpot,
} from '../../tuning/visionAccuracy';
import { MEGATAG_FALLBACK_NAMES, cameraPoseStale, isZeroPose, poseOf } from './megaTag';
import { fieldSizeOf, resolveFieldConfig, topicFrameOf, type FrameSetting } from '../../widgets/special/fieldConfig';
import { useCountdown } from '../../tuning/useCountdown';
import { RunOverlay } from '../../tuning/RunOverlay';
import { CANCELLED_TEXT, REFUSE_FOCUS, isEscKey, startFocusOk, type RunViewState } from '../../tuning/runModel';
import { playCue } from '../../tuning/runCues';
import { getRunSettings } from '../../tuning/runSettings';
import './vision.css';

if (import.meta.env.DEV) void import('./accuracyAuditSeed.dev');

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openAccuracyTest`). */
export const ACCURACY_TEST_TOOL = {
  id: 'accuracyTest',
  label: 'Accuracy test',
  hint: 'Measure vision error at marks.',
} as const;

// ------------------------------------------------------------------------------------------------ one person

/** "Record in 5 s": the countdown after the mark's button, so the person can step out of the camera's view. */
export const RECORD_COUNTDOWN_S = 5;
/** A mark's button: "Record in 5 s", or "Record again in 5 s" once it has a result. */
export const recordLabel = (recorded: boolean) => `${recorded ? 'Record again' : 'Record'} in ${RECORD_COUNTDOWN_S} s`;
/** Why "Record in 5 s" is off while the robot is connected but no fresh vision pose arrives (shown beside it). */
export const WAITING_POSE_TEXT = 'Waiting for a vision pose';
/** "Record in 5 s" needs a fresh vision pose: the same rule the recording counts a frame by (state 'fresh'). */
export const poseReady = (state: string) => state === 'fresh';
/** The distances a person records by default, near and far: 2 distances x 2 angles = 4 marks.  "More marks" adds the rest. */
export const FEW_DISTANCES_IN: readonly number[] = DEFAULT_DISTANCES_IN.filter((_, i) => i % 2 === 0);
/** After the countdown, the vision pose must hold steady this long before recording starts. */
export const STEADY_MS = 1000;
/** Waiting for a steady pose gives up after this long (someone still in view, or the robot still rocking). */
export const STEADY_LIMIT_MS = 15000;
/** The ended run view closes by itself after this long (any key or click closes it sooner). */
const RUN_LINGER_MS = 3000;

export const RECORD_INSTRUCTION = "Step out of the camera's view.";
export const SETTLE_INSTRUCTION = 'Waiting for the vision pose to hold still.';
export const RECORDING_INSTRUCTION = 'Recording. Keep everything still.';
export const NOT_STEADY_TEXT =
  `The vision pose did not hold still for 1 second. Check that nothing moves in front of the camera and that it sees the tag, then press Record in ${RECORD_COUNTDOWN_S} s again.`;
export const RECORD_CANCELLED = 'Nothing was recorded.';
export const RECORD_STOPPED = 'Nothing was kept for this mark.';

/** One reading of the vision pose while waiting for it to hold still (`t` in ms; `pose` null = no valid pose). */
export interface PoseObs {
  t: number;
  pose: readonly [number, number, number] | null;
}

/** How still is still: over `windowMs`, x and y within `moveIn` and the heading within `turnDeg`; `periodMs` = the tick. */
export interface SteadyRule {
  windowMs: number;
  moveIn: number;
  turnDeg: number;
  periodMs: number;
}

/**
 * The rule for a mark: vision noise grows with the distance, so a far mark gets more room.  The rule rejects motion (a
 * person walking off, the robot rocking), not the noise the test measures.
 */
export function steadyRuleFor(distanceIn: number): SteadyRule {
  return { windowMs: STEADY_MS, moveIn: Math.max(1, 0.03 * distanceIn), turnDeg: 2, periodMs: SAMPLE_PERIOD_MS };
}

/**
 * Whether the vision pose held steady for the whole window that ends at `nowMs`: the readings cover the window (the first
 * one inside it is within one tick of its start), every reading in it has a pose (a person in front of the camera hides
 * the tag), and x, y, and the heading each stayed inside the rule's band.
 */
export function steadyPose(obs: readonly PoseObs[], nowMs: number, rule: SteadyRule): boolean {
  const from = nowMs - rule.windowMs;
  const win = obs.filter((o) => o.t >= from && o.t <= nowMs);
  if (win.length < 3 || win[0].t > from + rule.periodMs) return false;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let h0 = Infinity;
  let h1 = -Infinity;
  const first = win[0].pose;
  for (const o of win) {
    const p = o.pose;
    if (!p || !first || !p.every((v) => Number.isFinite(v))) return false;
    x0 = Math.min(x0, p[0]);
    x1 = Math.max(x1, p[0]);
    y0 = Math.min(y0, p[1]);
    y1 = Math.max(y1, p[1]);
    // the heading as a turn from the first reading, wrapped, so a pose near +-180 degrees is not a jump
    const d = Math.atan2(Math.sin(p[2] - first[2]), Math.cos(p[2] - first[2]));
    h0 = Math.min(h0, d);
    h1 = Math.max(h1, d);
  }
  return x1 - x0 <= rule.moveIn && y1 - y0 <= rule.moveIn && ((h1 - h0) * 180) / Math.PI <= rule.turnDeg;
}

/** The readings worth keeping at `nowMs` (the window and one tick before it). */
export function trimObs(obs: readonly PoseObs[], nowMs: number, rule: SteadyRule): PoseObs[] {
  const keep = nowMs - rule.windowMs - rule.periodMs;
  return obs.filter((o) => o.t >= keep);
}

/** A mark in floor words: "48 in straight out from tag 12, facing it", or "... 30° to the tag's left ..." off the line. */
export function markFloorWords(m: Pick<Mark, 'distanceIn' | 'angleDeg'>, tagId: number): string {
  const a = Math.abs(m.angleDeg);
  if (a < 0.5) return `${m.distanceIn} in straight out from tag ${tagId}, facing it`;
  // angleDeg turns counterclockwise from the way the tag faces: to the tag's left, as the tag sees it
  return `${m.distanceIn} in out from tag ${tagId}, ${a}° to the tag's ${m.angleDeg > 0 ? 'left' : 'right'}, facing it`;
}

/** Whether a list of distances is every default distance (More marks on). */
export function isAllDistances(values: readonly number[]): boolean {
  return values.length === DEFAULT_DISTANCES_IN.length && DEFAULT_DISTANCES_IN.every((d) => values.includes(d));
}

/** The distance list is the few default ones (any order). */
export function isFewDistances(values: readonly number[]): boolean {
  return values.length === FEW_DISTANCES_IN.length && FEW_DISTANCES_IN.every((d) => values.includes(d));
}

/** The run view's state for a mark's flow. */
function flowViewState(f: { phase: FlowPhase; end?: RunViewState }): RunViewState {
  if (f.phase === 'counting') return 'counting';
  if (f.phase === 'settling') return 'still';
  if (f.phase === 'recording') return 'running';
  return f.end ?? 'done';
}

// ------------------------------------------------------------------------------------------------ host

/** The UI audit's seed only: a layout with tag poses, and made-up frames per mark id. */
export interface AccuracySeed {
  layoutId: TagLayoutId;
  frames(marks: readonly Mark[]): Record<string, FrameSample[]>;
}

const useAccuracyHost = create<{ open: boolean; seed: AccuracySeed | null }>(() => ({ open: false, seed: null }));
let hostRoot: Root | null = null;

function AccuracyHost() {
  const open = useAccuracyHost((s) => s.open);
  return open ? <AccuracyTest onClose={() => useAccuracyHost.setState({ open: false, seed: null })} /> : null;
}

/** Opens the accuracy test (a dialog). The first call mounts its own small host under document.body. */
export function openAccuracyTest(): void {
  if (!hostRoot) {
    const el = document.createElement('div');
    el.dataset.host = 'accuracy-test';
    document.body.appendChild(el);
    hostRoot = createRoot(el);
    hostRoot.render(<AccuracyHost />);
  }
  useAccuracyHost.setState({ open: true });
}

/** Opens the test and fills its marks with made-up frames (accuracyAuditSeed.dev.ts, while the UI audit runs). */
export function seedAccuracyTest(seed: AccuracySeed): void {
  openAccuracyTest();
  useAccuracyHost.setState({ seed });
}

// ------------------------------------------------------------------------------------------------ live reading

type LiveState = 'noTopic' | 'none' | 'stale' | 'fresh';

interface LiveReading {
  state: LiveState;
  /** The vision pose in the FTC frame, when fresh. */
  pose: [number, number, number] | null;
  /** Its value time (robot ms), for telling a new frame from the same one. */
  ts?: number;
  /** Age that made it stale (ms). */
  ageMs?: number;
  /** The odometry pose in the FTC frame, when the robot has one. */
  odo: [number, number, number] | null;
}

type TopicMap = RobotStore['topics'];

/** Every vision pose topic: by role, else the names the Limelight adapter and the simulator use. */
function visionPoseTopics(topics: TopicMap): string[] {
  const byRole = topicsByRole(topics, 'visionPose');
  return byRole.length ? byRole : MEGATAG_FALLBACK_NAMES.visionPose.filter((n) => topics[n] !== undefined);
}

function toFtc(raw: readonly number[], frame: 'pedro' | 'ftc', S: number): [number, number, number] {
  if (frame === 'ftc') return [raw[0], raw[1], raw[2] ?? 0];
  const [px, py] = framePointToPedro(frame, S, raw[0], raw[1]);
  const [x, y] = pedroPointToFrame('ftc', S, px, py);
  return [x, y, pedroHeadingToFrame('ftc', frameHeadingToPedro(frame, raw[2] ?? 0))];
}

function readLive(st: RobotStore, topic: string | undefined, frameSetting: FrameSetting, S: number): LiveReading {
  const odoTopic = mainPoseTopic(st.topics);
  const odoRaw = odoTopic && odoTopic !== topic ? poseOf(st.values[odoTopic]) : null;
  const odo = odoRaw && odoTopic ? toFtc(odoRaw, topicFrameOf(st.topics[odoTopic], frameSetting), S) : null;
  if (!topic || !st.topics[topic]) return { state: 'noTopic', pose: null, odo };
  const raw = poseOf(st.values[topic]);
  if (!raw || isZeroPose(raw)) return { state: 'none', pose: null, odo };
  const s = cameraPoseStale(st, topic, robotNowMs());
  if (s.stale) return { state: s.why === 'noTarget' ? 'none' : 'stale', pose: null, ageMs: s.ageMs, odo };
  return { state: 'fresh', pose: toFtc(raw, topicFrameOf(st.topics[topic], frameSetting), S), ts: st.valueTs[topic], odo };
}

const liveKey = (r: LiveReading) =>
  `${r.state}|${r.pose ? r.pose.map((v) => v.toFixed(1)).join(',') : '-'}|${r.odo ? r.odo.map((v) => v.toFixed(1)).join(',') : '-'}|${r.ageMs != null ? Math.round(r.ageMs / 500) : '-'}`;

// ------------------------------------------------------------------------------------------------ formatting

const fmt = (v: number, d = 1) => (Number.isFinite(v) ? (Number(v.toFixed(d)) + 0).toFixed(d) : '–');
/** A distance scale in words: "46,500 in²". */
export const kdWords = (kdIn2: number) => `${kdIn2.toLocaleString('en-US')} in²`;

/** The distance-scale line under the suggestion: the fitted kd, or the default and why there is no fit. */
export function fitWords(fit: DistanceScaleFit): string {
  if (fit.ok) {
    const at = `${fit.marks} mark${fit.marks === 1 ? '' : 's'} at ${fit.distances} distances`;
    return `Distance scale: kd ${kdWords(fit.kdIn2)}, fitted from ${at} (the default is ${kdWords(ESTIMATOR_KD_IN2)}).`;
  }
  const keep = `Distance scale: the default, kd ${kdWords(ESTIMATOR_KD_IN2)}.`;
  if (fit.problem === 'flat') return `${keep} The error did not grow with distance at these marks, so there is no scale to fit.`;
  if (fit.problem === 'steep')
    return `${keep} The error grew faster with distance than the estimator's model allows, so no fit is suggested. Record a mark closer to the tag, or record again.`;
  return `${keep} Record marks at two distances at least ${FIT_MIN_SPAN_IN} in apart to fit your own.`;
}
const deg = (r: number) => (r * 180) / Math.PI;

interface StatusView {
  icon: IconName;
  kind: 'ok' | 'warn' | 'err' | 'info' | 'off';
  text: string;
}

function StatusBadge({ s }: { s: StatusView }) {
  return (
    <span className={`badge ${s.kind}`}>
      <Icon name={s.icon} size={12} /> {s.text}
    </span>
  );
}

function liveStatus(r: LiveReading): StatusView {
  if (r.state === 'noTopic') return { icon: 'x', kind: 'err', text: 'No vision pose topic' };
  if (r.state === 'none') return { icon: 'x', kind: 'warn', text: 'No vision pose: the camera sees no tag' };
  if (r.state === 'stale') return { icon: 'clock', kind: 'warn', text: 'Stale vision pose' };
  return { icon: 'check', kind: 'ok', text: 'Vision pose is current' };
}

// ------------------------------------------------------------------------------------------------ the dialog

const NO_FRAMES: Record<string, FrameSample[]> = {};

/** The one-person flow of one mark: the countdown, the wait for a steady pose, the recording, and how it ended. */
type FlowPhase = 'counting' | 'settling' | 'recording' | 'ended';
interface Flow {
  markId: string;
  /** The mark in floor words (the run view's title). */
  title: string;
  phase: FlowPhase;
  want: number;
  settleAt?: number;
  end?: RunViewState;
  reason?: string | null;
}

interface Recording {
  markId: string;
  frames: FrameSample[];
  lastTs?: number;
  want: number;
  limit: number;
}

function AccuracyTest({ onClose }: { onClose(): void }) {
  const uid = useId();
  const season = useActiveSeason();
  const [appDefaults] = useFieldAppDefaults();
  const field = useMemo(() => resolveFieldConfig({}, appDefaults), [appDefaults]);
  const S = fieldSizeOf(field);
  const frameSetting = field.frame;

  // The season's layout until one is picked: an imported pack loads just after the first look at the season.
  const [pickedLayout, setLayoutId] = useState<TagLayoutId | null>(null);
  const layoutId = pickedLayout ?? defaultTagLayoutId(season.pack?.tagLayout, fieldPreset(season.pack?.fieldPreset)?.tagLayout);
  const layout = useMemo(() => {
    const base = tagLayout(layoutId) as TagLayout;
    // withTeamTags returns the layout in Kinetic's FTC frame (it applies layoutInKineticFrame first).
    return withTeamTags(base, readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, {}), layoutId));
  }, [layoutId]);
  const tags: TagSpot[] = useMemo(
    () => layout.tags.flatMap((t) => (t.pose ? [{ id: t.id, x: t.pose.x, y: t.pose.y, yawDeg: tagFacing(t.pose).yawDeg }] : [])),
    [layout],
  );
  const [tagId, setTagId] = useState<number | null>(null);
  const tag = tags.find((t) => t.id === tagId) ?? tags[0] ?? null;

  const [distText, setDistText] = useState(FEW_DISTANCES_IN.join(', '));
  const [angleText, setAngleText] = useState(DEFAULT_ANGLES_DEG.join(', '));
  const [samplesText, setSamplesText] = useState(String(DEFAULT_SAMPLES));
  const dist = useMemo(() => parseNumberList(distText, DISTANCE_RANGE_IN, 'Distance'), [distText]);
  const angles = useMemo(() => parseNumberList(angleText, ANGLE_RANGE_DEG, 'Angle'), [angleText]);
  const samplesNum = Number(samplesText);
  const samplesBad = !Number.isInteger(samplesNum) || samplesNum < SAMPLES_RANGE.min || samplesNum > SAMPLES_RANGE.max;
  const want = samplesBad ? DEFAULT_SAMPLES : samplesNum;
  const marks = useMemo(() => (tag ? buildMarks(tag, dist.values, angles.values) : []), [tag, dist.values, angles.values]);
  const tooMany = dist.values.length * angles.values.length > MAX_MARKS;

  const topics = useRobot((s) => s.topics);
  const connected = useRobot((s) => s.status === 'connected');
  const isSim = useRobot((s) => !!s.hello?.robot.sim);
  const poseTopics = useMemo(() => visionPoseTopics(topics), [topics]);
  const [topicChoice, setTopicChoice] = useState<string | null>(null);
  const topic = topicChoice && poseTopics.includes(topicChoice) ? topicChoice : poseTopics[0] ?? resolveRoleTopic(topics, 'visionPose');

  // Results: frames per mark id, for one layout and tag (a new tag starts over).
  const resultKey = `${layoutId}:${tag?.id ?? '-'}`;
  const [frames, setFrames] = useState<{ key: string; byMark: Record<string, FrameSample[]> }>({ key: resultKey, byMark: {} });
  const byMark = frames.key === resultKey ? frames.byMark : NO_FRAMES;
  const [selected, setSelected] = useState(0);
  const sel = marks[Math.min(selected, Math.max(0, marks.length - 1))] ?? null;

  // The audit's made-up frames (accuracyAuditSeed.dev.ts).
  const seed = useAccuracyHost((s) => s.seed);
  useEffect(() => {
    if (!seed) return;
    if (seed.layoutId !== layoutId) return void setLayoutId(seed.layoutId);
    if (!marks.length) return;
    setFrames({ key: resultKey, byMark: seed.frames(marks) });
    useAccuracyHost.setState({ seed: null });
  }, [seed, marks, resultKey, layoutId]);

  // One tick every SAMPLE_PERIOD_MS: the live reading, and a frame for the mark that records.
  const [live, setLive] = useState<LiveReading>(() => readLive(useRobot.getState(), topic, frameSetting, S));
  const [progress, setProgress] = useState<{ markId: string; samples: number; frames: number } | null>(null);
  const rec = useRef<Recording | null>(null);
  const topicRef = useRef(topic);
  topicRef.current = topic;
  const keyRef = useRef(resultKey);
  keyRef.current = resultKey;
  const marksRef = useRef(marks);
  marksRef.current = marks;
  /** The one-person flow's tick (waiting for a steady pose), set every render. */
  const flowTick = useRef<((r: LiveReading) => void) | null>(null);
  /** The one-person flow's end of a recording (its samples), set every render. */
  const flowRecorded = useRef<((markId: string, samples: number) => void) | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      const r = readLive(useRobot.getState(), topicRef.current, frameSetting, S);
      setLive((prev) => (liveKey(prev) === liveKey(r) ? prev : r));
      flowTick.current?.(r);
      const cur = rec.current;
      if (!cur) return;
      const kind = classifyFrame(r.state === 'fresh', r.ts, cur.lastTs);
      if (kind === 'sample') {
        cur.frames.push(r.pose);
        cur.lastTs = r.ts;
      } else if (kind === 'drop') cur.frames.push(null);
      const samples = cur.frames.filter((f) => f != null).length;
      if (samples >= cur.want || cur.frames.length >= cur.limit) {
        rec.current = null;
        setProgress(null);
        const done = cur.frames.slice();
        const key = keyRef.current;
        setFrames((prev) => ({ key, byMark: { ...(prev.key === key ? prev.byMark : {}), [cur.markId]: done } }));
        // Next: the mark after this one.
        const list = marksRef.current;
        const at = list.findIndex((m) => m.id === cur.markId);
        if (at >= 0 && at + 1 < list.length) setSelected(at + 1);
        flowRecorded.current?.(cur.markId, done.filter((f) => f != null).length);
      } else {
        setProgress({ markId: cur.markId, samples, frames: cur.frames.length });
      }
    }, SAMPLE_PERIOD_MS);
    return () => window.clearInterval(id);
  }, [frameSetting, S]);

  // Changing the layout, tag, or marks stops a recording.
  useEffect(() => {
    rec.current = null;
    setProgress(null);
    const f = flowRef.current;
    if (f && (f.phase === 'settling' || f.phase === 'recording')) endFlow('stopped', RECORD_STOPPED);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultKey, distText, angleText]);

  // ---------------------------------------------------------------------------------------------- Record in 5 s
  // Record in 5 s: a countdown (step out of view), then wait for a steady vision pose, record, chime, and select the next mark.
  const countdown = useCountdown();
  const [flow, setFlowState] = useState<Flow | null>(null);
  const flowRef = useRef<Flow | null>(null);
  const setFlow = (f: Flow | null) => {
    flowRef.current = f;
    setFlowState(f);
  };
  const obsRef = useRef<PoseObs[]>([]);
  const readyKey = useRef<string | null>(null);
  /** The dialog's content, and where the focus was when Record in 5 s was pressed (it goes back there after the run view). */
  const accRef = useRef<HTMLDivElement>(null);
  const flowFocus = useRef<HTMLElement | null>(null);

  /** Why the last Record in 5 s did not record (kept beside the marks after the run view closes); null after a recording. */
  const [lastNote, setLastNote] = useState<{ end: RunViewState; text: string } | null>(null);

  function endFlow(end: RunViewState, reason: string | null) {
    const f = flowRef.current;
    if (!f || f.phase === 'ended') return;
    setFlow({ ...f, phase: 'ended', end, reason });
    // a cancel or stop the person pressed needs no note; a fault or a refusal stays beside the marks
    setLastNote(end === 'done' || !reason || reason === RECORD_CANCELLED || reason === RECORD_STOPPED ? null : { end, text: reason });
    // a canceled countdown already played its cue (useCountdown)
    if (end !== 'cancelled') playCue(end === 'done' ? 'done' : end === 'fault' ? 'fault' : 'stopped', getRunSettings());
  }

  /** Esc, STOP, or a change of marks during the wait or the recording: nothing is kept for the mark. */
  function stopFlow() {
    const f = flowRef.current;
    if (!f) return;
    if (f.phase === 'counting') {
      countdown.cancel();
      return;
    }
    if (f.phase !== 'settling' && f.phase !== 'recording') return;
    rec.current = null;
    setProgress(null);
    endFlow('stopped', RECORD_STOPPED);
  }

  function dismissFlow() {
    const f = flowRef.current;
    if (f && (f.phase === 'settling' || f.phase === 'recording')) return;
    if (f?.phase === 'counting') countdown.cancel();
    setFlow(null);
    countdown.reset();
  }

  /** The start gate: asked at the click, every second, and again at 0 (focus included). */
  function flowGate(markId: string): string | null {
    if (useRobot.getState().status !== 'connected') return 'The robot is not connected.';
    if (!marksRef.current.some((x) => x.id === markId)) return `The marks changed. Press Record in ${RECORD_COUNTDOWN_S} s again.`;
    if (typeof document !== 'undefined' && !startFocusOk(document)) return REFUSE_FOCUS;
    return null;
  }

  function startFlow(m: Mark, startKey: string | null) {
    if (flowRef.current || rec.current || !tag) return;
    const title = markFloorWords(m, tag.id);
    setLastNote(null);
    flowFocus.current = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    setFlow({ markId: m.id, title, phase: 'counting', want });
    countdown.start({
      seconds: RECORD_COUNTDOWN_S,
      gate: () => flowGate(m.id),
      label: title,
      instruction: RECORD_INSTRUCTION,
      startKey,
      onFire: () => {
        const f = flowRef.current;
        if (!f || f.phase !== 'counting') return;
        obsRef.current = [];
        setFlow({ ...f, phase: 'settling', settleAt: performance.now() });
      },
    });
  }

  // A canceled countdown (an input, the gate, or a refusal at the click) shows as ended.
  useEffect(() => {
    const f = flowRef.current;
    if (countdown.state !== 'cancelled' || f?.phase !== 'counting') return;
    const why = countdown.reason;
    endFlow('cancelled', !why || why === CANCELLED_TEXT ? RECORD_CANCELLED : why);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown.state, countdown.reason]);

  // Waiting for a steady pose: each tick adds a reading; steady for 1 s starts the recording.
  flowTick.current = (r: LiveReading) => {
    const f = flowRef.current;
    if (!f || f.phase !== 'settling') return;
    const now = performance.now();
    const mark = marksRef.current.find((x) => x.id === f.markId);
    if (!mark) {
      endFlow('stopped', `The marks changed. Press Record in ${RECORD_COUNTDOWN_S} s again.`);
      return;
    }
    const rule = steadyRuleFor(mark.distanceIn);
    obsRef.current = trimObs([...obsRef.current, { t: now, pose: r.state === 'fresh' ? r.pose : null }], now, rule);
    if (steadyPose(obsRef.current, now, rule)) {
      rec.current = { markId: mark.id, frames: [], want: f.want, limit: f.want * FRAMES_PER_SAMPLE_LIMIT };
      setProgress({ markId: mark.id, samples: 0, frames: 0 });
      setFlow({ ...f, phase: 'recording' });
    } else if (now - (f.settleAt ?? now) > STEADY_LIMIT_MS) {
      endFlow('fault', NOT_STEADY_TEXT);
    }
  };

  // The recording of the flow's mark finished: chime and say what is next (the next mark is already selected).
  flowRecorded.current = (markId: string, samples: number) => {
    const f = flowRef.current;
    if (!f || f.phase !== 'recording' || f.markId !== markId) return;
    if (samples < MIN_SAMPLES) {
      // the tick already selected the next mark: select this one again, so the highlighted button records it
      const again = marksRef.current.findIndex((x) => x.id === markId);
      if (again >= 0) setSelected(again);
      endFlow('fault', `Only ${plural(samples, 'frame')} had a vision pose. Check that the camera sees the tag, then record this mark again.`);
      return;
    }
    const list = marksRef.current;
    const at = list.findIndex((x) => x.id === markId);
    const next = at >= 0 ? list.slice(at + 1).find((x) => !byMarkRef.current[x.id]) : undefined;
    if (next) setSelected(list.indexOf(next));
    endFlow('done', `Recorded ${samples} samples.${next && tag ? ` Next: ${markFloorWords(next, tag.id)}.` : ''}`);
  };

  // While the run view is open, Esc stops the wait or the recording (the countdown has its own cancel inputs).
  const flowPhase = flow?.phase;
  useEffect(() => {
    if (flowPhase !== 'settling' && flowPhase !== 'recording') return;
    const onKey = (e: KeyboardEvent) => {
      if (isEscKey(e.key)) stopFlow();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowPhase]);

  // The run view covers the window, so the dialog under it (a portal outside #root, which the run view makes inert) is
  // inert too while it is open: Tab cannot reach the dialog behind it.  Afterward the focus goes back to the mark's button.
  const flowOpen = flow != null;
  useEffect(() => {
    if (!flowOpen) return;
    const backdrop = accRef.current?.closest<HTMLElement>('.modal-backdrop');
    if (!backdrop) return;
    const had = backdrop.hasAttribute('inert');
    backdrop.setAttribute('inert', '');
    return () => {
      if (!had) backdrop.removeAttribute('inert');
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected) return;
      const back = flowFocus.current;
      const target = back && back.isConnected && !back.closest('[inert]') && !(back as HTMLButtonElement).disabled ? back : accRef.current?.closest<HTMLElement>('.modal');
      target?.focus({ preventScroll: true });
    };
  }, [flowOpen]);

  // The ended view closes by itself after a moment.
  useEffect(() => {
    if (flowPhase !== 'ended') return;
    const h = setTimeout(() => dismissFlow(), RUN_LINGER_MS);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowPhase]);

  /** While the run view is open, Esc belongs to it (it stops, cancels, or closes the view), not to the dialog. */
  const closeDialog = () => {
    if (flowRef.current) return;
    onClose();
  };

  const stopRecording = () => {
    if (flowRef.current) {
      stopFlow();
      return;
    }
    rec.current = null;
    setProgress(null);
  };

  const stats: Record<string, MarkStats> = useMemo(() => {
    const out: Record<string, MarkStats> = {};
    for (const m of marks) if (byMark[m.id]) out[m.id] = markStats(m, byMark[m.id]);
    return out;
  }, [marks, byMark]);
  const results = useMemo(() => marks.filter((m) => stats[m.id]).map((m) => ({ mark: m, stats: stats[m.id] })), [marks, stats]);
  const fit = useMemo(() => fitDistanceScale(results), [results]);
  const kd = suggestionKd(fit);
  const suggestion = useMemo(() => suggestStdDevs(results, kd), [results, kd]);
  const byMarkRef = useRef(byMark);
  byMarkRef.current = byMark;
  const allDone = marks.length > 0 && marks.every((m) => stats[m.id]?.enough);
  const half = S / 2;

  const markStatus = (m: Mark): StatusView => {
    if (progress?.markId === m.id) return { icon: 'record', kind: 'info', text: `Recording: ${progress.samples} of ${want}` };
    const s = stats[m.id];
    if (!s) return { icon: 'minus', kind: 'off', text: 'Not recorded' };
    if (!s.enough) return { icon: 'alert', kind: 'warn', text: `Too few samples (${s.samples})` };
    return { icon: 'check', kind: 'ok', text: 'Done' };
  };

  const exportCsv = () => {
    if (!tag || !results.length) return;
    const text = accuracyCsv(layout.name, tag.id, marks, stats, suggestion, kd, fit.ok);
    saveTextFile(`vision-accuracy-tag${tag.id}-${fileStamp()}.csv`, text, [{ name: 'CSV', extensions: ['csv'] }], 'text/csv').then(
      (path) => {
        if (path) notify(path === 'download' ? 'Downloaded the accuracy test CSV.' : `Saved ${path}.`, 'ok');
      },
      (e) => notifyError('Could not save the CSV file', e),
    );
  };
  const snippet = suggestion ? [stdDevSnippet(suggestion), ...(fit.ok ? [distanceScaleSnippet(fit.kdIn2)] : [])].join('\n') : '';
  const copySnippet = () => {
    if (!snippet) return;
    navigator.clipboard.writeText(snippet).then(
      () => notify(fit.ok ? 'Copied the visionStdDevs and distanceScaleIn2 lines.' : 'Copied the visionStdDevs line.', 'ok'),
      (e) => notifyError(fit.ok ? 'Could not copy the lines' : 'Could not copy the line', e),
    );
  };

  const status = liveStatus(live);
  const recording = progress != null || flow != null;
  // a fresh vision pose too (the rule a recorded frame uses), so a press never starts a countdown that cannot record
  const waitingPose = connected && live.state !== 'noTopic' && !poseReady(live.state);
  const canRecord = connected && live.state !== 'noTopic' && !waitingPose && !recording && !!sel;
  const [details, setDetails] = useState(false);
  const allDistances = isAllDistances(dist.values);
  /** Distances typed under Details that are neither preset: More marks would replace them, so it is off. */
  const ownDistances = !allDistances && !isFewDistances(dist.values);
  const odoOff = sel && live.odo ? Math.hypot(live.odo[0] - sel.x, live.odo[1] - sel.y) : null;
  const summary = !tag
    ? null
    : allDone
      ? { icon: 'check' as const, kind: 'ok' as const, text: 'Done: every mark has a result.' }
      : results.some((r) => !r.stats.enough)
        ? { icon: 'alert' as const, kind: 'warn' as const, text: `Too few samples at ${results.filter((r) => !r.stats.enough).length} of the marks: record them again (at least ${MIN_SAMPLES}).` }
        : null;

  return (
    <Modal
      title="Accuracy test"
      onClose={closeDialog}
      width="min(1040px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          <button type="button" className="btn" onClick={() => setFrames({ key: resultKey, byMark: {} })} disabled={!results.length || recording}>
            <Icon name="undo" size={14} /> Clear results
          </button>
          <button type="button" className="btn" onClick={exportCsv} disabled={!results.length}>
            <Icon name="download" size={14} /> Export CSV
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="vp-acc" data-vp="accuracy-test" ref={accRef}>
        <section className="vp-acc-setup" aria-label="Test setup">
          <div className="vp-acc-field">
            <label className="label" htmlFor={`${uid}-layout`}>
              Layout
            </label>
            <select id={`${uid}-layout`} className="select" value={layoutId} disabled={recording} onChange={(e) => setLayoutId(e.target.value as TagLayoutId)}>
              {TAG_LAYOUT_IDS.map((id) => {
                const l = tagLayout(id) as TagLayout;
                return (
                  <option key={id} value={id}>
                    {l.season === 'any' ? `${l.name} (SDK samples)` : `${l.name} (${l.season})`}
                  </option>
                );
              })}
            </select>
          </div>
          <div className="vp-acc-field">
            <label className="label" htmlFor={`${uid}-tag`}>
              Tag
            </label>
            <select id={`${uid}-tag`} className="select" value={tag?.id ?? ''} disabled={!tags.length || recording} onChange={(e) => setTagId(Number(e.target.value))}>
              {tags.length === 0 && <option value="">No tag with a field pose</option>}
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  Tag {t.id}
                </option>
              ))}
            </select>
          </div>
          <div className="vp-acc-field">
            <label className="label" htmlFor={`${uid}-topic`}>
              Vision pose
            </label>
            {poseTopics.length > 1 ? (
              <select id={`${uid}-topic`} className="select" value={topic ?? ''} disabled={recording} onChange={(e) => setTopicChoice(e.target.value)}>
                {poseTopics.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            ) : (
              <span id={`${uid}-topic`} className="mono vp-acc-topic">
                {topic ?? 'None (role visionPose)'}
              </span>
            )}
          </div>
        </section>
        <details className="sp-details vp-acc-details" open={details} onToggle={(e) => setDetails((e.target as HTMLDetailsElement).open)}>
          <summary>Details</summary>
          <div className="sp-details-body vp-acc-setup">
            <div className="vp-acc-field">
              <label className="label" htmlFor={`${uid}-dist`}>
                Distances (in)
              </label>
              <input
                id={`${uid}-dist`}
                className="input small mono"
                value={distText}
                disabled={recording}
                aria-invalid={dist.problems.length ? true : undefined}
                aria-describedby={dist.problems.length ? `${uid}-dist-err` : undefined}
                onChange={(e) => setDistText(e.target.value)}
              />
            </div>
            <div className="vp-acc-field">
              <label className="label" htmlFor={`${uid}-ang`}>
                Angles off the tag (°)
              </label>
              <input
                id={`${uid}-ang`}
                className="input small mono"
                value={angleText}
                disabled={recording}
                aria-invalid={angles.problems.length ? true : undefined}
                aria-describedby={angles.problems.length ? `${uid}-ang-err` : undefined}
                onChange={(e) => setAngleText(e.target.value)}
              />
            </div>
            <div className="vp-acc-field">
              <label className="label" htmlFor={`${uid}-n`}>
                Samples per mark
              </label>
              <input
                id={`${uid}-n`}
                className="input small mono"
                inputMode="numeric"
                value={samplesText}
                disabled={recording}
                aria-invalid={samplesBad ? true : undefined}
                aria-describedby={samplesBad ? `${uid}-n-err` : undefined}
                onChange={(e) => setSamplesText(e.target.value)}
              />
            </div>
            <p className="hint vp-acc-note vp-acc-span">Positions are in Kinetic&apos;s FTC frame, inches from the field center.</p>
          </div>
        </details>
        {(dist.problems.length > 0 || angles.problems.length > 0 || samplesBad || tooMany) && (
          <div className="vp-acc-problems">
            {dist.problems.length > 0 && (
              <p id={`${uid}-dist-err`} className="hint text-stop">
                <span aria-hidden>✕ </span>
                {dist.problems[0]}
              </p>
            )}
            {angles.problems.length > 0 && (
              <p id={`${uid}-ang-err`} className="hint text-stop">
                <span aria-hidden>✕ </span>
                {angles.problems[0]}
              </p>
            )}
            {samplesBad && (
              <p id={`${uid}-n-err`} className="hint text-stop">
                <span aria-hidden>✕ </span>
                Samples per mark must be a whole number from {SAMPLES_RANGE.min} to {SAMPLES_RANGE.max}; {DEFAULT_SAMPLES} is used until then.
              </p>
            )}
            {tooMany && (
              <p className="hint text-stop">
                <span aria-hidden>✕ </span>
                The test holds up to {MAX_MARKS} marks; the first {MAX_MARKS} are used.
              </p>
            )}
          </div>
        )}

        <section className="vp-acc-live" aria-label="Live vision pose">
          <div className="vp-acc-state">
            {/* Only the states are announced; the age (it changes every half second) is outside the live region. */}
            <span aria-live="polite" className="vp-acc-state">
              <StatusBadge s={!connected ? { icon: 'x', kind: 'off', text: 'Not connected' } : status} />
              {summary && <StatusBadge s={summary} />}
            </span>
            {connected && live.state === 'stale' && live.ageMs != null && <span className="hint mono">{fmt(live.ageMs / 1000, 1)} s old</span>}
          </div>
          <p className="hint vp-acc-note">
            {live.pose ? `Vision pose: x ${fmt(live.pose[0])}, y ${fmt(live.pose[1])} in, heading ${fmt(deg(live.pose[2]), 0)}°. ` : ''}
            {live.odo ? `Robot (odometry): x ${fmt(live.odo[0])}, y ${fmt(live.odo[1])} in, heading ${fmt(deg(live.odo[2]), 0)}°` : ''}
            {live.odo && odoOff != null && sel && tag ? `, ${fmt(odoOff)} in from the selected mark.` : live.odo ? '.' : ''}
          </p>
          <p className="hint vp-acc-note">
            {isSim
              ? `Drive the robot onto the mark, facing the tag, and press Record in ${RECORD_COUNTDOWN_S} s.`
              : `Put the robot on the mark, facing the tag, and press Record in ${RECORD_COUNTDOWN_S} s. It records once the vision pose holds still.`}
          </p>
        </section>

        {!tag ? (
          <p className="hint vp-acc-note">
            <span aria-hidden>✕ </span>
            {layout.name} has no tag with a field pose. Pick another layout, or add the tags you measured in the tag map.
          </p>
        ) : (
          <>
            <section className="col" aria-labelledby={`${uid}-marks`} style={{ gap: 'var(--space-2)' }}>
              <div className="vp-acc-head">
                <h3 id={`${uid}-marks`} className="vp-acc-title">
                  Marks for tag {tag.id}{' '}
                  <span className="hint vp-acc-tagpos">
                    (tag at x {fmt(tag.x)}, y {fmt(tag.y)} in, facing {fmt(tag.yawDeg, 0)}°)
                  </span>
                </h3>
                <button
                  type="button"
                  className="btn small"
                  aria-pressed={allDistances}
                  disabled={recording || ownDistances}
                  onClick={() => setDistText((allDistances ? FEW_DISTANCES_IN : DEFAULT_DISTANCES_IN).join(', '))}
                  title={
                    ownDistances
                      ? 'Your own distances under Details are in use'
                      : allDistances
                        ? `Back to ${FEW_DISTANCES_IN.length} distances`
                        : `Record at all ${DEFAULT_DISTANCES_IN.length} distances`
                  }
                >
                  <Icon name={allDistances ? 'check' : 'plus'} size={14} /> More marks
                </button>
              </div>
              <div className="table-box vp-acc-table" tabIndex={0} role="region" aria-labelledby={`${uid}-marks`}>
                <table className="table vp-acc-grid">
                  <thead>
                    <tr>
                      <th scope="col">Mark</th>
                      {details && <th scope="col">Place at (in)</th>}
                      {details && <th scope="col">Heading</th>}
                      <th scope="col">Status</th>
                      <th scope="col">
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {marks.map((m, i) => {
                      const on = markOnField(m, half);
                      const isSel = sel?.id === m.id;
                      return (
                        <tr key={m.id} aria-current={isSel ? 'step' : undefined} className={isSel ? 'vp-acc-current' : undefined}>
                          <td>
                            {isSel && (
                              <span className="vp-acc-here" aria-hidden>
                                <Icon name="arrowRight" size={12} />
                              </span>
                            )}
                            {markFloorWords(m, tag.id)}
                            {!on && (
                              <>
                                {' '}
                                <span className="badge warn">
                                  <Icon name="alert" size={12} /> Off the field
                                </span>
                              </>
                            )}
                          </td>
                          {details && (
                            <td className="mono">
                              x {fmt(m.x)}, y {fmt(m.y)}
                            </td>
                          )}
                          {details && <td className="mono">{fmt(deg(m.headingRad), 0)}°</td>}
                          <td>
                            <StatusBadge s={markStatus(m)} />
                          </td>
                          <td>
                            {progress?.markId === m.id ? (
                              <button type="button" className="btn small" onClick={stopRecording}>
                                <Icon name="stop" size={14} /> Stop
                              </button>
                            ) : (
                              <div className="vp-acc-action">
                                <button
                                  type="button"
                                  className={`btn small${isSel ? ' primary' : ''}`}
                                  aria-disabled={!canRecord || undefined}
                                  onKeyDown={(e) => (readyKey.current = e.key)}
                                  onClick={(e) => {
                                    if (!canRecord) return; // off by aria-disabled, so a focused button keeps the focus
                                    setSelected(i);
                                    startFlow(m, e.detail === 0 && readyKey.current === 'Enter' ? 'Enter' : null);
                                  }}
                                  aria-label={`${recordLabel(!!stats[m.id])}: ${want} samples at ${markFloorWords(m, tag.id)}`}
                                  aria-describedby={waitingPose && isSel && !recording ? `${uid}-wait` : undefined}
                                  title={waitingPose && !recording ? WAITING_POSE_TEXT : undefined}
                                >
                                  <Icon name="record" size={14} /> {recordLabel(!!stats[m.id])}
                                </button>
                                {/* the reason beside the selected mark's button only, so the column stays quiet; its space
                                    stays while the pose comes and goes, so the table never jumps */}
                                {isSel && (
                                  <span id={`${uid}-wait`} className="hint vp-acc-wait" aria-hidden={waitingPose && !recording ? undefined : true}>
                                    {WAITING_POSE_TEXT}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {/* Why the last Record in 5 s kept nothing, after its run view closed (cleared by the next one). */}
              {lastNote && !flow && (
                <Callout kind={lastNote.end === 'fault' ? 'warn' : 'info'} icon={lastNote.end === 'fault' ? 'alert' : 'info'} role="status">
                  {lastNote.text}
                </Callout>
              )}
            </section>

            <section className="col" aria-labelledby={`${uid}-res`} style={{ gap: 'var(--space-2)' }}>
              <h3 id={`${uid}-res`} className="vp-acc-title">
                Results
              </h3>
              {results.length === 0 ? (
                <p className="hint vp-acc-note">No mark recorded yet. Each recorded mark adds a row here.</p>
              ) : (
                <div className="table-box vp-acc-table" tabIndex={0} role="region" aria-labelledby={`${uid}-res`} data-vp="accuracy-results">
                  <table className="table vp-acc-grid">
                    <thead>
                      <tr>
                        <th scope="col">Mark</th>
                        <th scope="col">Samples</th>
                        <th scope="col">Dropout</th>
                        <th scope="col">Bias</th>
                        <th scope="col">Std dev</th>
                        <th scope="col">Expected error (estimate)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map(({ mark: m, stats: s }) => (
                        <tr key={m.id}>
                          <td>
                            {markFloorWords(m, tag.id)}
                            {!s.enough && (
                              <>
                                {' '}
                                <span className="badge warn">
                                  <Icon name="alert" size={12} /> Too few
                                </span>
                              </>
                            )}
                          </td>
                          <td className="mono vp-acc-nowrap">
                            {s.samples} of {s.frames}
                          </td>
                          <td className="mono vp-acc-nowrap">{fmt(s.dropout * 100, 0)}%</td>
                          <td className="mono">
                            x {fmt(s.bias.xIn, 2)}, y {fmt(s.bias.yIn, 2)} in; heading {fmt(deg(s.bias.headingRad), 1)}°
                          </td>
                          <td className="mono">
                            x {fmt(s.sd.xIn, 2)}, y {fmt(s.sd.yIn, 2)} in; heading {fmt(deg(s.sd.headingRad), 1)}°
                          </td>
                          <td className="mono">{fmt(expectedError(m.distanceIn).totalIn, 2)} in</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="hint vp-acc-note">
                Bias is the mean vision pose minus the mark; std dev is its spread; dropout is the share of frames with no valid
                vision pose. The expected error is the pinhole estimate from 1 px of tag size and 1° of bearing (an estimate, not a
                measurement).
              </p>
            </section>

            <section className="vp-acc-suggest" aria-labelledby={`${uid}-sug`}>
              <h3 id={`${uid}-sug`} className="vp-acc-title">
                Suggested estimator std devs
              </h3>
              {suggestion ? (
                <>
                  <p className="vp-acc-note">
                    x {suggestion.xIn} in, y {suggestion.yIn} in, heading {suggestion.headingRad} rad, from {suggestion.marks} mark
                    {suggestion.marks === 1 ? '' : 's'}.
                  </p>
                  <p className="vp-acc-note" data-vp="accuracy-fit">
                    {fitWords(fit)}
                  </p>
                  <div className="vp-acc-code">
                    <code className="mono">{snippet}</code>
                    <button type="button" className="btn small" onClick={copySnippet}>
                      <Icon name="copy" size={14} /> Copy
                    </button>
                  </div>
                </>
              ) : (
                <p className="hint vp-acc-note">Record at least one mark with {MIN_SAMPLES} or more samples to get a suggestion.</p>
              )}
              <p className="hint vp-acc-note">
                Each mark&apos;s error (bias and std dev together) is divided by the estimator&apos;s distance factor, 1 + d²/kd, using the
                mark&apos;s distance as the tag range; the suggestion is their root mean square, for one tag in view. The estimator scales
                it by multiTagScale when it sees two or more tags. The distance scale kd is fitted from the marks&apos; position error
                against d² when their distances span at least {FIT_MIN_SPAN_IN} in and the error grows with distance as the model
                expects; otherwise it is the default,{' '}
                {`${kdWords(ESTIMATOR_KD_IN2)} (a factor of ${fmt(distanceFactor(60), 2)} at 60 in).`}
              </p>
            </section>
          </>
        )}
      </div>
      {flow && (
        <RunOverlay
          mode="full"
          state={flowViewState(flow)}
          title={flow.title}
          instruction={
            flow.phase === 'counting' ? RECORD_INSTRUCTION : flow.phase === 'settling' ? SETTLE_INSTRUCTION : flow.phase === 'recording' ? RECORDING_INSTRUCTION : undefined
          }
          keyNumber={flow.phase === 'recording' && progress?.markId === flow.markId ? `${progress.samples} of ${flow.want}` : null}
          secondsLeft={countdown.secondsLeft}
          legend="hand"
          reason={flow.phase === 'ended' ? (flow.reason ?? null) : null}
          graph={false}
          onStop={stopFlow}
          onDismiss={dismissFlow}
        />
      )}
    </Modal>
  );
}

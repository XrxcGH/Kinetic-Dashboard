// Vision accuracy test (VISION-TOOLS-SPEC §4.6 and §9 V20; item 7c plan S26): pick a tag layout, a tag, and marks in
// front of it (default 24, 48, 72, and 96 in at 0 and 30 degrees), place the robot on each mark, and record N frames of
// the robot's vision pose (role visionPose).  It shows bias, std dev, and dropout per mark next to the §10 pinhole
// estimate, suggests std devs for KineticPoseEstimator.visionStdDevs, and exports the table as CSV (lib/files
// saveTextFile).  The math is tuning/visionAccuracy.ts (pure).
//
// Layout: the active season pack's tagLayout, else its field preset's (field/tagLayouts.ts defaultTagLayoutId), shown in
// Kinetic's FTC frame with the team-measured tags from the tag map, as TagMapEditor.tsx does.  The vision pose is turned
// into the FTC frame from its topic's frame (the Field widget's frame setting when the topic names none).
//
// Placing the robot: on a robot, the student puts it on the mark, facing the tag, and presses Ready.  The simulator's
// simDrag command (hello.features.simDrag) holds a mechanism, not the robot, so in the simulator the student drives the
// robot to the mark too; the robot readout (odometry) says how far it is from the mark.
//
// The UI audit fills the dialog with made-up frames through accuracyAuditSeed.dev.ts (dev builds, while
// globalThis.__kineticAudit is set): nothing moves the robot and nothing is written.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { Modal } from '../../components/Modal';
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
import { mainPoseTopic } from '../../robot/poseRank';
import { robotNowMs, useRobot, type RobotStore } from '../../robot/store';
import {
  ANGLE_RANGE_DEG,
  DEFAULT_ANGLES_DEG,
  DEFAULT_DISTANCES_IN,
  DEFAULT_SAMPLES,
  DISTANCE_RANGE_IN,
  FRAMES_PER_SAMPLE_LIMIT,
  MAX_MARKS,
  MIN_SAMPLES,
  SAMPLES_RANGE,
  SAMPLE_PERIOD_MS,
  accuracyCsv,
  buildMarks,
  classifyFrame,
  distanceFactor,
  expectedError,
  markOnField,
  markStats,
  parseNumberList,
  stdDevSnippet,
  suggestStdDevs,
  type FrameSample,
  type Mark,
  type MarkStats,
  type TagSpot,
} from '../../tuning/visionAccuracy';
import { MEGATAG_FALLBACK_NAMES, cameraPoseStale, isZeroPose, poseOf } from './megaTag';
import { fieldSizeOf, resolveFieldConfig, topicFrameOf, type FrameSetting } from '../../widgets/special/fieldConfig';
import './vision.css';

if (import.meta.env.DEV) void import('./accuracyAuditSeed.dev');

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openAccuracyTest`). */
export const ACCURACY_TEST_TOOL = {
  id: 'accuracyTest',
  label: 'Accuracy test',
  hint: 'Place the robot at marks in front of a tag, record its vision pose, and get the error at each distance and suggested estimator std devs.',
} as const;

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
const deg = (r: number) => (r * 180) / Math.PI;
const markLabel = (m: Pick<Mark, 'distanceIn' | 'angleDeg'>) => `${m.distanceIn} in at ${m.angleDeg}°`;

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

  const [layoutId, setLayoutId] = useState<TagLayoutId>(() => defaultTagLayoutId(season.pack?.tagLayout, fieldPreset(season.pack?.fieldPreset)?.tagLayout));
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

  const [distText, setDistText] = useState(DEFAULT_DISTANCES_IN.join(', '));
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
  useEffect(() => {
    const id = window.setInterval(() => {
      const r = readLive(useRobot.getState(), topicRef.current, frameSetting, S);
      setLive((prev) => (liveKey(prev) === liveKey(r) ? prev : r));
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
  }, [resultKey, distText, angleText]);

  const startRecording = (m: Mark) => {
    rec.current = { markId: m.id, frames: [], want, limit: want * FRAMES_PER_SAMPLE_LIMIT };
    setProgress({ markId: m.id, samples: 0, frames: 0 });
  };
  const stopRecording = () => {
    rec.current = null;
    setProgress(null);
  };

  const stats: Record<string, MarkStats> = useMemo(() => {
    const out: Record<string, MarkStats> = {};
    for (const m of marks) if (byMark[m.id]) out[m.id] = markStats(m, byMark[m.id]);
    return out;
  }, [marks, byMark]);
  const results = useMemo(() => marks.filter((m) => stats[m.id]).map((m) => ({ mark: m, stats: stats[m.id] })), [marks, stats]);
  const suggestion = useMemo(() => suggestStdDevs(results), [results]);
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
    const text = accuracyCsv(layout.name, tag.id, marks, stats, suggestion);
    saveTextFile(`vision-accuracy-tag${tag.id}-${fileStamp()}.csv`, text, [{ name: 'CSV', extensions: ['csv'] }], 'text/csv').then(
      (path) => {
        if (path) notify(path === 'download' ? 'Downloaded the accuracy test CSV.' : `Saved ${path}.`, 'ok');
      },
      (e) => notifyError('Could not save the CSV file', e),
    );
  };
  const snippet = suggestion ? stdDevSnippet(suggestion) : '';
  const copySnippet = () => {
    if (!snippet) return;
    navigator.clipboard.writeText(snippet).then(
      () => notify('Copied the visionStdDevs line.', 'ok'),
      (e) => notifyError('Could not copy the line', e),
    );
  };

  const status = liveStatus(live);
  const recording = progress != null;
  const canRecord = connected && live.state !== 'noTopic' && !recording && !!sel;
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
      onClose={onClose}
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
      <div className="vp-acc" data-vp="accuracy-test">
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
        </section>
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
            {live.odo && odoOff != null && sel ? `, ${fmt(odoOff)} in from the ${markLabel(sel)} mark.` : live.odo ? '.' : ''}
          </p>
          <p className="hint vp-acc-note">
            {isSim
              ? 'In the simulator, drive the robot onto the mark, facing the tag, then press Ready. '
              : 'Put the robot on the mark with its center over the spot and facing the tag, then press Ready. '}
            Keep it still while it records; frames with no vision pose count as dropout. Positions are in Kinetic&apos;s FTC frame,
            inches from the field center.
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
              <h3 id={`${uid}-marks`} className="vp-acc-title">
                Marks for tag {tag.id}{' '}
                <span className="hint vp-acc-tagpos">
                  (tag at x {fmt(tag.x)}, y {fmt(tag.y)} in, facing {fmt(tag.yawDeg, 0)}°)
                </span>
              </h3>
              <div className="table-box vp-acc-table" tabIndex={0} role="region" aria-labelledby={`${uid}-marks`}>
                <table className="table vp-acc-grid">
                  <thead>
                    <tr>
                      <th scope="col">Mark</th>
                      <th scope="col">Place at (in)</th>
                      <th scope="col">Heading</th>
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
                            {markLabel(m)}
                          </td>
                          <td className="mono">
                            x {fmt(m.x)}, y {fmt(m.y)}
                            {!on && (
                              <>
                                {' '}
                                <span className="badge warn">
                                  <Icon name="alert" size={12} /> Off the field
                                </span>
                              </>
                            )}
                          </td>
                          <td className="mono">{fmt(deg(m.headingRad), 0)}°</td>
                          <td>
                            <StatusBadge s={markStatus(m)} />
                          </td>
                          <td>
                            {progress?.markId === m.id ? (
                              <button type="button" className="btn small" onClick={stopRecording}>
                                <Icon name="stop" size={14} /> Stop
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={`btn small${isSel ? ' primary' : ''}`}
                                disabled={!canRecord}
                                onClick={() => {
                                  setSelected(i);
                                  startRecording(m);
                                }}
                                aria-label={`${stats[m.id] ? 'Record again' : 'Ready'}: record ${want} samples at ${markLabel(m)}`}
                              >
                                <Icon name="record" size={14} /> {stats[m.id] ? 'Record again' : 'Ready'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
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
                            {markLabel(m)}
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
                Each mark&apos;s error (bias and std dev together) is divided by the estimator&apos;s distance factor, 1 + d²/kd with kd =
                46,500 in² ({fmt(distanceFactor(60), 2)} at 60 in), using the mark&apos;s distance as the tag range; the suggestion is
                their root mean square, for one tag in view. The estimator scales it by multiTagScale when it sees two or more tags.
              </p>
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}

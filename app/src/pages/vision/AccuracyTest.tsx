// Vision accuracy test: pick a tag layout, a tag, and marks in front of it, place the robot on each mark, and record N
// frames of the robot's vision pose (role visionPose).  It shows bias, std dev, and dropout per mark next to the pinhole
// estimate, suggests std devs for KineticPoseEstimator.visionStdDevs, and exports the table as CSV.  The math is
// tuning/visionAccuracy.ts (pure).
//
// Layout: the active season pack's tagLayout, else its field preset's (lib/season.ts seasonTagList), shown in
// Kinetic's FTC frame with the team-measured tags from the tag map, as TagMapEditor.tsx does.  The vision pose is turned
// into the FTC frame from its topic's frame (the Field widget's frame setting when the topic names none).
//
// Placing the robot: the student puts it on the mark, facing the tag.  The simulator's simDrag command holds a mechanism,
// not the robot, so in the simulator the student drives the robot to the mark too; the robot readout (odometry) says how
// far it is from the mark.
//
// The UI audit fills the dialog with made-up frames through accuracyAuditSeed.dev.ts (dev builds, while
// globalThis.__kineticAudit is set): nothing moves the robot and nothing is written.
//
// One person: 4 marks by default ("More marks" adds the rest), each in floor words (x and y under Details).  Each mark's
// button, "Record in 5 s", counts down (any key or click cancels it), then waits until the vision pose is steady
// (accuracyFlow.ts steadyPose), records, chimes, and selects the next mark.  The run view (RunOverlay) shows each step
// from across the room; while it is open, Esc stops it instead of closing the dialog.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { Modal } from '../../components/Modal';
import { Callout } from '../../components/pageKit';
import { Icon } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { resolveRoleTopic } from '@shared/protocol';
import { OWN_TAGS, TAG_LAYOUT_IDS, tagFacing, tagLayout, type TagLayout, type TagLayoutId } from '../../field/tagLayouts';
import { fileStamp, saveTextFile } from '../../lib/files';
import { savedTags, seasonTagList, useActiveSeason, useFieldDefaults } from '../../lib/season';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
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
  distanceScaleSnippet,
  fitDistanceScale,
  markOnField,
  markStats,
  parseNumberList,
  forMegaTag2,
  stdDevSnippet,
  suggestStdDevs,
  suggestionKd,
  type FrameSample,
  type Mark,
  type MarkStats,
  type TagSpot,
} from '../../tuning/visionAccuracy';
import { fieldSizeOf, resolveFieldConfig } from '../../widgets/special/fieldConfig';
import { useCountdown } from '../../tuning/useCountdown';
import { RunOverlay } from '../../tuning/RunOverlay';
import { CANCELLED_TEXT, REFUSE_FOCUS, isEscKey, startFocusOk, type RunViewState } from '../../tuning/runModel';
import { playCue } from '../../tuning/runCues';
import { getRunSettings } from '../../tuning/runSettings';
import { deg } from '../../lib/num';
import {
  FEW_DISTANCES_IN,
  NOT_STEADY_TEXT,
  RECORDING_INSTRUCTION,
  RECORD_CANCELLED,
  RECORD_COUNTDOWN_S,
  RECORD_INSTRUCTION,
  RECORD_STOPPED,
  SETTLE_INSTRUCTION,
  STEADY_LIMIT_MS,
  WAITING_POSE_TEXT,
  flowViewState,
  isAllDistances,
  isFewDistances,
  markFloorWords,
  poseReady,
  recordLabel,
  steadyPose,
  steadyRuleFor,
  trimObs,
  type Flow,
  type PoseObs,
} from './accuracyFlow';
import { isMegaTag2 } from './megaTag';
import { liveKey, type LiveReading, readLive, visionPoseTopics } from './accuracyLive';
import { fmt, liveStatus, StatusBadge, type StatusView } from './AccuracyParts';
import { AccuracyResults, AccuracySuggestion } from './AccuracyResults';
import './vision.css';

if (import.meta.env.DEV) void import('./accuracyAuditSeed.dev');

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openAccuracyTest`). */
export const ACCURACY_TEST_TOOL = {
  id: 'accuracyTest',
  label: 'Accuracy test',
  hint: 'Measure vision error at marks.',
} as const;

/** The ended run view closes by itself after this long (any key or click closes it sooner). */
const RUN_LINGER_MS = 3000;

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
  const appDefaults = useFieldDefaults();
  const field = useMemo(() => resolveFieldConfig({}, appDefaults), [appDefaults]);
  const S = fieldSizeOf(field);
  const frameSetting = field.frame;

  // The season's layout until one is picked: an imported pack loads just after the first look at the season.
  const [pickedLayout, setLayoutId] = useState<string | null>(null);
  const seasonList = seasonTagList(season.pack);
  const layoutId = pickedLayout ?? seasonList;
  const layout = useMemo(() => savedTags(layoutId), [layoutId]); // in Kinetic's FTC frame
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
  // Kept while the topic is gone, so that the results of a robot that is off keep their line.
  const nowMegaTag2 = useRobot((s) => (topic && s.topics[topic] ? isMegaTag2(s, topic) : null));
  const megaTag2 = useRef(false);
  if (nowMegaTag2 != null) megaTag2.current = nowMegaTag2;
  const mt2 = megaTag2.current;
  const suggestion = useMemo(() => {
    const s = suggestStdDevs(results, kd);
    return s && mt2 ? forMegaTag2(s) : s;
  }, [results, kd, mt2]);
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
            <select id={`${uid}-layout`} className="select" value={layoutId} disabled={recording} onChange={(e) => setLayoutId(e.target.value)}>
              {!tagLayout(seasonList) && <option value={seasonList}>{OWN_TAGS.name}</option>}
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
            {tagLayout(layoutId)
              ? `${layout.name} has no tag with a field pose. Pick another layout, or add the tags you measured in the tag map.`
              : 'This season’s field has no tag layout in Kinetic. Add the tags you measured in the tag map, or pick a layout whose tags match your field.'}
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

            <AccuracyResults results={results} tagId={tag.id} />

            <AccuracySuggestion suggestion={suggestion} fit={fit} snippet={snippet} onCopy={copySnippet} />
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

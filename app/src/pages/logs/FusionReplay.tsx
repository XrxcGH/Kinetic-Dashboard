// The Replay what-if of the Recording viewer (VISION-TOOLS-SPEC §4.6 and §9 V30; item 11 S37, mounted with one line in
// RecordingViewer.tsx; PS3 amendment R40).  For a recording with a camera pose and an odometry pose, "Open the what-if"
// reruns the pose estimator (tuning/poseFusion.ts, the TypeScript port of KineticPoseEstimator) twice: with the
// starting settings the recording shows, and with the std devs and gates the user changes.  It compares the fused
// paths (drawn on the field, and over time), and the frames per decision, with the frames JUMP recovery let through
// and the what-if chi-square gate.  A simulator recording with the actual pose (Field/Truth) adds the position error
// and NEES (sim only).  The data and math are fusionReplayModel.ts.  A recording without a camera pose shows nothing.
import { useDeferredValue, useId, useMemo, useState } from 'react';
import type { ParsedRecording } from './recording';
import { RecordingPlot } from './RecordingPlot';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';
import { NumberInput, Seg } from '../../components/pickers';
import { listText } from '../../lib/text';
import { fusionConfig, type FusionConfig, type FusionReplay as Replay, type Vec3 } from '../../tuning/poseFusion';
import {
  CHI_SQUARE_CHOICES,
  CHI_SQUARE_PRESET,
  NEES_DOF,
  cameraName,
  changeText,
  countRows,
  fieldBox,
  fusionSources,
  nees,
  neesLevel,
  pathDifference,
  positionErrors,
  recordedFusion,
  recordedTopicMap,
  replayRecorded,
  rms,
  sampleIndexes,
  type RecordedFusion,
} from './fusionReplayModel';
import './fusionReplay.css';

/** The most points one path draws on the field. */
const MAP_POINTS = 800;
const RAD_TO_DEG = 180 / Math.PI;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const inches = (x: number | null) => (x == null ? 'not known' : `${x.toFixed(x < 10 ? 2 : 1)} in`);

export function FusionReplay({ rec }: { rec: ParsedRecording }) {
  const headId = useId();
  const panelId = useId();
  const topics = useMemo(() => recordedTopicMap(rec), [rec]);
  const sources = useMemo(() => fusionSources(topics), [topics]);
  const [open, setOpen] = useState(false);
  if (!sources) return null;
  return (
    <section className="rec-fusion" aria-labelledby={headId}>
      <div className="rec-fusion-head">
        <h3 id={headId}>Vision fusion what-if</h3>
        <span className="hint">Reruns the pose estimator on this recording with the std devs and gates you change, then compares the fused path and the frame counts.</span>
        <button
          type="button"
          className="btn small"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
          title={open ? 'Close the what-if' : 'Rerun the pose estimator on this recording with other settings'}
        >
          <Icon name={open ? 'x' : 'route'} size={14} /> {open ? 'Close the what-if' : 'Open the what-if'}
        </button>
      </div>
      <div id={panelId} hidden={!open}>
        {open && <WhatIf rec={rec} cameras={sources.cameras} names={sources.cameras.map((c) => cameraName(topics, c))} />}
      </div>
    </section>
  );
}

/** The camera picker (more than one camera pose) and the what-if for the picked camera. */
function WhatIf({ rec, cameras, names }: { rec: ParsedRecording; cameras: string[]; names: string[] }) {
  const [camera, setCamera] = useState(cameras[0]);
  const rf = useMemo(() => recordedFusion(rec, camera), [rec, camera]);
  return (
    <div className="rec-fusion-panel">
      {cameras.length > 1 && (
        <div className="rec-fusion-actions">
          <Seg<string> ariaLabel="Camera" value={camera} onChange={(c) => setCamera(c)} options={cameras.map((c, i) => ({ value: c, label: names[i] }))} />
        </div>
      )}
      {rf ? (
        <WhatIfBody key={rf.camera} rf={rf} />
      ) : (
        <p className="rec-fusion-note">This recording has no odometry pose while the camera pose was recorded, so there is nothing to replay.</p>
      )}
    </div>
  );
}

function WhatIfBody({ rf }: { rf: RecordedFusion }) {
  const [settings, setSettings] = useState<FusionConfig>(rf.starting);
  const deferred = useDeferredValue(settings);
  const set = (patch: Partial<FusionConfig>) => setSettings((s) => fusionConfig({ ...s, ...patch }));
  const starting = useMemo(() => replayRecorded(rf, rf.starting), [rf]);
  const whatIf = useMemo(() => replayRecorded(rf, deferred), [rf, deferred]);
  const gateOn = deferred.chiSquareGate > 0;
  const rows = useMemo(() => countRows(starting, whatIf, gateOn), [starting, whatIf, gateOn]);
  const changed = JSON.stringify(settings) !== JSON.stringify(rf.starting);
  const frames = rf.stream.vision.length;
  const loops = rf.stream.odometry.length;

  return (
    <>
      <p className="rec-fusion-note">
        {plural(frames, 'frame', 'frames')} from {rf.cameraName} and {plural(loops, 'odometry pose', 'odometry poses')}. The recording keeps the newest value the app received, so the replay sees fewer loops and frames than the robot did.
        {rf.sim ? ' Simulator recording: each frame is used at the loop it was made in.' : rf.has.age ? ' Each frame is placed at its capture time.' : ' This recording has no capture age, so each frame is placed at the time it arrived.'}
      </p>
      {rf.applied && (
        <Callout kind="warn">
          The robot&rsquo;s estimator was in APPLY, so this odometry already has its corrections, and the what-if adds its own on top. Record in SHADOW for a clean comparison.
        </Callout>
      )}
      <div className="rec-fusion-body">
        <Settings rf={rf} settings={settings} set={set} changed={changed} onReset={() => setSettings(rf.starting)} />
        <div className="rec-fusion-results">
          <Summary rf={rf} starting={starting} whatIf={whatIf} config={deferred} />
          <Counts rows={rows} />
          <FieldMap rf={rf} starting={starting.fused} whatIf={whatIf.fused} config={rf.starting} />
        </div>
      </div>
      <OverTime rf={rf} starting={starting} whatIf={whatIf} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ settings

function Num({
  label,
  value,
  onChange,
  min = 0,
  max,
  step,
  disabled,
  title,
}: {
  label: string;
  value: number;
  onChange(v: number): void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label className="rec-fusion-field" title={title}>
      <span>{label}</span>
      <NumberInput className="input small mono" value={value} onChange={onChange} min={min} max={max} step={step} disabled={disabled} width="100%" />
    </label>
  );
}

const deg = (rad: number) => Math.round(rad * RAD_TO_DEG * 100) / 100;
const rad = (d: number) => d / RAD_TO_DEG;
const withAxis = (v: Vec3, i: number, x: number): Vec3 => v.map((y, k) => (k === i ? x : y)) as Vec3;

function Settings({
  rf,
  settings: s,
  set,
  changed,
  onReset,
}: {
  rf: RecordedFusion;
  settings: FusionConfig;
  set(patch: Partial<FusionConfig>): void;
  changed: boolean;
  onReset(): void;
}) {
  const [more, setMore] = useState(false);
  const moreId = useId();
  const gateId = useId();
  const gateHintId = useId();
  const v = s.visionStdDevs;
  const o = s.odometryStdDevs;
  const gateKnown = CHI_SQUARE_CHOICES.some((c) => c.value === s.chiSquareGate);
  return (
    <form className="rec-fusion-settings" aria-label="What-if settings" onSubmit={(e) => e.preventDefault()}>
      <fieldset className="rec-fusion-group">
        <legend>Vision std devs</legend>
        <div className="rec-fusion-fields">
          <Num label="X (in)" value={v[0]} onChange={(x) => set({ visionStdDevs: withAxis(v, 0, x) })} step={0.5} />
          <Num label="Y (in)" value={v[1]} onChange={(x) => set({ visionStdDevs: withAxis(v, 1, x) })} step={0.5} />
          <Num label="Heading (deg)" value={deg(v[2])} onChange={(x) => set({ visionStdDevs: withAxis(v, 2, rad(x)) })} step={1} />
        </div>
        <span className="hint">For one tag up close; the estimator scales them with the range and the tag count.</span>
      </fieldset>
      <fieldset className="rec-fusion-group">
        <legend>Odometry std devs</legend>
        <div className="rec-fusion-fields">
          <Num label="X (in)" value={o[0]} onChange={(x) => set({ odometryStdDevs: withAxis(o, 0, x) })} step={0.25} />
          <Num label="Y (in)" value={o[1]} onChange={(x) => set({ odometryStdDevs: withAxis(o, 1, x) })} step={0.25} />
          <Num label="Heading (deg)" value={deg(o[2])} onChange={(x) => set({ odometryStdDevs: withAxis(o, 2, rad(x)) })} step={0.5} />
        </div>
        <span className="hint">One second after a correction; they grow with the time since the last accepted frame.</span>
      </fieldset>
      <fieldset className="rec-fusion-group">
        <legend>Gates</legend>
        <div className="rec-fusion-fields">
          <div className="rec-fusion-field rec-fusion-wide">
            <label htmlFor={gateId}>Chi-square gate</label>
            <select
              id={gateId}
              className="select small"
              aria-describedby={gateHintId}
              value={gateKnown ? String(s.chiSquareGate) : 'custom'}
              onChange={(e) => set({ chiSquareGate: Number(e.target.value) })}
            >
              {CHI_SQUARE_CHOICES.map((c) => (
                <option key={c.value} value={String(c.value)}>
                  {c.label}
                </option>
              ))}
              {!gateKnown && <option value="custom">{s.chiSquareGate}</option>}
            </select>
          </div>
          <Num label="Max jump (in)" value={s.maxJumpIn} onChange={(x) => set({ maxJumpIn: x })} step={1} title="0 turns the jump gate off" />
          <Num label="Max heading jump (deg)" value={s.maxHeadingJumpDeg} onChange={(x) => set({ maxHeadingJumpDeg: x })} step={5} title="0 turns the heading jump gate off" />
          <Num label="Recover after (frames)" value={s.recoverFrames} onChange={(x) => set({ recoverFrames: Math.round(x) })} step={1} max={1000} />
        </div>
        <span className="hint" id={gateHintId}>
          The chi-square gate refuses a frame whose d² is over the limit. d² counts x, y, and heading, so the limits are for 3 degrees of freedom.
          {s.chiSquareGate > 0
            ? ' A frame that JUMP recovery lets through is never refused.'
            : ` Start with 99% (${CHI_SQUARE_PRESET}).`}{' '}
          Tune the std devs with the Accuracy test on the Vision page first: with untuned std devs the gate rarely fires.
        </span>
      </fieldset>
      <div className="rec-fusion-actions">
        <button type="button" className="btn ghost small" aria-expanded={more} aria-controls={moreId} onClick={() => setMore((m) => !m)}>
          <Icon name="filter" size={14} /> {more ? 'Fewer settings' : 'More settings'}
        </button>
        <button type="button" className="btn ghost small" onClick={onReset} disabled={!changed} title="Put back the settings this recording started with">
          <Icon name="undo" size={14} /> Reset to starting settings
        </button>
      </div>
      <div id={moreId} hidden={!more}>
        {more && (
          <div className="rec-fusion-fields">
            <Num label="Max age (ms)" value={s.maxAgeMs} onChange={(x) => set({ maxAgeMs: x })} step={10} title="0 turns the age gate off" />
            <Num label="Max range, one tag (in)" value={s.maxRangeIn} onChange={(x) => set({ maxRangeIn: x })} step={6} title="0 turns the range gate off" />
            <Num label="Max spin (deg/s)" value={s.maxSpinDegPerSec} onChange={(x) => set({ maxSpinDegPerSec: x })} step={10} title="0 turns the spin gate off" />
            <Num label="Max speed (in/s)" value={s.maxSpeedInPerSec} onChange={(x) => set({ maxSpeedInPerSec: x })} step={5} title="0 turns the speed gate off" />
            <Num
              label="Min area (%)"
              value={s.minArea}
              onChange={(x) => set({ minArea: x })}
              step={0.1}
              disabled={!rf.has.area}
              title={rf.has.area ? '0 turns the area gate off' : 'This recording has no target area'}
            />
            <Num label="Min interval (ms)" value={s.minIntervalMs} onChange={(x) => set({ minIntervalMs: x })} step={10} title="0 turns the rate limit off" />
            <Num label="Multi-tag scale" value={s.multiTagScale} onChange={(x) => set({ multiTagScale: x })} step={0.05} />
            <Num label="Distance scale (in²)" value={s.distanceScaleIn2} onChange={(x) => set({ distanceScaleIn2: x })} step={1000} min={1} />
            <Num label="Buffer (s)" value={s.bufferSeconds} onChange={(x) => set({ bufferSeconds: x })} step={0.1} min={0.1} max={10} />
          </div>
        )}
      </div>
      <p className="rec-fusion-note">
        Starting settings are KineticPoseEstimator&rsquo;s defaults with the {rf.has.visionStd ? 'vision std devs, odometry std devs, and gates' : 'odometry std devs and gates'} this recording has
        {rf.sim && rf.starting.fieldBounds ? ', and the simulator’s field bounds' : ''}. If your robot code sets other values, enter them here.
      </p>
    </form>
  );
}

// ------------------------------------------------------------------------------------------------ results

function Summary({ rf, starting, whatIf, config }: { rf: RecordedFusion; starting: Replay; whatIf: Replay; config: FusionConfig }) {
  const lines = useMemo(() => {
    const out: string[] = [];
    if (rf.truth) {
      const odo = rms(positionErrors(rf.stream.odometry.map((r) => r.slice(1)), rf.truth));
      const a = rms(positionErrors(starting.fused, rf.truth));
      const b = rms(positionErrors(whatIf.fused, rf.truth));
      out.push(`Position error against the actual pose (RMS): odometry only ${inches(odo)}, starting ${inches(a)}, what-if ${inches(b)}.`);
      // NEES is for simulator recordings only (an actual pose there is exact)
      const na = rf.sim ? nees(rf, starting, rf.starting) : null;
      const nb = rf.sim ? nees(rf, whatIf, config) : null;
      if (na?.mean != null && nb?.mean != null) {
        const level = neesLevel(nb.mean);
        const words =
          level === 'high'
            ? 'The what-if is surer of its pose than its error shows: try larger odometry std devs.'
            : level === 'low'
              ? 'The what-if is less sure of its pose than it needs to be: try smaller odometry std devs.'
              : 'The what-if’s confidence matches its error.';
        out.push(`NEES against the actual pose (sim only): starting ${na.mean.toFixed(1)}, what-if ${nb.mean.toFixed(1)}. About ${NEES_DOF} is right for x, y, and heading. ${words}`);
      }
    } else {
      const d = pathDifference(starting.fused, whatIf.fused);
      out.push(
        d.max < 0.01
          ? 'The what-if path matches the starting path.'
          : `The what-if path is up to ${inches(d.max)} from the starting path (RMS ${inches(d.rms)}).`,
      );
    }
    if (rf.robotCounts) {
      const total = rf.robotCounts.reduce((s, x) => s + x, 0);
      out.push(`The robot’s own estimator counted ${plural(total, 'frame', 'frames')} while recording, ${rf.robotCounts[0].toLocaleString('en-US')} accepted.`);
    }
    return out;
  }, [rf, starting, whatIf, config]);
  return (
    <ul className="rec-fusion-summary" aria-live="polite">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

function Counts({ rows }: { rows: ReturnType<typeof countRows> }) {
  return (
    <div className="rec-fusion-counts table-box">
      <table className="table">
        <caption className="sr-only">Frames per decision with the starting settings and the what-if</caption>
        <thead>
          <tr>
            <th scope="col">Decision</th>
            <th scope="col" className="num">
              Starting
            </th>
            <th scope="col" className="num">
              What-if
            </th>
            <th scope="col" className="num">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={4}>No frames.</td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.reason} className={r.reason < 0 ? 'rec-fusion-subrow' : undefined}>
                <th scope="row">{r.label}</th>
                <td className="num">{r.starting.toLocaleString('en-US')}</td>
                <td className="num">{r.whatIf.toLocaleString('en-US')}</td>
                <td className="num">{changeText(r.whatIf - r.starting)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** One path as SVG points in the field box (y up). */
function points(poses: readonly (readonly number[] | null)[], box: [number, number, number], idx: number[]): string {
  const [x0, y0, s] = box;
  const out: string[] = [];
  for (const i of idx) {
    const p = poses[i];
    if (!p) continue;
    out.push(`${(p[0] - x0).toFixed(2)},${(s - (p[1] - y0)).toFixed(2)}`);
  }
  return out.join(' ');
}

const LINES = {
  // Starting is drawn wider under the what-if, so both show where they agree.
  starting: { color: 'var(--series-1)', dash: undefined as string | undefined, width: 4, label: 'Starting' },
  whatIf: { color: 'var(--series-2)', dash: undefined as string | undefined, width: 2, label: 'What-if' },
  odometry: { color: 'var(--series-3)', dash: '4 3', width: 1.5, label: 'Odometry only' },
  truth: { color: 'var(--text)', dash: '1 3', width: 1.5, label: 'Actual pose' },
};

function FieldMap({ rf, starting, whatIf, config }: { rf: RecordedFusion; starting: Vec3[]; whatIf: Vec3[]; config: FusionConfig }) {
  const box = useMemo(() => fieldBox(config), [config]);
  const s = box[2];
  const idx = useMemo(() => sampleIndexes(rf.stream.odometry.length, MAP_POINTS), [rf]);
  const odo = useMemo(() => points(rf.stream.odometry.map((r) => r.slice(1)), box, idx), [rf, box, idx]);
  const truth = useMemo(() => (rf.truth ? points(rf.truth, box, idx) : ''), [rf, box, idx]);
  const a = points(starting, box, idx);
  const b = points(whatIf, box, idx);
  const keys: (keyof typeof LINES)[] = rf.truth ? ['odometry', 'truth', 'starting', 'whatIf'] : ['odometry', 'starting', 'whatIf'];
  const shown = keys.map((k) => LINES[k]);
  const tiles = [1, 2, 3, 4, 5].map((k) => (k * s) / 6);
  const line = (pts: string, l: (typeof LINES)[keyof typeof LINES]) =>
    pts ? <polyline points={pts} fill="none" stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dash} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /> : null;
  return (
    <figure className="rec-fusion-map" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${s} ${s}`} role="img" aria-label={`Fused paths on the field: ${listText(shown.map((l) => l.label.toLowerCase()))}.`}>
        {tiles.map((t) => (
          <g key={t} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke">
            <line x1={t} y1={0} x2={t} y2={s} vectorEffect="non-scaling-stroke" />
            <line x1={0} y1={t} x2={s} y2={t} vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {line(odo, LINES.odometry)}
        {line(truth, LINES.truth)}
        {line(a, LINES.starting)}
        {line(b, LINES.whatIf)}
      </svg>
      <figcaption>
        <ul className="rec-fusion-legend">
          {shown.map((l) => (
            <li key={l.label}>
              <svg viewBox="0 0 22 8" aria-hidden="true">
                <line x1={1} y1={4} x2={21} y2={4} stroke={l.color} strokeWidth={Math.min(l.width, 3)} strokeDasharray={l.dash} strokeLinecap="round" />
              </svg>
              {l.label}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/** Over time: the position error of each path (with the actual pose), else how far each fused path is from odometry. */
function OverTime({ rf, starting, whatIf }: { rf: RecordedFusion; starting: Replay; whatIf: Replay }) {
  const headId = useId();
  const plot = useMemo(() => {
    const odo = rf.stream.odometry.map((r) => r.slice(1));
    if (rf.truth) {
      return {
        title: 'Position error over time',
        columns: [positionErrors(starting.fused, rf.truth), positionErrors(whatIf.fused, rf.truth), positionErrors(odo, rf.truth)],
        names: ['$fusion/startingError', '$fusion/whatIfError', '$fusion/odometryError'],
        labels: ['Starting error (in)', 'What-if error (in)', 'Odometry only error (in)'],
      };
    }
    const from = (fused: Vec3[]) => fused.map((p, i) => Math.hypot(p[0] - odo[i][0], p[1] - odo[i][1]));
    return {
      title: 'Distance from odometry over time',
      columns: [from(starting.fused), from(whatIf.fused)],
      names: ['$fusion/startingOffset', '$fusion/whatIfOffset'],
      labels: ['Starting, from odometry (in)', 'What-if, from odometry (in)'],
    };
  }, [rf, starting, whatIf]);
  return (
    <section className="rec-fusion-over" aria-labelledby={headId}>
      <h4 id={headId} className="rec-fusion-sub">
        {plot.title}
      </h4>
      <div className="rec-plot-wrap" style={{ height: 220, minHeight: 220 }}>
        <RecordingPlot times={rf.rowT} columns={plot.columns} names={plot.names} labels={plot.labels} />
      </div>
    </section>
  );
}

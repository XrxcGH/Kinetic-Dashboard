// The 3D Field page's Measure panel: the distance along the floor, the bearing from the robot's
// heading, and the elevation from level, from a point on the robot (a point of interest, or the tracking point) to the
// field's targets: its aim points, the nearest AprilTag, the nearest no-go area edge, and the robot's other points.
// The math is field/3d/measure.ts (pure); this panel gathers its inputs and shows the readout table.
//
// - The pose: Live or Replay (the robot store's main pose, the same one the view draws; the segment says which the
//   store has now, so it needs no picking) or Manual (X, Y, and heading typed here, in the field frame of the Field
//   settings; or the ring dragged in the view).
// - The aim points come from the field's 3D data (the preset the season pack names; the Field settings choose it), the
//   tags from the tag layout with the team's measured tags (as the Camera check reads them), and the no-go areas from
//   the Auto Builder project (the ones that apply now, as the view draws them). Nothing season-specific is written here.
// - The 3D view: `useMeasureInScene(scene, viewRef)` (one call in Field3dView.tsx, like useObjectsInScene) draws the
//   chosen row as a labeled dimension line (field/3d/measureObjects.ts) and, in Manual, the pose ring with its turn
//   handle, which a drag on the floor moves. Until that call is made, the table works and nothing is drawn; the row
//   buttons and the drag hint show only while a view draws them.
// - Read four times a second, not on every message, like the Camera check. Audit states with made-up points and pose.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { Raycaster, Vector2 } from 'three';
import { create } from 'zustand';
import type { Poi } from '../../../shared/robot3d';
import { radToDeg, wrapDeg } from '../../../shared/robot3dFrames';
import { Icon } from '../../components/icons';
import { fieldCheckTags, isCameraPoi, layoutCheckTags, mergeCheckTags, type CheckPose, type CheckTag } from '../../field/3d/cameraCheck';
import { cameraPoiNow, posedPoi, type RobotValues } from '../../field/3d/components';
import { field3dPreset, fieldScene3d, type Tag3d } from '../../field/3d/fieldModel';
import { placedKey, viewProjection, type PlacedLabel } from '../../field/3d/labels';
import {
  aimTargets, bearingText, chosenRow, elevationText, inchesText, measure, measureFromPoi, posePedro, MEASURE_TEXT, TRACKING_POINT_ID, type MeasureResult, type MeasureTarget,
} from '../../field/3d/measure';
import { MeasureObjects, dragManualPose, floorHit, pickManualHandle, useMeasureView, type DimensionSpec, type ManualHandle, type MeasureViewState, type PedroPose } from '../../field/3d/measureObjects';
import { layoutObjectLabels } from '../../field/3d/objectObjects';
import { keepOutSceneFor } from '../../field/3d/planObjects';
import { usePoiStore } from '../../field/3d/poiStore';
import { poseTopicsOf, readPose, topicFrame } from '../../field/3d/poseObjects';
import { worldToPedro, type FieldFrame } from '../../field/3d/sceneFrame';
import { readableInk } from '../../field/fieldInk';
import { Placer } from '../../field/placer';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets';
import { keepOutApplies, useFieldProject, type FieldKeepOut, type FieldProject } from '../../field/projectInfo';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame } from '../../field/routePlan';
import { TEAM_TAGS_KEY, defaultTagLayoutId, readTeamTags, tagLayout, withTeamTags } from '../../field/tagLayouts';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { palette, uiFont, useStyleVersion } from '../../lib/canvas';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { useActiveSeason } from '../../lib/season';
import { readJSON } from '../../lib/storage';
import { opModeKind } from '../../robot/opMode';
import { useMatchAlliance } from '../../robot/alliance';
import { useRobot } from '../../robot/store';
import { keepOutAlliance } from '../../widgets/special/fieldConfig';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { activeComponents, closeComponentsEditor } from './ComponentsPanel';
import type { Field3dScene } from './Field3dScene';
import type { Field3dPanelContext } from './panels';
import { numberProblem, parseDecimal } from '../../lib/num';
import { refuseNumber, useTypedValue } from '../../components/NumberBox';
import './measure.css';

export const MEASURE_PANEL_TEXT = {
  intro: 'Distance along the floor, bearing from the robot’s heading, and elevation from level, from a point on the robot.',
  from: 'From',
  pose: 'Pose',
  live: 'Live',
  replay: 'Replay',
  manual: 'Manual',
  heading: 'Heading',
  drag: 'Or drag the ring in the 3D view. Its round handle turns it.',
  caption: 'Distance, bearing, and elevation from the chosen point to each target',
  target: 'Target',
  distance: 'Distance',
  bearing: 'Bearing',
  elevation: 'Elevation',
  show: (name: string) => `Show ${name} in the 3D view`,
  hide: (name: string) => `Hide ${name} from the 3D view`,
} as const;

/** The audit state names, in order. */
export const MEASURE_AUDIT_STATES = ['Measure: no pose', 'Measure: readout', 'Measure: manual pose'] as const;

/** How often the panel reads the robot store (ms). */
const READ_MS = 250;

// ------------------------------------------------------------------------------------------------ shared inputs

/** What the panel and the view's drawing both read: the targets, the points, and (in the audit) made-up inputs. */
interface MeasureEnv {
  S: number;
  aims: readonly MeasureTarget[];
  tags: readonly CheckTag[];
  keepOuts: readonly FieldKeepOut[];
  /** The robot model's points as listed (posed again on every read). */
  pois: readonly Poi[];
  /** The audit's made-up pose and view choices (null outside the audit). */
  audit: AuditInput | null;
}

interface AuditInput {
  pois: Poi[];
  pose: CheckPose | null;
  fromId: string;
  manual: PedroPose | null;
}

/** The panel's inputs for the view's drawing (set by the panel), and whether a view draws them now (set by the view). */
const useMeasureShared = create<{ env: MeasureEnv | null; bound: boolean }>(() => ({ env: null, bound: false }));

/** The view choices in effect: the store's, or the audit's made-up ones. */
function effectiveView(view: MeasureViewState, env: MeasureEnv | null): Pick<MeasureViewState, 'fromId' | 'mode' | 'manual' | 'selectedId'> {
  const a = env?.audit;
  if (!a) return view;
  return { fromId: a.fromId, mode: a.manual ? 'manual' : 'robot', manual: a.manual, selectedId: view.selectedId };
}

/** The main robot pose in the robot store now (live or replayed), or null. */
function robotPoseNow(fallbackFrame: FieldFrame): CheckPose | null {
  const st = useRobot.getState();
  const main = poseTopicsOf(st.topics).main;
  const p = main ? readPose((st.values as Record<string, unknown>)[main]) : null;
  return main && p ? { x: p.x, y: p.y, headingRad: p.heading ?? 0, frame: topicFrame(st.topics[main], fallbackFrame) } : null;
}

/** The points where the robot has them now: a camera at the pose it reports, a point on a component moved with it. */
function posePois(pois: readonly Poi[], rv: RobotValues | null): Poi[] {
  const comps = activeComponents();
  return pois.map((p) => (rv && isCameraPoi(p) ? cameraPoiNow(p, comps, rv) ?? p : posedPoi(p, comps, (topic) => rv?.values[topic])));
}

/** The readout for the view choices and a robot pose (Manual uses its own pose, with the components at rest). */
function measureFor(env: MeasureEnv, view: Pick<MeasureViewState, 'fromId' | 'mode' | 'manual'>, robotPose: CheckPose | null): MeasureResult {
  const m = view.mode === 'manual' ? view.manual : null;
  const pose: CheckPose | null = m ? { x: m.x, y: m.y, headingRad: m.heading, frame: 'pedro' } : robotPose;
  const rv = m || env.audit ? null : (useRobot.getState() as unknown as RobotValues);
  return measure({ pois: posePois(env.pois, rv), fromId: view.fromId || null, pose, fieldSizeIn: env.S, aims: env.aims, tags: env.tags, keepOuts: env.keepOuts });
}

/** The no-go areas that apply now (the alliance and AUTO as the view reads them), for a field of side S. */
function keepOutsNow(project: FieldProject | null, S: number): FieldKeepOut[] {
  if (!project) return [];
  const st = useRobot.getState();
  const routeTopics = Object.keys(st.topics).filter((n) => st.topics[n]?.kind === 'route');
  const alliance = keepOutAlliance(st as { values: Record<string, unknown> }, routeTopics, project);
  const autoNow = opModeKind(st.opModeState, st.opModes) !== 'teleop';
  const scene = keepOutSceneFor(project, S, alliance, autoNow);
  return scene ? scene.areas.filter((k) => keepOutApplies(k, alliance, autoNow)) : [];
}

/** The manual pose a first press on Manual starts from: the robot's pose now, else the field's center facing +x. */
function manualSeed(pose: CheckPose | null, S: number): PedroPose {
  if (!pose) return { x: S / 2, y: S / 2, heading: 0 };
  const p = posePedro(pose, S);
  return { x: p.x, y: p.y, heading: p.headingRad };
}

// ------------------------------------------------------------------------------------------------ the panel

const fmt = (v: number) => String(Math.round(v * 10) / 10 + 0);

function NumField({ label, unit, unitWord, value, onCommit, data }: { label: string; unit: string; unitWord: string; value: number; onCommit: (v: number) => void; data: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const typed = useTypedValue(value, onCommit);
  const commitText = (text: string) => {
    setDraft(text);
    const n = parseDecimal(text);
    if (Number.isFinite(n)) typed.store(n);
    else typed.refuse();
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const v = Math.round((value + (e.key === 'ArrowUp' ? step : -step)) * 10) / 10;
    setDraft(null);
    typed.end();
    onCommit(v);
  };
  return (
    <div className="ms-num">
      <label htmlFor={id}>
        {label} <span aria-hidden>({unit})</span>
        <span className="sp-sr-only">, {unitWord}</span>
      </label>
      <input
        id={id}
        className="input small ms-num-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={draft ?? fmt(value)}
        aria-invalid={draft !== null && !Number.isFinite(parseDecimal(draft)) ? true : undefined}
        onChange={(e) => commitText(e.currentTarget.value)}
        onBlur={() => {
          const why = numberProblem(draft ?? '');
          if (why) refuseNumber(why);
          setDraft(null);
          typed.end();
        }}
        onKeyDown={onKey}
        data-ms-num={data}
      />
    </div>
  );
}

export default function MeasurePanel({ ctx }: { ctx: Field3dPanelContext }) {
  const id = useId();
  const livePois = usePoiStore((s) => s.pois);
  const project = useFieldProject((s) => s.project);
  const source = useRobot((s) => s.source);
  const storeView = useMeasureView();
  const bound = useMeasureShared((s) => s.bound);
  const [defaults] = useFieldAppDefaults();
  const season = useActiveSeason();
  const [audit, setAudit] = useState<AuditInput | null>(null);
  const [tick, setTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const presetId = defaults.preset ?? DEFAULT_FIELD_PRESET;
  const frame: FieldFrame = defaults.frame === 'ftc' ? 'ftc' : 'pedro';
  const scene = useMemo(() => fieldScene3d(presetId, 'pedro'), [presetId]);
  const S = scene.size;
  const alliance = useMatchAlliance();
  const aims = useMemo(() => aimTargets(field3dPreset(presetId), alliance), [presetId, alliance]);
  const layoutId = defaultTagLayoutId(season.pack?.tagLayout, fieldPreset(presetId)?.tagLayout);
  // the team's measured tags are read again every two seconds, so a tag added in the Tag map shows up here
  const teamTick = Math.floor(tick / 8);
  const tags: CheckTag[] = useMemo(() => {
    void teamTick;
    const layout = tagLayout(layoutId);
    const team = readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), layoutId);
    const fromLayout = layout ? layoutCheckTags(withTeamTags(layout, team), S) : [];
    const fromField = fieldCheckTags(scene.primitives.filter((p): p is Tag3d => p.kind === 'tag'));
    return mergeCheckTags(fromLayout, fromField);
  }, [layoutId, scene, S, teamTick]);
  // the areas that apply follow the alliance and the OpMode, so they are read on every tick (kept while equal)
  const koRef = useRef<FieldKeepOut[]>([]);
  const keepOuts = useMemo(() => {
    void tick;
    const next = audit ? [] : keepOutsNow(project, S);
    const prev = koRef.current;
    if (next.length !== prev.length || next.some((k, i) => k !== prev[i])) koRef.current = next;
    return koRef.current;
  }, [audit, project, S, tick]);

  useEffect(() => {
    if (audit) return;
    const t = window.setInterval(() => setTick((n) => n + 1), READ_MS);
    return () => window.clearInterval(t);
  }, [audit]);

  const pois = audit ? audit.pois : livePois;
  const env: MeasureEnv = useMemo(() => ({ S, aims, tags, keepOuts, pois, audit }), [S, aims, tags, keepOuts, pois, audit]);
  useEffect(() => {
    useMeasureShared.setState({ env });
  }, [env]);
  useEffect(() => () => useMeasureShared.setState({ env: null }), []);

  const view = effectiveView(storeView, env);
  const robotPose = useMemo(() => {
    void tick;
    return audit ? audit.pose : robotPoseNow(frame);
  }, [audit, frame, tick]);
  const result = useMemo(() => measureFor(env, view, robotPose), [env, view, robotPose]);
  const drawn = chosenRow(result.rows, view.selectedId);
  const fromValue = result.from?.id ?? measureFromPoi(pois, view.fromId || null)?.id ?? TRACKING_POINT_ID;
  const manual = view.mode === 'manual' ? view.manual : null;

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addMeasureAuditStates({ setAudit, scrollTo: () => rootRef.current?.scrollIntoView({ block: 'nearest' }) });
  }, [started]);

  const setManualIn = (patch: { x?: number; y?: number; headingDeg?: number }) => {
    const m = manual ?? manualSeed(robotPose, S);
    const [fx, fy] = pedroPointToFrame(frame, S, m.x, m.y);
    const [px, py] = framePointToPedro(frame, S, patch.x ?? fx, patch.y ?? fy);
    const heading = patch.headingDeg === undefined ? m.heading : frameHeadingToPedro(frame, (patch.headingDeg * Math.PI) / 180);
    storeView.setManual({ x: px, y: py, heading });
  };
  const shown = manual ? { xy: pedroPointToFrame(frame, S, manual.x, manual.y), headingDeg: wrapDeg(radToDeg(pedroHeadingToFrame(frame, manual.heading))) } : null;

  return (
    <div className="ms" ref={rootRef} data-ms>
      <p className="hint">{MEASURE_PANEL_TEXT.intro}</p>
      <div className="ms-field">
        <label htmlFor={`${id}-from`}>{MEASURE_PANEL_TEXT.from}</label>
        <select id={`${id}-from`} className="select small" value={fromValue} onChange={(e) => storeView.setFrom(e.currentTarget.value)} data-ms-from>
          {pois.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label || p.name}
            </option>
          ))}
          <option value={TRACKING_POINT_ID}>{MEASURE_TEXT.trackingPoint}</option>
        </select>
      </div>
      <div className="ms-field">
        <span className="ms-label" id={`${id}-pose`}>
          {MEASURE_PANEL_TEXT.pose}
        </span>
        <div className="seg ms-seg" role="group" aria-labelledby={`${id}-pose`}>
          <button
            type="button"
            className={view.mode === 'robot' ? 'active' : ''}
            aria-pressed={view.mode === 'robot'}
            onClick={() => storeView.setMode('robot')}
            data-ms-mode="robot"
          >
            {source === 'replay' ? MEASURE_PANEL_TEXT.replay : MEASURE_PANEL_TEXT.live}
          </button>
          <button
            type="button"
            className={view.mode === 'manual' ? 'active' : ''}
            aria-pressed={view.mode === 'manual'}
            onClick={() => storeView.setMode('manual', manualSeed(robotPose, S))}
            data-ms-mode="manual"
          >
            {MEASURE_PANEL_TEXT.manual}
          </button>
        </div>
      </div>
      {shown && (
        <div className="ms-manual" data-ms-manual>
          <div className="ms-grid3">
            <NumField label="X" unit="in" unitWord="inches" value={shown.xy[0]} onCommit={(v) => setManualIn({ x: v })} data="x" />
            <NumField label="Y" unit="in" unitWord="inches" value={shown.xy[1]} onCommit={(v) => setManualIn({ y: v })} data="y" />
            <NumField label={MEASURE_PANEL_TEXT.heading} unit="°" unitWord="degrees" value={shown.headingDeg} onCommit={(v) => setManualIn({ headingDeg: v })} data="heading" />
          </div>
          {bound && <p className="hint">{MEASURE_PANEL_TEXT.drag}</p>}
        </div>
      )}
      <p className="ms-line" role="status" data-ms-reason={result.reason ?? 'measured'}>
        {result.message ? (
          <>
            <Icon name="info" /> <span>{result.message}</span>
          </>
        ) : null}
      </p>
      {result.rows.length > 0 && (
        <table className="ms-table" data-ms-table>
          <caption className="sp-sr-only">{MEASURE_PANEL_TEXT.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{MEASURE_PANEL_TEXT.target}</th>
              <th scope="col">{MEASURE_PANEL_TEXT.distance}</th>
              <th scope="col">{MEASURE_PANEL_TEXT.bearing}</th>
              <th scope="col">{MEASURE_PANEL_TEXT.elevation}</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => {
              const on = bound && drawn?.target.id === r.target.id;
              const name = (
                <>
                  <span className="ms-name">{r.target.label}</span>
                  {r.target.note && <span className="ms-note">{r.target.note}</span>}
                </>
              );
              return (
                <tr key={r.target.id} className={on ? 'ms-drawn' : undefined} data-ms-row={r.target.id}>
                  <th scope="row">
                    {bound ? (
                      <button
                        type="button"
                        className="ms-target"
                        aria-pressed={on}
                        title={on ? MEASURE_PANEL_TEXT.hide(r.target.label) : MEASURE_PANEL_TEXT.show(r.target.label)}
                        onClick={() => storeView.toggleRow(r.target.id, drawn?.target.id ?? null)}
                      >
                        <span className="ms-eye" aria-hidden>
                          {on && <Icon name="eye" size={12} />}
                        </span>
                        <span className="ms-names">{name}</span>
                      </button>
                    ) : (
                      <span className="ms-names">{name}</span>
                    )}
                  </th>
                  <td>{inchesText(r.reading.horizontalIn)}</td>
                  <td>{bearingText(r.reading.bearingDeg)}</td>
                  <td>{elevationText(r.reading.elevationDeg)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the 3D view

/** Label text size (px) and chip padding, as the view's own labels. */
const LABEL_PX = 12;
const LABEL_PAD_X = 6;
const LABEL_PAD_Y = 3;

/** Draws the chosen row and the manual pose in one page scene (see the file comment). */
class MeasureSceneBinding {
  private readonly objects: MeasureObjects;
  private readonly labelsEl: HTMLDivElement;
  private readonly chip: HTMLSpanElement;
  private readonly placer = new Placer(1, 1);
  private readonly placed: PlacedLabel[] = [];
  private readonly vp: number[] = new Array<number>(16).fill(0);
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly removers: (() => void)[] = [];
  private readonly offFrame: () => void;
  private readonly offStores: (() => void)[];
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private last: { values: unknown; main: unknown; env: unknown; view: unknown } | null = null;
  private dirty = true;
  private spec: DimensionSpec | null = null;
  private text = '';
  private labelsKey = 'stale';
  private bg = '';
  private ink = '';
  private line = '';
  private font = '';
  private drag: { pointerId: number; handle: ManualHandle; grab: [number, number] } | null = null;
  private cursorSet = false;
  private disposed = false;

  private readonly scene: Field3dScene;
  private readonly host: HTMLElement;

  constructor(scene: Field3dScene, host: HTMLElement) {
    this.scene = scene;
    this.host = host;
    const P = palette();
    this.objects = new MeasureObjects({ line: P.accent, marker: P.text });
    scene.renderer.scene.add(this.objects.root);
    const el = document.createElement('div');
    el.className = 'f3-labels';
    el.setAttribute('aria-hidden', 'true');
    el.dataset.f3MeasureLabels = '';
    const chip = document.createElement('span');
    chip.className = 'f3-label ms-chip';
    chip.hidden = true;
    el.appendChild(chip);
    host.appendChild(el);
    this.labelsEl = el;
    this.chip = chip;
    this.measureCtx = document.createElement('canvas').getContext('2d');
    this.restyle();
    this.offStores = [useMeasureView.subscribe(() => this.poke()), useMeasureShared.subscribe((s, p) => s.env !== p.env && this.poke())];
    // after the view's own frame callback: the pose is fresh and the view's labels are written
    this.offFrame = scene.renderer.onFrame(() => this.frame());
    const canvas = scene.renderer.canvas;
    const on = (type: string, fn: EventListener) => {
      canvas.addEventListener(type, fn, { capture: true });
      this.removers.push(() => canvas.removeEventListener(type, fn, { capture: true }));
    };
    on('pointerdown', this.onDown as EventListener);
    on('pointermove', this.onMove as EventListener);
    on('pointerup', this.onUp as EventListener);
    on('pointercancel', this.onUp as EventListener);
    useMeasureShared.setState({ bound: true });
    this.poke();
  }

  private poke() {
    this.dirty = true;
    this.scene.invalidate();
  }

  /** The theme changed: new line, marker, and label colors. */
  restyle() {
    const P = palette();
    this.bg = P.panel;
    this.ink = P.text;
    this.line = P.accent;
    this.font = uiFont(LABEL_PX, 600);
    this.objects.recolor({ line: P.accent, marker: P.text });
    this.labelsKey = 'stale';
    this.poke();
  }

  private frame() {
    if (this.disposed) return;
    const env = useMeasureShared.getState().env;
    const view = effectiveView(useMeasureView.getState(), env);
    const main = this.scene.binding.mainPose();
    const values = this.scene.binding.ctx.pose.values;
    const l = this.last;
    if (this.dirty || !l || l.values !== values || l.main !== main || l.env !== env || l.view !== view) {
      this.dirty = false;
      this.last = { values, main, env, view };
      let line: { from: [number, number, number]; to: [number, number, number] } | null = null;
      this.text = '';
      // nothing chosen: no line to draw, so nothing to measure on this frame
      if (env && view.selectedId !== null) {
        const robotPose = env.audit ? env.audit.pose : main ? { x: main.pose.x, y: main.pose.y, headingRad: main.pose.heading, frame: main.frame } : null;
        const r = measureFor(env, view, robotPose);
        const row = chosenRow(r.rows, view.selectedId);
        if (row && r.from) {
          line = { from: r.from.point, to: row.target.point };
          this.text = `${row.target.label} · ${inchesText(row.reading.horizontalIn)}`;
        }
      }
      this.spec = this.objects.update({ S: env?.S ?? this.scene.binding.ctx.pose.S, line, manual: view.mode === 'manual' ? view.manual : null });
      this.labelsKey = 'stale';
    }
    this.drawLabel();
  }

  private measureText = (text: string): { w: number; h: number } => {
    let tw = text.length * LABEL_PX * 0.6;
    const ctx = this.measureCtx;
    if (ctx) {
      ctx.font = this.font;
      tw = ctx.measureText(text).width;
    }
    return { w: Math.ceil(tw) + 2 * LABEL_PAD_X + 6, h: Math.round(LABEL_PX * 1.3) + 2 * LABEL_PAD_Y + 2 };
  };

  private drawLabel() {
    const w = this.labelsEl.clientWidth;
    const h = this.labelsEl.clientHeight;
    const labelsOn = this.scene.layerRows().find((r) => r.id === 'labels')?.on !== false;
    let placed: PlacedLabel[] = this.placed;
    if (!this.spec || !this.text || !labelsOn || !(w > 0) || !(h > 0)) placed.length = 0;
    else {
      const cam = this.scene.renderer.camera;
      cam.updateMatrixWorld();
      viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vp);
      this.placer.reset(w, h);
      // the other labels are placed first: this chip keeps clear of them
      for (const el of this.host.querySelectorAll<HTMLElement>('.f3-labels:not([data-f3-measure-labels]) > .f3-label')) {
        if (el.hidden) continue;
        const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
        const bw = parseFloat(el.style.width);
        const bh = parseFloat(el.style.height);
        if (m && bw > 0 && bh > 0) this.placer.box({ x: Number(m[1]), y: Number(m[2]), w: bw, h: bh });
      }
      const label = { id: 'measure', kind: 'measure', text: this.text, at: this.spec.mid, color: this.line, prio: 90, keep: true };
      placed = layoutObjectLabels([label], this.vp, w, h, { placer: this.placer, readableInk, measure: this.measureText, bg: this.bg, ink: this.ink, em: LABEL_PX }, this.placed);
    }
    const key = placedKey(placed);
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    const p = placed[0];
    this.chip.hidden = !p;
    if (!p) return;
    this.chip.textContent = p.text;
    Object.assign(this.chip.style, {
      transform: `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`,
      width: `${p.w}px`,
      height: `${p.h}px`,
      color: p.ink,
      background: p.bg,
      borderColor: p.border,
    });
  }

  // --- the manual pose, dragged on the floor ---

  /** The floor point (Pedro inches) under a pointer, or null off the floor. */
  private floorAt(e: { clientX: number; clientY: number }): number[] | null {
    const canvas = this.scene.renderer.canvas;
    const r = canvas.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    const cam = this.scene.renderer.camera;
    cam.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, cam);
    const hit = floorHit(this.raycaster.ray.origin.toArray(), this.raycaster.ray.direction.toArray());
    return hit ? worldToPedro(this.sizeIn(), hit) : null;
  }

  private sizeIn(): number {
    return useMeasureShared.getState().env?.S ?? this.scene.binding.ctx.pose.S;
  }

  /** The manual pose a drag may move (none in the audit, or outside Manual). */
  private draggable(): PedroPose | null {
    const v = useMeasureView.getState();
    return v.mode === 'manual' && v.manual && !useMeasureShared.getState().env?.audit ? v.manual : null;
  }

  private setCursor(on: boolean) {
    const canvas = this.scene.renderer.canvas;
    if (on && !this.cursorSet) canvas.style.cursor = 'grab';
    else if (!on && this.cursorSet) canvas.style.cursor = '';
    this.cursorSet = on;
  }

  private readonly onDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.drag) return;
    const m = this.draggable();
    const at = m ? this.floorAt(e) : null;
    const handle = m && at ? pickManualHandle(m, at) : null;
    if (!m || !at || !handle) return;
    // the press is ours: the camera does not orbit
    e.stopImmediatePropagation();
    e.preventDefault();
    this.drag = { pointerId: e.pointerId, handle, grab: [at[0] - m.x, at[1] - m.y] };
    try {
      this.scene.renderer.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic event has no pointer to capture */
    }
  };

  private readonly onMove = (e: PointerEvent) => {
    const d = this.drag;
    const m = this.draggable();
    if (!d) {
      const at = m ? this.floorAt(e) : null;
      this.setCursor(!!(m && at && pickManualHandle(m, at)));
      return;
    }
    if (e.pointerId !== d.pointerId) return;
    e.stopImmediatePropagation();
    const at = m ? this.floorAt(e) : null;
    if (m && at) useMeasureView.getState().setManual(dragManualPose(m, d.handle, at, this.sizeIn(), d.grab));
  };

  private readonly onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.stopImmediatePropagation();
    this.drag = null;
    try {
      this.scene.renderer.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFrame();
    for (const off of this.offStores) off();
    for (const r of this.removers) r();
    this.setCursor(false);
    this.objects.dispose();
    this.labelsEl.remove();
    useMeasureShared.setState({ bound: false });
    this.scene.invalidate();
  }
}

/**
 * Draws the Measure panel's chosen row and manual pose in the page's 3D view (one call in Field3dView.tsx, like
 * useObjectsInScene): made when the page's scene starts, recolored on a theme change, and freed with the view.
 */
export function useMeasureInScene(scene: Field3dScene | null, viewRef: RefObject<HTMLDivElement | null>): void {
  const styleVersion = useStyleVersion();
  const bound = useRef<MeasureSceneBinding | null>(null);
  useEffect(() => {
    const host = viewRef.current;
    if (!scene || !host) return;
    const b = new MeasureSceneBinding(scene, host);
    bound.current = b;
    return () => {
      b.dispose();
      if (bound.current === b) bound.current = null;
    };
  }, [scene, viewRef]);
  const seen = useRef(styleVersion);
  useEffect(() => {
    if (seen.current === styleVersion) return;
    seen.current = styleVersion;
    bound.current?.restyle();
  }, [styleVersion]);
}

// ------------------------------------------------------------------------------------------------ UI audit states

interface MeasureAuditHooks {
  setAudit(input: AuditInput | null): void;
  scrollTo(): void;
}

/** Made-up points: a camera 4 in behind the tracking point, 12 in up, looking back; a shooter exit 14 in up. */
function auditPois(): Poi[] {
  return [
    {
      id: 'audit-camera', name: 'Camera', type: 'camera', color: '#2f80ed', label: '', xIn: -4, yIn: 0, zIn: 12, yawDeg: 180, pitchDeg: 30, rollDeg: 180,
      visible: true, notes: '', camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
    },
    { id: 'audit-exit', name: 'Shooter exit', type: 'shooterExit', color: '#f2994a', label: '', xIn: 3, yIn: 0, zIn: 14, yawDeg: 0, pitchDeg: 45, rollDeg: 0, visible: true, notes: '' },
  ];
}

/** The red start pose of the simulator (pedro inches, facing the audience wall). */
const AUDIT_POSE: CheckPose = { x: 57.924, y: 9, headingRad: -Math.PI / 2, frame: 'pedro' };

/** Registers the Measure states (a no-op outside the audit), after the view's and the other panels'. Returns the unregister. */
function addMeasureAuditStates(h: MeasureAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (input: AuditInput) => {
    // the Components editor and any confirmation an earlier state left open are closed first
    closeComponentsEditor();
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click();
    }
    await frames();
    h.setAudit(input);
    await frames();
    h.scrollTo();
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: MEASURE_AUDIT_STATES[0], enter: () => prepare({ pois: auditPois(), pose: null, fromId: 'audit-camera', manual: null }) },
    { name: MEASURE_AUDIT_STATES[1], enter: () => prepare({ pois: auditPois(), pose: AUDIT_POSE, fromId: 'audit-camera', manual: null }) },
    { name: MEASURE_AUDIT_STATES[2], enter: () => prepare({ pois: auditPois(), pose: AUDIT_POSE, fromId: 'audit-exit', manual: { x: 40, y: 30, heading: Math.PI / 4 } }) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s19-measure', states);
  });
  return () => {
    gone = true;
    off?.();
    h.setAudit(null);
  };
}

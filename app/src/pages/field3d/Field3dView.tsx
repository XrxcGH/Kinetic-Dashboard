// The 3D Field page's view (§3b). Loaded on demand by
// Field3dPage.tsx (three.js stays out of the app's first chunk).
//
// - The scene: `field/3d/renderer.ts` (WebGL2, renders on demand), the field of the app's Field preset
//   (`fieldMesh.ts`; its lights stay on when the Field layer is off), the robot (`robotMesh.ts`: the box from the robot
//   configuration, `robotBoxDims(useFieldProject())`, or the demo robot GLB, read by `robotMesh.ts` createRobotMesh),
//   the ghosts and trail (`poseObjects.ts`, with `robot/poseTrail.ts` as the trail source), and the plan layers
//   (`planObjects.ts` and its shot arc), each registered in the `LayerRegistry` (`layers.ts`; the reserved
//   expansionBox id has no builder and draws nothing). Colors come from the theme (`robotColorsFrom(fieldColors())`,
//   `poseColorsFrom(palette())`) and follow a theme change (`useStyleVersion`).
// - The store binding is `field/3d/useScene.ts` (live or replay); the frame callback refreshes the layers only when the
//   store changed. With no pose yet, the robot is shown at the field center and its label says so.
// - Labels are DOM chips over the canvas (`field/3d/labels.ts`: projection, the placer.ts Placer, readableInk),
//   written only when they change, and hidden behind the camera.
// - The camera is `cameraControls.ts`; the toolbar is ViewToolbar.tsx; the side panels are panels.ts's registry after
//   the Robot model card. Saved views, the layer switches, and the robot choice are kept on this computer.
// - The official field CAD: when the user imported it on this computer and turned it on for the preset,
//   `field/3d/officialFieldMesh.ts` hands the scene its GLB, drawn by the Field layer in place of the field meshes;
//   when it is off or fails to load, the field meshes come back (the dialog says why).
// - Everything is freed on unmount: the controls, the layers, the meshes, the renderer and its context.
// - While the UI audit runs, auditStates.ts gets this step's states and a frame sampler.
// - Points of interest (amendment W17-e): the reserved 'pois' layer draws them (`field/3d/poiObjects.ts`:
//   markers by type, rays, camera view cones, DOM labels) from `usePoiStore` while the store holds the POIs of the robot
//   shown, else from the model's robot3d.json; the page's scene seeds the store with those (the panel's edits then show
//   at once, and the Robot camera view and the shot arc read the same list). While the panel's "Place on the model" is on,
//   the page's canvas hands left-button presses on the robot, and on the direction arrow's tip, to the placing code
//   (`field/3d/picking.ts`; Shift snaps), and the arrow keys and Page Up and Page Down move the point; a press anywhere
//   else, and every press while it is off, moves the camera as always.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box3, Group, type Object3D, type PerspectiveCamera } from 'three';
import demoGlbUrl from '../../assets/robot3d/demo-robot.glb?url';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import { parseRobot3d, type Poi, type Vec3 } from '../../../shared/robot3d';
import { PanelCard, InlineState } from '../../components/panelKit';
import { Icon } from '../../components/icons';
import { createCameraControls, type CameraControls, type CameraControlsState } from '../../field/3d/cameraControls';
import { createFieldMesh, fieldColors, type FieldMesh } from '../../field/3d/fieldMesh';
import { boxCircle, layoutLabels, placedKey, poseLabels, projectPoint, shortName, viewProjection, type PlacedLabel, type SceneLabel } from '../../field/3d/labels';
import { LayerRegistry, parseLayerVisibility, type LayerId, type LayerImpl, type LayerRow } from '../../field/3d/layers';
import { bindOfficialField, type OfficialFieldBinding } from '../../field/3d/officialFieldMesh';
import { PLAN_LAYER_IMPLS, planColorsFrom, planLayerLabels } from '../../field/3d/planObjects';
import { GIZMO_GRAB_PX, ModelPicker, SNAP_KIND_PHRASE, aimOf, dragOnSurface, gizmoDirection, nudgeDelta, nudged, placeFromHit, round3Vec, type SnapKind } from '../../field/3d/picking';
import { createPoiLayer, gizmoTip, poiLayerLabels, type PoiLayerColors, type PoiSnapMarker } from '../../field/3d/poiObjects';
import { placeTargetId, poiModelKey, usePoiStore, type PoiModelRef, type PoiStoreState } from '../../field/3d/poiStore';
import { PoseObjects, poseColorsFrom, type PoseColors, type PoseObjectSpec } from '../../field/3d/poseObjects';
import { createFieldRenderer, disposeObject, type FieldRenderer, type RendererFailure } from '../../field/3d/renderer';
import { buildRobotBox, createRobotMesh, robotBoxDims, robotColorsFrom, type RobotAlliance, type RobotBoxDims, type RobotMesh } from '../../field/3d/robotMesh';
import { transformPoint } from '../../field/3d/sceneFrame';
import { SceneBinding, useScene, type Field3dCtx, type SceneSettings, type SceneStatus } from '../../field/3d/useScene';
import { parseSavedViews, savedViewsToJson, VIEW_PRESETS, type DriverStationChoice, type SavedView, type ViewKind } from '../../field/3d/views';
import type { FieldFrame } from '../../field/3d/sceneFrame';
import { readableInk } from '../../field/fieldInk';
import { Placer } from '../../field/placer';
import { DEFAULT_FIELD_PRESET } from '../../field/presets';
import { requestFieldProject, useFieldProject, type FieldProject } from '../../field/projectInfo';
import { routeColors } from '../../field/routeDraw';
import { prefersReducedMotion } from '../../lib/a11y';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { palette, uiFont, useStyleVersion } from '../../lib/canvas';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { readJSON, writeJSON } from '../../lib/storage';
import { cssVar, useTheme } from '../../lib/theme';
import * as poseTrail from '../../robot/poseTrail';
import { robotNowMs } from '../../robot/store';
import { ghostState as fieldGhostState, keepOutAlliance } from '../../widgets/special/fieldConfig';
import { addField3dAuditStates, setField3dSampler, type Field3dAuditState, type Field3dSample } from './auditStates';
import { FIELD3D_PANELS, type Field3dPanelContext, type RobotModelInput, type RobotModelKind, type RobotModelState } from './panels';
import { closeOfficialFieldDialog } from './OfficialFieldDialog';
import { useObjectsInScene } from './ObjectsPanel';
import { useComponentsInScene } from './ComponentsPanel';
import { useMeasureInScene } from './MeasurePanel';
import ViewToolbar from './ViewToolbar';
import PoseSourceControl from './PoseSourceControl';

// ---------------------------------------------------------------------------------------------------------------
// Words (sentence case, American English; the copy lint reads them)
// ---------------------------------------------------------------------------------------------------------------

export const FIELD3D_TEXT = {
  emptyTitle: 'No robot model yet.',
  emptyHint: 'Kinetic draws your robot as a box from the robot configuration.',
  useDemo: 'Use the demo robot',
  useBox: 'Use the box',
  demoName: 'Demo robot',
  demoHint: 'A sample model that ships with Kinetic, with camera, intake, and shooter exit points.',
  demoFailed: 'The demo robot could not be loaded, so the view shows the box.',
  loading: 'Loading the robot model…',
  previewLabel: 'Robot (no pose yet)',
  noPose: 'No robot pose yet, so the robot stands at the field center. Connect to the robot or play a recording.',
  replay: 'Replay: the view follows the recording.',
  missingTitle: 'The 3D view cannot start on this laptop',
  missingSteps: [
    'Update the graphics driver, then restart Kinetic.',
    'In a browser, turn on hardware acceleration (graphics acceleration) in its settings.',
    'Every other page works without the 3D view.',
  ],
  canvasName: '3D field. Drag to turn, right-drag to pan, and scroll to zoom. W, A, S, and D move, Q and E go down and up, and I, J, K, and L look around.',
  canvasPlaceName: (name: string) =>
    `3D field, placing ${name}. Click the robot to put the point there (Shift snaps), drag along the robot to slide it, drag the arrow tip to aim it, and use the arrow keys and Page Up or Page Down to move it. Other drags move the camera.`,
  placed: (name: string, p: Vec3, snap: SnapKind | null) =>
    `Placed ${name} at X ${p[0]}, Y ${p[1]}, Z ${p[2]} in${snap ? `, snapped to ${SNAP_KIND_PHRASE[snap]}` : ''}.`,
  aimed: (name: string, yaw: number, pitch: number) => `Aimed ${name}: yaw ${yaw}°, pitch ${pitch}°.`,
  moved: (name: string, x: number, y: number, z: number) => `Moved ${name} to X ${x}, Y ${y}, Z ${z} in.`,
} as const;

const ROBOT_KEY = 'kinetic.field3d.robot';
const LAYERS_KEY = 'kinetic.field3d.layers';
const VIEWS_KEY = 'kinetic.field3d.views';

/** Label text size (px) and chip padding. */
const LABEL_PX = 12;
const LABEL_PAD_X = 6;
const LABEL_PAD_Y = 3;
/** A labels key no layout gives (a layout's key is '' or ends in ';'), so the next frame rewrites the chips or hides them all. */
const LABELS_STALE = 'stale';

// ---------------------------------------------------------------------------------------------------------------
// The demo robot (r3-demo; Vite serves the GLB as a file, which the desktop app reads from its own folder)
// ---------------------------------------------------------------------------------------------------------------

let demoBytes: Promise<ArrayBuffer> | null = null;

function loadDemoBytes(): Promise<ArrayBuffer> {
  if (!demoBytes) {
    demoBytes = fetch(demoGlbUrl).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.arrayBuffer();
    });
    demoBytes.catch(() => {
      demoBytes = null;
    });
  }
  return demoBytes;
}

function asKind(v: unknown): RobotModelKind {
  return v === 'demo' ? 'demo' : 'box';
}

/** The robot the 3D Field page shows (box or demo robot, kept on this computer); the 3D Field widget shows the same. */
export function savedRobotKind(): RobotModelKind {
  return asKind(readJSON<unknown>(ROBOT_KEY, 'box'));
}

// ---------------------------------------------------------------------------------------------------------------
// The scene (imperative; one per mounted view)
// ---------------------------------------------------------------------------------------------------------------

export interface SceneCallbacks {
  onCamera(state: CameraControlsState): void;
  onStatus(status: SceneStatus): void;
  onRobot(state: RobotModelState): void;
  onLayers(rows: LayerRow[]): void;
}

export interface FieldChoice {
  presetId: string;
  frame: FieldFrame;
}

/** One 3D view's scene (the page's, and each 3D Field widget's, `widgets/special/Field3dWidget.tsx`). */
export class Field3dScene {
  readonly renderer: FieldRenderer;
  readonly binding: SceneBinding;
  readonly controls: CameraControls;
  readonly invalidate: () => void;
  private readonly cb: SceneCallbacks;
  private readonly labelsEl: HTMLElement;
  private mesh: FieldMesh;
  /** The official field CAD drawn in place of `mesh.field`, or null (officialFieldMesh.ts). */
  private official: Object3D | null = null;
  private readonly officialBinding: OfficialFieldBinding;
  private readonly registry: LayerRegistry<Field3dCtx>;
  private readonly objects: PoseObjects;
  private field: FieldChoice;
  private S: number;
  private dims: RobotBoxDims;
  private poseColors: PoseColors;
  private pois: readonly Poi[] = [];
  private robotKind: RobotModelKind = 'box';
  private robotToken = 0;
  private robotHeightIn: number;
  /** The robot's size in its own frame (in), for the labels that keep off it. */
  private readonly robotBox = new Box3();
  private alliance: RobotAlliance = null;
  private specs: PoseObjectSpec[] = [];
  private previewing = false;
  private lastStatus: SceneStatus | null = null;
  private readonly placer = new Placer(1, 1);
  private readonly placed: PlacedLabel[] = [];
  private readonly labelList: SceneLabel[] = [];
  private labelsKey = LABELS_STALE;
  private readonly vp: number[] = new Array<number>(16).fill(0);
  private viewW = 0;
  private viewH = 0;
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly sizeCache = new Map<string, { w: number; h: number }>();
  private labelBg = '';
  private labelInk = '';
  private labelFont = '';
  private readonly resizeObs: ResizeObserver | null;
  private readonly offFrame: () => void;
  private disposed = false;
  // --- points of interest (W17-e) ---
  /** The page's scene: it seeds usePoiStore with the model's POIs and places points on the model. */
  private readonly page: boolean;
  /** The POIs of the robot's robot3d.json, and which model they belong to (poiStore's key). */
  private sidecarPois: readonly Poi[] = [];
  private poiRef: PoiModelRef = { kind: 'box', name: '' };
  private poiColors: PoiLayerColors = { highlight: '#000000', snap: '#000000' };
  private readonly offPoiStore: () => void;
  private readonly picker = new ModelPicker();
  private placeOn = false;
  private snapMarker: PoiSnapMarker | null = null;
  private drag: { kind: 'place' | 'aim'; pointerId: number; id: string; key: string; point: Vec3; snap: SnapKind | null; moved: boolean } | null = null;
  private dragCount = 0;
  private hover: { x: number; y: number; shift: boolean } | null = null;
  private hoverFrame = 0;
  private readonly vpPick: number[] = new Array<number>(16).fill(0);
  private readonly placeRemovers: (() => void)[] = [];

  constructor(renderer: FieldRenderer, labelsEl: HTMLElement, field: FieldChoice, project: FieldProject | null, layersSaved: unknown, cb: SceneCallbacks, opts: { page?: boolean } = {}) {
    this.renderer = renderer;
    this.labelsEl = labelsEl;
    this.cb = cb;
    this.page = !!opts.page;
    this.invalidate = () => renderer.invalidate();
    this.field = field;
    const fc = fieldColors();
    renderer.setBackground(fc.background);
    this.mesh = createFieldMesh(field.presetId, 'pedro', { colors: fc });
    this.S = this.mesh.scene.size;
    renderer.scene.add(this.mesh.root); // the lights stay here; the Field layer takes the geometry
    renderer.onProfile((p) => this.mesh.applyProfile(p));

    this.dims = robotBoxDims(project);
    this.robotHeightIn = this.dims.heightIn;
    this.poseColors = poseColorsFrom(palette());
    this.objects = new PoseObjects({ dims: this.dims, colors: this.poseColors, robot: buildRobotBox(this.dims, robotColorsFrom(fc), null) });
    this.binding = new SceneBinding(this.settings());

    this.registry = new LayerRegistry<Field3dCtx>(this.binding.ctx, { visibility: layersSaved });
    this.registry.register('field', this.fieldImpl());
    const pose = this.poseImpls();
    this.registry.register('robot', pose.robot);
    this.registry.register('ghosts', pose.ghosts);
    this.registry.register('trails', pose.trails);
    this.registry.register('trajectories', PLAN_LAYER_IMPLS.trajectories);
    this.registry.register('keepOuts', PLAN_LAYER_IMPLS.keepOuts);
    this.registry.register(
      'pois',
      createPoiLayer<Field3dCtx>({
        pois: () => this.pois,
        robotMatrix: () => this.objects.robot?.root.matrix.elements ?? null,
        selectedId: () => this.highlightId(),
        snap: () => this.snapMarker,
        colors: () => this.poiColors,
      }),
    );
    // Labels are DOM chips: the layer draws nothing in WebGL; its switch shows or hides the chips.
    this.registry.register('labels', { build: () => Object.assign(new Group(), { name: 'field3d.labels' }) });
    renderer.scene.add(this.registry.root);
    this.officialBinding = bindOfficialField({
      presetId: () => this.field.presetId,
      size: () => this.S,
      onObject: (o) => this.setOfficialField(o),
    });

    const canvas = renderer.canvas;
    canvas.classList.add('f3-canvas');
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-roledescription', '3D view');
    canvas.setAttribute('aria-label', FIELD3D_TEXT.canvasName);
    canvas.dataset.f3Canvas = '';
    this.controls = createCameraControls({
      camera: renderer.camera as PerspectiveCamera,
      element: canvas,
      host: renderer,
      fieldSizeIn: this.S,
      robot: () => this.binding.mainPose(),
      pois: () => this.pois,
      alliance: () => this.binding.status.alliance,
      // the audit captures each view where it ends, so it skips the animation too
      reducedMotion: () => prefersReducedMotion() || canvasAuditOn(),
      onChange: (s) => cb.onCamera(s),
    });

    const ctx = document.createElement('canvas').getContext('2d');
    this.measureCtx = ctx;
    this.readLabelTheme();
    this.resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.measureView()) : null;
    this.resizeObs?.observe(labelsEl);
    this.measureView();
    // after the controls' own callback, so the labels see this frame's camera
    this.offFrame = renderer.onFrame((_dt, now) => this.frame(now));
    this.offPoiStore = usePoiStore.subscribe((s, prev) => this.onPoiStore(s, prev));
    if (this.page) this.listenPlace(canvas);
    this.onPlaceState();
    cb.onLayers(this.layerRows());
    this.invalidate();
  }

  // --- settings ------------------------------------------------------------------------------------------------

  private settings(): SceneSettings {
    const P = palette();
    const theme = useTheme.getState().theme;
    const read = (name: string) => cssVar(name);
    const RC = routeColors(P, read, theme);
    return {
      S: this.S,
      presetId: this.field.presetId,
      frame: this.field.frame,
      pois: this.pois,
      planColors: planColorsFrom(P, RC),
      routeColors: RC,
      accent: P.accent,
      read,
      alliance: (st, routeTopics, project) => keepOutAlliance(st, routeTopics, project ?? { defaultAlliance: 'red' }),
      ghostState: (st, kind, topic) => (kind === 'vision' ? fieldGhostState(st, topic, robotNowMs()) : { show: true, alpha: 1 }),
      trails: poseTrail,
    };
  }

  private readLabelTheme() {
    const P = palette();
    this.labelBg = P.panel;
    this.labelInk = P.text;
    this.poiColors = { highlight: P.text, snap: P.accent };
    this.labelFont = uiFont(LABEL_PX, 600);
    this.sizeCache.clear();
  }

  /** Another field preset or frame (Settings > Project > Field and robot). */
  setField(field: FieldChoice): void {
    if (this.disposed || (field.presetId === this.field.presetId && field.frame === this.field.frame)) return;
    const presetChanged = field.presetId !== this.field.presetId;
    this.field = field;
    if (presetChanged) {
      const old = this.mesh;
      this.mesh = createFieldMesh(field.presetId, 'pedro', { colors: fieldColors() });
      this.mesh.applyProfile(this.renderer.profile);
      this.S = this.mesh.scene.size;
      this.renderer.scene.add(this.mesh.root);
      // the official field of the old preset goes; the binding brings the new preset's when it is on
      const oldOfficial = this.official;
      this.official = null;
      this.registry.register('field', this.fieldImpl());
      if (oldOfficial) disposeObject(oldOfficial);
      old.root.add(old.field);
      old.dispose();
      this.controls.setFieldSize(this.S);
      this.officialBinding.reset();
    }
    this.binding.setSettings(this.settings());
    this.invalidate();
  }

  /** The Auto Builder project changed: a new box size (the box is rebuilt; a model keeps its own shape). */
  setProject(project: FieldProject | null): void {
    if (this.disposed) return;
    const dims = robotBoxDims(project);
    if (JSON.stringify(dims) === JSON.stringify(this.dims)) return;
    this.dims = dims;
    this.objects.setDims(dims);
    if (this.robotKind === 'box') void this.setRobot('box');
    else this.invalidate();
  }

  /** The theme changed: everything is recolored in place. */
  recolor(): void {
    if (this.disposed) return;
    const fc = fieldColors();
    this.renderer.setBackground(fc.background);
    this.mesh.setColors(fc);
    this.poseColors = poseColorsFrom(palette());
    this.objects.setColors(this.poseColors);
    this.objects.robot?.setColors(robotColorsFrom(fc));
    this.readLabelTheme();
    this.labelsKey = LABELS_STALE;
    this.binding.setSettings(this.settings());
    this.invalidate();
  }

  // --- the robot -----------------------------------------------------------------------------------------------

  /** Shows the box, the demo robot, or a model. Resolves once it is drawn (or fell back to the box). */
  async setRobot(kind: RobotModelKind, model?: RobotModelInput | null): Promise<void> {
    if (this.disposed) return;
    const token = ++this.robotToken;
    const colors = robotColorsFrom(fieldColors());
    if (kind === 'box' || (kind === 'model' && !model)) {
      this.robotKind = 'box';
      this.useMesh(buildRobotBox(this.dims, colors, this.alliance), [], { kind: 'box', name: '' }, '');
      this.cb.onRobot({ kind: 'box', name: '', loading: false, fallback: '' });
      return;
    }
    this.cb.onRobot({ kind, name: kind === 'demo' ? FIELD3D_TEXT.demoName : model?.name ?? '', loading: true, fallback: '' });
    let src: RobotModelInput;
    try {
      src = kind === 'demo' ? { name: FIELD3D_TEXT.demoName, bytes: await loadDemoBytes(), sidecar: demoSidecar } : (model as RobotModelInput);
    } catch {
      if (token !== this.robotToken || this.disposed) return;
      this.robotKind = 'box';
      this.useMesh(buildRobotBox(this.dims, colors, this.alliance), [], { kind: 'box', name: '' }, '');
      this.cb.onRobot({ kind: 'box', name: '', loading: false, fallback: FIELD3D_TEXT.demoFailed });
      return;
    }
    const sidecar = parseRobot3d(src.sidecar).value;
    // createRobotMesh never rejects: a model that cannot be read comes back as the box with its fallback message
    const res = await createRobotMesh({
      model: { bytes: src.bytes, alignment: sidecar?.alignment ?? null, hidden: sidecar?.parts.filter((p) => p.hidden).map((p) => p.name) },
      dims: this.dims,
      colors,
      alliance: this.alliance,
    });
    if (token !== this.robotToken || this.disposed) {
      res.mesh.dispose();
      return;
    }
    this.robotKind = res.fallback ? 'box' : kind;
    const ref: PoiModelRef = res.fallback ? { kind: 'box', name: '' } : { kind, name: src.name };
    const fileName = res.fallback ? '' : kind === 'demo' ? sidecar?.name ?? '' : src.name;
    this.useMesh(res.mesh, res.fallback ? [] : sidecar?.pois ?? [], ref, fileName);
    this.cb.onRobot({ kind: this.robotKind, name: res.fallback ? '' : src.name, loading: false, fallback: res.fallback ?? '', imported: !res.fallback && !!src.imported });
  }

  private useMesh(mesh: RobotMesh, pois: readonly Poi[], ref: PoiModelRef, fileName: string) {
    this.sidecarPois = pois;
    this.poiRef = ref;
    this.endDrag();
    this.snapMarker = null;
    // the page's scene seeds the store with the model's POIs (the panel's loadModel for the same model then keeps them)
    if (this.page) usePoiStore.getState().loadModel(ref, fileName, pois);
    this.pois = this.currentPois();
    this.robotHeightIn = this.dims.heightIn;
    // robot inches, z up: the root is not placed yet (identity)
    mesh.root.updateMatrixWorld(true);
    const box = this.robotBox.setFromObject(mesh.root);
    if (mesh.kind === 'model') {
      // the model's top lifts its label clear of it
      if (Number.isFinite(box.max.z) && box.max.z > 0) this.robotHeightIn = Math.max(this.dims.heightIn, box.max.z);
    }
    this.objects.setRobot(mesh);
    this.binding.setSettings(this.settings());
    this.invalidate();
  }

  // --- layers --------------------------------------------------------------------------------------------------

  private fieldImpl(): LayerImpl<Field3dCtx> {
    const object = this.official ?? this.mesh.field;
    return {
      build: () => object,
      dispose: () => {
        /* the FieldMesh owns its geometry and the scene owns the official field; setField, setOfficialField, and dispose free them */
      },
    };
  }

  /** The official field CAD in place of the field meshes, or null for the meshes (the binding of officialFieldMesh.ts). */
  private setOfficialField(object: Object3D | null): void {
    if (this.disposed) {
      if (object) disposeObject(object);
      return;
    }
    const old = this.official;
    if (old === object) return;
    this.official = object;
    this.registry.register('field', this.fieldImpl());
    if (old) disposeObject(old);
    this.invalidate();
  }

  private poseImpls(): Record<'robot' | 'ghosts' | 'trails', LayerImpl<Field3dCtx>> {
    let lastTick = -1;
    const place = (_o: unknown, ctx: Field3dCtx, tick: number) => {
      if (tick === lastTick) return false;
      lastTick = tick;
      this.specs = this.objects.update(ctx.pose, ctx.trails);
      this.placePreview();
      return true;
    };
    const keep = () => {
      /* PoseObjects owns these groups */
    };
    return {
      robot: { build: () => this.objects.robotGroup, update: place, dispose: keep },
      ghosts: { build: () => this.objects.ghostGroup, update: place, dispose: keep },
      trails: { build: () => this.objects.trailGroup, update: place, dispose: keep },
    };
  }

  /** With no main pose, the robot stands at the field center (its label says it has no pose yet). */
  private placePreview() {
    const robot = this.objects.robot;
    this.previewing = !!robot && !this.specs.some((s) => s.id === 'robot');
    if (!robot || !this.previewing) return;
    robot.setPose('pedro', this.S, { x: this.S / 2, y: this.S / 2, heading: 0 });
    robot.root.visible = true;
  }

  layerRows(): LayerRow[] {
    return this.registry.list().filter((l) => l.available);
  }

  setLayer(id: LayerId, on: boolean): void {
    if (this.registry.setOn(id, on)) {
      this.labelsKey = LABELS_STALE;
      this.invalidate();
    }
    this.cb.onLayers(this.layerRows());
  }

  layerVisibility(): Record<LayerId, boolean> {
    return this.registry.visibility();
  }

  // --- frames and labels ---------------------------------------------------------------------------------------

  private frame(now: number) {
    if (this.disposed) return;
    if (this.binding.flush()) {
      this.registry.update(this.binding.ctx);
      // the robot views follow the new pose in this same frame
      this.controls.update(now);
      const st = this.binding.status;
      if (st !== this.lastStatus) {
        this.lastStatus = st;
        if (st.alliance !== this.alliance) {
          this.alliance = st.alliance;
          this.objects.robot?.setAlliance(st.alliance);
        }
        this.cb.onStatus(st);
      }
    }
    this.drawLabels();
  }

  private measureView() {
    this.viewW = this.labelsEl.clientWidth;
    this.viewH = this.labelsEl.clientHeight;
    this.labelsKey = LABELS_STALE;
  }

  private measure = (text: string): { w: number; h: number } => {
    const hit = this.sizeCache.get(text);
    if (hit) return hit;
    const ctx = this.measureCtx;
    let tw = text.length * LABEL_PX * 0.6;
    if (ctx) {
      ctx.font = this.labelFont;
      tw = ctx.measureText(text).width;
    }
    // the 1 px border on each side, and 4 px of slack: the DOM may lay the text out a hair wider than the canvas measured it
    const size = { w: Math.ceil(tw) + 2 * LABEL_PAD_X + 6, h: Math.round(LABEL_PX * 1.3) + 2 * LABEL_PAD_Y + 2 };
    if (this.sizeCache.size > 400) this.sizeCache.clear();
    this.sizeCache.set(text, size);
    return size;
  };

  private colorOf = (id: string): string => {
    const c = this.poseColors;
    return id === 'vision' ? c.vision : id === 'target' ? c.target : id === 'start' ? c.start : this.labelInk;
  };

  private collectLabels(): SceneLabel[] {
    const out = this.labelList;
    out.length = 0;
    const robotOn = this.registry.isOn('robot');
    const ghostsOn = this.registry.isOn('ghosts');
    const shown = this.specs.filter((s) => (s.id === 'robot' ? robotOn : ghostsOn));
    const pose = poseLabels(shown, this.robotHeightIn, this.colorOf);
    // the placer places in this order: first the no-go areas, so those labels stay where they are while the robot
    // drives; then the robot, the routes' names (they make room for the robot's), the points of interest (the one being
    // placed and the snap marker first), the ghosts, and the current step and shot; a POI label never forces its way in
    if (this.registry.isOn('keepOuts')) for (const l of planLayerLabels(this.registry.object('keepOuts'))) out.push({ ...l, text: shortName(l.text) });
    const plan = this.registry.isOn('trajectories') ? planLayerLabels(this.registry.object('trajectories')) : [];
    for (const l of pose) if (l.keep) out.push(l);
    if (this.previewing && robotOn) {
      const at = this.objects.robot?.root.matrix.elements;
      if (at) out.push({ id: 'pose:robot', kind: 'pose', text: FIELD3D_TEXT.previewLabel, at: [at[12], at[13] + (this.robotHeightIn + 3) * 0.0254, at[14]], color: this.labelInk, prio: 100, keep: true });
    }
    for (const l of plan) if (l.kind === 'route') out.push(l);
    if (this.registry.isOn('pois')) {
      const pois = poiLayerLabels(this.registry.object('pois'));
      for (const l of [...pois].sort((a, b) => b.prio - a.prio)) out.push(l);
    }
    for (const l of pose) if (!l.keep) out.push(l);
    for (const l of plan) if (l.kind !== 'route') out.push(l);
    return out;
  }

  /** Where the robot is on the view, or null when it is not drawn. */
  private robotCircle(w: number, h: number) {
    const robot = this.objects.robot;
    if (!robot?.root.visible || !this.registry.isOn('robot') || this.robotBox.isEmpty()) return null;
    return boxCircle(this.vp, robot.root.matrix.elements, this.robotBox.min.toArray(), this.robotBox.max.toArray(), w, h);
  }

  private drawLabels() {
    const w = this.viewW;
    const h = this.viewH;
    let placed: PlacedLabel[] = this.placed;
    if (!this.registry.isOn('labels') || !(w > 0) || !(h > 0)) placed.length = 0;
    else {
      const cam = this.renderer.camera;
      cam.updateMatrixWorld();
      viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vp);
      this.placer.reset(w, h);
      placed = layoutLabels(this.collectLabels(), this.vp, w, h, { placer: this.placer, robot: this.robotCircle(w, h), readableInk, measure: this.measure, bg: this.labelBg, ink: this.labelInk, em: LABEL_PX }, this.placed);
    }
    const key = placedKey(placed);
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    writeLabels(this.labelsEl, placed);
  }

  // --- points of interest (W17-e) -------------------------------------------------------------------------

  /** The POIs drawn: the store's while it holds this robot's (the panel edits them), else the robot3d.json ones. */
  private currentPois(): readonly Poi[] {
    const s = usePoiStore.getState();
    return s.modelKey && s.modelKey === poiModelKey(this.poiRef) ? s.pois : this.sidecarPois;
  }

  private onPoiStore(s: PoiStoreState, prev: PoiStoreState) {
    if (this.disposed) return;
    if (s.pois !== prev.pois || s.modelKey !== prev.modelKey || s.selectedId !== prev.selectedId) {
      const next = this.currentPois();
      if (next !== this.pois) {
        this.pois = next;
        // the Robot camera view and the shot arc read the same list
        this.binding.setSettings(this.settings());
      }
      this.binding.markDirty();
      this.invalidate();
    }
    // the canvas's cursor and name follow the place state and the point placed (a rename, or the last point deleted)
    if (s.place !== prev.place || s.pois !== prev.pois || s.modelKey !== prev.modelKey) this.onPlaceState();
  }

  /** The point drawn larger with its direction arrow: the one being placed, else the one open in the editor. */
  private highlightId(): string | null {
    const s = usePoiStore.getState();
    if (s.modelKey !== poiModelKey(this.poiRef)) return null;
    return this.placeOn ? placeTargetId(s) : s.selectedId;
  }

  /** The POI being placed (on the robot shown), or null. */
  private placeTarget(): Poi | null {
    const s = usePoiStore.getState();
    if (!this.placeOn || s.modelKey !== poiModelKey(this.poiRef)) return null;
    const id = placeTargetId(s);
    return s.pois.find((p) => p.id === id) ?? null;
  }

  /** "Place on the model" turned on or off, or another point chosen: the canvas's cursor and name follow. */
  private onPlaceState() {
    const on = this.page && usePoiStore.getState().place.on;
    const canvas = this.renderer.canvas;
    if (on !== this.placeOn) {
      this.placeOn = on;
      if (!on) {
        this.endDrag();
        this.hover = null;
        this.snapMarker = null;
      }
    }
    const target = this.placeTarget();
    const placing = on && !!target;
    const label = placing ? FIELD3D_TEXT.canvasPlaceName(target.name) : FIELD3D_TEXT.canvasName;
    if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label);
    canvas.style.cursor = placing ? 'crosshair' : '';
    canvas.dataset.f3Placing = placing ? 'on' : 'off';
    this.binding.markDirty();
    this.invalidate();
  }

  /** The page's canvas: pointer presses on the robot and the arrow tip, and the nudge keys, while placing (capture phase, before the camera). */
  private listenPlace(canvas: HTMLCanvasElement) {
    const on = (type: string, fn: EventListener) => {
      canvas.addEventListener(type, fn, { capture: true });
      this.placeRemovers.push(() => canvas.removeEventListener(type, fn, { capture: true }));
    };
    on('pointerdown', this.onPlaceDown as EventListener);
    on('pointermove', this.onPlaceMove as EventListener);
    on('pointerup', this.onPlaceUp as EventListener);
    on('pointercancel', this.onPlaceUp as EventListener);
    on('pointerleave', this.onPlaceLeave as EventListener);
    on('keydown', this.onPlaceKey as EventListener);
  }

  /** Normalized device x and y (-1 to 1) of a pointer event on the canvas, and its CSS px offset. */
  private ndcOf(e: { clientX: number; clientY: number }) {
    const r = this.renderer.canvas.getBoundingClientRect();
    const w = r.width || 1;
    const h = r.height || 1;
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    return { x: (px / w) * 2 - 1, y: 1 - (py / h) * 2, px, py, w, h };
  }

  /** The robot to place on: shown (its layer on), or null. */
  private pickRoot(): Object3D | null {
    const robot = this.objects.robot;
    return robot && this.registry.isOn('robot') ? robot.root : null;
  }

  /** True when the pointer is on the direction arrow's tip of `poi`. */
  private nearGizmo(poi: Poi, at: { px: number; py: number; w: number; h: number }): boolean {
    const root = this.objects.robot?.root;
    if (!root || !this.registry.isOn('pois')) return false;
    const cam = this.renderer.camera;
    cam.updateMatrixWorld();
    viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vpPick);
    const tip = projectPoint(this.vpPick, transformPoint(root.matrix.elements, gizmoTip(poi)), at.w, at.h, 0);
    return !!tip && Math.hypot(tip.x - at.px, tip.y - at.py) <= GIZMO_GRAB_PX;
  }

  private snapping(shift: boolean): boolean {
    return shift || usePoiStore.getState().place.snap;
  }

  private setSnapMarker(m: PoiSnapMarker | null) {
    const a = this.snapMarker;
    if (a === m || (a && m && a.kind === m.kind && a.point.every((v, i) => v === m.point[i]))) return;
    this.snapMarker = m;
    this.binding.markDirty();
    this.invalidate();
  }

  private readonly onPlaceDown = (e: PointerEvent): void => {
    // a second finger while one drags goes to the camera (a pinch), as do the other buttons and modified presses
    if (this.disposed || !this.placeOn || this.drag || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = this.placeTarget();
    const root = this.pickRoot();
    if (!target || !root) return;
    const at = this.ndcOf(e);
    const cam = this.renderer.camera;
    const key = `place:${++this.dragCount}`;
    const point: Vec3 = [target.xIn, target.yIn, target.zIn];
    if (this.nearGizmo(target, at)) {
      this.drag = { kind: 'aim', pointerId: e.pointerId, id: target.id, key, point, snap: null, moved: false };
    } else {
      const hit = this.picker.pick(root, cam, at.x, at.y);
      // a press off the robot moves the camera, as always
      if (!hit) return;
      const r = placeFromHit(hit, this.snapping(e.shiftKey));
      const p = round3Vec(r.point);
      usePoiStore.getState().edit(target.id, { xIn: p[0], yIn: p[1], zIn: p[2] }, key);
      this.drag = { kind: 'place', pointerId: e.pointerId, id: target.id, key, point: p, snap: r.snap, moved: true };
      this.setSnapMarker({ point: p, kind: r.snap });
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    try {
      this.renderer.canvas.focus({ preventScroll: true });
      this.renderer.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
  };

  private readonly onPlaceMove = (e: PointerEvent): void => {
    if (this.disposed || !this.placeOn) return;
    const d = this.drag;
    if (!d) {
      // hover: show where a click would put the point (and what Shift snaps to), once a frame
      this.hover = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
      if (!this.hoverFrame) this.hoverFrame = requestAnimationFrame(() => this.runHover());
      return;
    }
    if (e.pointerId !== d.pointerId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const root = this.objects.robot?.root;
    if (!root) return;
    const at = this.ndcOf(e);
    const cam = this.renderer.camera;
    if (d.kind === 'aim') {
      const ray = this.picker.robotRay(root, cam, at.x, at.y);
      const dir = ray && gizmoDirection(d.point, ray.origin, ray.dir);
      if (!dir) return;
      const aim = aimOf(dir);
      const r = usePoiStore.getState().edit(d.id, aim, d.key);
      if (r.ok) d.moved = true;
      return;
    }
    const hit = this.pickRoot() ? this.picker.pick(root, cam, at.x, at.y) : null;
    const step = dragOnSurface(d.point, hit, this.snapping(e.shiftKey));
    if (!step.onModel) return;
    const p = round3Vec(step.point);
    if (p.every((v, i) => v === d.point[i])) return;
    d.point = p;
    d.snap = step.snap;
    usePoiStore.getState().edit(d.id, { xIn: p[0], yIn: p[1], zIn: p[2] }, d.key);
    this.setSnapMarker({ point: p, kind: step.snap });
  };

  private readonly onPlaceUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.endDrag();
    const poi = usePoiStore.getState().pois.find((p) => p.id === d.id);
    if (!poi || !d.moved) return;
    const note = d.kind === 'aim' ? FIELD3D_TEXT.aimed(poi.name, poi.yawDeg, poi.pitchDeg) : FIELD3D_TEXT.placed(poi.name, d.point, d.snap);
    usePoiStore.getState().setPlace({ note });
  };

  private readonly onPlaceLeave = (): void => {
    if (this.drag) return;
    this.hover = null;
    this.setSnapMarker(null);
  };

  private readonly onPlaceKey = (e: KeyboardEvent): void => {
    if (this.disposed || !this.placeOn || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const delta = nudgeDelta(e.key, e.shiftKey);
    const target = this.placeTarget();
    if (!delta || !target) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const next = nudged(target, delta);
    const r = usePoiStore.getState().edit(target.id, next);
    if (r.ok) usePoiStore.getState().setPlace({ note: FIELD3D_TEXT.moved(target.name, next.xIn, next.yIn, next.zIn) });
  };

  private runHover() {
    this.hoverFrame = 0;
    const h = this.hover;
    const root = this.pickRoot();
    if (this.disposed || !h || !root || this.drag || !this.placeTarget()) return this.setSnapMarker(null);
    const at = this.ndcOf({ clientX: h.x, clientY: h.y });
    const hit = this.picker.pick(root, this.renderer.camera, at.x, at.y);
    if (!hit) return this.setSnapMarker(null);
    const r = placeFromHit(hit, this.snapping(h.shift));
    this.setSnapMarker({ point: round3Vec(r.point), kind: r.snap });
  }

  private endDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    try {
      this.renderer.canvas.releasePointerCapture(d.pointerId);
    } catch {
      /* already released */
    }
  }

  /** The audit's snap state: the snap marker where the pointer would be over the middle of the robot. */
  auditSnap(): boolean {
    const root = this.pickRoot();
    if (!root) return false;
    const cam = this.renderer.camera;
    cam.updateMatrixWorld();
    root.updateWorldMatrix(true, true);
    viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vpPick);
    const box = new Box3().setFromObject(root);
    if (box.isEmpty()) return false;
    const c = box.getCenter(box.min.clone());
    const w = this.renderer.canvas.clientWidth || 1;
    const h = this.renderer.canvas.clientHeight || 1;
    const at = projectPoint(this.vpPick, [c.x, c.y, c.z], w, h, 0);
    if (!at) return false;
    for (const [dx, dy] of [[0, 0], [0, -0.02], [0.02, 0], [-0.02, 0], [0, 0.02]]) {
      const hit = this.picker.pick(root, cam, (at.x / w) * 2 - 1 + dx, 1 - (at.y / h) * 2 + dy);
      if (!hit) continue;
      const r = placeFromHit(hit, true);
      this.setSnapMarker({ point: round3Vec(r.point), kind: r.snap });
      return true;
    }
    return false;
  }

  /** Draws a frame now and reads back a grid of pixels (the audit's rendered-frame check). */
  sample(): Field3dSample {
    const r = this.renderer;
    r.three.render(r.scene, r.camera);
    const calls = r.three.info.render.calls;
    const gl = r.three.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const px = new Uint8Array(4);
    const seen = new Set<number>();
    let n = 0;
    for (let i = 1; i <= 12; i++) {
      for (let j = 1; j <= 12; j++) {
        gl.readPixels(Math.floor((w * i) / 13), Math.floor((h * j) / 13), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        seen.add((px[0] << 16) | (px[1] << 8) | px[2]);
        n++;
      }
    }
    return { status: r.status, distinct: seen.size, samples: n, calls };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.robotToken++;
    this.offPoiStore();
    this.endDrag();
    if (this.hoverFrame) cancelAnimationFrame(this.hoverFrame);
    for (const off of this.placeRemovers.splice(0)) off();
    this.officialBinding.dispose();
    this.offFrame();
    this.resizeObs?.disconnect();
    this.controls.dispose();
    this.registry.dispose();
    this.objects.dispose();
    if (this.official) disposeObject(this.official);
    this.official = null;
    this.mesh.root.add(this.mesh.field);
    this.mesh.dispose();
    this.renderer.dispose();
    this.labelsEl.replaceChildren();
  }
}

/** Writes the placed labels as chips into `root`, reusing its spans. */
function writeLabels(root: HTMLElement, placed: readonly PlacedLabel[]) {
  while (root.children.length < placed.length) {
    const s = document.createElement('span');
    s.className = 'f3-label';
    root.appendChild(s);
  }
  for (let i = 0; i < root.children.length; i++) {
    const el = root.children[i] as HTMLElement;
    const p = placed[i];
    if (!p) {
      el.hidden = true;
      continue;
    }
    el.hidden = false;
    if (el.textContent !== p.text) el.textContent = p.text;
    el.dataset.kind = p.kind;
    el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
    el.style.width = `${p.w}px`;
    el.style.height = `${p.h}px`;
    el.style.color = p.ink;
    el.style.background = p.bg;
    el.style.borderColor = p.border;
    el.style.setProperty('--pole-x', `${Math.round(p.poleX ?? 0)}px`);
    el.style.setProperty('--pole-h', `${Math.round(p.poleH ?? 0)}px`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The view (React)
// ---------------------------------------------------------------------------------------------------------------

export function fieldChoice(preset: string | undefined, frame: string | undefined): FieldChoice {
  return { presetId: preset ?? DEFAULT_FIELD_PRESET, frame: frame === 'ftc' ? 'ftc' : 'pedro' };
}

/** This step's audit states (box robot, demo robot, each view, and the layers panel). */
function field3dAuditStates(scene: Field3dScene, rows: () => LayerRow[]): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  // the same page whichever state ran before: the official field dialog (its states come first) closes, or it would
  // cover the view in every capture; every state but the layers one shows all the layers (the layers state leaves only
  // the field on for its capture)
  const allLayers = () => {
    closeOfficialFieldDialog();
    for (const r of rows()) if (!r.on) scene.setLayer(r.id, true);
  };
  const view = async (kind: ViewKind, station?: DriverStationChoice) => {
    allLayers();
    scene.controls.setView(kind, station ? { station } : {});
    scene.invalidate();
    await frames();
  };
  const states: Field3dAuditState[] = [
    {
      name: 'Box robot',
      enter: async () => {
        allLayers();
        await scene.setRobot('box');
        scene.controls.reset();
        await frames();
      },
    },
    {
      name: 'Demo robot',
      enter: async () => {
        allLayers();
        await scene.setRobot('demo');
        scene.controls.reset();
        await frames();
      },
    },
    ...VIEW_PRESETS.map((v) => ({ name: `View: ${v.label}`, enter: () => view(v.id) })),
    { name: 'View: Alliance station, blue alliance, station 2', enter: () => view('driverStation', { alliance: 'blue', station: 2 }) },
    {
      name: 'Layers panel: only the field',
      enter: async () => {
        closeOfficialFieldDialog();
        scene.controls.reset();
        for (const r of rows()) scene.setLayer(r.id, r.id === 'field');
        document.querySelector('[data-f3-layers]')?.scrollIntoView({ block: 'nearest' });
        // captured like this; the next state switches the layers back on
        await frames();
      },
    },
  ];
  return states;
}

/** The names of the 8 S18 audit states (place mode, the placed point's ray, a camera's view cone, a snap marker, off). */
export const PLACE_AUDIT_STATES = [
  'Place on the model: on',
  'Place on the model: selected point and its ray',
  'Place on the model: camera view cone',
  'Place on the model: snap marker',
  'Place on the model: off',
] as const;

/**
 * 8 S18's audit states (only while the audit runs): each shows the demo robot, every layer, no editor, and a view of
 * the robot, then turns "Place on the model" on for a point; the last turns it off again, so later states read as before.
 */
function placeAuditStates(scene: Field3dScene, rows: () => LayerRow[]): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (pick: 'other' | 'camera' | 'first') => {
    // the same page whichever state ran before: the official field dialog closes first
    closeOfficialFieldDialog();
    await scene.setRobot('demo');
    for (const r of rows()) if (!r.on) scene.setLayer(r.id, true);
    const st = usePoiStore.getState();
    st.select(null);
    const list = st.pois;
    const poi = pick === 'camera' ? list.find((p) => p.type === 'camera') : pick === 'other' ? list.find((p) => p.type === 'shooterExit') ?? list.find((p) => p.type !== 'camera') : list[0];
    st.setPlace({ on: true, id: poi?.id ?? null, snap: false, note: '' });
    if (!scene.controls.setView('orbitRobot').ok) scene.controls.reset();
    scene.invalidate();
    await frames();
    document.querySelector('[data-poi-place]')?.scrollIntoView({ block: 'nearest' });
    await frames();
  };
  return [
    { name: PLACE_AUDIT_STATES[0], enter: () => prepare('first') },
    { name: PLACE_AUDIT_STATES[1], enter: () => prepare('other') },
    { name: PLACE_AUDIT_STATES[2], enter: () => prepare('camera') },
    {
      name: PLACE_AUDIT_STATES[3],
      enter: async () => {
        await prepare('other');
        scene.auditSnap();
        await frames();
      },
    },
    {
      name: PLACE_AUDIT_STATES[4],
      enter: async () => {
        usePoiStore.getState().setPlace({ on: false, note: '' });
        scene.controls.reset();
        await frames();
      },
    },
  ];
}

export default function Field3dView() {
  const viewRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Field3dScene | null>(null);
  const [failure, setFailure] = useState<{ reason: RendererFailure; message: string } | null>(null);
  const [camera, setCamera] = useState<CameraControlsState | null>(null);
  const [status, setStatus] = useState<SceneStatus | null>(null);
  const [robot, setRobot] = useState<RobotModelState>({ kind: 'box', name: '', loading: false, fallback: '' });
  const [layers, setLayers] = useState<LayerRow[]>([]);
  const [saved, setSaved] = useState<SavedView[]>(() => parseSavedViews(readJSON<unknown>(VIEWS_KEY, null)).views);
  const [defaults] = useFieldAppDefaults();
  const project = useFieldProject((s) => s.project);
  const styleVersion = useStyleVersion();
  const field = useMemo(() => fieldChoice(defaults.preset, defaults.frame), [defaults.preset, defaults.frame]);
  const first = useRef({ field, project });
  first.current = { field, project };

  useEffect(() => {
    requestFieldProject();
  }, []);

  // the scene: made once, freed on unmount
  useEffect(() => {
    const host = viewRef.current;
    const labels = labelsRef.current;
    if (!host || !labels) return;
    const made = createFieldRenderer({ container: host, background: fieldColors().background });
    if (!made.ok) {
      setFailure({ reason: made.reason, message: made.message });
      return setField3dSampler(() => ({ status: made.reason, distinct: 0, samples: 0, calls: 0 }));
    }
    const s = new Field3dScene(made.renderer, labels, first.current.field, first.current.project, readJSON<unknown>(LAYERS_KEY, null), {
      onCamera: setCamera,
      onStatus: setStatus,
      onRobot: setRobot,
      onLayers: setLayers,
    }, { page: true });
    setScene(s);
    void s.setRobot(savedRobotKind());
    const offSampler = setField3dSampler(() => s.sample());
    return () => {
      offSampler();
      s.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => scene?.setField(field), [scene, field]);
  useEffect(() => scene?.setProject(project), [scene, project]);
  const styleSeen = useRef(styleVersion);
  useEffect(() => {
    if (styleSeen.current === styleVersion) return;
    styleSeen.current = styleVersion;
    scene?.recolor();
  }, [scene, styleVersion]);
  useScene(scene?.binding ?? null, scene?.invalidate ?? null);
  // --- r3-objects --- (item 8 S26, amendment W18-e): the Objects list (ObjectsPanel.tsx) drawn in this page's scene
  // only, outside the layer registry, updated with the live or replayed values, and freed with the view
  useObjectsInScene(scene, viewRef);
  // --- end r3-objects ---
  // The robot model's components move with their robot values in this page's scene
  useComponentsInScene(scene);
  // The Measure panel's dimension line and manual pose in this page's scene
  useMeasureInScene(scene, viewRef);

  useEffect(() => {
    if (!scene) return;
    return addField3dAuditStates('s14', field3dAuditStates(scene, () => scene.layerRows()));
  }, [scene]);
  useEffect(() => {
    if (!scene) return;
    return addField3dAuditStates('s18-place', placeAuditStates(scene, () => scene.layerRows()));
  }, [scene]);

  const chooseRobot = useCallback(
    async (kind: RobotModelKind, model?: RobotModelInput | null) => {
      if (!scene) return;
      if (kind !== 'model') writeJSON(ROBOT_KEY, kind);
      await scene.setRobot(kind, model);
    },
    [scene],
  );

  const setLayer = useCallback(
    (id: LayerId, on: boolean) => {
      if (!scene) return;
      scene.setLayer(id, on);
      writeJSON(LAYERS_KEY, scene.layerVisibility());
    },
    [scene],
  );

  const storeViews = (next: SavedView[]) => {
    setSaved(next);
    try {
      localStorage.setItem(VIEWS_KEY, savedViewsToJson(next));
    } catch {
      /* private mode: kept for this session */
    }
  };

  const panelCtx: Field3dPanelContext = {
    layers,
    setLayer,
    robot,
    setRobotModel: (model) => chooseRobot(model ? 'model' : 'box', model),
    camera,
  };

  const notes: { icon: 'alert' | 'info' | 'clock'; text: string }[] = [];
  if (camera && !camera.availability.ok) notes.push({ icon: 'alert', text: camera.availability.message });
  if (status && !status.hasPose) notes.push({ icon: 'info', text: FIELD3D_TEXT.noPose });
  if (status?.source === 'replay') notes.push({ icon: 'clock', text: FIELD3D_TEXT.replay });

  return (
    <div className="f3-body">
      <PanelCard icon="grid" title="3D view" className="f3-view-card" pad={12} bodyClassName="f3-view-body">
        {failure ? (
          <div className="f3-missing" data-f3-missing={failure.reason}>
            <InlineState kind="error" title={FIELD3D_TEXT.missingTitle} hint={failure.message} />
            <ul className="f3-steps">
              {FIELD3D_TEXT.missingSteps.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <ViewToolbar
              state={camera}
              saved={saved}
              onView={(k) => scene?.controls.setView(k)}
              onStation={(c) => scene?.controls.setStation(c)}
              onFov={(d) => scene?.controls.setFov(d)}
              onReset={() => scene?.controls.reset()}
              onSave={(name) => {
                if (!scene) return;
                const v = scene.controls.captureView(name);
                storeViews([...saved.filter((x) => x.name !== v.name), v]);
              }}
              onApply={(v) => scene?.controls.applySavedView(v)}
              onDelete={(name) => storeViews(saved.filter((x) => x.name !== name))}
            />
            <div className="f3-notes" role="status" aria-live="polite">
              {notes.map((n) => (
                <p key={n.text} className="f3-note">
                  <Icon name={n.icon} size={15} />
                  <span>{n.text}</span>
                </p>
              ))}
            </div>
            <PoseSourceControl scene={scene} viewRef={viewRef} />
          </>
        )}
        <div className="f3-view" ref={viewRef} hidden={!!failure} data-f3-view>
          <div className="f3-labels" ref={labelsRef} aria-hidden="true" />
        </div>
      </PanelCard>
      <div className="f3-side">
        <PanelCard icon="robot" title="Robot model" className="f3-robot-card">
          <RobotCard robot={robot} ready={!!scene} onChoose={chooseRobot} />
        </PanelCard>
        {FIELD3D_PANELS.map((p) => (
          <PanelCard key={p.id} icon={p.icon} title={p.title}>
            <p.component ctx={panelCtx} />
          </PanelCard>
        ))}
      </div>
    </div>
  );
}

function RobotCard({ robot, ready, onChoose }: { robot: RobotModelState; ready: boolean; onChoose: (kind: RobotModelKind) => void }) {
  return (
    <div className="f3-robot" data-f3-robot={robot.kind}>
      {robot.loading ? (
        <p className="f3-robot-line" role="status">
          <Icon name="refresh" size={15} />
          <span>{FIELD3D_TEXT.loading}</span>
        </p>
      ) : robot.kind === 'box' ? (
        <>
          <p className="f3-robot-title">{FIELD3D_TEXT.emptyTitle}</p>
          <p className="hint">{FIELD3D_TEXT.emptyHint}</p>
        </>
      ) : (
        <>
          <p className="f3-robot-title">{robot.name || FIELD3D_TEXT.demoName}</p>
          {robot.kind === 'demo' && <p className="hint">{FIELD3D_TEXT.demoHint}</p>}
        </>
      )}
      {robot.fallback && (
        <p className="f3-robot-line" role="status">
          <Icon name="alert" size={15} />
          <span>{robot.fallback}</span>
        </p>
      )}
      <div className="f3-robot-actions">
        {robot.kind === 'box' ? (
          <button type="button" className="btn small" disabled={!ready || robot.loading} onClick={() => onChoose('demo')} data-f3-use-demo>
            {FIELD3D_TEXT.useDemo}
          </button>
        ) : (
          <button type="button" className="btn small" disabled={!ready || robot.loading} onClick={() => onChoose('box')} data-f3-use-box>
            {FIELD3D_TEXT.useBox}
          </button>
        )}
      </div>
    </div>
  );
}

// The 3D Field page's view (ROBOT3D-SPEC §3, §3b; item 8 plan S14, C11, C12, C14). Loaded on demand by
// Field3dPage.tsx (three.js stays out of the app's first chunk).
//
// - The scene: `field/3d/renderer.ts` (WebGL2, renders on demand), the field of the app's Field preset
//   (`fieldMesh.ts`; its lights stay on when the Field layer is off), the robot (`robotMesh.ts`: the box from the robot
//   configuration, `robotBoxDims(useFieldProject())`, or the demo robot GLB read with GLTFLoader and meshoptimizer's decoder, see readRobotModel),
//   the ghosts and trail (`poseObjects.ts`, with `robot/poseTrail.ts` as the trail source), and the plan layers
//   (`planObjects.ts` and its shot arc), each registered in the `LayerRegistry` (`layers.ts`; the reserved
//   expansionBox id has no builder and draws nothing). Colors come from the theme (`robotColorsFrom(fieldColors())`,
//   `poseColorsFrom(palette())`) and follow a theme change (`useStyleVersion`).
// - The store binding is `field/3d/useScene.ts` (live or replay); the frame callback refreshes the layers only when the
//   store changed. With no pose yet, the robot is shown at the field center and its label says so.
// - Labels are DOM chips over the canvas (`field/3d/labels.ts`: projection, the fieldView.ts Placer, readableInk),
//   written only when they change, and hidden behind the camera.
// - The camera is `cameraControls.ts`; the toolbar is ViewToolbar.tsx; the side panels are panels.ts's registry after
//   the Robot model card. Saved views, the layer switches, and the robot choice are kept on this computer.
// - Everything is freed on unmount: the controls, the layers, the meshes, the renderer and its context.
// - While the UI audit runs, auditStates.ts gets this step's states and a frame sampler.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box3, Group, type Mesh, type Object3D, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
// @ts-expect-error meshoptimizer ships no types for its JavaScript decoder (see readRobotModel below)
import { MeshoptDecoder as MeshoptDecoderJs } from '../../../node_modules/meshoptimizer/meshopt_decoder_reference.js';
import demoGlbUrl from '../../assets/robot3d/demo-robot.glb?url';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import { parseRobot3d, type Poi } from '../../../shared/robot3d';
import { PanelCard, InlineState } from '../../components/panelKit';
import { Icon } from '../../components/icons';
import { createCameraControls, type CameraControls, type CameraControlsState } from '../../field/3d/cameraControls';
import { createFieldMesh, fieldColors, type FieldMesh } from '../../field/3d/fieldMesh';
import { layoutLabels, placedKey, poseLabels, viewProjection, type PlacedLabel, type SceneLabel } from '../../field/3d/labels';
import { LayerRegistry, parseLayerVisibility, type LayerId, type LayerImpl, type LayerRow } from '../../field/3d/layers';
import { PLAN_LAYER_IMPLS, planColorsFrom, planLayerLabels } from '../../field/3d/planObjects';
import { PoseObjects, poseColorsFrom, type PoseColors, type PoseObjectSpec } from '../../field/3d/poseObjects';
import { createFieldRenderer, disposeObject, type FieldRenderer, type RendererFailure } from '../../field/3d/renderer';
import { buildRobotBox, modelToRobotMatrix, robotBoxDims, robotColorsFrom, ROBOT_MESH_MESSAGES, type RobotAlliance, type RobotBoxDims, type RobotMesh, type RobotModelSource } from '../../field/3d/robotMesh';
import { SceneBinding, useScene, type Field3dCtx, type SceneSettings, type SceneStatus } from '../../field/3d/useScene';
import { parseSavedViews, savedViewsToJson, VIEW_PRESETS, type DriverStationChoice, type SavedView, type ViewKind } from '../../field/3d/views';
import { poseMatrix, type FieldFrame } from '../../field/3d/sceneFrame';
import { Placer, readableInk } from '../../field/fieldView';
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
import ViewToolbar from './ViewToolbar';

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
  missingTitle: 'The 3D view cannot start on this computer',
  missingSteps: [
    'Update the graphics driver, then restart Kinetic.',
    'In a browser, turn on hardware acceleration (graphics acceleration) in its settings.',
    'Every other page works without the 3D view.',
  ],
  canvasName: '3D field. Drag to turn, right-drag to pan, and scroll to zoom. W, A, S, and D move, Q and E go down and up, and I, J, K, and L look around.',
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

// ---------------------------------------------------------------------------------------------------------------
// Reading a robot GLB
// ---------------------------------------------------------------------------------------------------------------
//
// Robot GLBs are meshopt-compressed (item 8 C8). robotMesh.ts reads them with meshoptimizer's WebAssembly decoder, but
// the app's Content-Security-Policy refuses WebAssembly in the renderer (scripts/csp.mjs and index.html have no
// 'wasm-unsafe-eval'; tests/cspBuild.test.mjs pins that), so that decoder cannot start here and every model would fall
// back to the box. Until robotMesh.ts or the policy changes (reported by lane r3-page, S3W13), this page reads models
// with meshoptimizer's own pure JavaScript decoder (meshopt_decoder_reference.js, the same package, MIT; it gives the
// same bytes, tests/robot3d/demoDecode.test.mjs) and otherwise places the model exactly like robotMesh.ts
// loadRobotModel. The WebAssembly decoder's refusal (it tries to start when robotMesh.ts loads) is caught here, so it
// is not an unhandled error.
MeshoptDecoder.ready.catch(() => {
  /* refused by the Content-Security-Policy: models are read with the JavaScript decoder below */
});

let gltfLoader: GLTFLoader | null = null;

/** Reads a robot GLB into a robot mesh (rejects when the bytes are not a readable glTF). */
async function readRobotModel(src: RobotModelSource, dims: RobotBoxDims): Promise<RobotMesh> {
  if (!gltfLoader) {
    gltfLoader = new GLTFLoader();
    gltfLoader.setMeshoptDecoder(MeshoptDecoderJs as Parameters<GLTFLoader['setMeshoptDecoder']>[0]);
  }
  const bytes = src.bytes instanceof ArrayBuffer ? src.bytes : src.bytes.slice().buffer;
  const gltf = await gltfLoader.parseAsync(bytes, '');
  const root = new Group();
  root.name = 'robot3d.model';
  root.matrixAutoUpdate = false;
  root.userData = { kind: 'model', part: 'model', alliance: null };
  const model = new Group();
  model.name = 'robot3d.modelFrame';
  model.matrixAutoUpdate = false;
  model.matrix.fromArray(modelToRobotMatrix(src.alignment));
  const hidden = new Set(src.hidden ?? []);
  gltf.scene.traverse((o: Object3D) => {
    if (hidden.has(o.name) || (typeof o.userData.name === 'string' && hidden.has(o.userData.name))) o.visible = false;
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  model.add(gltf.scene);
  root.add(model);
  return {
    root,
    kind: 'model',
    dims,
    setPose(frame, S, pose) {
      root.matrix.fromArray(poseMatrix(frame, S, pose));
      root.matrixWorldNeedsUpdate = true;
    },
    setAlliance() {
      /* a model keeps its own colors */
    },
    setColors() {
      /* a model keeps its own colors */
    },
    dispose() {
      root.removeFromParent();
      disposeObject(root);
      root.clear();
    },
  };
}

function asKind(v: unknown): RobotModelKind {
  return v === 'demo' ? 'demo' : 'box';
}

// ---------------------------------------------------------------------------------------------------------------
// The scene (imperative; one per mounted view)
// ---------------------------------------------------------------------------------------------------------------

interface SceneCallbacks {
  onCamera(state: CameraControlsState): void;
  onStatus(status: SceneStatus): void;
  onRobot(state: RobotModelState): void;
  onLayers(rows: LayerRow[]): void;
}

interface FieldChoice {
  presetId: string;
  frame: FieldFrame;
}

class Field3dScene {
  readonly renderer: FieldRenderer;
  readonly binding: SceneBinding;
  readonly controls: CameraControls;
  readonly invalidate: () => void;
  private readonly cb: SceneCallbacks;
  private readonly labelsEl: HTMLElement;
  private mesh: FieldMesh;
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

  constructor(renderer: FieldRenderer, labelsEl: HTMLElement, field: FieldChoice, project: FieldProject | null, layersSaved: unknown, cb: SceneCallbacks) {
    this.renderer = renderer;
    this.labelsEl = labelsEl;
    this.cb = cb;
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
    // Labels are DOM chips (C14): the layer draws nothing in WebGL; its switch shows or hides the chips.
    this.registry.register('labels', { build: () => Object.assign(new Group(), { name: 'field3d.labels' }) });
    renderer.scene.add(this.registry.root);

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
      this.registry.register('field', this.fieldImpl());
      old.root.add(old.field);
      old.dispose();
      this.controls.setFieldSize(this.S);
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
      this.useMesh(buildRobotBox(this.dims, colors, this.alliance), []);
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
      this.useMesh(buildRobotBox(this.dims, colors, this.alliance), []);
      this.cb.onRobot({ kind: 'box', name: '', loading: false, fallback: FIELD3D_TEXT.demoFailed });
      return;
    }
    const sidecar = parseRobot3d(src.sidecar).value;
    let res: { mesh: RobotMesh; fallback: string | null };
    try {
      res = { mesh: await readRobotModel({ bytes: src.bytes, alignment: sidecar?.alignment ?? null, hidden: sidecar?.parts.filter((p) => p.hidden).map((p) => p.name) }, this.dims), fallback: null };
    } catch {
      res = { mesh: buildRobotBox(this.dims, colors, this.alliance), fallback: ROBOT_MESH_MESSAGES.modelUnreadable };
    }
    if (token !== this.robotToken || this.disposed) {
      res.mesh.dispose();
      return;
    }
    this.robotKind = res.fallback ? 'box' : kind;
    this.useMesh(res.mesh, res.fallback ? [] : sidecar?.pois ?? []);
    this.cb.onRobot({ kind: this.robotKind, name: res.fallback ? '' : src.name, loading: false, fallback: res.fallback ?? '' });
  }

  private useMesh(mesh: RobotMesh, pois: readonly Poi[]) {
    this.pois = pois;
    this.robotHeightIn = this.dims.heightIn;
    if (mesh.kind === 'model') {
      // the model's top (robot inches, z up) lifts its label clear of it; the root is not placed yet (identity)
      mesh.root.updateMatrixWorld(true);
      const box = new Box3().setFromObject(mesh.root);
      if (Number.isFinite(box.max.z) && box.max.z > 0) this.robotHeightIn = Math.max(this.dims.heightIn, box.max.z);
    }
    this.objects.setRobot(mesh);
    this.binding.setSettings(this.settings());
    this.invalidate();
  }

  // --- layers --------------------------------------------------------------------------------------------------

  private fieldImpl(): LayerImpl<Field3dCtx> {
    const mesh = this.mesh;
    return {
      build: () => mesh.field,
      dispose: () => {
        /* the FieldMesh owns its geometry; setField and dispose free it */
      },
    };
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
    for (const l of poseLabels(shown, this.robotHeightIn, this.colorOf)) out.push(l);
    if (this.previewing && robotOn) {
      const at = this.objects.robot?.root.matrix.elements;
      if (at) out.push({ id: 'pose:robot', kind: 'pose', text: FIELD3D_TEXT.previewLabel, at: [at[12], at[13] + (this.robotHeightIn + 3) * 0.0254, at[14]], color: this.labelInk, prio: 100, keep: true });
    }
    if (this.registry.isOn('trajectories')) for (const l of planLayerLabels(this.registry.object('trajectories'))) out.push(l);
    if (this.registry.isOn('keepOuts')) for (const l of planLayerLabels(this.registry.object('keepOuts'))) out.push(l);
    return out;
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
      placed = layoutLabels(this.collectLabels(), this.vp, w, h, { placer: this.placer, readableInk, measure: this.measure, bg: this.labelBg, ink: this.labelInk, em: LABEL_PX }, this.placed);
    }
    const key = placedKey(placed);
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    writeLabels(this.labelsEl, placed);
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
    this.offFrame();
    this.resizeObs?.disconnect();
    this.controls.dispose();
    this.registry.dispose();
    this.objects.dispose();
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
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The view (React)
// ---------------------------------------------------------------------------------------------------------------

function fieldChoice(preset: string | undefined, frame: string | undefined): FieldChoice {
  return { presetId: preset ?? DEFAULT_FIELD_PRESET, frame: frame === 'ftc' ? 'ftc' : 'pedro' };
}

/** This step's audit states (box robot, demo robot, each view, and the layers panel). */
function field3dAuditStates(scene: Field3dScene, rows: () => LayerRow[]): Field3dAuditState[] {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  // every state but the layers one shows all the layers (the layers state leaves only the field on for its capture)
  const allLayers = () => {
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
    });
    setScene(s);
    void s.setRobot(asKind(readJSON<unknown>(ROBOT_KEY, 'box')));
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

  useEffect(() => {
    if (!scene) return;
    return addField3dAuditStates('s14', field3dAuditStates(scene, () => scene.layerRows()));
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

// The 3D view's camera controls (ROBOT3D-SPEC §3 "Cameras", §3b; item 8 plan S11): AdvantageScope-style navigation on a
// three.js PerspectiveCamera, driven by the pointer, the wheel, and ten letter keys on the 3D canvas.
//
// - Views (`views.ts`): Orbit field, Orbit robot, Top, Alliance station (pick an alliance and station, or Auto), Follow
//   (chase), and Robot camera (a camera POI on the robot, or a field-relative override pose for a turret camera). Set FOV,
//   saved views (capture and apply the versioned `SavedView`), and reset.
// - Robot camera on a moving mount (K12-25, QB-G5 3D part, r3-comp2): the override comes from the `cameraOverride`
//   option, else from the optional `cameraPose` role (the camera's pose relative to the robot, components.ts
//   `readCameraPose`) placed at the robot pose (`cameraOverrideFromRobot`). Without either, a camera POI that rides on a
//   component (`Poi.component`) moves with it: its pose comes from what the component rig applied last in the host's
//   scene (components.ts `componentPosesIn`).
// - Pointer: drag turns around the field (or the robot), right-drag, middle-drag, or Shift+drag pans, the wheel zooms, and
//   two fingers pinch to zoom and slide to pan. Any manual move in Top, Alliance station, or Robot camera turns the view
//   into Orbit field from where the camera is.
// - Keys (`views.ts` `cameraKeyOf`): W, A, S, and D move, I, J, K, and L look around, Q and E go down and up; Shift moves
//   faster. They act only while the canvas has the keyboard focus (the listeners sit on the canvas, which gets
//   tabindex 0 when it has none), and only plain presses count: anything with Ctrl, Command, or Alt, and every other key
//   (Esc, Tab, digits, ?), passes through untouched to the app's own shortcuts. A camera letter the view uses stops there,
//   so the Dashboard's single-letter shortcuts (L, E, A) do not also fire while the 3D canvas has the focus. Held keys
//   are dropped when the canvas loses the focus.
// - View changes animate (`views.ts` `TRANSITION_MS`) unless the system asks for reduced motion (read at each change,
//   `lib/a11y.ts`), when they jump.
// - The host is the view's `FieldRenderer` (`invalidate`, `onFrame`): the controls update the camera before every
//   render and ask for the next frame only while a transition runs or a key is held.
// - `dispose()` removes every listener, releases pointer captures, stops the frame callback, and puts back the canvas's
//   tabindex and touch-action when the controls set them.
//
// Every eye point comes from `views.ts`, which places field and robot inches through `sceneFrame.ts` only (C13).
// No DOM is touched at import time (node --test imports this module with a stand-in canvas).
import type { PerspectiveCamera } from 'three';
import type { Poi } from '../../../shared/robot3d.ts';
import { prefersReducedMotion } from '../../lib/a11y.ts';
import { componentPosesIn, poiWithMatrix, reportedCameraPose, robotValuesNow, type RobotCameraPose, type SceneNodeLike } from './components.ts';
import { subscribeViewCone } from './poiObjects.ts';
import {
  clampFov, clampOrbit, clonePose, cameraKeyOf, defaultFollow, defaultOrbit, defaultOrbitRobot, driverStationPose,
  fixedCameraPose, followPose, keyMoveOrbit, keyMoveRobotOrbit, makeSavedView, orbitFromEye, orbitFromPose, orbitOfSaved,
  orbitPan, orbitPose, orbitRobotPose, orbitRotate, orbitZoom, pickCameraPoi, savedOrbitOf, topOrbit, transitionAt,
  transitionMs, viewAvailability, viewPreset, wheelZoomFactor, DEFAULT_FOV_DEG, DEFAULT_STATION, DISTANCE_MAX, DISTANCE_MIN,
  type Alliance, type CameraKey, type CameraOverrideInput, type CameraPose, type DriverStationChoice, type Orbit,
  type RobotPoseInput, type SavedView, type ViewAvailability, type ViewKind,
} from './views.ts';

/** What the controls need from the renderer (a `FieldRenderer` has both). */
export interface CameraControlsHost {
  invalidate(): void;
  onFrame(cb: (dtSec: number, nowMs: number) => void): () => void;
}

export interface CameraControlsOptions {
  camera: PerspectiveCamera;
  /** The 3D canvas: pointer, wheel, and key listeners go on it. */
  element: HTMLElement;
  host: CameraControlsHost;
  /** Field side, inches (`fieldModel.ts`). */
  fieldSizeIn: number;
  /** The main robot pose now, or null (Orbit robot, Follow, and Robot camera need it). */
  robot?: () => RobotPoseInput | null;
  /** The robot model's POIs (`Robot3d.pois`); Robot camera uses a camera one. */
  pois?: () => readonly Poi[] | null;
  /** A field-relative camera pose (a turret camera), or null; it wins over the POI while given. */
  cameraOverride?: () => CameraOverrideInput | null;
  /**
   * The camera's pose relative to the robot (the `cameraPose` role), or null; with a robot pose it becomes the override
   * when `cameraOverride` gives none. Default: the role's value for the camera POI in use (components.ts
   * `reportedCameraPose` on `robotValuesNow`).
   */
  cameraPose?: (poi: Poi | null) => RobotCameraPose | null;
  /** The scene whose component rig moves a camera POI on a component (default: the host's `scene`, a FieldRenderer's). */
  scene?: SceneNodeLike | null;
  /** The alliance an Alliance station view set to Auto uses (default red). */
  alliance?: () => Alliance;
  /** Whether to skip animations (default: the system's prefers-reduced-motion, read at each change). */
  reducedMotion?: () => boolean;
  /** Called when the view, its station or camera, the FOV, or whether it can show changes. */
  onChange?: (state: CameraControlsState) => void;
  /** Clock for transitions (ms; default performance.now, the clock of the frame callback). */
  now?: () => number;
}

export interface CameraControlsState {
  kind: ViewKind;
  /** The view's label (`views.ts` VIEW_PRESETS). */
  label: string;
  /** The field of view in use (a Robot camera uses its POI's). */
  fovDeg: number;
  /** The FOV set with Set FOV. */
  userFovDeg: number;
  station: DriverStationChoice;
  poiId: string | null;
  availability: ViewAvailability;
}

type RobotOrbit = Omit<Orbit, 'target'>;
type DragMode = 'rotate' | 'pan';

interface PointerTrack {
  x: number;
  y: number;
  mode: DragMode;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Views a manual move leaves for Orbit field. */
const FIXED_VIEWS: ReadonlySet<ViewKind> = new Set<ViewKind>(['top', 'driverStation', 'fixedCamera']);

export class CameraControls {
  private readonly camera: PerspectiveCamera;
  private readonly element: HTMLElement;
  private readonly host: CameraControlsHost;
  private readonly opts: CameraControlsOptions;
  private S: number;

  private kind: ViewKind = 'orbitField';
  private orbit: Orbit;
  private robotOrbit: RobotOrbit = defaultOrbitRobot();
  private followOrbit: RobotOrbit = defaultFollow();
  private station: DriverStationChoice = { ...DEFAULT_STATION };
  private poiId: string | null = null;
  private fov = DEFAULT_FOV_DEG;
  /** The camera as last applied. */
  private pose: CameraPose;
  /** Where a saved view that cannot show waits (its camera when saved). */
  private fallback: CameraPose | null = null;
  private transition: { from: CameraPose; start: number; duration: number } | null = null;

  private readonly held = new Set<CameraKey>();
  private fast = false;
  /** The time of the last update that had keys held (0 = none), for the key step. */
  private keyClock = 0;
  private readonly pointers = new Map<number, PointerTrack>();
  private pinch: { dist: number; cx: number; cy: number } | null = null;

  private readonly removers: (() => void)[] = [];
  private unsubFrame: (() => void) | null = null;
  private unsubViewCone: (() => void) | null = null;
  private setTabIndex = false;
  private prevTouchAction: string | null = null;
  private lastStateKey = '';
  private disposed = false;

  constructor(opts: CameraControlsOptions) {
    this.opts = opts;
    this.camera = opts.camera;
    this.element = opts.element;
    this.host = opts.host;
    this.S = opts.fieldSizeIn;
    this.orbit = defaultOrbit(this.S);
    this.pose = orbitPose(this.orbit, this.fov);

    const el = this.element;
    if (!el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '0');
      this.setTabIndex = true;
    }
    if (el.style) {
      this.prevTouchAction = el.style.touchAction ?? '';
      el.style.touchAction = 'none';
    }
    this.listen('pointerdown', this.onPointerDown as EventListener);
    this.listen('pointermove', this.onPointerMove as EventListener);
    this.listen('pointerup', this.onPointerEnd as EventListener);
    this.listen('pointercancel', this.onPointerEnd as EventListener);
    this.listen('lostpointercapture', this.onPointerEnd as EventListener);
    this.listen('wheel', this.onWheel as EventListener, { passive: false });
    this.listen('contextmenu', this.onContextMenu);
    this.listen('keydown', this.onKeyDown as EventListener);
    this.listen('keyup', this.onKeyUp as EventListener);
    this.listen('blur', this.onBlur);
    this.unsubFrame = this.host.onFrame((_dt, now) => this.update(now));
    // the View cone switch (poiObjects.ts) shows or hides objects of the scene: draw again
    this.unsubViewCone = subscribeViewCone(() => this.host.invalidate());

    this.applyPose(this.pose);
    this.emit();
    this.host.invalidate();
  }

  // --- public ---------------------------------------------------------------------------------------------------

  /** The view in use and what the page shows about it. */
  get state(): CameraControlsState {
    return {
      kind: this.kind,
      label: viewPreset(this.kind).label,
      fovDeg: this.pose.fovDeg,
      userFovDeg: this.fov,
      station: { ...this.station },
      poiId: this.poiId,
      availability: this.availability(),
    };
  }

  /** The camera as last applied (world meters). */
  get cameraPose(): CameraPose {
    return clonePose(this.pose);
  }

  /** A transition runs or a key is held (the controls then ask for frames themselves). */
  get active(): boolean {
    return !!this.transition || this.held.size > 0;
  }

  /** Switches the view (animated unless reduced motion). Returns whether it can show now, and why not. */
  setView(kind: ViewKind, opts: { station?: DriverStationChoice; poiId?: string | null } = {}): ViewAvailability {
    if (this.disposed) return this.availability();
    if (opts.station) this.station = { alliance: opts.station.alliance, station: opts.station.station };
    if (opts.poiId !== undefined) this.poiId = opts.poiId;
    this.fallback = null;
    this.kind = kind;
    if (kind === 'top') this.orbit = topOrbit(this.S, this.fov, this.aspect());
    this.startTransition();
    return this.availability();
  }

  /** Picks the station (and shows the Alliance station view). */
  setStation(choice: DriverStationChoice): ViewAvailability {
    return this.setView('driverStation', { station: choice });
  }

  /** Set FOV (vertical degrees, kept in range). A Robot camera keeps its POI's FOV while it has one. Returns the value. */
  setFov(deg: number): number {
    if (this.disposed) return this.fov;
    this.fov = clampFov(deg);
    if (this.kind === 'top') this.orbit = topOrbit(this.S, this.fov, this.aspect());
    this.changed();
    return this.fov;
  }

  /** The field side changed (another season's field). */
  setFieldSize(S: number): void {
    if (this.disposed || !(S > 0) || S === this.S) return;
    this.S = S;
    if (this.kind === 'top') this.orbit = topOrbit(S, this.fov, this.aspect());
    else this.orbit = clampOrbit(this.orbit, S);
    this.changed();
  }

  /** Back to the opening Orbit field view and the default FOV (animated unless reduced motion). */
  reset(): void {
    if (this.disposed) return;
    this.fov = DEFAULT_FOV_DEG;
    this.orbit = defaultOrbit(this.S);
    this.robotOrbit = defaultOrbitRobot();
    this.followOrbit = defaultFollow();
    this.fallback = null;
    this.kind = 'orbitField';
    this.startTransition();
  }

  /** The view now as a saved view named `name`. */
  captureView(name: string): SavedView {
    const robotOrbit = this.kind === 'orbitRobot' ? this.robotOrbit : this.kind === 'follow' ? this.followOrbit : null;
    return makeSavedView({
      name,
      kind: this.kind,
      // The Set FOV, never a camera POI's own: applying the view sets it back, and a Robot camera shows with its POI's.
      fovDeg: this.fov,
      eye: [...this.pose.eye],
      target: [...this.pose.target],
      orbit: robotOrbit ? savedOrbitOf(robotOrbit) : undefined,
      station: this.kind === 'driverStation' ? { ...this.station } : undefined,
      poiId: this.kind === 'fixedCamera' && this.poiId ? this.poiId : undefined,
    });
  }

  /** Shows a saved view (parse it with `views.ts` `parseSavedView` first). Returns whether it can show now. */
  applySavedView(v: SavedView): ViewAvailability {
    if (this.disposed) return this.availability();
    this.fov = clampFov(v.fovDeg);
    const free = orbitFromEye(v.eye, v.target);
    switch (v.kind) {
      case 'orbitField':
        this.orbit = clampOrbit(free, this.S);
        break;
      case 'top':
        this.orbit = topOrbit(this.S, this.fov, this.aspect());
        break;
      case 'orbitRobot':
        if (v.orbit) this.robotOrbit = orbitOfSaved(v.orbit);
        break;
      case 'follow':
        if (v.orbit) this.followOrbit = orbitOfSaved(v.orbit);
        break;
      case 'driverStation':
        if (v.station) this.station = { ...v.station };
        break;
      case 'fixedCamera':
        this.poiId = v.poiId ?? null;
        break;
    }
    this.kind = v.kind;
    this.fallback = { eye: [...v.eye], target: [...v.target], up: [0, 1, 0], fovDeg: this.fov };
    this.startTransition();
    return this.availability();
  }

  /**
   * Moves the camera one step: held keys, the view's pose (robot views follow the robot), and the transition. The host's
   * frame callback calls it before every render; call it yourself only without a host loop.
   */
  update(now: number): void {
    if (this.disposed) return;
    if (this.held.size) {
      const dt = this.keyClock > 0 ? clamp((now - this.keyClock) / 1000, 0, 0.1) : 0;
      this.keyClock = now;
      if (dt > 0) this.applyKeys(dt);
    } else {
      this.keyClock = 0;
    }
    if (this.kind === 'top') this.orbit = topOrbit(this.S, this.fov, this.aspect());
    let pose = this.desiredPose() ?? this.fallback ?? this.pose;
    if (this.transition) {
      const r = transitionAt(this.transition.from, pose, now - this.transition.start, this.transition.duration);
      pose = r.pose;
      if (r.done) this.transition = null;
    }
    this.applyPose(pose);
    this.emit();
    if (this.active) this.host.invalidate();
  }

  /** Removes every listener and the frame callback, and puts the canvas back as it was. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of this.pointers.keys()) {
      try {
        this.element.releasePointerCapture?.(id);
      } catch {
        /* the capture is already gone */
      }
    }
    this.pointers.clear();
    this.pinch = null;
    this.held.clear();
    this.transition = null;
    for (const r of this.removers.splice(0)) r();
    this.unsubFrame?.();
    this.unsubFrame = null;
    this.unsubViewCone?.();
    this.unsubViewCone = null;
    if (this.setTabIndex) this.element.removeAttribute('tabindex');
    if (this.prevTouchAction !== null && this.element.style) this.element.style.touchAction = this.prevTouchAction;
  }

  // --- views ----------------------------------------------------------------------------------------------------

  private aspect(): number {
    const a = this.camera.aspect;
    return Number.isFinite(a) && a > 0 ? a : 1;
  }

  private robot(): RobotPoseInput | null {
    try {
      return this.opts.robot?.() ?? null;
    } catch {
      return null;
    }
  }

  private override(): CameraOverrideInput | null {
    try {
      const given = this.opts.cameraOverride?.() ?? null;
      if (given) return given;
      const robot = this.robot();
      if (!robot) return null;
      const poi = this.pickedPoi();
      const pose = this.opts.cameraPose ? this.opts.cameraPose(poi) : reportedCameraPose(robotValuesNow(), poi?.name ?? '');
      return pose ? cameraOverrideFromRobot(robot, pose) : null;
    } catch {
      return null;
    }
  }

  private pickedPoi(): Poi | null {
    try {
      return pickCameraPoi(this.opts.pois?.() ?? null, this.poiId);
    } catch {
      return null;
    }
  }

  /** The camera POI in use, where its component holds it now when it rides on one. */
  private cameraPoi(): Poi | null {
    const poi = this.pickedPoi();
    if (!poi?.component) return poi;
    try {
      const scene = this.opts.scene !== undefined ? this.opts.scene : ((this.host as { scene?: SceneNodeLike }).scene ?? null);
      const m = componentPosesIn(scene)?.get(poi.component)?.matrix;
      return m ? poiWithMatrix(poi, m) : poi;
    } catch {
      return poi;
    }
  }

  private availability(): ViewAvailability {
    return viewAvailability(this.kind, { robot: !!this.robot(), camera: !!this.cameraPoi(), override: !!this.override() });
  }

  /** The pose the view wants now, or null when it cannot show. */
  private desiredPose(): CameraPose | null {
    const S = this.S;
    switch (this.kind) {
      case 'orbitField':
      case 'top':
        return orbitPose(this.orbit, this.fov);
      case 'driverStation':
        return driverStationPose(S, this.station, this.opts.alliance?.() ?? 'red', this.fov);
      case 'orbitRobot': {
        const r = this.robot();
        return r ? orbitRobotPose(S, r, this.robotOrbit, this.fov) : null;
      }
      case 'follow': {
        const r = this.robot();
        return r ? followPose(S, r, this.followOrbit, this.fov) : null;
      }
      case 'fixedCamera':
        return fixedCameraPose(S, { robot: this.robot(), poi: this.cameraPoi(), override: this.override() }, this.fov);
    }
  }

  private startTransition(): void {
    const reduced = this.opts.reducedMotion ? this.opts.reducedMotion() : prefersReducedMotion();
    const duration = transitionMs(reduced, true);
    this.transition = duration > 0 ? { from: clonePose(this.pose), start: this.now(), duration } : null;
    this.changed();
  }

  private now(): number {
    if (this.opts.now) return this.opts.now();
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private applyPose(p: CameraPose): void {
    const cam = this.camera;
    cam.position.set(p.eye[0], p.eye[1], p.eye[2]);
    cam.up.set(p.up[0], p.up[1], p.up[2]);
    cam.lookAt(p.target[0], p.target[1], p.target[2]);
    if (cam.fov !== p.fovDeg) {
      cam.fov = p.fovDeg;
      cam.updateProjectionMatrix();
    }
    this.pose = clonePose(p);
  }

  private emit(): void {
    if (!this.opts.onChange) return;
    const s = this.state;
    const key = [s.kind, s.fovDeg.toFixed(3), s.userFovDeg, s.station.alliance, s.station.station, s.poiId ?? '', s.availability.ok ? 'ok' : s.availability.reason].join('|');
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.opts.onChange(s);
  }

  /** Something changed: draw again (the frame callback applies it) and tell the page. */
  private changed(): void {
    if (this.disposed) return;
    this.emit();
    this.host.invalidate();
  }

  /** A manual move in Top, Alliance station, or Robot camera continues as Orbit field from where the camera is. */
  private detach(): void {
    if (!FIXED_VIEWS.has(this.kind)) return;
    if (this.kind !== 'top') {
      this.orbit = orbitFromPose(this.pose, this.S);
      this.fov = clampFov(this.pose.fovDeg);
    }
    this.kind = 'orbitField';
    this.transition = null;
    this.fallback = null;
  }

  private rotateRobotOrbit(o: RobotOrbit, dAz: number, dEl: number): RobotOrbit {
    const r = orbitRotate({ ...o, target: [0, 0, 0] }, dAz, dEl);
    return { distance: r.distance, azimuth: r.azimuth, elevation: r.elevation };
  }

  private zoomRobotOrbit(o: RobotOrbit, factor: number): RobotOrbit {
    return { ...o, distance: clamp(o.distance * factor, DISTANCE_MIN, DISTANCE_MAX) };
  }

  private applyKeys(dt: number): void {
    if (this.kind === 'orbitRobot') this.robotOrbit = keyMoveRobotOrbit(this.robotOrbit, this.held, dt, this.fast);
    else if (this.kind === 'follow') this.followOrbit = keyMoveRobotOrbit(this.followOrbit, this.held, dt, this.fast);
    else {
      this.detach();
      this.orbit = clampOrbit(keyMoveOrbit(this.orbit, this.held, dt, this.fast), this.S);
    }
  }

  private rotateBy(dxPx: number, dyPx: number): void {
    const h = this.element.clientHeight || 600;
    const dAz = (-2 * Math.PI * dxPx) / h;
    const dEl = (2 * Math.PI * dyPx) / h;
    if (this.kind === 'orbitRobot') this.robotOrbit = this.rotateRobotOrbit(this.robotOrbit, dAz, dEl);
    else if (this.kind === 'follow') this.followOrbit = this.rotateRobotOrbit(this.followOrbit, dAz, dEl);
    else {
      this.detach();
      this.orbit = clampOrbit(orbitRotate(this.orbit, dAz, dEl), this.S);
    }
    this.changed();
  }

  private panBy(dxPx: number, dyPx: number): void {
    // The robot views stay centered on the robot: a pan there turns around it instead.
    if (this.kind === 'orbitRobot' || this.kind === 'follow') {
      this.rotateBy(dxPx, dyPx);
      return;
    }
    this.detach();
    this.orbit = clampOrbit(orbitPan(this.orbit, dxPx, dyPx, this.fov, this.element.clientHeight || 600), this.S);
    this.changed();
  }

  private zoomBy(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return;
    if (this.kind === 'orbitRobot') this.robotOrbit = this.zoomRobotOrbit(this.robotOrbit, factor);
    else if (this.kind === 'follow') this.followOrbit = this.zoomRobotOrbit(this.followOrbit, factor);
    else {
      this.detach();
      this.orbit = clampOrbit(orbitZoom(this.orbit, factor), this.S);
    }
    this.changed();
  }

  // --- listeners ------------------------------------------------------------------------------------------------

  private listen(type: string, fn: EventListener, options?: AddEventListenerOptions): void {
    this.element.addEventListener(type, fn, options);
    this.removers.push(() => this.element.removeEventListener(type, fn, options));
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.disposed || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
    try {
      this.element.focus?.({ preventScroll: true });
    } catch {
      /* not focusable */
    }
    try {
      this.element.setPointerCapture?.(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    const mode: DragMode = e.button === 0 && !e.shiftKey ? 'rotate' : 'pan';
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, mode });
    this.pinch = this.pointers.size >= 2 ? this.pinchOf() : null;
    if (e.button === 1) e.preventDefault(); // no autoscroll
  };

  private pinchOf(): { dist: number; cx: number; cy: number } | null {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return null;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (this.disposed || !p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!dx && !dy) return;
    if (this.pointers.size >= 2) {
      const next = this.pinchOf();
      const prev = this.pinch;
      this.pinch = next;
      if (!next || !prev) return;
      if (next.dist > 1 && prev.dist > 1) this.zoomBy(prev.dist / next.dist);
      this.panBy(next.cx - prev.cx, next.cy - prev.cy);
      return;
    }
    if (p.mode === 'rotate') this.rotateBy(dx, dy);
    else this.panBy(dx, dy);
  };

  private readonly onPointerEnd = (e: PointerEvent): void => {
    if (!this.pointers.delete(e.pointerId)) return;
    this.pinch = this.pointers.size >= 2 ? this.pinchOf() : null;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.disposed) return;
    e.preventDefault();
    this.zoomBy(wheelZoomFactor(e.deltaY, e.deltaMode));
  };

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault(); // right-drag pans
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed || e.defaultPrevented) return;
    this.fast = e.shiftKey;
    const k = cameraKeyOf(e);
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.held.has(k)) {
      this.held.add(k);
      this.host.invalidate();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.fast = e.shiftKey;
    // Released keys are matched without their modifiers, so a key held while Ctrl went down still lets go.
    const k = cameraKeyOf({ code: e.code, key: e.key });
    if (!k || !this.held.delete(k)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onBlur = (): void => {
    this.held.clear();
    this.fast = false;
    this.keyClock = 0;
  };
}

/**
 * The field-relative camera pose of a camera at `cam` (robot frame, inches and degrees) on a robot at `robot`: the same
 * frame as the robot pose, the yaw turned by the robot heading (counterclockwise), pitch and roll as given (the robot
 * stands flat).
 */
export function cameraOverrideFromRobot(robot: RobotPoseInput, cam: RobotCameraPose): CameraOverrideInput {
  const h = robot.pose.heading;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return {
    frame: robot.frame,
    pose: {
      x: robot.pose.x + c * cam.xIn - s * cam.yIn,
      y: robot.pose.y + s * cam.xIn + c * cam.yIn,
      z: (robot.pose.z ?? 0) + cam.zIn,
      yawDeg: (h * 180) / Math.PI + cam.yawDeg,
      pitchDeg: cam.pitchDeg,
      rollDeg: cam.rollDeg,
    },
  };
}

/** Starts camera controls on a canvas. Dispose them with the view. */
export function createCameraControls(opts: CameraControlsOptions): CameraControls {
  return new CameraControls(opts);
}


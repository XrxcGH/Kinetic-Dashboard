// The 3D view's renderer core (ROBOT3D-SPEC §3, §3b; item 8 plan S10). One `FieldRenderer` per view: a three.js
// WebGL2 renderer, its scene and camera, and the frame loop.
//
// - WebGL2 only. `createFieldRenderer` returns `{ ok: false, reason: 'noWebgl2' }` with a plain message when the
//   computer cannot give a WebGL2 context, and `reason: 'failed'` when three.js cannot start; it never throws.
// - Renders on demand: `invalidate()` asks for one frame; `setPlaying(true)` renders every frame (live data or a replay
//   that is playing). Nothing renders while the window is hidden, the view is off screen, or the context is lost.
// - Data streams play on their own (HO §E, lane r3-perf): when changes keep coming (live telemetry or a playing replay
//   asks for a frame on every store change, `useScene.ts`), the view plays, so the mode's frame cap and the adaptive
//   scale apply; it goes back to on-demand frames once nothing has changed for `STREAM_IDLE_MS` (`StreamWatch`).
// - devicePixelRatio aware (and follows a monitor change), capped per render mode, times an adaptive scale that drops
//   when frames run long while playing and climbs back when they are on time again (judged against the display rate);
//   frames drawn on demand (a still picture) use full resolution, and the scale learned while playing comes back next play.
// - Render modes, as in AdvantageScope: Cinematic (soft shadows, tone mapping, up to 2x pixels), Standard (hard shadows,
//   up to 1.5x), and Low power (no shadows, 1x, at most 30 frames a second). With automatic low power on (the default),
//   the view uses Low power while the computer runs on battery (`navigator.getBattery()`, where the browser has it).
//   MSAA is a context setting: it is on unless the view starts in Low power (`antialias` overrides).
// - A view made without a `mode` follows the render-mode preference (`setRenderModePreference`, the 3D Field page's
//   Render mode row, `pages/field3d/RenderModeRow.tsx`) and changes mode in place, with no scene reload; `stats()` gives
//   the measured frame rate and frame time for the row's readout (`frameReadout`).
// - `dispose()` frees everything: every geometry, material, and texture in the scene, the observers and listeners, the
//   canvas and its WebGL context (forced lost, so views do not pile up contexts) when the renderer made the canvas.
//
// Units and axes of the world are `sceneFrame.ts`'s (meters, y up, origin at the field center).
// The pure parts (render profiles, the effective mode, and the adaptive scale controller) touch no DOM, so node --test
// imports this module; the DOM is used only inside `createFieldRenderer` and the class.
import {
  Color, NeutralToneMapping, NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer, type Camera, type Material,
  type Object3D, type Texture,
} from 'three';

// ---------------------------------------------------------------------------------------------------------------
// Render modes (pure)
// ---------------------------------------------------------------------------------------------------------------

export type RenderMode = 'cinematic' | 'standard' | 'lowPower';
export type ShadowQuality = 'off' | 'hard' | 'soft';

export const RENDER_MODES: readonly RenderMode[] = ['cinematic', 'standard', 'lowPower'];

/** Labels for a mode picker (sentence case). */
export const RENDER_MODE_LABEL: Readonly<Record<RenderMode, string>> = {
  cinematic: 'Cinematic',
  standard: 'Standard',
  lowPower: 'Low power',
};

export interface RenderProfile {
  mode: RenderMode;
  /** The most device pixels per CSS pixel this mode draws (before the adaptive scale). */
  maxPixelRatio: number;
  /** The lowest adaptive scale this mode drops to. */
  minScale: number;
  shadows: ShadowQuality;
  /** Shadow map size in texels per side (0 with shadows off). */
  shadowMapSize: number;
  /** Tone mapping (Neutral) for a softer, filmic look. Off keeps theme colors exact. */
  toneMapping: boolean;
  /** Frame cap while playing (0 = the display's rate). */
  maxFps: number;
}

export const RENDER_PROFILES: Readonly<Record<RenderMode, RenderProfile>> = {
  cinematic: { mode: 'cinematic', maxPixelRatio: 2, minScale: 0.6, shadows: 'soft', shadowMapSize: 2048, toneMapping: true, maxFps: 0 },
  standard: { mode: 'standard', maxPixelRatio: 1.5, minScale: 0.5, shadows: 'hard', shadowMapSize: 1024, toneMapping: false, maxFps: 60 },
  lowPower: { mode: 'lowPower', maxPixelRatio: 1, minScale: 0.5, shadows: 'off', shadowMapSize: 0, toneMapping: false, maxFps: 30 },
};

/** A stored or typed mode value, or undefined when it is not one. */
export function asRenderMode(v: unknown): RenderMode | undefined {
  return v === 'cinematic' || v === 'standard' || v === 'lowPower' ? v : undefined;
}

/** The mode the view actually uses: Low power while on battery with automatic low power on, else the chosen one. */
export function effectiveRenderMode(chosen: RenderMode, autoLowPower: boolean, onBattery: boolean): RenderMode {
  return autoLowPower && onBattery ? 'lowPower' : chosen;
}

// The render-mode preference: the mode every view made without a `mode` uses (the 3D Field page's). The page's Render
// mode row sets it (and keeps it on this computer); the views that follow it change mode at once.
let preferredMode: RenderMode = 'standard';
const preferenceCbs = new Set<() => void>();

/** The preferred render mode (Standard until the Render mode row sets it). */
export function getRenderModePreference(): RenderMode {
  return preferredMode;
}

/** Sets the preferred render mode; every view that follows it switches now. */
export function setRenderModePreference(mode: RenderMode): void {
  if (!asRenderMode(mode) || mode === preferredMode) return;
  preferredMode = mode;
  for (const cb of [...preferenceCbs]) cb();
}

/** Calls `cb` when the preferred mode changes. Returns the unsubscribe. */
export function subscribeRenderModePreference(cb: () => void): () => void {
  preferenceCbs.add(cb);
  return () => preferenceCbs.delete(cb);
}

/** The frame budget (ms) a profile aims for: its cap, or 60 a second when it has none. */
export function frameBudgetMs(profile: RenderProfile): number {
  return 1000 / (profile.maxFps > 0 ? profile.maxFps : 60);
}

/** Under a frame cap, a tick this much early (ms) still counts as due, so a 60 Hz display renders every other tick at 30. */
export const CAP_SLACK_MS = 1.5;

/**
 * The interval (ms) between rendered frames to expect while playing when nothing is slow: the mode's cap rounded up to
 * whole display frames (a 60 cap on a 75 Hz display renders every second frame, 26.7 ms; on 144 Hz every third, 20.8 ms),
 * and never under the 60-a-second budget for a mode with no cap. The display frame counts as 48 Hz at the slowest, so a
 * GPU that cannot keep up (which stretches every frame, and so the measured display frame too) still reads as slow.
 */
export function expectedFrameMs(profile: RenderProfile, displayFrameMs: number): number {
  const shown = Number.isFinite(displayFrameMs) && displayFrameMs > 0 ? displayFrameMs : 1000 / 60;
  const tick = Math.min(1000 / 48, Math.max(1000 / 360, shown));
  const budget = frameBudgetMs(profile);
  if (profile.maxFps <= 0) return Math.max(budget, tick);
  return Math.max(budget, Math.ceil((budget - CAP_SLACK_MS) / tick) * tick);
}

/** Device pixels per CSS pixel: the screen's ratio, capped by the mode (and an optional view cap), times the scale. */
export function pixelRatioFor(devicePixelRatio: number, profile: RenderProfile, scale: number, viewCap = Infinity): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = Math.min(dpr, profile.maxPixelRatio, viewCap > 0 ? viewCap : Infinity);
  return Math.max(0.25, Math.round(cap * scale * 100) / 100);
}

// ---------------------------------------------------------------------------------------------------------------
// Adaptive resolution (pure)
// ---------------------------------------------------------------------------------------------------------------

export interface AdaptiveOptions {
  /** The frame interval (ms) to hold (`expectedFrameMs`). */
  budgetMs: number;
  /** The lowest scale. */
  minScale: number;
  /** The highest scale (default 1). */
  maxScale?: number;
  /** How many recent frames the controller looks at (default 20); more than half must run long before the scale drops. */
  slowFrames?: number;
  /**
   * On-time frames in a row before the scale climbs (default 180, about 3 s at 60 a second). A climb that runs slow
   * again doubles the wait for the next one (up to 8 times), so the scale settles instead of see-sawing.
   */
  fastFrames?: number;
  /**
   * Longer intervals (ms) are ignored (default 250): a covered or background window gets throttled frame callbacks
   * while the page still counts as visible, and that is not drawing cost.
   */
  stallMs?: number;
}

/**
 * Drops the drawing resolution when frames run long and raises it again when they are fast. Feed it the time between
 * consecutive frames of a continuous run (playing), not on-demand frames. It judges the median of the recent frames,
 * so one stall or a short burst (a model loading, a garbage collection) changes nothing: the scale drops (by 15%) only
 * when more than half of the window runs over the budget by 15%, and climbs (by 10%) after `fastFrames` frames in a
 * row whose window median is on time (at most 5% over the budget). Frames cannot come faster than the display or the
 * cap allows, so "on time" is the only sign of headroom there is; a climb that turns out too much drops again, with a
 * longer wait before the next try. Intervals of 0 or over `stallMs` (a throttled window) are ignored.
 */
export class AdaptiveResolution {
  scale = 1;
  private budget = 1000 / 60;
  private min = 0.5;
  private max = 1;
  private windowSize = 20;
  private fastNeeded = 180;
  private climbWait = 180;
  private lastChange: 'up' | 'down' | null = null;
  private stallMs = 250;
  private window: number[] = [];
  private ema = 0;
  private fast = 0;

  constructor(opts: AdaptiveOptions) {
    this.configure(opts);
  }

  /** New limits; the scale is clamped into them and the window restarts. */
  configure(opts: AdaptiveOptions): void {
    this.budget = opts.budgetMs > 0 ? opts.budgetMs : 1000 / 60;
    this.max = opts.maxScale !== undefined && opts.maxScale > 0 ? opts.maxScale : 1;
    this.min = Math.min(this.max, Math.max(0.1, opts.minScale));
    this.windowSize = Math.max(1, Math.round(opts.slowFrames ?? 20));
    this.fastNeeded = Math.max(1, Math.round(opts.fastFrames ?? 180));
    this.stallMs = opts.stallMs !== undefined && opts.stallMs > 0 ? opts.stallMs : 250;
    this.scale = Math.min(this.max, Math.max(this.min, this.scale));
    this.climbWait = this.fastNeeded;
    this.lastChange = null;
    this.restart();
  }

  /** A new frame interval to hold (the display's frame was measured), keeping the scale and the window. */
  setBudget(ms: number): void {
    if (ms > 0 && Number.isFinite(ms)) this.budget = ms;
  }

  /** Back to full scale with a fresh window. */
  reset(): void {
    this.scale = this.max;
    this.climbWait = this.fastNeeded;
    this.lastChange = null;
    this.restart();
  }

  /** The smoothed frame time (ms), 0 before any sample (for a readout; decisions use the window median). */
  get frameMs(): number {
    return this.ema;
  }

  /** One frame interval (ms). Returns true when the scale changed. */
  sample(ms: number): boolean {
    if (!(ms > 0) || ms > this.stallMs) return false;
    this.ema = this.ema > 0 ? this.ema * 0.9 + ms * 0.1 : ms;
    this.window.push(ms);
    if (this.window.length > this.windowSize) this.window.shift();
    if (this.window.length < this.windowSize) return false;
    // The lower median: more than half of the window must be slow to count as slow.
    const sorted = [...this.window].sort((x, y) => x - y);
    const median = sorted[Math.floor((sorted.length - 1) / 2)];
    if (median > this.budget * 1.15) {
      this.fast = 0;
      if (this.scale <= this.min) return false;
      this.scale = Math.max(this.min, Math.round(this.scale * 0.85 * 100) / 100);
      if (this.lastChange === 'up') this.climbWait = Math.min(this.fastNeeded * 8, this.climbWait * 2);
      this.lastChange = 'down';
      this.restart();
      return true;
    }
    if (median <= this.budget * 1.05) {
      this.fast++;
      if (this.fast >= this.climbWait && this.scale < this.max) {
        this.scale = Math.min(this.max, Math.round(this.scale * 1.1 * 100) / 100);
        this.lastChange = 'up';
        this.restart();
        return true;
      }
    } else {
      this.fast = 0;
    }
    return false;
  }

  private restart(): void {
    this.window = [];
    this.ema = 0;
    this.fast = 0;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Data streams (pure)
// ---------------------------------------------------------------------------------------------------------------

/** Changes in a row that start a stream: this many within `STREAM_START_WINDOW_MS` (about 7.5 a second or more). */
export const STREAM_START_CHANGES = 4;
export const STREAM_START_WINDOW_MS = 400;
/** A stream ends when nothing has changed for this long (ms). */
export const STREAM_IDLE_MS = 500;

/**
 * Tells a stream of changes (live telemetry, a playing replay, a camera drag) from one-off changes, from the times the
 * view is asked for a frame. One change, or a few far apart, stays on demand; `STREAM_START_CHANGES` within
 * `STREAM_START_WINDOW_MS` start a stream, and `STREAM_IDLE_MS` with no change end it.
 */
export class StreamWatch {
  streaming = false;
  private recent: number[] = [];
  private last = 0;

  /** A change at `now` (ms). Returns true when it starts a stream. */
  note(now: number): boolean {
    this.last = now;
    if (this.streaming) return false;
    this.recent.push(now);
    if (this.recent.length > STREAM_START_CHANGES) this.recent.shift();
    if (this.recent.length < STREAM_START_CHANGES || now - this.recent[0] > STREAM_START_WINDOW_MS) return false;
    this.streaming = true;
    this.recent = [];
    return true;
  }

  /** Returns true when the stream ends at `now` (nothing changed for `STREAM_IDLE_MS`). */
  check(now: number): boolean {
    if (!this.streaming || now - this.last <= STREAM_IDLE_MS) return false;
    this.streaming = false;
    return true;
  }

  reset(): void {
    this.streaming = false;
    this.recent = [];
    this.last = 0;
  }
}

/**
 * The Render mode row's readout: the frame rate and the time between frames while the view redraws continuously
 * ("58 fps · 17 ms"), or "Idle" when it redraws only on a change (nothing measured).
 */
export function frameReadout(stats: Pick<RendererStats, 'playing' | 'fps' | 'frameMs'>): string {
  if (!stats.playing || !(stats.fps > 0) || !(stats.frameMs > 0)) return 'Idle';
  return `${stats.fps} fps · ${Math.round(stats.frameMs)} ms`;
}

// ---------------------------------------------------------------------------------------------------------------
// Disposal (three.js objects, no DOM)
// ---------------------------------------------------------------------------------------------------------------

function isTexture(v: unknown): v is Texture {
  return typeof v === 'object' && v !== null && (v as { isTexture?: boolean }).isTexture === true;
}

/** Disposes one material and every texture it holds. */
export function disposeMaterial(m: Material): void {
  for (const v of Object.values(m as unknown as Record<string, unknown>)) if (isTexture(v)) v.dispose();
  m.dispose();
}

/** Disposes every geometry, material, and texture under `root` (three.js disposal is safe to repeat). */
export function disposeObject(root: Object3D): void {
  root.traverse((o) => {
    const g = (o as { geometry?: { dispose(): void } }).geometry;
    if (g) g.dispose();
    const mat = (o as { material?: Material | Material[] }).material;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The renderer (DOM)
// ---------------------------------------------------------------------------------------------------------------

/** Plain messages for the failure results (the 3D page shows them). */
export const RENDERER_MESSAGES = {
  noWebgl2: "The 3D view needs WebGL2, and this computer's graphics did not provide it. Updating the graphics driver may help.",
  failed: 'The 3D view could not start its graphics. Close other 3D views or restart Kinetic, then try again.',
} as const;

export type RendererFailure = keyof typeof RENDERER_MESSAGES;

export type FieldRendererResult =
  | { ok: true; renderer: FieldRenderer }
  | { ok: false; reason: RendererFailure; message: string; detail?: string };

export type RendererStatus = 'running' | 'paused' | 'contextLost' | 'disposed';

export interface FieldRendererOptions {
  /** The element the view fills. Its size drives the drawing size (ResizeObserver). */
  container: HTMLElement;
  /** A canvas to draw on; when omitted the renderer makes one, appends it to `container`, and removes it on dispose. */
  canvas?: HTMLCanvasElement;
  /** The chosen render mode; when omitted, the view follows the render-mode preference (`setRenderModePreference`). */
  mode?: RenderMode;
  /** Use Low power while on battery (default true). */
  autoLowPower?: boolean;
  /** MSAA; a context setting, fixed for the renderer's life (default: on unless `mode` is 'lowPower'). */
  antialias?: boolean;
  /** A cap on device pixels per CSS pixel for this view (dashboard widgets cap it lower). */
  maxPixelRatio?: number;
  /** Scene background (any CSS color the three.js Color parser reads, such as the --field-bg value). */
  background?: string;
}

export interface RendererStats {
  status: RendererStatus;
  mode: RenderMode;
  effectiveMode: RenderMode;
  onBattery: boolean;
  playing: boolean;
  pixelRatio: number;
  scale: number;
  /** Smoothed frames a second while playing (0 when not measured). */
  fps: number;
  /** Smoothed time between frames (ms, to 0.1) while playing (0 when not measured). */
  frameMs: number;
  frames: number;
  width: number;
  height: number;
}

type FrameCallback = (dtSec: number, nowMs: number) => void;
type ProfileCallback = (profile: RenderProfile) => void;
type StatusCallback = (status: RendererStatus) => void;

interface BatteryLike extends EventTarget {
  charging: boolean;
}

/** Starts a renderer in `opts.container`, or says why it cannot. Never throws. */
export function createFieldRenderer(opts: FieldRendererOptions): FieldRendererResult {
  const mode = opts.mode ?? preferredMode;
  const antialias = opts.antialias ?? mode !== 'lowPower';
  const made = !opts.canvas;
  const canvas = opts.canvas ?? document.createElement('canvas');
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', {
      antialias,
      alpha: false,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: mode === 'lowPower' ? 'low-power' : 'high-performance',
    });
  } catch {
    gl = null;
  }
  if (!gl) return { ok: false, reason: 'noWebgl2', message: RENDERER_MESSAGES.noWebgl2 };
  let three: WebGLRenderer;
  try {
    three = new WebGLRenderer({ canvas, context: gl, antialias });
  } catch (e) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { ok: false, reason: 'failed', message: RENDERER_MESSAGES.failed, detail: e instanceof Error ? e.message : String(e) };
  }
  if (made) {
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    opts.container.appendChild(canvas);
  }
  return { ok: true, renderer: new FieldRenderer(three, canvas, made, opts, mode) };
}

/** The views that follow the render-mode preference, oldest first (the Render mode row reads the newest's stats). */
const followers = new Set<FieldRenderer>();

/** The stats of the newest view that follows the render-mode preference (the 3D Field page's), or null with none. */
export function preferredViewStats(): RendererStats | null {
  let last: FieldRenderer | null = null;
  for (const r of followers) last = r;
  return last ? last.stats() : null;
}

/** One 3D view's renderer, scene, camera, and frame loop. Make it with `createFieldRenderer`. */
export class FieldRenderer {
  readonly three: WebGLRenderer;
  readonly scene: Scene;
  readonly canvas: HTMLCanvasElement;
  camera: Camera;

  private readonly container: HTMLElement;
  private readonly madeCanvas: boolean;
  private readonly viewCap: number;
  private chosenMode: RenderMode;
  private autoLowPower: boolean;
  private onBattery = false;
  private current: RenderProfile;
  private readonly adaptive: AdaptiveResolution;

  private width = 0;
  private height = 0;
  private pixelRatio = 1;
  /** Playing: asked for (`setPlaying`) or a stream of changes (`stream`). */
  private playing = false;
  private askedPlaying = false;
  private readonly stream = new StreamWatch();
  private readonly offPreference: (() => void) | null;
  private dirty = true;
  private hidden = false;
  private offscreen = false;
  private contextLost = false;
  private disposed = false;
  private rafId = 0;
  private lastRenderAt = 0;
  private lastRenderWasPlaying = false;
  /** The previous tick's time while ticks chain one to the next (0 when the chain broke), for the display frame. */
  private prevTickAt = 0;
  /** Recent tick-to-tick intervals (ms) and the display frame read from them (their 10th percentile). */
  private tickGaps: number[] = [];
  private displayFrameMs = 1000 / 60;
  private fpsEma = 0;
  private frames = 0;
  private lastStatus: RendererStatus = 'running';

  private readonly frameCbs = new Set<FrameCallback>();
  private readonly profileCbs = new Set<ProfileCallback>();
  private readonly statusCbs = new Set<StatusCallback>();
  private resizeObs: ResizeObserver | null = null;
  private interObs: IntersectionObserver | null = null;
  private dprQuery: MediaQueryList | null = null;
  private battery: BatteryLike | null = null;

  constructor(three: WebGLRenderer, canvas: HTMLCanvasElement, madeCanvas: boolean, opts: FieldRendererOptions, mode: RenderMode) {
    this.three = three;
    this.canvas = canvas;
    this.madeCanvas = madeCanvas;
    this.container = opts.container;
    this.viewCap = opts.maxPixelRatio ?? Infinity;
    this.chosenMode = mode;
    this.autoLowPower = opts.autoLowPower ?? true;
    this.current = RENDER_PROFILES[mode];
    this.adaptive = new AdaptiveResolution({ budgetMs: expectedFrameMs(this.current, this.displayFrameMs), minScale: this.current.minScale });

    this.scene = new Scene();
    this.scene.background = new Color(opts.background || '#181226');
    const cam = new PerspectiveCamera(50, 1, 0.05, 100);
    // A first view from behind the audience wall, a little to the red side (cameraControls.ts replaces it).
    cam.position.set(-0.6, 2.6, 4.4);
    cam.lookAt(0, 0, 0);
    this.camera = cam;

    three.shadowMap.type = PCFShadowMap;
    this.applyProfile(true);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.hidden = document.visibilityState === 'hidden';
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.measure());
      this.resizeObs.observe(this.container);
    }
    if (typeof IntersectionObserver !== 'undefined') {
      this.interObs = new IntersectionObserver((entries) => {
        const e = entries[entries.length - 1];
        if (!e) return;
        this.offscreen = !e.isIntersecting;
        this.wake();
      });
      this.interObs.observe(this.container);
    }
    this.watchDpr();
    this.watchBattery();
    if (opts.mode === undefined) {
      followers.add(this);
      this.offPreference = subscribeRenderModePreference(() => this.setMode(preferredMode));
    } else this.offPreference = null;
    this.measure();
    this.requestFrame();
  }

  // --- public ---------------------------------------------------------------------------------------------------

  /** The profile in use (the effective mode's). */
  get profile(): RenderProfile {
    return this.current;
  }

  /** The chosen mode (what a picker shows). */
  get mode(): RenderMode {
    return this.chosenMode;
  }

  /** The mode in use: Low power on battery with automatic low power on, else the chosen mode. */
  get effectiveMode(): RenderMode {
    return this.current.mode;
  }

  get status(): RendererStatus {
    return this.lastStatus;
  }

  /** Asks for one frame (a no-op when one is already coming). Call it after changing anything in the scene. */
  invalidate(): void {
    if (this.disposed) return;
    this.dirty = true;
    if (this.stream.note(performance.now())) this.syncPlaying();
    this.requestFrame();
  }

  /**
   * Renders every frame while on (live data, a playing replay, an animation); on demand when off. A stream of changes
   * plays on its own as well (`StreamWatch`), so off returns to on-demand frames only once that stream has ended.
   */
  setPlaying(on: boolean): void {
    if (this.disposed || this.askedPlaying === on) return;
    this.askedPlaying = on;
    this.syncPlaying();
  }

  setMode(mode: RenderMode): void {
    if (this.disposed || mode === this.chosenMode) return;
    this.chosenMode = mode;
    this.applyProfile(false);
  }

  setAutoLowPower(on: boolean): void {
    if (this.disposed || on === this.autoLowPower) return;
    this.autoLowPower = on;
    this.applyProfile(false);
  }

  /** Sets the background (any CSS color three.js reads, such as a theme token's value). */
  setBackground(color: string): void {
    if (this.disposed || !color) return;
    const bg = this.scene.background;
    if (bg instanceof Color) bg.set(color);
    else this.scene.background = new Color(color);
    this.invalidate();
  }

  /** Uses another camera (its aspect follows the view when it is a perspective camera). */
  setCamera(camera: Camera): void {
    if (this.disposed) return;
    this.camera = camera;
    this.updateAspect();
    this.invalidate();
  }

  /** Calls `cb(dt, now)` before every render (dt in seconds, 0 on the first frame after a pause). Returns the unsubscribe. */
  onFrame(cb: FrameCallback): () => void {
    this.frameCbs.add(cb);
    return () => this.frameCbs.delete(cb);
  }

  /** Calls `cb` with the profile now and whenever it changes (shadows, tone mapping). Returns the unsubscribe. */
  onProfile(cb: ProfileCallback): () => void {
    this.profileCbs.add(cb);
    cb(this.current);
    return () => this.profileCbs.delete(cb);
  }

  /** Calls `cb` when the status changes (running, paused, context lost, disposed). Returns the unsubscribe. */
  onStatus(cb: StatusCallback): () => void {
    this.statusCbs.add(cb);
    return () => this.statusCbs.delete(cb);
  }

  /** Re-reads the container size now (the ResizeObserver does this on its own). */
  resize(): void {
    this.measure();
  }

  stats(): RendererStats {
    return {
      status: this.lastStatus,
      mode: this.chosenMode,
      effectiveMode: this.current.mode,
      onBattery: this.onBattery,
      playing: this.playing,
      pixelRatio: this.pixelRatio,
      scale: this.adaptive.scale,
      fps: this.fpsEma > 0 ? Math.round(1000 / this.fpsEma) : 0,
      frameMs: this.fpsEma > 0 ? Math.round(this.fpsEma * 10) / 10 : 0,
      frames: this.frames,
      width: this.width,
      height: this.height,
    };
  }

  /** Frees the scene's GPU objects, the context, the listeners, and the canvas it made. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    followers.delete(this);
    this.offPreference?.();
    this.resizeObs?.disconnect();
    this.interObs?.disconnect();
    this.dprQuery?.removeEventListener('change', this.onDpr);
    this.battery?.removeEventListener('chargingchange', this.onCharging);
    this.battery = null;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    disposeObject(this.scene);
    const bg = this.scene.background;
    if (isTexture(bg)) bg.dispose();
    const env = this.scene.environment;
    if (env) env.dispose();
    this.scene.clear();
    this.frameCbs.clear();
    this.profileCbs.clear();
    this.three.dispose();
    if (this.madeCanvas) {
      // Release the context at once, so views that come and go do not pile up contexts. A canvas the caller passed in
      // keeps its context: a lost context cannot be made again on that canvas (React strict mode mounts twice).
      try {
        this.three.forceContextLoss();
      } catch {
        /* the context is already gone */
      }
      this.canvas.remove();
    }
    this.setStatus('disposed');
    this.statusCbs.clear();
  }

  // --- loop -----------------------------------------------------------------------------------------------------

  private get paused(): boolean {
    return this.hidden || this.offscreen || this.contextLost;
  }

  /** Plays while asked to or while a stream of changes lasts. */
  private syncPlaying(): void {
    const on = this.askedPlaying || this.stream.streaming;
    if (this.disposed || this.playing === on) return;
    this.playing = on;
    this.lastRenderWasPlaying = false;
    // the adaptive scale applies only while playing: a still picture (after a stream or a drag) draws at full resolution
    if (this.adaptive.scale < 1) this.applySize();
    if (on) this.requestFrame();
    else this.fpsEma = 0;
  }

  private requestFrame(): void {
    if (this.disposed || this.rafId || this.paused) return;
    if (!this.dirty && !this.playing) return;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.rafId = 0;
    const gap = this.prevTickAt > 0 ? now - this.prevTickAt : 0;
    this.prevTickAt = 0;
    if (this.disposed || this.paused) return;
    // Nothing to draw into yet: the frame stays owed, and the resize that gives the container a size asks again.
    if (this.width <= 0 || this.height <= 0) return;
    if (gap > 0) this.noteTickGap(gap);
    // a stream that ended goes back to on-demand frames; a frame queued while playing is not owed once play stops
    if (this.stream.check(now)) this.syncPlaying();
    if (!this.playing && !this.dirty) return;
    if (this.playing && this.current.maxFps > 0 && this.lastRenderWasPlaying) {
      // The cap: skip ticks that come early (CAP_SLACK_MS of slack).
      if (now - this.lastRenderAt < 1000 / this.current.maxFps - CAP_SLACK_MS) {
        this.requestFrame();
        if (this.rafId) this.prevTickAt = now;
        return;
      }
    }
    this.renderFrame(now);
    this.requestFrame();
    if (this.rafId) this.prevTickAt = now;
  };

  /**
   * One interval between chained ticks. Skipped ticks under a cap come at the display's rate, so the 10th percentile of
   * recent gaps is the display frame; the adaptive budget follows it (`expectedFrameMs`), so a 75 Hz or 144 Hz display
   * whose cap lands between frames does not read as slow.
   */
  private noteTickGap(ms: number): void {
    if (ms < 2 || ms > 50) return; // a timer hiccup or a stall, not a display frame
    this.tickGaps.push(ms);
    if (this.tickGaps.length > 60) this.tickGaps.shift();
    if (this.tickGaps.length < 10) return;
    const sorted = [...this.tickGaps].sort((a, b) => a - b);
    this.displayFrameMs = sorted[Math.floor(sorted.length * 0.1)];
    this.adaptive.setBudget(expectedFrameMs(this.current, this.displayFrameMs));
  }

  private renderFrame(now: number): void {
    const continuous = this.playing && this.lastRenderWasPlaying;
    const interval = this.lastRenderAt > 0 ? now - this.lastRenderAt : 0;
    const dt = continuous ? Math.min(0.25, Math.max(0, interval / 1000)) : 0;
    this.dirty = false;
    for (const cb of this.frameCbs) {
      try {
        cb(dt, now);
      } catch (e) {
        console.error('3D view frame callback failed', e);
      }
    }
    this.three.render(this.scene, this.camera);
    this.frames++;
    if (continuous) {
      this.fpsEma = this.fpsEma > 0 ? this.fpsEma * 0.9 + interval * 0.1 : interval;
      if (this.adaptive.sample(interval)) this.applySize();
    }
    this.lastRenderAt = now;
    this.lastRenderWasPlaying = this.playing;
  }

  // --- size and pixel ratio -------------------------------------------------------------------------------------

  private measure(): void {
    if (this.disposed) return;
    const w = Math.max(0, Math.floor(this.container.clientWidth));
    const h = Math.max(0, Math.floor(this.container.clientHeight));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.applySize();
  }

  private applySize(): void {
    if (this.disposed) return;
    const pr = pixelRatioFor(window.devicePixelRatio, this.current, this.playing ? this.adaptive.scale : 1, this.viewCap);
    if (pr !== this.pixelRatio) {
      this.pixelRatio = pr;
      this.three.setPixelRatio(pr);
    }
    if (this.width > 0 && this.height > 0) this.three.setSize(this.width, this.height, false);
    this.updateAspect();
    this.invalidate();
  }

  private updateAspect(): void {
    const cam = this.camera as PerspectiveCamera;
    if (cam.isPerspectiveCamera && this.width > 0 && this.height > 0) {
      cam.aspect = this.width / this.height;
      cam.updateProjectionMatrix();
    }
  }

  private watchDpr(): void {
    this.dprQuery?.removeEventListener('change', this.onDpr);
    this.dprQuery = null;
    if (typeof window.matchMedia !== 'function') return;
    const q = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    q.addEventListener('change', this.onDpr);
    this.dprQuery = q;
  }

  private readonly onDpr = (): void => {
    if (this.disposed) return;
    this.tickGaps = []; // another monitor may run at another rate
    this.watchDpr();
    this.applySize();
  };

  // --- modes and battery ----------------------------------------------------------------------------------------

  private applyProfile(initial: boolean): void {
    const next = RENDER_PROFILES[effectiveRenderMode(this.chosenMode, this.autoLowPower, this.onBattery)];
    const prev = this.current;
    if (!initial && next === prev) return;
    this.current = next;
    const shadowsOn = next.shadows !== 'off';
    this.three.shadowMap.enabled = shadowsOn;
    this.three.toneMapping = next.toneMapping ? NeutralToneMapping : NoToneMapping;
    if (!initial && (shadowsOn !== (prev.shadows !== 'off') || next.toneMapping !== prev.toneMapping)) {
      // Shadow and tone-mapping changes are compiled into the shaders: rebuild them.
      this.scene.traverse((o) => {
        const mat = (o as { material?: Material | Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((m) => (m.needsUpdate = true));
        else if (mat) mat.needsUpdate = true;
      });
    }
    this.adaptive.configure({ budgetMs: expectedFrameMs(next, this.displayFrameMs), minScale: next.minScale });
    this.adaptive.reset();
    this.lastRenderWasPlaying = false;
    for (const cb of this.profileCbs) cb(next);
    if (!initial) this.applySize();
  }

  private watchBattery(): void {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    if (typeof nav.getBattery !== 'function') return;
    nav
      .getBattery()
      .then((b) => {
        if (this.disposed || !b) return;
        this.battery = b;
        b.addEventListener('chargingchange', this.onCharging);
        this.onCharging();
      })
      .catch(() => {
        /* no battery information: stay in the chosen mode */
      });
  }

  private readonly onCharging = (): void => {
    if (this.disposed || !this.battery) return;
    const onBattery = this.battery.charging === false;
    if (onBattery === this.onBattery) return;
    this.onBattery = onBattery;
    this.applyProfile(false);
  };

  // --- visibility and context -----------------------------------------------------------------------------------

  private readonly onVisibility = (): void => {
    this.hidden = document.visibilityState === 'hidden';
    this.wake();
  };

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault(); // lets the browser restore it
    this.contextLost = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.prevTickAt = 0;
    this.updateStatus();
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    this.lastRenderWasPlaying = false;
    this.dirty = true;
    this.wake();
  };

  /** After a pause ends (or starts): update the status and pick the loop back up. */
  private wake(): void {
    if (this.disposed) return;
    this.updateStatus();
    if (this.paused) {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.prevTickAt = 0;
      this.lastRenderWasPlaying = false;
      return;
    }
    this.requestFrame();
  }

  private updateStatus(): void {
    this.setStatus(this.contextLost ? 'contextLost' : this.paused ? 'paused' : 'running');
  }

  private setStatus(s: RendererStatus): void {
    if (s === this.lastStatus) return;
    this.lastStatus = s;
    for (const cb of this.statusCbs) cb(s);
  }
}

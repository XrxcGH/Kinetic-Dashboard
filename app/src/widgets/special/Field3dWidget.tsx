// The 3D Field card ("optional dashboard widget"): the 3D Field page's view in a
// dashboard card, with a camera view menu and a compact layer menu.
//
// - The same view as the page: the page's scene (`pages/field3d/Field3dView.tsx` Field3dScene), so the field, the robot
//   (`field/3d/robotMesh.ts`: the box from the robot configuration, or the robot the page shows), the ghosts, trail,
//   routes, no-go areas, shot arc, and labels are drawn by the same code, on `field/3d/renderer.ts`, bound to the robot
//   store by `field/3d/useScene.ts` (live or replay), with the layers of `field/3d/layers.ts`.
// - One renderer per card, made the first time the card is on screen while the window is visible (a card further down
//   the dashboard makes no WebGL context until it is scrolled to), with its pixel ratio capped lower than the page's.
//   After that the renderer pauses itself whenever the card is off screen (IntersectionObserver) or the window is
//   hidden (visibilitychange), and renders only when something changed. Everything is freed on unmount, also when the
//   card goes away while the 3D code is still loading (`Field3dWidgetLifecycle`, the pure part).
// - three.js stays out of the app's first chunk: this file imports types only from the 3D modules and loads them on
//   demand (`loadThreeModules`), in the chunks the page uses.
// - The camera view and the layer switches are saved with the card; the robot follows the 3D Field page's choice.
// - Actual and estimate (f-pose): the pose source is poseRank's `poseSource3d`, automatic while the 3D page is closed, so
//   the card pairs the actual pose (solid robot) and its estimate (the see-through copy) by itself. While both are
//   drawn, the bar shows the legend every field card shares with the error readout (field/poseLegend.tsx).
// - States are icon plus words: loading, WebGL2 missing (the renderer's message), and the notes over the view (no robot
//   pose, a view that needs one, replay). The R704 note is in the description and the settings.
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import type { CameraControlsState } from '../../field/3d/cameraControls';
import type { LayerId, LayerRow } from '../../field/3d/layers';
import type { FieldRendererOptions } from '../../field/3d/renderer';
import type { SceneBinding, SceneStatus } from '../../field/3d/useScene';
import { VIEW_PRESETS, isViewKind, viewPreset, type ViewKind } from '../../field/3d/views';
import { requestFieldProject, useFieldProject } from '../../field/projectInfo';
import PoseLegend from '../../field/poseLegend';
import { actualEstimateLegend, estimateErrorShort, posePairError } from '../../field/poseStyle';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { useStyleVersion } from '../../lib/canvas';
import type { Field3dScene } from '../../pages/field3d/Field3dView';
import { Icon, type IconName } from '../../components/icons';
import { Row } from '../../components/pickers';
import { poseSource3d } from '../../robot/poseRank';
import { oldSince } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { WidgetState } from '../basic/common';
import './field3dWidget.css';

// ------------------------------------------------------------------------------------------------ words

/** The card's words (sentence case, American English; the copy lint reads them). */
export const FIELD3D_WIDGET_TEXT = {
  name: '3D Field',
  description:
    'The 3D Field view in a card: the robot, its ghosts and trail, planned routes, and no-go areas, live or from a recording. Practice and pit use only: no laptop on robot Wi-Fi during matches.',
  r704: 'Practice and pit use only: no laptop on robot Wi-Fi during matches.',
  robotHint: 'The robot is the one the 3D Field page shows: the box from the robot configuration, or the demo robot.',
  viewLabel: 'Camera view',
  layers: 'Layers',
  layersLegend: 'Show in this 3D view',
  layersEmpty: 'The layers appear once the 3D view starts.',
  loadingTitle: 'Loading the 3D view',
  loadingHint: 'The 3D view starts when this card is on screen.',
  missingTitle: 'The 3D view cannot start',
  loadFailed: 'The 3D view could not load. Restart Kinetic, then try again.',
  noPose: 'No robot pose yet',
  noPoseTitle: 'The robot stands at the field center until a pose arrives. Connect to the robot or play a recording.',
  needsRobot: 'This view needs a robot pose',
  needsCamera: 'This view needs a camera point',
  replay: 'Replay',
  replayTitle: 'The view follows the recording.',
} as const;

// ------------------------------------------------------------------------------------------------ config (pure)

export interface Field3dWidgetConfig {
  /** The camera view (`field/3d/views.ts`). */
  view: ViewKind;
  /** The layer switches (`layers.ts` ids); null = each layer's default. */
  layers: Partial<Record<LayerId, boolean>> | null;
}

export const FIELD3D_WIDGET_DEFAULTS: Field3dWidgetConfig = { view: 'orbitField', layers: null };

/** A saved config made whole: an unknown view is Orbit field, and only boolean layer switches are kept. */
export function field3dWidgetConfig(raw: unknown): Field3dWidgetConfig {
  const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  let layers: Field3dWidgetConfig['layers'] = null;
  if (c.layers && typeof c.layers === 'object' && !Array.isArray(c.layers)) {
    const kept: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(c.layers as Record<string, unknown>)) if (typeof v === 'boolean') kept[k] = v;
    layers = kept as Field3dWidgetConfig['layers'];
  }
  return { view: isViewKind(c.view) ? c.view : FIELD3D_WIDGET_DEFAULTS.view, layers };
}

/** Device pixels per CSS pixel for a card (the page goes up to its render mode's cap; several cards share one GPU). */
export const FIELD3D_WIDGET_MAX_PIXEL_RATIO = 1.25;

/** The renderer options of a card: Standard mode, automatic low power, and the lower pixel ratio cap. */
export function field3dRendererOptions(container: HTMLElement, background: string): FieldRendererOptions {
  return { container, background, mode: 'standard', autoLowPower: true, maxPixelRatio: FIELD3D_WIDGET_MAX_PIXEL_RATIO };
}

export interface Field3dWidgetNote {
  icon: IconName;
  text: string;
  /** The longer words (tooltip and screen readers). */
  title: string;
}

/** The notes over the view, short enough for a small card: a view that cannot show, no robot pose yet, and replay. */
export function field3dWidgetNotes(status: Pick<SceneStatus, 'hasPose' | 'source'> | null, camera: Pick<CameraControlsState, 'availability'> | null): Field3dWidgetNote[] {
  const T = FIELD3D_WIDGET_TEXT;
  const out: Field3dWidgetNote[] = [];
  const a = camera?.availability;
  if (a && !a.ok) out.push({ icon: 'alert', text: a.reason === 'needsCamera' ? T.needsCamera : T.needsRobot, title: a.message });
  else if (status && !status.hasPose) out.push({ icon: 'info', text: T.noPose, title: T.noPoseTitle });
  if (status?.source === 'replay') out.push({ icon: 'clock', text: T.replay, title: T.replayTitle });
  return out;
}

// ------------------------------------------------------------------------------------------------ lifecycle (pure)

export type Field3dWidgetPhase = 'waiting' | 'loading' | 'ready' | 'failed' | 'disposed';

export type Field3dWidgetStart<S> = { ok: true; scene: S } | { ok: false; message: string };

/** What the lifecycle needs from the page (the DOM and the 3D code), so node tests can drive it with fakes. */
export interface Field3dWidgetHost<S> {
  /** Calls `cb` now or soon with whether the card is on screen, and on every change. Returns the stop. */
  watchOnScreen(cb: (onScreen: boolean) => void): () => void;
  /** Calls `cb` now with whether the window is visible, and on every change. Returns the stop. */
  watchVisible(cb: (visible: boolean) => void): () => void;
  /** Loads the 3D code and makes the scene, or says why it cannot (a missing WebGL2). May reject (a chunk that failed to load). */
  start(): Promise<Field3dWidgetStart<S>>;
}

export interface Field3dWidgetLifecycleState<S> {
  phase: Field3dWidgetPhase;
  scene: S | null;
  message: string;
}

/**
 * One card's scene from mount to unmount. Starts it once, the first time the card is on screen while the window is
 * visible; after that the renderer pauses itself off screen and while hidden. `dispose()` stops the watchers and frees
 * the scene, also one that arrives after the card went away (React strict mode mounts twice, and a tab can close
 * while the 3D code loads). No callback after `dispose()`.
 */
export class Field3dWidgetLifecycle<S extends { dispose(): void }> {
  private state: Field3dWidgetLifecycleState<S> = { phase: 'waiting', scene: null, message: '' };
  private onScreen = false;
  private visible = false;
  private stops: (() => void)[] = [];
  private begun = false;
  private readonly host: Field3dWidgetHost<S>;
  private readonly onChange: (s: Field3dWidgetLifecycleState<S>) => void;

  constructor(host: Field3dWidgetHost<S>, onChange: (s: Field3dWidgetLifecycleState<S>) => void) {
    this.host = host;
    this.onChange = onChange;
  }

  get current(): Field3dWidgetLifecycleState<S> {
    return this.state;
  }

  /** Starts watching (call once, after the card's element exists). */
  begin(): void {
    if (this.state.phase !== 'waiting' || this.begun) return;
    this.begun = true;
    const stopVisible = this.host.watchVisible((v) => {
      this.visible = v;
      this.maybeStart();
    });
    const stopScreen = this.host.watchOnScreen((on) => {
      this.onScreen = on;
      this.maybeStart();
    });
    // a watcher may answer at once (no IntersectionObserver: on screen now), so the scene may already be starting
    if (this.state.phase === 'waiting') this.stops.push(stopVisible, stopScreen);
    else {
      stopVisible();
      stopScreen();
    }
  }

  private set(next: Partial<Field3dWidgetLifecycleState<S>>) {
    this.state = { ...this.state, ...next };
    this.onChange(this.state);
  }

  private maybeStart() {
    if (this.state.phase !== 'waiting' || !this.onScreen || !this.visible) return;
    this.set({ phase: 'loading' });
    // the watchers did their part: the renderer watches the screen and the window itself from here on
    this.stopWatching();
    this.host.start().then(
      (r) => {
        if (this.state.phase === 'disposed') {
          if (r.ok) r.scene.dispose();
          return;
        }
        if (r.ok) this.set({ phase: 'ready', scene: r.scene });
        else this.set({ phase: 'failed', message: r.message });
      },
      () => {
        if (this.state.phase !== 'disposed') this.set({ phase: 'failed', message: FIELD3D_WIDGET_TEXT.loadFailed });
      },
    );
  }

  private stopWatching() {
    const stops = this.stops;
    this.stops = [];
    for (const s of stops) s();
  }

  /** Stops watching and frees the scene (now, or when it arrives). Safe to call twice. */
  dispose(): void {
    if (this.state.phase === 'disposed') return;
    this.stopWatching();
    const scene = this.state.scene;
    this.state = { phase: 'disposed', scene: null, message: '' };
    scene?.dispose();
  }
}

// ------------------------------------------------------------------------------------------------ DOM watchers

function watchOnScreen(el: HTMLElement, cb: (onScreen: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    cb(true);
    return () => {};
  }
  const io = new IntersectionObserver((entries) => {
    const e = entries[entries.length - 1];
    if (e) cb(e.isIntersecting);
  });
  io.observe(el);
  return () => io.disconnect();
}

function watchVisible(cb: (visible: boolean) => void): () => void {
  const read = () => cb(document.visibilityState !== 'hidden');
  document.addEventListener('visibilitychange', read);
  read();
  return () => document.removeEventListener('visibilitychange', read);
}

// ------------------------------------------------------------------------------------------------ the card

type ViewModule = typeof import('../../pages/field3d/Field3dView');
type RendererModule = typeof import('../../field/3d/renderer');
type FieldMeshModule = typeof import('../../field/3d/fieldMesh');
type UseSceneModule = typeof import('../../field/3d/useScene');

/** The one module of an `import.meta.glob` of a single file. */
function onDemand<T>(mods: Record<string, () => Promise<unknown>>): Promise<T> {
  const load = Object.values(mods)[0];
  return load ? (load() as Promise<T>) : Promise.reject(new Error('A 3D module is missing from the build.'));
}

/**
 * Loads the 3D code on demand. `import.meta.glob` rather than `import()`: Vite turns each into the same on-demand chunk
 * import (the 3D Field page's chunks), while esbuild, which bundles the widget registry for many node tests, does not
 * follow it, so those bundles get no three.js and none of the page's assets (its `?url` .glb import has no esbuild
 * loader). Called only when a card starts, so a bundle without Vite never runs it.
 */
function loadThreeModules(): Promise<[RendererModule, FieldMeshModule, ViewModule, UseSceneModule]> {
  return Promise.all([
    onDemand<RendererModule>(import.meta.glob('../../field/3d/renderer.ts')),
    onDemand<FieldMeshModule>(import.meta.glob('../../field/3d/fieldMesh.ts')),
    onDemand<ViewModule>(import.meta.glob('../../pages/field3d/Field3dView.tsx')),
    onDemand<UseSceneModule>(import.meta.glob('../../field/3d/useScene.ts')),
  ]);
}
type UseSceneHook = (binding: SceneBinding | null, invalidate: (() => void) | null) => void;

interface Loaded {
  scene: Field3dScene;
  view: ViewModule;
  useScene: UseSceneHook;
  dispose(): void;
}

/** Binds a ready scene to the robot store with the page's own hook (`useScene.ts`, loaded with the 3D code). */
function SceneBinder({ loaded }: { loaded: Loaded }) {
  const useBinding = loaded.useScene;
  useBinding(loaded.scene.binding, loaded.scene.invalidate);
  return null;
}

function Field3dWidget({ config: raw, setConfig }: WidgetProps<Field3dWidgetConfig>) {
  const config = field3dWidgetConfig(raw);
  const T = FIELD3D_WIDGET_TEXT;
  const viewRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLFieldSetElement>(null);
  const menuId = useId();
  const [life, setLife] = useState<Field3dWidgetLifecycleState<Loaded>>({ phase: 'waiting', scene: null, message: '' });
  const [camera, setCamera] = useState<CameraControlsState | null>(null);
  const [status, setStatus] = useState<SceneStatus | null>(null);
  const [layers, setLayers] = useState<LayerRow[]>([]);
  const [menu, setMenu] = useState(false);
  const [defaults] = useFieldAppDefaults();
  const project = useFieldProject((s) => s.project);
  const styleVersion = useStyleVersion();
  const latest = useRef({ defaults, project, config });
  latest.current = { defaults, project, config };
  const loaded = life.scene;
  const scene = loaded?.scene ?? null;

  useEffect(() => {
    requestFieldProject();
  }, []);

  // the scene: made once the card is on screen, freed on unmount
  useEffect(() => {
    const host = viewRef.current;
    const labels = labelsRef.current;
    if (!host || !labels) return;
    const lifecycle = new Field3dWidgetLifecycle<Loaded>(
      {
        watchOnScreen: (cb) => watchOnScreen(host, cb),
        watchVisible,
        start: async () => {
          const [rendererMod, fieldMeshMod, view, sceneMod] = await loadThreeModules();
          const made = rendererMod.createFieldRenderer(field3dRendererOptions(host, fieldMeshMod.fieldColors().background));
          if (!made.ok) return { ok: false, message: made.message };
          host.dataset.f3wStatus = made.renderer.status;
          made.renderer.onStatus((s) => {
            host.dataset.f3wStatus = s;
          });
          const { defaults: d, project: p, config: c } = latest.current;
          let s: Field3dScene;
          try {
            s = new view.Field3dScene(made.renderer, labels, view.fieldChoice(d.preset, d.frame), p, c.layers, {
              onCamera: setCamera,
              onStatus: setStatus,
              onRobot: () => {
                /* the card shows the page's robot choice and has no robot card */
              },
              onLayers: setLayers,
            });
          } catch (err) {
            // the scene did not take the renderer: free its WebGL context here (the card shows the failed state)
            made.renderer.dispose();
            throw err;
          }
          void s.setRobot(view.savedRobotKind());
          return { ok: true, scene: { scene: s, view, useScene: sceneMod.useScene, dispose: () => s.dispose() } };
        },
      },
      setLife,
    );
    lifecycle.begin();
    return () => {
      lifecycle.dispose();
      delete host.dataset.f3wStatus;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    loaded.scene.setField(loaded.view.fieldChoice(defaults.preset, defaults.frame));
  }, [loaded, defaults.preset, defaults.frame]);
  useEffect(() => scene?.setProject(project), [scene, project]);
  useEffect(() => {
    scene?.controls.setView(config.view);
  }, [scene, config.view]);
  const styleSeen = useRef(styleVersion);
  useEffect(() => {
    if (styleSeen.current === styleVersion) return;
    styleSeen.current = styleVersion;
    scene?.recolor();
  }, [scene, styleVersion]);

  // the layer menu: focus its first switch on open; Escape or a click outside closes it
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector('input')?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (menuRef.current?.contains(t) || menuBtnRef.current?.contains(t))) return;
      setMenu(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [menu]);

  const closeMenuOnEscape = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setMenu(false);
    menuBtnRef.current?.focus();
  };

  const setLayer = (id: LayerId, on: boolean) => {
    if (!scene) return;
    scene.setLayer(id, on);
    setConfig({ layers: scene.layerVisibility() });
  };

  const notes = field3dWidgetNotes(status, camera);
  const ready = life.phase === 'ready' && !!scene;

  // the actual pose and its estimate (strings, so a new pose renders only when the rounded error changes)
  const pair = useRobot((s) => {
    const src = poseSource3d(s.topics);
    return src.paired && src.main && src.ghost ? `${src.main}\n${src.ghost}` : '';
  });
  const [pairMain = '', pairGhost = ''] = pair ? pair.split('\n') : [];
  const fieldS = scene?.binding.ctx.pose.S ?? 144;
  const fieldFrame = scene?.binding.ctx.pose.frame ?? 'pedro';
  const pairError = useRobot((s) => {
    if (!pairMain || !pairGhost || oldSince([pairMain, pairGhost]) != null) return '';
    const e = posePairError(s.topics, s.values, pairMain, pairGhost, fieldS, fieldFrame);
    return e ? estimateErrorShort(e) : '';
  });
  const layerOn = (id: LayerId) => layers.find((l) => l.id === id)?.on !== false;
  const showLegend = ready && !!pairError && layerOn('robot') && layerOn('ghosts');

  return (
    <div className="f3w" data-f3w-phase={life.phase}>
      {life.phase !== 'failed' && (
        <div className="f3w-bar">
          <select
            className="select small f3w-select"
            aria-label={T.viewLabel}
            title={viewPreset(config.view).title}
            value={config.view}
            disabled={!ready}
            onChange={(e) => {
              const v = e.currentTarget.value;
              if (isViewKind(v)) setConfig({ view: v });
            }}
            data-f3w-view
          >
            {VIEW_PRESETS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            ref={menuBtnRef}
            type="button"
            className="btn small f3w-layers-btn"
            aria-expanded={menu}
            aria-controls={menu ? menuId : undefined}
            disabled={!ready}
            onClick={() => setMenu((m) => !m)}
            data-f3w-layers-btn
          >
            <Icon name="eye" size={14} />
            <span>{T.layers}</span>
          </button>
          {showLegend && <PoseLegend items={actualEstimateLegend(pairMain, pairGhost)} error={pairError} chip />}
        </div>
      )}
      <div className="f3w-body ws-host">
        <div className="f3w-view" ref={viewRef} hidden={life.phase === 'failed'} data-f3w-viewport>
          <div className="f3w-labels" ref={labelsRef} aria-hidden="true" />
        </div>
        {loaded && <SceneBinder loaded={loaded} />}
        {menu && (
          <fieldset id={menuId} ref={menuRef} className="f3w-menu" onKeyDown={closeMenuOnEscape} data-f3w-layers>
            <legend className="sr-only">{T.layersLegend}</legend>
            {layers.length ? (
              layers.map((l) => (
                <label key={l.id} className="f3w-layer">
                  <input type="checkbox" checked={l.on} onChange={(e) => setLayer(l.id, e.currentTarget.checked)} data-f3w-layer={l.id} />
                  <span>{l.label}</span>
                </label>
              ))
            ) : (
              <p className="hint">{T.layersEmpty}</p>
            )}
          </fieldset>
        )}
        {ready && (
          <div className="f3w-notes" role="status" aria-live="polite">
            {notes.map((n) => (
              <p key={n.text} className="f3w-note" title={n.title}>
                <Icon name={n.icon} size={14} />
                <span>{n.text}</span>
                <span className="sr-only">: {n.title}</span>
              </p>
            ))}
          </div>
        )}
        {(life.phase === 'waiting' || life.phase === 'loading') && <WidgetState kind="waiting" overlay title={T.loadingTitle} hint={T.loadingHint} action={null} />}
        {life.phase === 'failed' && (
          <div className="f3w-missing" data-f3w-missing>
            <WidgetState kind="error" title={T.missingTitle} hint={life.message} action={null} />
          </div>
        )}
      </div>
    </div>
  );
}

function Field3dSettings({ config: raw, setConfig }: WidgetSettingsProps<Field3dWidgetConfig>) {
  const c = field3dWidgetConfig(raw);
  const T = FIELD3D_WIDGET_TEXT;
  return (
    <div className="form-grid">
      <Row label={T.viewLabel} hint={viewPreset(c.view).title}>
        <select
          className="select"
          aria-label={T.viewLabel}
          value={c.view}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (isViewKind(v)) setConfig({ view: v });
          }}
        >
          {VIEW_PRESETS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Robot">
        <span className="hint">{T.robotHint}</span>
      </Row>
      <Row label="Competition">
        <span className="hint">{T.r704}</span>
      </Row>
    </div>
  );
}

export const field3dWidget: WidgetDefinition<Field3dWidgetConfig> = {
  type: 'field3d',
  name: FIELD3D_WIDGET_TEXT.name,
  category: 'Field & Vision',
  description: FIELD3D_WIDGET_TEXT.description,
  icon: 'box',
  defaultSize: { w: 6, h: 5 },
  minSize: { w: 5, h: 4 },
  bodyPadding: 0,
  defaultConfig: () => ({ ...FIELD3D_WIDGET_DEFAULTS }),
  component: Field3dWidget,
  settings: Field3dSettings,
};

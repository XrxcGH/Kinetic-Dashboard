// The 3D Field page's Camera view panel (ROBOT3D-SPEC §2 "Camera view"): what a camera point of
// interest on the robot would see on the 3D field from the robot's pose, and, with "Overlay on the camera feed", the
// same view over the robot camera's live feed, with the field's AprilTags and elements outlined on top.
//
// - The view is a scene of its own (`Field3dView.tsx` Field3dScene on its own renderer, made the first time the panel is
//   on screen, like a 3D Field card: `widgets/special/Field3dWidget.tsx` Field3dWidgetLifecycle), with only the Field
//   layer shown (the field, its tags and elements, and the official field when it is on): no robot, ghosts, routes, or
//   labels, which the real camera would not see. Its camera is `field/3d/virtualCamera.ts`, written in every frame
//   from the Camera check's camera at the robot's pose (`cameraCheck.ts` cameraAtPose, with the camera where the robot
//   has it now: `components.ts` cameraPoiNow), so the view, the outlines, and the Camera check's predicted tx and ty
//   agree. The canvas is a picture: it takes no pointer, key, or focus (the page's 3D view is the one to move around).
// - The feed is the robot camera the Camera widget would show (`useRobotCameras`, `cameraCandidates` with the camera
//   point's name, and the robot's address or the USB forward: `robotHttpUrl`); a picker shows when the robot has more
//   than one camera and none is named like the point. The model's opacity is a slider. The outlines are drawn in the
//   same frame as the view, in the camera's pixels, so they follow the robot exactly.
// - States are icon plus words: no camera point, no robot pose (the view is from the field center), and why there is
//   no feed (a replay, competition mode, not connected, no camera, or no answer); a feed whose size does not match the
//   point's resolution says so, because the outlines then cannot line up.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PerspectiveCamera } from 'three';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import { parseRobot3d, type Poi } from '../../../shared/robot3d';
import { Icon } from '../../components/icons';
import { StreamImage } from '../../components/StreamImage';
import { cameraAtPose, cameraPois, fieldCheckTags, layoutCheckTags, mergeCheckTags, type CheckPose, type CheckTag } from '../../field/3d/cameraCheck';
import { cameraPoiNow } from '../../field/3d/components';
import { fieldColors } from '../../field/3d/fieldMesh';
import { fieldScene3d, type Tag3d } from '../../field/3d/fieldModel';
import type { LayerId } from '../../field/3d/layers';
import { usePoiStore } from '../../field/3d/poiStore';
import { createFieldRenderer } from '../../field/3d/renderer';
import { useScene } from '../../field/3d/useScene';
import { applyVirtualCamera, fieldOutlineEdges, overlayMarks, virtualCameraMatrices, VIRTUAL_FAR_M, VIRTUAL_NEAR_M, type FieldEdge, type OverlayMarks } from '../../field/3d/virtualCamera';
import { DEFAULT_FIELD_PRESET, fieldPreset } from '../../field/presets';
import { requestFieldProject, useFieldProject, type FieldProject } from '../../field/projectInfo';
import { TEAM_TAGS_KEY, defaultTagLayoutId, readTeamTags, tagLayout, withTeamTags } from '../../field/tagLayouts';
import { useFieldAppDefaults } from '../../lib/appSettings';
import { monoFont, palette, useStyleVersion } from '../../lib/canvas';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { useActiveSeason } from '../../lib/season';
import { readJSON } from '../../lib/storage';
import { robotHttpUrl } from '../../robot/robotUrls';
import { robotRequestsBlocked, useRobot } from '../../robot/store';
import { cameraCandidates, useRobotCameras } from '../../widgets/special/robotCameras';
import { Field3dWidgetLifecycle, field3dRendererOptions, type Field3dWidgetLifecycleState } from '../../widgets/special/Field3dWidget';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import { activeComponents } from './ComponentsPanel';
import { Field3dScene, fieldChoice } from './Field3dView';
import type { Field3dPanelContext } from './panels';
import './virtualCamera.css';

// ------------------------------------------------------------------------------------------------ words

/** The panel's words (sentence case, American English; the copy lint reads them). */
export const VIRTUAL_CAMERA_TEXT = {
  intro: 'What a camera point on the robot sees from the robot’s pose, alone or over the live camera feed.',
  pick: 'Camera point',
  addCamera: 'Add a camera point',
  noCamera: 'No camera point yet. Add a Camera point under Points of interest, and set its position, direction, and field of view.',
  viewName: (name: string) => `What ${name} sees from the robot’s pose`,
  spec: (h: number, v: number, w: number, hPx: number) => `${h}° × ${v}° field of view, ${w} × ${hPx}`,
  loading: 'Starting the camera view',
  noPose: 'No robot pose yet, so the view is from the field center. Connect to the robot or play a recording.',
  overlay: 'Overlay on the camera feed',
  opacity: 'Model opacity',
  feed: 'Camera feed',
  feedReplay: 'The camera feed shows while Kinetic is connected to the robot, not during a replay.',
  feedOffline: 'Connect to the robot to show its camera feed.',
  feedBlocked: 'Competition mode is on, so Kinetic does not read the camera feed.',
  feedNone: 'The robot lists no camera. A Limelight 3A shows by itself; send any other camera’s stream with Kinetic.camera.',
  feedError: (name: string) => `${name} does not answer. Retrying every 5 seconds.`,
  feedSize: (fw: number, fh: number, w: number, h: number) =>
    `The feed is ${fw} × ${fh}, but this camera point is set to ${w} × ${h}. Set the point’s resolution to match, or the outlines will not line up.`,
  outlines: 'Outlines show where the field’s AprilTags and elements should be in the picture. A dashed tag is one the camera cannot read from here.',
} as const;

/** The audit state names, in order. */
export const VIRTUAL_CAMERA_AUDIT_STATES = ['Camera view: no camera point', 'Camera view: view', 'Camera view: no camera feed', 'Camera view: overlay'] as const;

/** The layers the camera view shows: the field only. */
const VIEW_LAYERS: Partial<Record<LayerId, boolean>> = {
  field: true,
  robot: false,
  ghosts: false,
  trails: false,
  trajectories: false,
  keepOuts: false,
  pois: false,
  measurements: false,
  labels: false,
  expansionBox: false,
};

/** The model's opacity over the feed (percent) until the user moves the slider. */
const DEFAULT_OPACITY = 50;

/** Inputs that replace the live ones in the UI audit's states (made-up values; nothing is saved). */
interface AuditInput {
  pois: Poi[];
  pose: CheckPose | null;
  overlay: boolean;
  /** A made-up picture in place of the feed, or '' for none. */
  feed: string;
}

// ------------------------------------------------------------------------------------------------ the scene

interface Loaded {
  scene: Field3dScene;
  dispose(): void;
}

/** What the frame callback reads (refreshed on every render of the panel). */
interface FrameInputs {
  poi: Poi | null;
  audit: AuditInput | null;
  fieldSizeIn: number;
  tags: readonly CheckTag[];
  edges: readonly FieldEdge[];
  overlay: boolean;
}

/** Binds a ready scene to the robot store (the page's own hook), so the view renders when a value changes. */
function SceneBinder({ scene }: { scene: Field3dScene }) {
  useScene(scene.binding, scene.invalidate);
  return null;
}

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

/** The robot's values now, for the camera on a moving mount. */
function robotValues() {
  const st = useRobot.getState();
  return { topics: st.topics, values: st.values as Record<string, unknown> };
}

/** Draws the outlines into the overlay canvas (CSS px of the frame, times the device pixel ratio). */
function drawMarks(canvas: HTMLCanvasElement, marks: OverlayMarks | null, imageW: number, imageH: number) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.max(1, Math.round(w * dpr));
  const ch = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cw, ch);
  if (!marks || !(w > 0) || !(h > 0)) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sx = w / imageW;
  const sy = h / imageH;
  const P = palette();
  g.lineJoin = 'round';
  g.lineCap = 'round';
  // a wide halo under a thin line, so the marks read on any picture (the Camera widget's rule); each group is one path,
  // so a field with thousands of edges is still four strokes a frame
  const stroke = (color: string, width: number, dash: number[], alpha: number) => {
    g.setLineDash(dash);
    g.globalAlpha = 0.7;
    g.strokeStyle = P.bg2;
    g.lineWidth = width + 2.5;
    g.stroke();
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  };
  if (marks.lines.length) {
    g.beginPath();
    for (const [x1, y1, x2, y2] of marks.lines) {
      g.moveTo(x1 * sx, y1 * sy);
      g.lineTo(x2 * sx, y2 * sy);
    }
    stroke(P.text, 1.25, [], 0.85);
  }
  for (const readable of [true, false]) {
    const group = marks.tags.filter((t) => t.readable === readable);
    if (!group.length) continue;
    g.beginPath();
    for (const t of group) {
      t.corners.forEach((c, i) => (i ? g.lineTo(c.px * sx, c.py * sy) : g.moveTo(c.px * sx, c.py * sy)));
      g.closePath();
    }
    stroke(P.accent, 2, readable ? [] : [5, 4], 1);
  }
  g.setLineDash([]);
  g.globalAlpha = 1;
  g.font = monoFont(11, 600);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 3.5;
  g.strokeStyle = P.bg2;
  g.fillStyle = P.text;
  // keep every number whole inside the picture, and drop one that would sit on top of a neighbor (the tag outline still shows)
  const placed: { x: number; y: number; hw: number }[] = [];
  for (const t of marks.tags) {
    const text = String(t.id);
    const hw = g.measureText(text).width / 2;
    const x = Math.min(Math.max(t.center.px * sx, hw + 3), w - hw - 3);
    const y = Math.min(Math.max(t.center.py * sy, 9), h - 9);
    if (placed.some((o) => Math.abs(o.y - y) < 14 && Math.abs(o.x - x) < o.hw + hw + 11)) continue;
    placed.push({ x, y, hw });
    // a small solid backing, so no outline or field edge runs through the number
    g.fillStyle = P.bg2;
    g.fillRect(x - hw - 2, y - 7, hw * 2 + 4, 14);
    g.fillStyle = P.text;
    g.strokeText(text, x, y);
    g.fillText(text, x, y);
  }
}

// ------------------------------------------------------------------------------------------------ the feed

type FeedStatus = 'connecting' | 'live' | 'error';

/** The robot camera's feed for the overlay: its URL and why there is none. */
function useFeed(on: boolean, poiName: string, picked: string | null) {
  const connected = useRobot((s) => s.status === 'connected');
  const replay = useRobot((s) => s.source === 'replay');
  const blocked = useRobot(robotRequestsBlocked);
  const cameras = useRobotCameras(on && connected && !replay && !blocked);
  const list = cameraCandidates(cameras, poiName);
  const cam = list.find((c) => c.name === picked) ?? list[0];
  const url = on && connected && !replay && !blocked && cam ? robotHttpUrl(cam.url) : '';
  const why: string | null = !on
    ? null
    : replay
      ? VIRTUAL_CAMERA_TEXT.feedReplay
      : blocked
        ? VIRTUAL_CAMERA_TEXT.feedBlocked
        : !connected
          ? VIRTUAL_CAMERA_TEXT.feedOffline
          : !cam
            ? VIRTUAL_CAMERA_TEXT.feedNone
            : null;
  return { url, why, list, name: cam?.name ?? '' };
}

// ------------------------------------------------------------------------------------------------ the panel

export default function VirtualCameraView({ ctx }: { ctx: Field3dPanelContext }) {
  const id = useId();
  const livePois = usePoiStore((s) => s.pois);
  const poiModel = usePoiStore((s) => s.modelKey);
  const [defaults] = useFieldAppDefaults();
  const project = useFieldProject((s) => s.project);
  const season = useActiveSeason();
  const styleVersion = useStyleVersion();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [overlayOn, setOverlayOn] = useState(false);
  const [opacity, setOpacity] = useState(DEFAULT_OPACITY);
  const [feedPick, setFeedPick] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditInput | null>(null);
  const [teamTick, setTeamTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const presetId = defaults.preset ?? DEFAULT_FIELD_PRESET;
  const model = useMemo(() => fieldScene3d(presetId, 'pedro'), [presetId]);
  const edges = useMemo(() => fieldOutlineEdges(model.primitives), [model]);
  const layoutId = defaultTagLayoutId(season.pack?.tagLayout, fieldPreset(presetId)?.tagLayout);
  // the Camera check's tags: the layout with the team's measured tags, then the 3D field's (read again every 2 s; the
  // same list is kept while nothing changed, so the view draws no extra frame)
  const lastTags = useRef<{ key: string; tags: CheckTag[] }>({ key: '', tags: [] });
  const tags: CheckTag[] = useMemo(() => {
    void teamTick;
    const layout = tagLayout(layoutId);
    const team = readTeamTags(readJSON<unknown>(TEAM_TAGS_KEY, null), layoutId);
    const fromLayout = layout ? layoutCheckTags(withTeamTags(layout, team), model.size) : [];
    const fromField = fieldCheckTags(model.primitives.filter((p): p is Tag3d => p.kind === 'tag'));
    const next = mergeCheckTags(fromLayout, fromField);
    const key = JSON.stringify(next);
    if (key !== lastTags.current.key) lastTags.current = { key, tags: next };
    return lastTags.current.tags;
  }, [layoutId, model, teamTick]);
  useEffect(() => {
    if (audit) return;
    const t = window.setInterval(() => setTeamTick((n) => n + 1), 2000);
    return () => window.clearInterval(t);
  }, [audit]);

  const pois = audit ? audit.pois : livePois;
  const cams = cameraPois(pois);
  const poi = cams.find((p) => p.id === pickedId) ?? cams[0] ?? null;
  const overlay = audit ? audit.overlay : overlayOn;
  const feed = useFeed(overlay && !audit, poi?.name ?? '', feedPick);
  const W = poi?.camera?.resolution[0] ?? 640;
  const H = poi?.camera?.resolution[1] ?? 480;

  const inputs = useRef<FrameInputs>({ poi, audit, fieldSizeIn: model.size, tags, edges, overlay });
  inputs.current = { poi, audit, fieldSizeIn: model.size, tags, edges, overlay };

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  const phaseRef = useRef<string>('waiting');
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const sizeRef = useRef(model.size);
  sizeRef.current = model.size;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addVirtualCameraAuditStates({
      setAudit,
      tags: () => tagsRef.current,
      fieldSizeIn: () => sizeRef.current,
      phase: () => phaseRef.current,
      scrollTo: () => rootRef.current?.scrollIntoView({ block: 'nearest' }),
    });
  }, [started]);

  return (
    <div className="vc" ref={rootRef} data-vc>
      <p className="hint">{VIRTUAL_CAMERA_TEXT.intro}</p>
      {cams.length > 1 && (
        <div className="vc-field">
          <label htmlFor={`${id}-poi`}>{VIRTUAL_CAMERA_TEXT.pick}</label>
          <select id={`${id}-poi`} className="select small" value={poi?.id ?? ''} onChange={(e) => setPickedId(e.currentTarget.value)} data-vc-poi>
            {cams.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!poi ? (
        <>
          <p className="vc-line" role="status" data-vc-reason="noCameraPoi">
            <Icon name="camera" /> <span>{VIRTUAL_CAMERA_TEXT.noCamera}</span>
          </p>
          <button
            type="button"
            className="btn small vc-add"
            disabled={!poiModel}
            onClick={() => {
              const p = usePoiStore.getState().add('camera');
              setPickedId(p.id);
            }}
            data-vc-add
          >
            <Icon name="plus" /> {VIRTUAL_CAMERA_TEXT.addCamera}
          </button>
        </>
      ) : (
        <CameraFrame
          poi={poi}
          W={W}
          H={H}
          inputs={inputs}
          presetId={presetId}
          frame={defaults.frame}
          project={project}
          styleVersion={styleVersion}
          overlay={overlay}
          opacity={opacity}
          feed={feed}
          auditFeed={audit ? audit.feed : null}
          phaseRef={phaseRef}
          onOverlay={setOverlayOn}
          onOpacity={setOpacity}
          onFeedPick={setFeedPick}
        />
      )}
    </div>
  );
}

interface FrameProps {
  poi: Poi;
  W: number;
  H: number;
  inputs: { current: FrameInputs };
  presetId: string;
  frame: string | undefined;
  project: FieldProject | null;
  styleVersion: number;
  overlay: boolean;
  opacity: number;
  feed: ReturnType<typeof useFeed>;
  /** The audit's made-up picture ('' for none), or null outside the audit. */
  auditFeed: string | null;
  phaseRef: { current: string };
  onOverlay(on: boolean): void;
  onOpacity(v: number): void;
  onFeedPick(name: string): void;
}

/** The picture (the view, the feed, and the outlines), its notes, and the overlay controls. */
function CameraFrame(p: FrameProps) {
  const id = useId();
  const viewRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [life, setLife] = useState<Field3dWidgetLifecycleState<Loaded>>({ phase: 'waiting', scene: null, message: '' });
  const [hasPose, setHasPose] = useState(true);
  const [status, setStatus] = useState<FeedStatus>('connecting');
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(p);
  latest.current = p;
  const scene = life.scene?.scene ?? null;
  p.phaseRef.current = life.phase;

  useEffect(() => {
    requestFieldProject();
  }, []);

  // the scene: made once the picture is on screen, freed on unmount
  useEffect(() => {
    const host = viewRef.current;
    const labels = labelsRef.current;
    if (!host || !labels) return;
    const lifecycle = new Field3dWidgetLifecycle<Loaded>(
      {
        watchOnScreen: (cb) => watchOnScreen(host, cb),
        watchVisible,
        start: async () => {
          const made = createFieldRenderer(field3dRendererOptions(host, fieldColors().background));
          if (!made.ok) return { ok: false, message: made.message };
          const r = made.renderer;
          const now = latest.current;
          let s: Field3dScene;
          try {
            s = new Field3dScene(r, labels, fieldChoice(now.presetId, now.frame), now.project, VIEW_LAYERS, {
              onCamera: () => {},
              onStatus: () => {},
              onRobot: () => {},
              onLayers: () => {},
            });
          } catch (err) {
            r.dispose();
            throw err;
          }
          // a picture, not a control: the page's 3D view is the one to move around
          const canvas = r.canvas;
          canvas.removeAttribute('role');
          canvas.removeAttribute('aria-roledescription');
          canvas.removeAttribute('aria-label');
          canvas.setAttribute('aria-hidden', 'true');
          canvas.setAttribute('tabindex', '-1');
          canvas.classList.add('vc-canvas');
          const cam = new PerspectiveCamera(42, 4 / 3, VIRTUAL_NEAR_M, VIRTUAL_FAR_M);
          r.setCamera(cam);
          let posed = true;
          // after the scene's own frame callback (it reads the store first), so this frame's pose is used
          const offFrame = r.onFrame(() => {
            const inp = latest.current.inputs.current;
            const S = inp.fieldSizeIn;
            const poi = inp.audit ? inp.poi : cameraPoiNow(inp.poi, activeComponents(), robotValues());
            const main = inp.audit ? (inp.audit.pose ? { pose: { x: inp.audit.pose.x, y: inp.audit.pose.y, heading: inp.audit.pose.headingRad }, frame: inp.audit.pose.frame } : null) : s.binding.mainPose();
            const pose: CheckPose = main ? { x: main.pose.x, y: main.pose.y, headingRad: main.pose.heading, frame: main.frame } : { x: S / 2, y: S / 2, headingRad: 0, frame: 'pedro' };
            if (posed !== !!main) {
              posed = !!main;
              setHasPose(posed);
            }
            const model = poi ? cameraAtPose(poi, pose, S) : null;
            if (model) applyVirtualCamera(cam, virtualCameraMatrices(model, S));
            const marks = marksRef.current;
            if (marks) drawMarks(marks, model && inp.overlay ? overlayMarks(model, inp.tags, inp.edges) : null, model?.intrinsics.widthPx ?? 1, model?.intrinsics.heightPx ?? 1);
          });
          return {
            ok: true,
            scene: {
              scene: s,
              dispose: () => {
                offFrame();
                s.dispose();
              },
            },
          };
        },
      },
      setLife,
    );
    lifecycle.begin();
    return () => lifecycle.dispose();
  }, []);

  useEffect(() => scene?.setField(fieldChoice(p.presetId, p.frame)), [scene, p.presetId, p.frame]);
  useEffect(() => scene?.setProject(p.project), [scene, p.project]);
  const styleSeen = useRef(p.styleVersion);
  useEffect(() => {
    if (styleSeen.current === p.styleVersion) return;
    styleSeen.current = p.styleVersion;
    scene?.recolor();
  }, [scene, p.styleVersion]);
  // a new point, overlay, or tag list: one more frame (the store and the POI edits ask for theirs)
  const inp = p.inputs.current;
  useEffect(() => {
    scene?.invalidate();
  }, [scene, inp.poi, inp.audit, inp.overlay, inp.tags, inp.edges, inp.fieldSizeIn]);

  // the feed: the decoded size is polled (an MJPEG picture fires no reliable load event); retried every 5 s while broken
  const src = p.auditFeed !== null ? p.auditFeed : p.feed.url ? `${p.feed.url}${p.feed.url.includes('?') ? '&' : '?'}k=${nonce}` : '';
  useEffect(() => {
    setStatus('connecting');
    setNatural(null);
  }, [src]);
  useEffect(() => {
    if (!src) return;
    const t = window.setInterval(() => {
      const img = imgRef.current;
      if (img && img.naturalWidth > 0) {
        setStatus((s) => (s === 'error' ? s : 'live'));
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        setNatural((n) => (n && n.w === w && n.h === h ? n : { w, h }));
      }
    }, 500);
    return () => window.clearInterval(t);
  }, [src]);
  useEffect(() => {
    if (status !== 'error' || p.auditFeed !== null) return;
    const t = window.setTimeout(() => setNonce((n) => n + 1), 5000);
    return () => window.clearTimeout(t);
  }, [status, p.auditFeed]);

  const cam = p.poi.camera;
  const notes: { icon: 'info' | 'alert'; text: string; key: string }[] = [];
  if (life.phase === 'ready' && !hasPose) notes.push({ icon: 'info', text: VIRTUAL_CAMERA_TEXT.noPose, key: 'noPose' });
  if (p.overlay) {
    if (p.auditFeed === '' || (p.auditFeed === null && p.feed.why)) notes.push({ icon: 'info', text: p.auditFeed === '' ? VIRTUAL_CAMERA_TEXT.feedOffline : (p.feed.why as string), key: 'feed' });
    else if (status === 'error') notes.push({ icon: 'alert', text: VIRTUAL_CAMERA_TEXT.feedError(p.feed.name || 'The camera'), key: 'feedError' });
    else if (natural && Math.abs(natural.w / natural.h - p.W / p.H) > 0.01 * (p.W / p.H))
      notes.push({ icon: 'alert', text: VIRTUAL_CAMERA_TEXT.feedSize(natural.w, natural.h, p.W, p.H), key: 'feedSize' });
  }
  const feedShown = p.overlay && !!src && status !== 'error';
  const modelOpacity = feedShown ? p.opacity / 100 : 1;

  return (
    <>
      <div className="vc-frame" style={{ aspectRatio: `${p.W} / ${p.H}` }} data-vc-frame={life.phase}
        data-vc-overlay={p.overlay ? 'on' : 'off'}
      >
        {p.overlay && src && (
          <StreamImage
            ref={imgRef}
            className="vc-feed"
            src={src}
            alt=""
            hidden={status === 'error'}
            onError={() => setStatus('error')}
            data-vc-feed
          />
        )}
        <div
          className="vc-view"
          ref={viewRef}
          style={{ opacity: modelOpacity }}
          hidden={life.phase === 'failed'}
          role="img"
          aria-label={VIRTUAL_CAMERA_TEXT.viewName(p.poi.name)}
          data-vc-view
        >
          <div className="vc-labels" ref={labelsRef} aria-hidden="true" />
        </div>
        <canvas className="vc-marks" ref={marksRef} aria-hidden="true" hidden={!p.overlay} />
        {(life.phase === 'waiting' || life.phase === 'loading') && (
          <p className="vc-state">
            <Icon name="video" /> <span>{VIRTUAL_CAMERA_TEXT.loading}</span>
          </p>
        )}
        {life.phase === 'failed' && (
          <p className="vc-state" role="status">
            <Icon name="alert" /> <span>{life.message}</span>
          </p>
        )}
      </div>
      {cam && <p className="vc-spec">{VIRTUAL_CAMERA_TEXT.spec(cam.hfovDeg, cam.vfovDeg, cam.resolution[0], cam.resolution[1])}</p>}
      <div className="vc-notes" role="status" aria-live="polite">
        {notes.map((n) => (
          <p key={n.key} className="vc-line" data-vc-note={n.key}>
            <Icon name={n.icon} /> <span>{n.text}</span>
          </p>
        ))}
      </div>
      <label className="checkbox vc-overlay">
        <input type="checkbox" checked={p.overlay} onChange={(e) => p.onOverlay(e.currentTarget.checked)} data-vc-overlay-switch />
        <span>{VIRTUAL_CAMERA_TEXT.overlay}</span>
      </label>
      {p.overlay && (
        <div className="vc-controls">
          {p.auditFeed === null && p.feed.list.length > 1 && (
            <div className="vc-field">
              <label htmlFor={`${id}-feed`}>{VIRTUAL_CAMERA_TEXT.feed}</label>
              <select id={`${id}-feed`} className="select small" value={p.feed.name} onChange={(e) => p.onFeedPick(e.currentTarget.value)} data-vc-feed-pick>
                {p.feed.list.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="vc-field">
            <label htmlFor={`${id}-opacity`}>{VIRTUAL_CAMERA_TEXT.opacity}</label>
            <div className="vc-range-row">
              <input
                id={`${id}-opacity`}
                type="range"
                className="vc-range"
                min={0}
                max={100}
                step={5}
                value={p.opacity}
                disabled={!feedShown}
                aria-valuetext={`${p.opacity}%`}
                onChange={(e) => p.onOpacity(Number(e.currentTarget.value))}
                data-vc-opacity
              />
              <output htmlFor={`${id}-opacity`} className="vc-range-value">
                {p.opacity}%
              </output>
            </div>
          </div>
          <p className="hint vc-wrap">{VIRTUAL_CAMERA_TEXT.outlines}</p>
        </div>
      )}
      {scene && <SceneBinder scene={scene} />}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ UI audit states

interface VirtualCameraAuditHooks {
  setAudit(input: AuditInput | null): void;
  tags(): readonly CheckTag[];
  fieldSizeIn(): number;
  /** The view's lifecycle phase ('waiting', 'loading', 'ready', 'failed', 'disposed'). */
  phase(): string;
  scrollTo(): void;
}

/** The demo robot's camera point (its robot3d.json, the one source the simulator's camera matches). */
function auditCamera(): Poi[] {
  const cam = parseRobot3d(demoSidecar).value?.pois.find((q) => q.type === 'camera');
  return cam ? [cam] : [];
}

/** A pose 48 in in front of the nearest tag to the field center, facing it, so the view has tags in it. */
function auditPose(h: VirtualCameraAuditHooks): CheckPose {
  const S = h.fieldSizeIn();
  const t = [...h.tags()].sort((a, b) => Math.hypot(a.center[0] - S / 2, a.center[1] - S / 2) - Math.hypot(b.center[0] - S / 2, b.center[1] - S / 2))[0];
  if (!t) return { x: S / 2, y: S / 2, headingRad: 0, frame: 'pedro' };
  const n = Math.hypot(t.normal[0], t.normal[1]) || 1;
  const nx = t.normal[0] / n, ny = t.normal[1] / n;
  return { x: t.center[0] + nx * 48, y: t.center[1] + ny * 48, headingRad: Math.atan2(-ny, -nx), frame: 'pedro' };
}

/** A plain made-up picture the size of the camera's image, in place of a live feed. */
function auditPicture(pois: readonly Poi[]): string {
  const res = pois[0]?.camera?.resolution ?? [640, 480];
  const c = document.createElement('canvas');
  c.width = res[0];
  c.height = res[1];
  const g = c.getContext('2d');
  if (!g) return '';
  const P = palette();
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, P.panel2);
  grad.addColorStop(1, P.bg2);
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

/** Registers the Camera view states (a no-op outside the audit), after the view's and the other panels'. Returns the unregister. */
function addVirtualCameraAuditStates(h: VirtualCameraAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (input: AuditInput) => {
    // a confirmation an earlier state left open is cancelled first
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click();
    }
    await frames();
    h.setAudit(input);
    await frames();
    h.scrollTo();
    // the view starts once it is on screen: wait for it (or its failure) before the capture
    for (let i = 0; i < 80 && input.pois.length && (h.phase() === 'waiting' || h.phase() === 'loading'); i++) await new Promise((r) => setTimeout(r, 50));
    await frames();
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: VIRTUAL_CAMERA_AUDIT_STATES[0], enter: () => prepare({ pois: [], pose: null, overlay: false, feed: '' }) },
    { name: VIRTUAL_CAMERA_AUDIT_STATES[1], enter: () => prepare({ pois: auditCamera(), pose: auditPose(h), overlay: false, feed: '' }) },
    { name: VIRTUAL_CAMERA_AUDIT_STATES[2], enter: () => prepare({ pois: auditCamera(), pose: auditPose(h), overlay: true, feed: '' }) },
    {
      name: VIRTUAL_CAMERA_AUDIT_STATES[3],
      enter: () => {
        const pois = auditCamera();
        return prepare({ pois, pose: auditPose(h), overlay: true, feed: auditPicture(pois) });
      },
    },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s21-camera-view', states);
  });
  return () => {
    gone = true;
    off?.();
    h.setAudit(null);
  };
}

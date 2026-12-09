// Camera widget: an MJPEG stream in an <img> from one of the robot's cameras (the robot library lists them in hello and
// /api/info; "Automatic" shows a team camera first and the Limelight after it), a port on the robot address, or any
// URL.  Reconnects by itself, draws a crosshair and an optional tx/ty target marker (by default the shown camera's own
// vision topics, found by role: visionTopics.ts), the camera's tag outlines, color-blob boxes, and an optional region of
// interest (components/cameraOverlay.tsx, VISION-TOOLS-SPEC §4.3), and saves PNG snapshots with the overlays shown.  Its
// waiting, offline, "no camera", and error screens are the shared WidgetState.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { HTTP_ENDPOINTS, type CameraInfo, type HelloMsg } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useOpenSettings, useThrottledRobot } from '../../dashboard/widgetEnv';
import { robotHttpUrl, robotNowMs, robotRequestsBlocked, robotUrl, routeRobotUrl, useRobot } from '../../robot/store';
import { isRobotUrl } from '../../robot/competitionStatus';
import { notify } from '../../components/toast';
import { fileStamp } from '../../lib/files';
import { NumberInput, Row, Seg, TopicInput } from '../../components/pickers';
import { useElementSize } from '../../lib/canvas';
import { num } from '../../lib/num';
import { Icon } from '../../components/panelKit';
import { CARD_HELP } from '../../dashboard/slotHelp';
import { WidgetState, measureEm } from '../basic/common';
import { camerasChanged, parseCameraList } from '../../pages/vision/streamStats';
import { cameraTargetTopics, isLimelightName, targetGroup, targetOnCamera, type TargetTopics } from './visionTopics';
import { intrinsicsFromFov, txTyToPixel, type CameraPose } from '../../field/cameraModel';
import {
  autoOverlaySource,
  boxTopics,
  buildOverlay,
  CameraOverlayMarks,
  detTopics,
  drawOverlayOnCanvas,
  freshnessTopics,
  markerReadout,
  overlayFreshness,
  overlayPalette,
  overlaySources,
  overlaySummary,
  readBoxes,
  readDetections,
  resolveTagLayoutId,
  tagLayoutChoices,
  tagSizeIn,
  type RoiPct,
} from '../../components/cameraOverlay';
import '../../components/panelKit.css';
import './camera.css';

// Not lib/num clamp: when the box is too small for the label (hi < lo), this keeps it at `lo` (the top or left edge),
// where clamp would answer `hi`.
const clampNum = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** The overlay's store read when there is nothing to read, and its change test (item by item). */
const NO_DATA: unknown[] = [];
const sameItems = (a: readonly unknown[], b: readonly unknown[]) => a === b || (a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

export type CameraSource = 'robot' | 'direct' | 'custom';

export interface CameraConfig {
  source: CameraSource;
  /** robot: the name of the robot camera to show; '' = automatic (a team camera first, then the Limelight). */
  camera: string;
  /** custom: absolute URL.  direct: port on the robot (default 5800). */
  url: string;
  directPort: number;
  crosshair: boolean;
  showTarget: boolean;
  /** The marker's topics.  The built-in Limelight/ names mean automatic: the shown camera's topics with the roles. */
  txTopic: string;
  tyTopic: string;
  validTopic: string;
  /** Camera field of view (deg), to place the tx/ty marker and project the tag outlines.  Limelight 3A: 54.5 x 42. */
  hfov: number;
  vfov: number;
  // Overlays (VISION-TOOLS-SPEC §4.3).  Optional with defaults, so layouts saved before them load unchanged.
  /** Tag outlines and ids from "<name>/det/*" (default on). */
  showTags?: boolean;
  /** Color-blob boxes from "<name>/box/*" (default on). */
  showBoxes?: boolean;
  /** The region of interest rectangle (default off). */
  showRoi?: boolean;
  /** The region of interest in percent of the camera image: left, top, width, and height. */
  roi?: RoiPct;
  /** The vision name whose det/ and box/ arrays are drawn; '' = automatic (the shown camera's own). */
  overlaySource?: string;
  /** The tag layout id the outline sizes come from (field/tagLayouts.ts); '' = the current season field's layout. */
  tagLayout?: string;
}

const DEFAULT_ROI: RoiPct = { x: 25, y: 25, w: 50, h: 50 };

export const CAMERA_DEFAULTS: CameraConfig = {
  source: 'robot',
  camera: '',
  url: '',
  directPort: 5800,
  crosshair: true,
  showTarget: true,
  txTopic: 'Limelight/tx',
  tyTopic: 'Limelight/ty',
  validTopic: 'Limelight/valid',
  hfov: 54.5,
  vfov: 42,
  // Overlays default on for every stream, VisionPortal ones included.  The V1 stream spike (7c S3, held) may find that
  // a VisionPortal processor already draws its annotations into the streamed bitmap; then tags and boxes should default
  // off for VisionPortal streams (the robot would say so in the camera's hello entry) so they are not drawn twice.
  showTags: true,
  showBoxes: true,
  showRoi: false,
  roi: DEFAULT_ROI,
  overlaySource: '',
  tagLayout: '',
};

/** Whether a robot camera is the Limelight (the library names it "Limelight"). */
export function isLimelightCamera(name: string | undefined): boolean {
  return isLimelightName(name);
}

const BUILT_IN_TARGET: TargetTopics = { tx: CAMERA_DEFAULTS.txTopic, ty: CAMERA_DEFAULTS.tyTopic, valid: CAMERA_DEFAULTS.validTopic };

/**
 * The robot sends no camera (DEFAULT-TABS-SPEC §5): not an error, so the calm 'empty' state, in the help dialog's words
 * (dashboard/slotHelp.ts CARD_HELP.camera), plus the custom URL the settings offer.
 */
const NO_CAMERA_HINT = `${CARD_HELP.camera.hint} ${CARD_HELP.camera.note ?? ''} Or show a custom URL from the camera settings.`.replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------------------------------------------ robot cameras

// The hello message lists the cameras once, at connect.  The library can add one later (the Limelight appears when
// the hardware map with a Limelight 3A is attached, at OpMode INIT), so while a robot camera view is on screen the
// list is read again from /api/info: right away, after OpMode changes, and every 15 s, or every 2 s while a view that
// shows the live counters (the Vision page's Cameras card) is on screen and the window is not hidden.  Each answer keeps
// every camera's stream caps and live counters (streamStats.parseCameraList), so a camera listed without counters loses
// its older ones.  One poller serves every view.
type CameraList = { hello: HelloMsg; list: CameraInfo[] };
let fetchedCameras: CameraList | null = null;
const cameraListeners = new Set<() => void>();
let pollUsers = 0;
let liveUsers = 0;
let pollTimer: number | undefined;
let pollUnsub: (() => void) | undefined;
let pollInflight = false;
/** The camera list's refresh period, and the live counters' (milliseconds). */
const LIST_MS = 15_000;
const LIVE_MS = 2000;

async function refreshCameras() {
  const st = useRobot.getState();
  const hello = st.hello;
  if (pollInflight || !hello || st.status !== 'connected' || st.source !== 'live' || robotRequestsBlocked(st)) return;
  pollInflight = true;
  try {
    const r = await fetch(robotHttpUrl(HTTP_ENDPOINTS.info), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!r.ok) return;
    const j = (await r.json()) as { cameras?: unknown };
    if (!Array.isArray(j?.cameras) || useRobot.getState().hello !== hello) return;
    const list = parseCameraList(j.cameras);
    if (fetchedCameras?.hello !== hello || camerasChanged(fetchedCameras.list, list)) {
      fetchedCameras = { hello, list };
      cameraListeners.forEach((l) => l());
    }
  } catch {
    /* an older robot library or a slow network: keep the hello list */
  } finally {
    pollInflight = false;
  }
}

/** Sets the next read: every LIVE_MS while a live view is on screen and the window shows, otherwise every LIST_MS. */
function schedulePoll() {
  window.clearTimeout(pollTimer);
  pollTimer = undefined;
  if (pollUsers === 0) return;
  const ms = liveUsers > 0 && document.visibilityState !== 'hidden' ? LIVE_MS : LIST_MS;
  pollTimer = window.setTimeout(() => void refreshCameras().finally(schedulePoll), ms);
}

function startCameraPoll(live: boolean): () => void {
  const first = pollUsers++ === 0;
  const firstLive = live && liveUsers++ === 0;
  if (first) {
    pollUnsub = useRobot.subscribe((s, p) => {
      if (s.hello !== p.hello || s.opModeState?.state !== p.opModeState?.state) window.setTimeout(() => void refreshCameras(), 1500);
    });
  }
  if (first || firstLive) void refreshCameras();
  schedulePoll();
  return () => {
    if (live) liveUsers--;
    if (--pollUsers === 0) {
      pollUnsub?.();
      pollUnsub = undefined;
    }
    schedulePoll();
  };
}

function subscribeCameras(l: () => void) {
  cameraListeners.add(l);
  return () => {
    cameraListeners.delete(l);
  };
}

/**
 * The robot's cameras (empty while not connected), with their stream caps and live counters when the robot reports
 * them.  `watch` keeps the list fresh while the caller is on screen; `live` reads it every 2 s for the live counters.
 */
export function useRobotCameras(watch = true, live = false): CameraInfo[] {
  const hello = useRobot((s) => s.hello);
  const fetched = useSyncExternalStore(subscribeCameras, () => fetchedCameras);
  useEffect(() => (watch ? startCameraPoll(live) : undefined), [watch, live]);
  if (!hello) return EMPTY;
  if (fetched && fetched.hello === hello) return fetched.list;
  return hello.cameras ?? EMPTY;
}
const EMPTY: CameraInfo[] = [];

/**
 * The robot cameras to try, in order: the one named `preferred` alone when the robot has it, otherwise every camera
 * with the team's own cameras before the Limelight (the library registers the Limelight by itself).
 */
export function cameraCandidates(list: CameraInfo[], preferred: string | undefined): CameraInfo[] {
  const want = preferred?.trim().toLowerCase();
  const named = want ? list.find((c) => c.name.toLowerCase() === want) : undefined;
  if (named) return [named];
  return [...list.filter((c) => !isLimelightCamera(c.name)), ...list.filter((c) => isLimelightCamera(c.name))];
}

// ------------------------------------------------------------------------------------------------ view

type Status = 'connecting' | 'live' | 'error';

export function CameraView({
  config: raw,
  compact,
  flush,
  onSettings,
}: {
  config: CameraConfig;
  compact?: boolean;
  /** Edge to edge inside a widget card (the card rounds the corners). */
  flush?: boolean;
  /** Opens the camera settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
}) {
  const config = { ...CAMERA_DEFAULTS, ...raw };
  const fromRobot = config.source === 'robot';
  const host = useRobot((s) => s.host);
  // Over USB the robot's ports are reached through adb forwards on 127.0.0.1 (robot/link.ts): every URL goes through them.
  const link = useRobot((s) => s.link);
  const connected = useRobot((s) => s.status === 'connected');
  const replay = useRobot((s) => s.source === 'replay');
  // Competition mode: no stream from the robot (robot cameras, its port 5800, or a custom URL on the robot's address).
  const blocked = useRobot(robotRequestsBlocked);
  const cameras = useRobotCameras(fromRobot && connected && !replay);
  const candidates = fromRobot ? cameraCandidates(cameras, config.camera) : [];
  const candKey = candidates.map((c) => `${c.name}|${c.url}`).join('\n');
  const [attempt, setAttempt] = useState(0);
  const cam = fromRobot ? candidates[Math.min(attempt, Math.max(0, candidates.length - 1))] : undefined;
  const url =
    config.source === 'custom'
      ? routeRobotUrl(config.url.trim(), { host, link })
      : config.source === 'direct'
        ? robotUrl(config.directPort || 5800, '/', 'http', { host, link })
        : cam
          ? robotHttpUrl(cam.url)
          : '';
  const camName = config.source === 'custom' ? 'The camera' : config.source === 'direct' ? `Port ${config.directPort || 5800}` : cam?.name ?? 'The camera';
  // The marker's topics: the shown robot camera's own (by role) while they are the built-in names.
  const topics = useRobot((s) => s.topics);
  const shownCamera = fromRobot ? cam?.name : undefined;
  const target = useMemo(
    () => cameraTargetTopics(topics, shownCamera, { tx: config.txTopic, ty: config.tyTopic, valid: config.validTopic }, BUILT_IN_TARGET),
    [topics, shownCamera, config.txTopic, config.tyTopic, config.validTopic],
  );

  const cardSettings = useOpenSettings();
  const openSettings = onSettings ?? cardSettings;
  const [nonce, setNonce] = useState(0);
  const [status, setStatus] = useState<Status>('connecting');
  const [cors, setCors] = useState(fromRobot);
  const imgRef = useRef<HTMLImageElement>(null);
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [natural, setNatural] = useState({ w: 640, h: 480 });

  // A new camera list starts again with the first camera.
  useEffect(() => setAttempt(0), [candKey]);

  useEffect(() => {
    setStatus('connecting');
    setCors(fromRobot);
  }, [url, nonce, fromRobot]);

  // MJPEG <img> fires no reliable load event: poll the decoded size.
  useEffect(() => {
    const id = window.setInterval(() => {
      const img = imgRef.current;
      if (img && img.naturalWidth > 0) {
        setStatus((s) => (s === 'error' ? s : 'live'));
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        setNatural((n) => (n.w === w && n.h === h ? n : { w, h }));
      }
    }, 500);
    return () => clearInterval(id);
  }, []);

  // Retry every 5 s while broken, from the first camera again.
  useEffect(() => {
    if (status !== 'error') return;
    const id = window.setTimeout(() => {
      setAttempt(0);
      setNonce((n) => n + 1);
    }, 5000);
    return () => clearTimeout(id);
  }, [status]);

  // Try again as soon as the robot connects (the stream comes from the robot unless a custom URL is set).
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current && config.source !== 'custom') setNonce((n) => n + 1);
    wasConnected.current = connected;
  }, [connected, config.source]);

  const reconnect = () => {
    setAttempt(0);
    setNonce((n) => n + 1);
  };

  const blockedHere = blocked && (config.source !== 'custom' || isRobotUrl(url, host));
  const waitingRobot = (config.source !== 'custom' && (!connected || replay)) || blockedHere;
  const noCamera = fromRobot && connected && !replay && candidates.length === 0;
  const src = url && !waitingRobot && !noCamera ? `${url}${url.includes('?') ? '&' : '?'}k=${nonce}` : '';

  function snapshot() {
    const img = imgRef.current;
    if (!img || !img.naturalWidth) {
      notify('No camera picture to save yet.', 'warn');
      return;
    }
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(img, 0, 0);
      // The overlays that are shown, drawn at the picture's own size (the same shapes as on screen).
      if (boxRef.current) {
        const { shapes, marker } = overlayFor(c.width, c.height, robotNowMs());
        drawOverlayOnCanvas(ctx, shapes, overlayPalette(boxRef.current), marker ? snapshotMarker(marker, c.width, c.height) : null);
      }
      c.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `camera_${fileStamp()}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        notify('Snapshot saved to your Downloads folder.', 'ok');
      }, 'image/png');
    } catch {
      notify('The camera server does not allow snapshots (no CORS header). Use a robot camera instead of a custom URL.', 'err');
    }
  }

  // The whole picture is always shown (contain, letterboxed on the well color), never cropped.  The frame is the
  // displayed image rectangle, placed in percent of the well so it stays right at any UI scale; the image and the
  // overlay both live in it, so the crosshair and the target marker line up with the picture exactly.
  const scale = Math.min(box.width / natural.w, box.height / natural.h) || 0;
  const dw = natural.w * scale;
  const dh = natural.h * scale;
  const frameStyle: CSSProperties | undefined =
    box.width > 0 && box.height > 0 && dw > 0 && dh > 0
      ? {
          left: `${((box.width - dw) / 2 / box.width) * 100}%`,
          top: `${((box.height - dh) / 2 / box.height) * 100}%`,
          width: `${(dw / box.width) * 100}%`,
          height: `${(dh / box.height) * 100}%`,
        }
      : undefined;
  const readNatural = (img: HTMLImageElement) => {
    if (img.naturalWidth > 0) setNatural((n) => (n.w === img.naturalWidth && n.h === img.naturalHeight ? n : { w: img.naturalWidth, h: img.naturalHeight }));
  };

  const dense = !!compact || box.height < 170 || box.width < 230;
  const live = status === 'live' && !!src;
  // A camera's tx/ty (Limelight/tx: the Limelight's) belong to its own picture: on another robot camera the marker
  // would point at nothing.
  const targetOn =
    config.showTarget &&
    !!target.tx &&
    (config.source !== 'robot' || targetOnCamera(topics, target.tx, cam?.name, cameras.map((c) => c.name)));

  // Overlays (components/cameraOverlay.tsx): the camera's det/ and box/ arrays, its image size, and the topics of the
  // stale rule, read at the widget's update period; the shapes are rebuilt on every render for the picture's size.
  const sources = useMemo(() => overlaySources(Object.keys(topics)), [topics]);
  const pickedSource = (config.overlaySource ?? '').trim();
  const overlaySource = useMemo(
    () =>
      pickedSource ||
      autoOverlaySource(
        sources,
        shownCamera,
        cameras.map((c) => c.name),
        target.tx ? targetGroup(topics, target.tx) : undefined,
      ),
    [pickedSource, sources, shownCamera, cameras, target.tx, topics],
  );
  const fresh = overlaySource ? freshnessTopics(topics, overlaySource) : null;
  const ovTopics = useMemo(() => {
    // the marker's topics too, with or without an overlay source: the ROI label and tag ids keep clear of its readout
    const markerTopics = [target.tx, target.ty, target.valid].filter(Boolean);
    if (!overlaySource || !fresh) return markerTopics.length ? { list: markerTopics, valid: '', captureAge: '' } : null;
    const list = [...detTopics(overlaySource), ...boxTopics(overlaySource), `${overlaySource}/imageW`, `${overlaySource}/imageH`, fresh.valid, fresh.captureAge, ...markerTopics];
    return { list, ...fresh };
    // keyed on the names only, so the list keeps its identity while the robot announces unrelated topics
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlaySource, fresh?.valid, fresh?.captureAge, target.tx, target.ty, target.valid]);
  // The read starts with the topic list itself, so a read made for another source (the throttled hook keeps its last
  // read until the store changes) is never taken for this one's values.
  const ovData = useThrottledRobot(
    (s) => (ovTopics ? [ovTopics.list, ...ovTopics.list.map((t) => s.values[t]), ...ovTopics.list.map((t) => s.valueTs[t])] : NO_DATA),
    sameItems,
  );
  const overlayFor = (drawW: number, drawH: number, now: number) => {
    const vals: Record<string, unknown> = {};
    const ts: Record<string, number | undefined> = {};
    const list = ovTopics && ovData[0] === ovTopics.list ? ovTopics.list : [];
    list.forEach((t, i) => {
      vals[t] = ovData[1 + i];
      ts[t] = num(ovData[1 + list.length + i]);
    });
    const src = overlaySource;
    // det/x and box/cx change with every measurement (det/id may not), so their arrival says the arrays are current.
    const freshness =
      src && ovTopics?.valid ? overlayFreshness(vals[ovTopics.valid], vals[ovTopics.captureAge], [ts[ovTopics.captureAge], ts[`${src}/det/x`], ts[`${src}/box/cx`]], now) : { show: false };
    const layoutId = resolveTagLayoutId(config.tagLayout);
    const mtx = num(vals[target.tx]);
    const mty = num(vals[target.ty]);
    const marker = targetOn && mtx != null && mty != null && vals[target.valid] !== false ? { txDeg: mtx, tyDeg: mty } : null;
    const shapes = buildOverlay({
      drawW,
      drawH,
      imageW: src ? num(vals[`${src}/imageW`]) : undefined,
      imageH: src ? num(vals[`${src}/imageH`]) : undefined,
      streamW: natural.w,
      streamH: natural.h,
      hfovDeg: config.hfov,
      vfovDeg: config.vfov,
      toggles: { crosshair: config.crosshair, tags: config.showTags !== false, boxes: config.showBoxes !== false, roi: !!config.showRoi },
      detections: src ? readDetections(vals, src) : [],
      boxes: src ? readBoxes(vals, src) : [],
      fresh: freshness.show,
      tagSize: (id) => tagSizeIn(layoutId, id),
      roi: config.roi ?? DEFAULT_ROI,
      marker,
      charW: measureEm('0', 'mono', 600) * 12,
    });
    return { shapes, freshness, marker };
  };
  const view = overlayFor(dw, dh, robotNowMs());
  const wantDetections = config.showTags !== false || config.showBoxes !== false;
  const staleOld = wantDetections && view.freshness.reason === 'old';
  const summary = overlaySummary(view.shapes);
  // The stale rule needs the clock to move while no new data arrives.
  const [, setTick] = useState(0);
  const watchAge = status === 'live' && !!overlaySource && wantDetections;
  useEffect(() => {
    if (!watchAge) return;
    const id = window.setInterval(() => setTick((n) => (n + 1) % 1_000_000), 250);
    return () => window.clearInterval(id);
  }, [watchAge]);
  /**
   * The tx/ty marker for the snapshot, where the on-screen TargetMarker puts it (the `linear` mapping), from the same read
   * of tx/ty as the overlay's shapes, so the ROI label and tag ids keep clear of it there too.
   */
  const snapshotMarker = (m: { txDeg: number; tyDeg: number }, w: number, h: number) =>
    markerReadout(m.txDeg, m.tyDeg, config.hfov, config.vfov, w, h, measureEm('0', 'mono', 600) * 12);

  const errorHint =
    config.source === 'custom'
      ? `Nothing answers at ${url || 'the URL in the settings'}. Retrying every 5 seconds.`
      : config.source === 'direct'
        ? `Nothing answers on port ${config.directPort || 5800} of the robot. Retrying every 5 seconds.`
        : isLimelightCamera(cam?.name)
          ? `${camName} does not answer. Check its USB 3 cable and power. Retrying every 5 seconds.`
          : `${camName} does not answer. Is it plugged in and powered? Retrying every 5 seconds.`;

  let state: ReactNode = null;
  if (replay && config.source !== 'custom')
    state = <WidgetState kind="empty" overlay icon="camera" title="No camera in a replay" hint="Recordings keep the robot's values, not its video." />;
  else if (waitingRobot)
    state = (
      <WidgetState
        kind="offline"
        overlay
        hint={blockedHere ? 'Competition mode is on, so Kinetic does not connect to the robot.' : 'The picture shows here once the app connects to the robot.'}
      />
    );
  else if (noCamera)
    state = (
      <WidgetState
        kind="empty"
        overlay
        icon="camera"
        title={CARD_HELP.camera.notFound}
        hint={NO_CAMERA_HINT}
        action={openSettings ? { label: 'Camera settings', onClick: openSettings, icon: 'gear' } : null}
      />
    );
  else if (!src && config.source === 'custom')
    state = (
      <WidgetState
        kind="unbound"
        overlay
        icon="camera"
        title="Choose a stream URL"
        hint="Enter an MJPEG or image address in the camera settings."
        action={openSettings ? { label: 'Camera settings', onClick: openSettings, icon: 'gear' } : null}
      />
    );
  else if (status === 'error')
    state = <WidgetState kind="error" overlay icon="camera" title="Camera not available" hint={errorHint} action={{ label: 'Reconnect', onClick: reconnect, icon: 'refresh' }} />;
  else if (status === 'connecting') state = <WidgetState kind="waiting" overlay icon="camera" title={`Connecting to ${camName}`} hint="The picture shows as soon as the stream answers." />;

  return (
    <div ref={boxRef} className={`sp-camera ws-host ${flush ? 'flush' : ''}`} role="group" aria-label={cam ? `Camera stream: ${cam.name}` : 'Camera stream'}>
      <div className="sp-cam-frame" style={frameStyle}>
        {src && (
          <img
            key={`${src}-${cors ? 'c' : 'n'}`}
            ref={imgRef}
            src={src}
            alt={cam ? `Live picture from ${cam.name}` : 'Live camera'}
            crossOrigin={cors ? 'anonymous' : undefined}
            onLoad={(e) => {
              readNatural(e.currentTarget);
              setStatus('live');
            }}
            onError={() => {
              if (cors) setCors(false);
              else if (fromRobot && attempt + 1 < candidates.length) setAttempt((a) => a + 1);
              else setStatus('error');
            }}
            style={{ visibility: live ? 'visible' : 'hidden' }}
          />
        )}
        {live && dw > 0 && dh > 0 && (
          <svg className="sp-cam-overlay" viewBox={`0 0 ${dw} ${dh}`} aria-hidden>
            <CameraOverlayMarks shapes={view.shapes} />
            {/* the overlay's own read of tx/ty, so the ROI label and tag ids keep clear of the readout drawn here */}
            {view.marker && <TargetMarker config={config} tx={view.marker.txDeg} ty={view.marker.tyDeg} ox={0} oy={0} dw={dw} dh={dh} />}
          </svg>
        )}
      </div>
      {!live && state}
      {/* Live: a small dot (the camera's name is its tooltip and is read out); the states above say everything else. */}
      <span className="sp-sr-only" aria-live="polite">
        {live ? `${camName} is live` : status === 'error' && !waitingRobot && !noCamera ? 'Camera not available' : ''}
      </span>
      {live && (summary || staleOld) && (
        <span className="sp-sr-only">{staleOld ? 'No new detections for over a second, so the tag outlines and boxes are hidden.' : `Overlay: ${summary}.`}</span>
      )}
      {live && staleOld && (
        <div className={`sp-cam-chip sp-cam-stale ${dense ? 'icon-only' : ''}`} title="No new detections for over a second: tag outlines and boxes are hidden" aria-hidden>
          <Icon name="history" size={14} />
          {!dense && <span>No new detections</span>}
        </div>
      )}
      {live && (
        <>
          <div className="sp-cam-chip sp-cam-status icon-only" title={`${cam?.name ?? 'Camera'}: live`} aria-hidden>
            <span className="dot ok" />
          </div>
          <div className="sp-cam-bar">
            <button type="button" className="sp-cam-chip icon-only" onClick={reconnect} aria-label="Reconnect the stream" title="Reconnect">
              <Icon name="rotate" size={14} />
            </button>
            <button type="button" className={`sp-cam-chip ${dense ? 'icon-only' : ''}`} onClick={snapshot} aria-label="Save a snapshot as PNG" title="Snapshot (PNG)">
              <Icon name="camera" size={14} />
              {!dense && <span>Snapshot</span>}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TargetMarker({ config, tx, ty, ox, oy, dw, dh }: { config: CameraConfig; tx: number; ty: number; ox: number; oy: number; dw: number; dh: number }) {
  // The shared camera model (field/cameraModel.ts) places the marker: a camera with the widget's field of view and the
  // drawn picture's size. The mapping stays `linear` (tx as a fraction of the half FOV) until VISION V2(g)'s bench part
  // (7c S2) settles whether a real Limelight is pinhole or linear and the ty sign; its desk part confirmed degrees only.
  // Only the intrinsics matter to txTyToPixel, so the pose is the origin.
  const deg = Math.PI / 180;
  const pose: CameraPose = { x: 0, y: 0, z: 0, yawRad: 0, pitchRad: 0, rollRad: 0 };
  const camera = { pose, intrinsics: intrinsicsFromFov(config.hfov * deg, config.vfov * deg, dw, dh) };
  const p = txTyToPixel(camera, tx, ty, 'linear');
  if (!p) return null;
  const cx = ox + camera.intrinsics.cx;
  const cy = oy + camera.intrinsics.cy;
  const x = ox + p.px;
  const y = oy + p.py;
  // The readout always stays inside the picture: beside the marker (right, else left) when it fits there, otherwise
  // above or below it, on one line or, in a narrow picture, two (tx over ty).  12 px mono semibold (camera.css).
  const parts = [`tx ${tx.toFixed(1)}°`, `ty ${ty.toFixed(1)}°`];
  // A monospaced face: one advance times the length (live values would otherwise fill the shared measure cache).
  const textW = (s: string) => measureEm('0', 'mono', 600) * 12 * [...s].length + 4; // + the 3.5 px halo stroke
  const pad = 4;
  const lineH = 14;
  const oneW = textW(parts.join(' '));
  const lines = oneW <= dw - 2 * pad ? [parts.join(' ')] : parts;
  const w = Math.max(...lines.map(textW));
  const blockH = lines.length * lineH;
  const left = ox + pad;
  const right = ox + dw - pad;
  const top = oy + pad;
  const bottom = oy + dh - pad;
  let lx: number; // left edge of the text block
  let by: number; // baseline of its first line
  if (x + 15 + w <= right || x - 15 - w >= left) {
    lx = x + 15 + w <= right ? x + 15 : x - 15 - w;
    by = clampNum(y - 12, top + 11, bottom - blockH + 11);
  } else {
    lx = clampNum(x - w / 2, left, Math.max(left, right - w));
    // Above the marker's ring when there is room, else under it.
    by = y - 14 - blockH >= top ? y - 14 - blockH + 11 : y + 14 + 11;
  }
  // A target past the edge of the camera's view puts the marker outside the picture: the readout still stays in it.
  lx = clampNum(lx, left, right - w);
  by = clampNum(by, top + 11, bottom - blockH + 11);
  return (
    <g>
      <line className="halo" x1={cx} y1={cy} x2={x} y2={y} strokeWidth={4} />
      <circle className="halo" cx={x} cy={y} r={10} strokeWidth={5.5} />
      <line className="target" x1={cx} y1={cy} x2={x} y2={y} strokeWidth={1.75} strokeDasharray="4 4" />
      <circle className="target" cx={x} cy={y} r={10} strokeWidth={2.75} />
      <text x={lx + 2} y={by}>
        {lines.map((s, i) => (
          <tspan key={i} x={lx + 2} dy={i ? lineH : 0}>
            {s}
          </tspan>
        ))}
      </text>
    </g>
  );
}

function CameraWidget({ config }: WidgetProps<CameraConfig>) {
  return <CameraView config={config} flush />;
}

const ROI_LABELS = { x: 'Region left (%)', y: 'Region top (%)', w: 'Region width (%)', h: 'Region height (%)' } as const;

export function CameraSettings({ config: raw, setConfig }: WidgetSettingsProps<CameraConfig>) {
  const config = { ...CAMERA_DEFAULTS, ...raw };
  const cameras = useRobotCameras(config.source === 'robot');
  const auto = cameraCandidates(cameras, '')[0];
  const chosen = cameraCandidates(cameras, config.camera)[0];
  const known = !config.camera || cameras.some((c) => c.name.toLowerCase() === config.camera.trim().toLowerCase());
  const topics = useRobot((s) => s.topics);
  const sources = useMemo(() => overlaySources(Object.keys(topics)), [topics]);
  const source = (config.overlaySource ?? '').trim();
  const layouts = tagLayoutChoices();
  const autoId = resolveTagLayoutId('');
  const autoLayout = layouts.find((l) => l.id === autoId)?.name;
  const roi = config.roi ?? DEFAULT_ROI;
  return (
    <div className="form-grid">
      <Row
        label="Source"
        hint={
          config.source === 'robot'
            ? `A camera the robot code registers, through the robot app${chosen ? ` (${chosen.url})` : ''}. Works on the robot Wi-Fi.`
            : config.source === 'direct'
              ? 'A port on the robot address, such as 5800 for the Limelight stream.'
              : 'Any MJPEG or image URL.'
        }
      >
        <Seg
          ariaLabel="Camera source"
          value={config.source}
          onChange={(v) => setConfig({ source: v })}
          options={[
            { value: 'robot', label: 'Robot camera' },
            { value: 'direct', label: 'Robot port' },
            { value: 'custom', label: 'Custom URL' },
          ]}
        />
      </Row>
      {config.source === 'robot' && (
        <Row
          label="Camera"
          hint={
            cameras.length
              ? 'Automatic shows your own camera first and the Limelight after it.'
              : 'No camera list yet: connect to the robot. A Limelight 3A appears by itself; other cameras need Kinetic.camera(...) in the robot code.'
          }
        >
          <select className="select" value={config.camera} onChange={(e) => setConfig({ camera: e.target.value })} aria-label="Robot camera">
            <option value="">{auto ? `Automatic (${auto.name})` : 'Automatic'}</option>
            {cameras.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
            {!known && <option value={config.camera}>{`${config.camera} (not on this robot now)`}</option>}
          </select>
        </Row>
      )}
      {config.source === 'custom' && (
        <Row label="URL">
          <input
            className="input mono"
            value={config.url}
            onChange={(e) => setConfig({ url: e.target.value })}
            placeholder="http://192.168.43.1:8080/stream"
            aria-label="Stream URL"
            spellCheck={false}
          />
        </Row>
      )}
      {config.source === 'direct' && (
        <Row label="Port">
          <NumberInput value={config.directPort} onChange={(v) => setConfig({ directPort: Math.round(v) })} min={1} max={65535} ariaLabel="Port" />
        </Row>
      )}
      <Row label="Overlay">
        <div className="row" style={{ gap: '6px 14px', flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.crosshair} onChange={(e) => setConfig({ crosshair: e.target.checked })} /> Crosshair
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showTarget} onChange={(e) => setConfig({ showTarget: e.target.checked })} /> Target from tx/ty
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showRoi === true} onChange={(e) => setConfig({ showRoi: e.target.checked })} /> Region of interest
          </label>
        </div>
      </Row>
      {config.showRoi === true && (
        <Row label="Region (% of the picture)" hint="Left, top, width, and height, in percent of the camera image. Drawn as a long-dashed rectangle.">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(['x', 'y', 'w', 'h'] as const).map((k) => (
              <NumberInput
                key={k}
                value={roi[k]}
                onChange={(v) => setConfig({ roi: { ...roi, [k]: Math.min(100, Math.max(0, v)) } })}
                min={0}
                max={100}
                ariaLabel={ROI_LABELS[k]}
              />
            ))}
          </div>
        </Row>
      )}
      <Row
        label="Detections"
        hint="Tag outlines with their ids and dashed color-blob boxes, from the camera's det/ and box/ values. Hidden while the camera sees no target or its data is more than a second old."
      >
        <div className="row" style={{ gap: '6px 14px', flexWrap: 'wrap' }}>
          <label className="checkbox">
            <input type="checkbox" checked={config.showTags !== false} onChange={(e) => setConfig({ showTags: e.target.checked })} /> Tag outlines
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={config.showBoxes !== false} onChange={(e) => setConfig({ showBoxes: e.target.checked })} /> Color boxes
          </label>
        </div>
      </Row>
      <Row label="Detections from" hint="Automatic draws the shown camera's own detections, or those of vision code with no camera of its own.">
        <select className="select" value={source} onChange={(e) => setConfig({ overlaySource: e.target.value })} aria-label="Detections from">
          <option value="">Automatic</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          {source && !sources.includes(source) && <option value={source}>{`${source} (not sent now)`}</option>}
        </select>
      </Row>
      <Row label="Tag layout" hint="Tag sizes for the outlines. A tag that is not in the layout shows a center mark and its id.">
        <select className="select" value={config.tagLayout ?? ''} onChange={(e) => setConfig({ tagLayout: e.target.value })} aria-label="Tag layout">
          <option value="">{autoLayout ? `Automatic (${autoLayout})` : 'Automatic'}</option>
          {layouts.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="tx / ty / valid topics"
        hint="Angles in degrees from any vision code. Left at the Limelight/ names, the marker reads the shown camera's own vision topics (found by role). A camera's topics are drawn only on its own picture."
      >
        <div className="col">
          <TopicInput value={config.txTopic} onChange={(v) => setConfig({ txTopic: v })} placeholder="tx topic" />
          <TopicInput value={config.tyTopic} onChange={(v) => setConfig({ tyTopic: v })} placeholder="ty topic" />
          <TopicInput value={config.validTopic} onChange={(v) => setConfig({ validTopic: v })} placeholder="valid topic" />
        </div>
      </Row>
      <Row label="Field of view (deg)" hint="Horizontal and vertical, from your camera's specs. Limelight 3A: 54.5 and 42.">
        <div className="row">
          <NumberInput value={config.hfov} onChange={(v) => setConfig({ hfov: v })} min={10} max={180} ariaLabel="Horizontal field of view" /> ×
          <NumberInput value={config.vfov} onChange={(v) => setConfig({ vfov: v })} min={10} max={180} ariaLabel="Vertical field of view" />
        </div>
      </Row>
    </div>
  );
}

export const cameraWidget: WidgetDefinition<CameraConfig> = {
  type: 'camera',
  name: 'Camera',
  category: 'Field & Vision',
  description: 'Live picture from a robot camera, a robot port, or any URL, with a crosshair, the tx/ty target, tag and color-blob overlays, reconnect, and snapshots.',
  defaultSize: { w: 5, h: 4 },
  minSize: { w: 2, h: 2 },
  bodyPadding: 0,
  icon: '📷',
  defaultConfig: () => ({ ...CAMERA_DEFAULTS }),
  component: CameraWidget,
  settings: CameraSettings,
};

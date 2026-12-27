// The camera picture: an MJPEG stream in an <img> (or, in a replay, the recording's camera video) with its overlays,
// reconnect, and PNG snapshots with the overlays shown.  Its waiting, offline, "no camera", and error screens are the
// shared WidgetState.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useOpenSettings } from '../../dashboard/widgetEnv';
import { robotHttpUrl, robotUrl, routeRobotUrl } from '../../robot/robotUrls';
import { robotNowMs, robotRequestsBlocked, useRobot } from '../../robot/store';
import { isRobotUrl } from '../../robot/competitionStatus';
import { notify } from '../../components/toast';
import { fileStamp, saveBinaryFile } from '../../lib/files';
import { ipcErrorText } from '../../lib/ipc';
import { frameLibrary, pickSidecarCamera, snapshotTelemetry } from '../../pages/vision/frameLibraryModel';
import { useElementSize } from '../../lib/canvas';
import { Icon } from '../../components/panelKit';
import { StreamImage } from '../../components/StreamImage';
import { CARD_HELP } from '../../dashboard/slotHelp';
import { WidgetState } from '../basic/common';
import { BANDWIDTH_WARN_KBPS, bandwidthWarning, kbpsText, totalKbps } from '../../pages/vision/streamStats';
import { CameraOverlayMarks, drawOverlayOnCanvas, overlayPalette, overlaySummary } from '../../components/cameraOverlay';
import { BUILT_IN_TARGET, CAMERA_DEFAULTS, type CameraConfig } from './cameraConfig';
import { NO_SIDECARS, useReplayVideo, useSidecarFrame } from './recordedVideo';
import { cameraCandidates, cameraHintOf, isLimelightCamera, useRobotCameras } from './robotCameras';
import { TargetMarker, targetReadout } from './TargetMarker';
import { useCameraOverlay } from './useCameraOverlay';
import { cameraTargetTopics, targetOnCamera } from './visionTopics';
import '../../components/panelKit.css';
import './camera.css';

/**
 * The robot sends no camera: not an error, so the calm 'empty' state, in the help dialog's words
 * (dashboard/slotHelp.ts CARD_HELP.camera), plus the custom URL the settings offer.
 */
const NO_CAMERA_HINT = `${CARD_HELP.camera.hint} ${CARD_HELP.camera.note ?? ''} Or show a custom URL from the camera settings.`.replace(/\s+/g, ' ').trim();

type Status = 'connecting' | 'live' | 'error';

/** The frame rate a small view (a dashboard card) asks a robot camera for; the Vision page keeps the full rate. */
export const SMALL_VIEW_FPS = 10;

function subscribeVisibility(l: () => void) {
  document.addEventListener('visibilitychange', l);
  return () => document.removeEventListener('visibilitychange', l);
}
/** document.hidden as React state: a stream stops while the window is hidden or minimized. */
function useDocumentHidden(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.hidden);
}

export function CameraView({
  config: raw,
  compact,
  flush,
  onSettings,
  maxFps,
  warnBandwidth,
  cameraHint,
}: {
  config: CameraConfig;
  compact?: boolean;
  /** Edge to edge inside a widget card (the card rounds the corners). */
  flush?: boolean;
  /** Opens the camera settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
  /**
   * The highest frame rate to ask a robot camera for (?fps=N; a robot library without it ignores the parameter).
   * Absent: the full rate.  Only robot cameras get it; a direct port or a custom URL is not the robot's proxy.
   */
  maxFps?: number;
  /** Read the robot's live stream counters and mark the status chip when the streams pass BANDWIDTH_WARN_KBPS. */
  warnBandwidth?: boolean;
  /**
   * With no camera chosen, the camera group to show first (cameraCandidates' hint), such as a page's readout source.
   * Absent: the group of the marker's tx topic, when it is not the built-in name.
   */
  cameraHint?: string;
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
  const hidden = useDocumentHidden();
  const cameras = useRobotCameras(fromRobot && connected && !replay, !!warnBandwidth && !blocked && !hidden);
  const totalRate = warnBandwidth && !blocked ? totalKbps(cameras) : null;
  const overRate = bandwidthWarning(totalRate);
  // The marker's topics: the shown robot camera's own (by role) while they are the built-in names.
  const topics = useRobot((s) => s.topics);
  const hint = cameraHint ?? cameraHintOf(topics, config.txTopic);
  const candidates = fromRobot ? cameraCandidates(cameras, config.camera, hint) : [];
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
  // Replay: the recording's camera video plays instead of the stream, for a robot camera or a robot port.
  const replayVideoOn = replay && config.source !== 'custom';
  const replayName = useRobot((s) => (replayVideoOn ? (s.replay?.name ?? null) : null));
  const replayPos = useRobot((s) => (replayVideoOn && s.replay ? s.replay.positionMs : 0));
  const rv = useReplayVideo(replayVideoOn, replayName);
  const rvCameras = rv.video.state === 'ready' ? rv.video.cameras : NO_SIDECARS;
  const rvCamera = replayVideoOn
    ? pickSidecarCamera(
        rvCameras.map((c) => c.camera),
        fromRobot ? config.camera || undefined : undefined,
        candidates.map((c) => c.name),
        config.source === 'direct',
      )
    : null;
  const rvFrame = useSidecarFrame(
    rv.video.state === 'ready' ? rv.video.file : null,
    rvCamera,
    rvCameras.find((c) => c.camera === rvCamera)?.frames ?? 0,
    rv.startLt != null ? rv.startLt + replayPos : null,
  );
  const playing = replayVideoOn && !!rvFrame.url;
  const rvState: 'loading' | 'none' | 'error' | 'ready' | null = !replayVideoOn
    ? null
    : rv.video.state === 'loading'
      ? 'loading'
      : rv.video.state === 'none' || rvFrame.state === 'empty' || (rv.startKnown && rv.startLt == null)
        ? 'none'
        : rvFrame.state === 'error'
          ? 'error'
          : playing
            ? 'ready'
            : 'loading';
  const camName = playing && rvCamera
    ? rvCamera
    : config.source === 'custom'
      ? 'The camera'
      : config.source === 'direct'
        ? `Port ${config.directPort || 5800}`
        : (cam?.name ?? 'The camera');
  // While recorded video plays, the overlays and the marker follow the recorded camera and the recording's camera list.
  const shownCamera = playing ? (rvCamera ?? undefined) : fromRobot ? cam?.name : undefined;
  const viewCameras = useMemo(() => (playing ? rvCameras.map((c) => c.camera) : cameras.map((c) => c.name)), [playing, rvCameras, cameras]);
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

  // The window shows again: a fresh stream (status back to connecting) rather than the stopped one.
  const wasHidden = useRef(hidden);
  useEffect(() => {
    if (wasHidden.current && !hidden) setNonce((n) => n + 1);
    wasHidden.current = hidden;
  }, [hidden]);

  const reconnect = () => {
    setAttempt(0);
    setNonce((n) => n + 1);
  };

  const blockedHere = blocked && (config.source !== 'custom' || isRobotUrl(url, host));
  const waitingRobot = (config.source !== 'custom' && (!connected || replay)) || blockedHere;
  const noCamera = fromRobot && connected && !replay && candidates.length === 0;
  // A robot camera in a small view asks for fewer frames; a hidden window stops the stream (no src) until it shows again.
  const fps = fromRobot && maxFps ? `fps=${maxFps}&` : '';
  const src = url && !waitingRobot && !noCamera && !hidden ? `${url}${url.includes('?') ? '&' : '?'}${fps}k=${nonce}` : '';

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
        drawOverlayOnCanvas(ctx, shapes, overlayPalette(boxRef.current), marker ? targetReadout(config, marker.txDeg, marker.tyDeg, c.width, c.height) : null);
      }
      c.toBlob((blob) => {
        if (!blob) return;
        // The frame library keeps the picture with the telemetry of this moment.
        const telemetry = snapshotTelemetry(useRobot.getState().values);
        const shot = { width: c.width, height: c.height };
        const camera = playing && rvCamera ? rvCamera : fromRobot ? cam?.name : camName;
        void blob.arrayBuffer().then(async (buf) => {
          void frameLibrary.add([
            {
              source: 'app',
              wallMs: Date.now(),
              camera,
              image: { bytes: new Uint8Array(buf), mime: 'image/png', ...shot },
              telemetry,
              ...(replay && replayName ? { recording: replayName, note: 'Taken during a replay.' } : {}),
            },
          ]);
          try {
            const saved = await saveBinaryFile(`camera_${fileStamp()}.png`, new Uint8Array(buf), [{ name: 'PNG image', extensions: ['png'] }], 'image/png');
            notify(saved ? 'Snapshot saved and added to the frame library.' : 'Snapshot added to the frame library.', 'ok');
          } catch (e) {
            notify(`Could not save the snapshot: ${ipcErrorText(e)} It is in the frame library.`, 'err');
          }
        });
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
  const live = playing || (status === 'live' && !!src);
  // A camera's tx/ty (Limelight/tx: the Limelight's) belong to its own picture: on another robot camera the marker
  // would point at nothing.
  const targetOn =
    config.showTarget &&
    !!target.tx &&
    (config.source !== 'robot' || targetOnCamera(topics, target.tx, shownCamera, viewCameras));
  const { overlayFor, wantDetections } = useCameraOverlay({ config, topics, target, targetOn, shownCamera, viewCameras, natural, live });
  const view = overlayFor(dw, dh, robotNowMs());
  const staleOld = wantDetections && view.freshness.reason === 'old';
  const summary = overlaySummary(view.shapes);

  const errorHint =
    config.source === 'custom'
      ? `Nothing answers at ${url || 'the URL in the settings'}. Retrying every 5 seconds.`
      : config.source === 'direct'
        ? `Nothing answers on port ${config.directPort || 5800} of the robot. Retrying every 5 seconds.`
        : isLimelightCamera(cam?.name)
          ? `${camName} does not answer. Check its USB 3 cable and power. Retrying every 5 seconds.`
          : `${camName} does not answer. Is it plugged in and powered? Retrying every 5 seconds.`;

  let state: ReactNode = null;
  if (rvState === 'loading')
    state = <WidgetState kind="waiting" overlay icon="camera" title="Loading the camera video" hint="Reading the recording's camera video from this laptop." />;
  else if (rvState === 'error')
    state = <WidgetState kind="error" overlay icon="camera" title="Camera video not available" hint={`The recording's camera video could not be read: ${rvFrame.error ?? 'unknown error'}.`} />;
  else if (rvState === 'none')
    state = (
      <WidgetState
        kind="empty"
        overlay
        icon="camera"
        title="No camera video in this recording"
        hint={
          rv.video.state === 'none' && rv.video.empty?.length
            ? 'Camera video was on, but no frame was saved. The camera server may not allow the app to read its picture.'
            : 'Turn on Record camera video in the recorder on the Logs page, and the picture plays here in a replay.'
        }
      />
    );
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
  else if (!src && config.source === 'custom' && !hidden)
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
    <div ref={boxRef} className={`sp-camera ws-host ${flush ? 'flush' : ''}`} role="group" aria-label={playing ? `Recorded camera video: ${camName}` : cam ? `Camera stream: ${cam.name}` : 'Camera stream'}>
      <div className="sp-cam-frame" style={frameStyle}>
        {playing && (
          <img ref={imgRef} src={rvFrame.url ?? undefined} alt={`Recorded picture from ${camName}`} onLoad={(e) => readNatural(e.currentTarget)} />
        )}
        {!playing && src && (
          <StreamImage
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
            {view.marker && <TargetMarker config={config} tx={view.marker.txDeg} ty={view.marker.tyDeg} dw={dw} dh={dh} />}
          </svg>
        )}
      </div>
      {!live && state}
      {/* Live: a small dot (the camera's name is its tooltip and is read out); the states above say everything else. */}
      <span className="sp-sr-only" aria-live="polite">
        {playing ? `${camName}: camera video from the recording` : live ? `${camName} is live` : status === 'error' && !waitingRobot && !noCamera ? 'Camera not available' : ''}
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
          <div
            className="sp-cam-chip sp-cam-status icon-only"
            title={
              playing
                ? `${camName}: recorded video`
                : overRate
                  ? `The streams use ${kbpsText(totalRate ?? 0)} in total, above ${kbpsText(BANDWIDTH_WARN_KBPS)}. That much video can slow the robot's Wi-Fi: close a viewer.`
                  : `${cam?.name ?? 'Camera'}: live`
            }
            aria-hidden
          >
            <span className={`dot ${overRate && !playing ? 'warn' : 'ok'}`} />
          </div>
          {overRate && !playing && (
            <span className="sp-sr-only" role="status">
              The streams use {kbpsText(totalRate ?? 0)} in total, above {kbpsText(BANDWIDTH_WARN_KBPS)}.
            </span>
          )}
          <div className="sp-cam-bar">
            {!playing && (
              <button type="button" className="sp-cam-chip icon-only" onClick={reconnect} aria-label="Reconnect the stream" title="Reconnect">
                <Icon name="rotate" size={14} />
              </button>
            )}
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

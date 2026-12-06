// The Vision page's Cameras card (VISION-TOOLS-SPEC §4.5; item 7c plan S17, correction C11): every robot camera
// (useRobotCameras) with its stream caps and its live frame rate, data rate, and viewers (CameraInfo.live, read again
// from /api/info every 2 s while the card is on screen; "Not reported" by an older robot or for a camera the robot does
// not serve itself), the streams' total with a warning above 2 Mbps, the practice-only line while an OpMode is active,
// and the one-viewer advice when the robot code also has FTC Dashboard or Panels (hello.coexist; INTEROP-SPEC T19 owns
// the docs version of that sentence).  Vision code whose webcam has no stream says "No webcam image yet": a webcam
// streams through the robot only once the camera stream bridge ships (VISION-TOOLS-SPEC §3.5, held).  Nothing is
// requested in competition mode (robotRequestsBlocked) or during a replay.
import { useEffect, useMemo, useState } from 'react';
import { HTTP_ENDPOINTS, type CameraInfo } from '@shared/protocol';
import { robotHttpUrl, robotRequestsBlocked, useRobot } from '../../robot/store';
import { activeOpModeName } from '../../robot/selectors';
import { InlineState, PanelCard, Stat } from '../../components/panelKit';
import { Callout } from '../../components/pageKit';
import { COMPETITION_SETTINGS_PLACE } from '../../components/notConnected';
import { Icon } from '../../components/icons';
import { listText } from '../../lib/text';
import { isLimelightCamera, useRobotCameras } from '../../widgets/special/CameraWidget';
import { visionSourceGroups } from '../../widgets/special/visionTopics';
import {
  BANDWIDTH_WARN_KBPS,
  bandwidthWarning,
  kbpsText,
  liveCounters,
  mergeCameraCounters,
  oneViewerLine,
  parseCameraList,
  streamCaps,
  totalKbps,
  viewerTools,
  withoutCounters,
} from './streamStats';
import './vision.css';

/** How often the card reads the live counters while it is on screen, milliseconds. */
const LIVE_MS = 2000;

/** The cameras of /api/info every LIVE_MS while `on` (one request at a time, none while the window is hidden). */
function useLiveCameras(on: boolean): CameraInfo[] | null {
  const [list, setList] = useState<CameraInfo[] | null>(null);
  useEffect(() => {
    if (!on) {
      setList(null);
      return;
    }
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      if (!alive) return;
      if (document.visibilityState !== 'hidden' && !robotRequestsBlocked()) {
        try {
          const r = await fetch(robotHttpUrl(HTTP_ENDPOINTS.info), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
          if (r.ok) {
            const j = (await r.json()) as { cameras?: unknown };
            if (alive) setList(parseCameraList(j?.cameras));
          }
        } catch {
          /* a slow network or an older robot: keep the last answer */
        }
      }
      if (alive) timer = window.setTimeout(() => void tick(), LIVE_MS);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [on]);
  return list;
}

/** "up to 10 fps, 640 px wide, JPEG quality 50", or null when the robot reports no caps. */
function capsText(cam: CameraInfo): string | null {
  const caps = streamCaps(cam);
  if (!caps) return null;
  const parts: string[] = [];
  if (caps.maxFps != null) parts.push(`up to ${Math.round(caps.maxFps)} fps`);
  if (caps.maxWidthPx != null) parts.push(`${Math.round(caps.maxWidthPx)} px wide`);
  if (caps.quality != null) parts.push(`JPEG quality ${Math.round(caps.quality)}`);
  return listText(parts);
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function CameraRow({ cam, off }: { cam: CameraInfo; off: boolean }) {
  const live = liveCounters(cam);
  const caps = capsText(cam);
  const limelight = isLimelightCamera(cam.name);
  return (
    <li className="vp-cam" data-vp-camera={cam.name}>
      <div className="vp-cam-head">
        <Icon name={limelight ? 'eye' : 'video'} size={16} />
        <span className="vp-cam-name">{cam.name}</span>
        <span className="badge">{limelight ? 'Limelight' : /^https?:/i.test(cam.url) ? 'Link' : 'Robot stream'}</span>
      </div>
      {live ? (
        <div className="sp-stats dense vp-stats" role="group" aria-label={`${cam.name}: live stream`}>
          <Stat label="Frame rate" title="The highest frame rate among this camera's viewers in the last second">
            {live.fps.toFixed(live.fps < 10 ? 1 : 0)} fps
          </Stat>
          <Stat label="Data rate" title="What the robot sent to this camera's viewers in the last second, added up">
            {kbpsText(live.kbps)}
          </Stat>
          <Stat label="Viewers" title="Open pictures of this camera, Kinetic's own included">
            {live.viewers}
          </Stat>
        </div>
      ) : off ? null : (
        <p className="hint vp-note">
          <span className="vp-chip">
            <Icon name="info" size={13} /> Not reported
          </span>{' '}
          Live frame rate, data rate, and viewers come from robots that serve the camera themselves.
        </p>
      )}
      <p className="hint vp-note">{caps ? `Stream caps: ${caps}.` : 'Stream caps: Not reported.'}</p>
    </li>
  );
}

export default function StreamCard() {
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const blocked = useRobot(robotRequestsBlocked);
  const hello = useRobot((s) => s.hello);
  const topics = useRobot((s) => s.topics);
  const opMode = useRobot((s) => activeOpModeName(s.opModeState));
  const robotCameras = useRobotCameras(connected && !blocked);
  const fresh = useLiveCameras(connected && !blocked);

  // useRobotCameras keeps the names and addresses; the caps and counters come from the hello, then from each poll.  In
  // competition mode the streams stop and nothing is polled, so the hello's counters are dropped rather than shown as live.
  const cameras = useMemo(() => {
    const withHello = mergeCameraCounters(robotCameras, hello?.cameras ?? null);
    return blocked ? withoutCounters(withHello) : mergeCameraCounters(withHello, fresh);
  }, [robotCameras, hello, fresh, blocked]);
  const total = totalKbps(cameras);
  const viewers = cameras.reduce((n, c) => n + (liveCounters(c)?.viewers ?? 0), 0);
  const tools = viewerTools(hello?.coexist);
  // Vision code with no camera of its own (a webcam: no image through the robot until the stream bridge ships).
  const noImage = useMemo(
    () => visionSourceGroups(topics).filter((g) => !isLimelightCamera(g) && !robotCameras.some((c) => sameName(c.name, g))),
    [topics, robotCameras],
  );

  let body;
  if (!connected) {
    body = <InlineState kind="offline" title="Not connected" hint="Connect to the robot to see its cameras and their streams." what="its cameras" />;
  } else {
    body = (
      <div className="vp-col">
        {blocked && (
          <Callout kind="info" icon="stopSign" role="status">
            Competition mode is on, so Kinetic shows no camera stream and reads no live counters. Turn it off in {COMPETITION_SETTINGS_PLACE} to use this
            card.
          </Callout>
        )}
        {cameras.length > 0 && !blocked && (
          <div className="sp-stats dense vp-stats" role="group" aria-label="All camera streams" data-vp="stream-total">
            <Stat label="Cameras">{cameras.length}</Stat>
            <Stat label="Total data rate" title={`Kinetic warns above ${kbpsText(BANDWIDTH_WARN_KBPS)}`}>
              {total == null ? 'Not reported' : kbpsText(total)}
            </Stat>
            <Stat label="Viewers">{total == null ? 'Not reported' : viewers}</Stat>
          </div>
        )}
        {bandwidthWarning(total) && (
          <Callout kind="warn" icon="alert" role="status">
            The streams use {kbpsText(total ?? 0)} in total, above {kbpsText(BANDWIDTH_WARN_KBPS)}. That much video can slow the robot&rsquo;s Wi-Fi: close a
            viewer or lower the stream caps.
          </Callout>
        )}
        {opMode && cameras.length > 0 && !blocked && (
          <Callout kind="info" icon="stopSign" role="status">
            Practice only; streams stop in competition mode. An OpMode ({opMode}) is running while the streams are open.
          </Callout>
        )}
        {tools.length > 0 && cameras.length > 0 && (
          <Callout kind="info" icon="info">
            {oneViewerLine(tools)}
          </Callout>
        )}
        {cameras.length > 0 ? (
          <ul className="vp-cams">
            {cameras.map((c) => (
              <CameraRow key={c.name} cam={c} off={blocked} />
            ))}
          </ul>
        ) : (
          <InlineState kind="empty" title="No camera stream" hint="The robot lists no camera. A Limelight, or a camera the robot code adds, shows here." />
        )}
        {noImage.length > 0 && (
          <p className="hint vp-note" data-vp="no-webcam-image">
            <span className="vp-chip">
              <Icon name="video" size={13} /> No webcam image yet
            </span>{' '}
            {listText(noImage)} {noImage.length === 1 ? 'sends' : 'send'} vision values but no camera stream. A webcam&rsquo;s picture needs Kinetic&rsquo;s camera
            stream bridge, which is not in this version.
          </p>
        )}
      </div>
    );
  }

  return (
    <PanelCard icon="video" title="Cameras" className="vp-card">
      <div data-vp="cameras">{body}</div>
    </PanelCard>
  );
}

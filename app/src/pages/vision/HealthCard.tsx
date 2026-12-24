// The Vision page's Health card (correction C4): for each camera and each
// vision name, the capture age (role visionCaptureAge), the frame rate (role fps), dropped frames, the image size
// ("<name>/imageW" and "imageH"), and hints: USB (YUY2 above about 640 x 360 on a shared hub, MJPEG below about
// 432 x 240) for webcams, and exposure and gain.  Hints, never verdicts: Kinetic cannot see the camera's format or
// settings (the bench check of these hints is held).  No topic carries dropped frames today (KineticVision
// has no such leaf), so that reading says "Not reported".
// navigate('vision', { focus: 'health' }) (the Link and power card's "Open vision health") scrolls to this card and
// focuses it.  It reads topics only: no robot request.
import { useEffect, useMemo, useRef } from 'react';
import { findTopicByRole, type TopicInfo } from '@shared/protocol';
import { ANY_VALUES } from '../../robot/contact';
import { useOldSince } from '../../robot/selectors';
import { useRobot } from '../../robot/store';
import { useNav } from '../../lib/nav';
import { scrollBehavior } from '../../lib/a11y';
import { useThrottledRobot } from '../../dashboard/widgetEnv';
import { InlineState, PanelCard, Stat } from '../../components/panelKit';
import { Icon } from '../../components/icons';
import { isLimelightCamera, useRobotCameras } from '../../widgets/special/CameraWidget';
import { visionSourceGroups } from '../../widgets/special/visionTopics';
import { detectionSources, exposureHints, usbHints, type HealthHint } from './streamStats';
import './vision.css';

/** The element navigate('vision', { focus: 'health' }) scrolls to. */
const HEALTH_CARD_ID = 'vision-health';

/**
 * The nav params whose focus was already used.  Module-level, not a ref: leaving the Vision page unmounts the card,
 * and coming back must not jump to it again (each navigate() call makes a new params object).
 */
let consumedNav: unknown = null;

const NONE: unknown[] = [];
const sameItems = (a: readonly unknown[], b: readonly unknown[]) => a === b || (a.length === b.length && a.every((v, i) => Object.is(v, b[i])));
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface HealthTopics {
  name: string;
  limelight: boolean;
  captureAge?: string;
  fps?: string;
  imageW?: string;
  imageH?: string;
}

/** A topic by role in the group, else the default leaf when it is published. */
function leafTopic(topics: Record<string, TopicInfo>, role: 'visionCaptureAge' | 'fps', name: string, leaf: string): string | undefined {
  const byRole = findTopicByRole(topics, role, name);
  if (byRole) return byRole;
  return topics[`${name}/${leaf}`] ? `${name}/${leaf}` : undefined;
}

function HintList({ hints }: { hints: HealthHint[] }) {
  if (!hints.length) return null;
  return (
    <ul className="vp-hints">
      {hints.map((h) => (
        <li key={h.id} className="vp-hint" data-hint={h.id}>
          <Icon name="info" size={14} />
          <span>
            <span className="vp-hint-tag">Hint:</span> {h.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function HealthCard() {
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const lastValues = useOldSince([ANY_VALUES]) != null; // after the connection is lost, they stay
  const topics = useRobot((s) => s.topics);
  const cameras = useRobotCameras(false);
  const params = useNav((s) => s.params);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (params.focus !== 'health' || consumedNav === params) return;
    // Marked used when it runs, not before: a development double mount clears the first timer.
    const id = window.setTimeout(() => {
      consumedNav = params;
      const el = ref.current;
      el?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      el?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(id);
  }, [params]);

  // Every vision name and every robot camera, once each (case-insensitive), vision names first.
  const rows = useMemo<HealthTopics[]>(() => {
    const names: string[] = [];
    for (const n of [...visionSourceGroups(topics), ...detectionSources(Object.keys(topics)), ...cameras.map((c) => c.name)]) {
      if (n.trim() && !names.some((m) => sameName(m, n))) names.push(n);
    }
    return names.map((name) => ({
      name,
      limelight: isLimelightCamera(name),
      captureAge: leafTopic(topics, 'visionCaptureAge', name, 'captureAgeMs'),
      fps: leafTopic(topics, 'fps', name, 'fps'),
      imageW: topics[`${name}/imageW`] ? `${name}/imageW` : undefined,
      imageH: topics[`${name}/imageH`] ? `${name}/imageH` : undefined,
    }));
  }, [topics, cameras]);
  const list = useMemo(() => rows.flatMap((r) => [r.captureAge, r.fps, r.imageW, r.imageH].filter((t): t is string => !!t)), [rows]);
  const data = useThrottledRobot((s) => (list.length ? [list, ...list.map((t) => s.values[t])] : NONE), sameItems);
  const value = (t: string | undefined): number | undefined => {
    if (!t || data[0] !== list) return undefined;
    const i = list.indexOf(t);
    return i < 0 ? undefined : num(data[1 + i]);
  };

  let body;
  if (!connected && !lastValues) {
    body = <InlineState kind="offline" title="Not connected" hint="Connect to the robot to see its cameras' capture age, frame rate, and hints." what="its vision health" />;
  } else if (!rows.length) {
    body = <InlineState kind="empty" title="No camera" hint="The robot has no camera and sends no vision values." />;
  } else {
    body = (
      <ul className="vp-health">
        {rows.map((r) => {
          const age = value(r.captureAge);
          const fps = value(r.fps);
          const w = value(r.imageW);
          const h = value(r.imageH);
          const usb = r.limelight ? [] : usbHints(w, h);
          return (
            <li key={r.name} className="vp-health-row" data-vp-health={r.name}>
              <div className="vp-cam-head">
                <Icon name={r.limelight ? 'eye' : 'camera'} size={16} />
                <span className="vp-cam-name">{r.name}</span>
              </div>
              <div className="sp-stats dense vp-stats" role="group" aria-label={`${r.name}: health`}>
                <Stat label="Capture age" title="How old each camera frame is when the robot code sends its values (capture, processing, and waiting)">
                  {age == null ? 'Not reported' : `${Math.round(age)} ms`}
                </Stat>
                <Stat label="Camera rate" title="Frames the camera's vision code processes each second">
                  {fps == null ? 'Not reported' : `${fps.toFixed(fps < 10 ? 1 : 0)} fps`}
                </Stat>
                <Stat label="Dropped frames" title="No robot topic carries dropped frames yet">
                  Not reported
                </Stat>
                <Stat label="Image size" title="The camera image in pixels (the robot code's imageSize)">
                  {w == null || h == null ? 'Not reported' : `${Math.round(w)} × ${Math.round(h)}`}
                </Stat>
              </div>
              {r.limelight ? (
                <p className="hint vp-note">The Limelight processes its images itself, so the USB hints do not apply. Set its exposure and gain in its web pages.</p>
              ) : w == null || h == null ? (
                <p className="hint vp-note">USB hints need the image size: send it with imageSize in the robot code.</p>
              ) : usb.length === 0 ? (
                <p className="hint vp-note">No USB hint at this image size.</p>
              ) : null}
              <HintList hints={[...usb, ...exposureHints(fps)]} />
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div ref={ref} id={HEALTH_CARD_ID} className="vp-focus" tabIndex={-1} role="group" aria-label="Vision health card">
      <PanelCard icon="chart" title="Health" className="vp-card">
        <div data-vp="health">{body}</div>
      </PanelCard>
    </div>
  );
}

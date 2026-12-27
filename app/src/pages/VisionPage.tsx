// The Vision page: an optional page, listed when the robot has a camera or
// vision topics (pages/vision/visionSources.ts).  Its cards are panelKit panels in one column below 1280 px and two
// above (vision.css).  The card list is the CARDS array: each later card adds one import and one line there.  The
// Tools card lists pages/vision/tools.ts and hides while that list is empty.  It sits at the top of the page, across
// both columns, so the tools a person runs alone (Accuracy test, Color tuner) are in the first screen.
// With no card for this robot, the page shows its state panel (not connected, or no camera
// or vision) under the Tools card, since the tools work offline (visionPageLayout in pages/vision/fusionTopics.ts,
// amendment W14-b).
import { useMemo, type ComponentType } from 'react';
import { Empty, PanelCard } from '../components/panelKit';
import { Icon } from '../components/icons';
import { LastValues } from '../components/LastValues';
import { NotConnected } from '../components/notConnected';
import { ANY_VALUES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { hasDetectionTopics, useVisionSources, type VisionSources } from './vision/visionSources';
import type { RobotStore } from '../robot/storeTypes';
import { useRobot } from '../robot/store';
import type { TopicMap } from '../robot/roles';
import { hasEstimator, visionPageLayout } from './vision/fusionTopics';
import { visionSourceGroups } from '../widgets/special/visionTopics';
import { megaTagTopics } from './vision/megaTag';
import { VISION_TOOLS } from './vision/tools';
import LimelightCard from './vision/LimelightCard';
import MegaTagCard from './vision/MegaTagCard';
import StreamCard from './vision/StreamCard';
import DetectionsCard from './vision/DetectionsCard';
import HealthCard from './vision/HealthCard';
import FusionCard from './vision/FusionCard';
import '../components/panelKit.css';
import './vision/vision.css';

/** What the cards' rules read: the page's sources, and whether the robot runs a pose estimator (live only). */
type CardSources = VisionSources & { estimator: boolean };

interface VisionCardDef {
  id: string;
  /** Whether the card applies to this robot. */
  show(src: CardSources): boolean;
  Component: ComponentType;
  /** Spans both columns. */
  wide?: boolean;
  /** Shows topic values, which stay after the connection is lost: whether the lost robot sent any. */
  keeps?(topics: TopicMap): boolean;
}

const hasCameraPose = (found: ReturnType<typeof megaTagTopics>) => !!found.main || found.alts.length > 0;

// One line per card, in page order.
const CARDS: VisionCardDef[] = [
  // In competition mode the Limelight card stays, to say that its proxy is off.
  { id: 'limelight', show: (s) => s.limelight || s.blocked, Component: LimelightCard, wide: true },
  { id: 'megatag', show: (s) => s.limelight, Component: MegaTagCard, wide: true, keeps: (t) => hasCameraPose(megaTagTopics(t)) },
  // Cameras and Health share a row (both show for any camera); Detections spans the next one.
  { id: 'cameras', show: (s) => s.cameras, Component: StreamCard },
  { id: 'health', show: (s) => s.cameras, Component: HealthCard, keeps: (t) => visionSourceGroups(t).length > 0 },
  { id: 'detections', show: (s) => s.detections, Component: DetectionsCard, wide: true, keeps: hasDetectionTopics },
  { id: 'fusion', show: (s) => s.estimator, Component: FusionCard, wide: true, keeps: hasEstimator },
];

// The estimator check runs on the topic list, which changes far less often than the values: cached per topic map.
const estimatorMemo = new WeakMap<object, boolean>();
function estimatorOf(s: RobotStore): boolean {
  if (s.status !== 'connected' || s.source !== 'live' || !s.topicsListed) return false;
  let hit = estimatorMemo.get(s.topics);
  if (hit === undefined) estimatorMemo.set(s.topics, (hit = hasEstimator(s.topics)));
  return hit;
}

function ToolsCard() {
  return (
    <PanelCard icon="list" title="Tools" className="vp-card">
      <ul className="vp-tools">
        {VISION_TOOLS.map((t) => (
          <li key={t.id} className="vp-tool">
            <button type="button" className="btn" onClick={() => t.open()}>
              {t.label}
            </button>
            <span className="hint">{t.hint}</span>
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}

export default function VisionPage() {
  const src = useVisionSources(true);
  const estimator = useRobot(estimatorOf);
  const oldAt = useOldSince([ANY_VALUES]);
  // After the connection is lost: the cards of the values that stay, gray, under the panel that says so.
  const lostTopics = useRobot((s) => (oldAt != null && !src.live ? s.topics : null));
  const kept = useMemo(() => CARDS.filter((c) => lostTopics && c.keeps?.(lostTopics)), [lostTopics]);
  const now = CARDS.filter((c) => c.show({ ...src, estimator }));
  const cards = CARDS.filter((c) => now.includes(c) || kept.includes(c));
  // Live, the Cameras card's rule (s.cameras) is the page's relevance itself, so a relevant robot always has a card:
  // only a robot that is off, or one with no camera or vision at all, shows the state panel (the Tools card stays).
  const layout = visionPageLayout(src.live, now.length, VISION_TOOLS.length);

  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Vision</h1>
        {cards.length > 0 && (src.live || kept.length > 0) && <LastValues since={oldAt} />}
        <span className="page-sub">Cameras, Limelight pipelines, detections, and vision health, for robots that have them.</span>
      </div>

      {layout.tools && (
        <div className="vp-tools-top">
          <ToolsCard />
        </div>
      )}
      {layout.state && (
        <section className="panel sp-panel slide-up" aria-label="Vision">
          {layout.state === 'notConnected' ? (
            <NotConnected icon="eye" what="its cameras, Limelight, and detections" />
          ) : (
            <Empty page icon={<Icon name="eye" size={24} />} title="No camera or vision on this robot">
              This page fills in when the robot has a camera, a Limelight, or topics with vision roles (such as Limelight/tx).
            </Empty>
          )}
        </section>
      )}
      {cards.length > 0 && (
        <div className={`vp-grid ${oldAt != null ? 'is-old' : ''}`}>
          {cards.map(({ id, Component, wide }) => (
            <div key={id} className={`vp-cell ${wide || lostTopics ? 'vp-wide' : ''}`}>
              <Component />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

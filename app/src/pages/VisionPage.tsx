// The Vision page: an optional page, listed when the robot has a camera or
// vision topics (pages/vision/visionSources.ts).  Its cards are panelKit panels in one column below 1280 px and two
// above (vision.css).  The card list is the CARDS array: each later card adds one import and one line there.  The
// Tools card lists pages/vision/tools.ts and hides while that list is empty.  It sits at the top of the page, across
// both columns, so the tools a person runs alone (Accuracy test, Color tuner) are in the first screen.
// With no card for this robot, the page shows its state panel (not connected, or no camera
// or vision) under the Tools card, since the tools work offline (visionPageLayout in pages/vision/fusionTopics.ts,
// amendment W14-b).
import type { ComponentType } from 'react';
import { Empty, PanelCard } from '../components/panelKit';
import { Icon } from '../components/icons';
import { LastValues } from '../components/LastValues';
import { NotConnected } from '../components/notConnected';
import { ANY_VALUES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { useVisionSources, type VisionSources } from './vision/visionSources';
import { useRobot, type RobotStore } from '../robot/store';
import { hasEstimator, visionPageLayout } from './vision/fusionTopics';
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
}

// One line per card, in page order.
const CARDS: VisionCardDef[] = [
  // In competition mode the Limelight card stays, to say that its proxy is off.
  { id: 'limelight', show: (s) => s.limelight || s.blocked, Component: LimelightCard, wide: true },
  { id: 'megatag', show: (s) => s.limelight, Component: MegaTagCard, wide: true },
  // Cameras and Health share a row (both show for any camera); Detections spans the next one.
  { id: 'cameras', show: (s) => s.cameras, Component: StreamCard },
  { id: 'health', show: (s) => s.cameras, Component: HealthCard },
  { id: 'detections', show: (s) => s.detections, Component: DetectionsCard, wide: true },
  { id: 'fusion', show: (s) => s.estimator, Component: FusionCard, wide: true },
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
  const cards = CARDS.filter((c) => c.show({ ...src, estimator }));
  // Live, the Cameras card's rule (s.cameras) is the page's relevance itself, so a relevant robot always has a card:
  // only a robot that is off, or one with no camera or vision at all, shows the state panel (the Tools card stays).
  const layout = visionPageLayout(src.live, cards.length, VISION_TOOLS.length);
  const oldAt = useOldSince([ANY_VALUES]);

  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Vision</h1>
        {src.live && cards.length > 0 && <LastValues since={oldAt} />}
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
      {layout.grid && cards.length > 0 && (
        <div className={`vp-grid ${oldAt != null ? 'is-old' : ''}`}>
          {cards.map(({ id, Component, wide }) => (
            <div key={id} className={`vp-cell ${wide ? 'vp-wide' : ''}`}>
              <Component />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

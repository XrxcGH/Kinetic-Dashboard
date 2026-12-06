// The Vision page (VISION-TOOLS-SPEC §4.5; item 7c plan S13): an optional page, listed when the robot has a camera or
// vision topics (pages/vision/visionSources.ts).  Its cards are panelKit panels in one column below 1280 px and two
// above (vision.css).  The card list is the CARDS array: each later card adds one import and one line there.  The
// Tools card lists pages/vision/tools.ts and hides while that list is empty.
import type { ComponentType } from 'react';
import { Empty, PanelCard } from '../components/panelKit';
import { Icon } from '../components/icons';
import { NotConnected } from '../components/notConnected';
import { useVisionSources, type VisionSources } from './vision/visionSources';
import { VISION_TOOLS } from './vision/tools';
import LimelightCard from './vision/LimelightCard';
import MegaTagCard from './vision/MegaTagCard';
import StreamCard from './vision/StreamCard';
import DetectionsCard from './vision/DetectionsCard';
import HealthCard from './vision/HealthCard';
import '../components/panelKit.css';
import './vision/vision.css';

interface VisionCardDef {
  id: string;
  /** Whether the card applies to this robot. */
  show(src: VisionSources): boolean;
  Component: ComponentType;
  /** Spans both columns. */
  wide?: boolean;
}

// One line per card, in page order.
const CARDS: VisionCardDef[] = [
  // In competition mode the Limelight card stays, to say that its proxy is off.
  { id: 'limelight', show: (s) => s.limelight || s.blocked, Component: LimelightCard, wide: true },
  { id: 'megatag', show: (s) => s.limelight, Component: MegaTagCard, wide: true },
  { id: 'cameras', show: (s) => s.cameras, Component: StreamCard },
  // Cameras and Health share a row (both show for any camera); Detections spans the next one.
  { id: 'health', show: (s) => s.cameras, Component: HealthCard },
  { id: 'detections', show: (s) => s.detections, Component: DetectionsCard, wide: true },
];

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
  const cards = CARDS.filter((c) => c.show(src));
  const nothing = cards.length === 0 && VISION_TOOLS.length === 0;

  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Vision</h1>
        <span className="page-sub">Cameras, Limelight pipelines, detections, and vision health, for robots that have them.</span>
      </div>

      {nothing ? (
        <section className="panel sp-panel slide-up" aria-label="Vision">
          {!src.live ? (
            <NotConnected icon="eye" what="its cameras, Limelight, and detections" />
          ) : !src.relevant ? (
            <Empty page icon={<Icon name="eye" size={24} />} title="No camera or vision on this robot">
              This page fills in when the robot has a camera, a Limelight, or topics with vision roles (such as Limelight/tx).
            </Empty>
          ) : (
            <Empty page icon={<Icon name="eye" size={24} />} title="No vision card applies yet">
              This robot has a camera or vision topics. The Limelight card shows when the robot has a Limelight.
            </Empty>
          )}
        </section>
      ) : (
        <div className="vp-grid">
          {cards.map(({ id, Component, wide }) => (
            <div key={id} className={`vp-cell ${wide ? 'vp-wide' : ''}`}>
              <Component />
            </div>
          ))}
          {VISION_TOOLS.length > 0 && (
            <div className="vp-cell">
              <ToolsCard />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

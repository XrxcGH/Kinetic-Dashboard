// The robot pose legend of every field card (field/poseStyle.ts): words plus swatches, never color alone. The swatches
// repeat the look: solid for the actual pose, see-through and dashed for the estimate, a dashed outline for the
// measured (vision) pose. An optional error readout (estimate vs. actual) follows the entries. The 2D Field widget shows
// it under the field; the 3D Field page and the 3D Field card show it as a chip in the row above the view.
import type { PoseLegendItem } from './poseStyle';
import { POSE_LEGEND_TEXT } from './poseStyle';
import './poseLegend.css';

export default function PoseLegend({ items, error, chip }: { items: readonly PoseLegendItem[]; error?: string; chip?: boolean }) {
  return (
    <div className={chip ? 'pose-legend chip' : 'pose-legend'} role="group" aria-label={POSE_LEGEND_TEXT.name} data-pose-legend>
      {items.map((it) => (
        <span key={`${it.kind}:${it.word}`} className="pose-legend-item" title={it.topic}>
          <span className={`pose-legend-swatch ${it.kind}`} aria-hidden />
          {it.key && <span className="pose-legend-key">{it.key}</span>}
          <span className="pose-legend-word">{it.word}</span>
        </span>
      ))}
      {error && (
        <span className="pose-legend-item">
          <span className="pose-legend-key">{POSE_LEGEND_TEXT.error}</span>
          <span className="pose-legend-error">{error}</span>
        </span>
      )}
    </div>
  );
}

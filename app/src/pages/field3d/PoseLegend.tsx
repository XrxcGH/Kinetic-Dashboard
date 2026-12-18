// The Main/Ghost legend of the 3D view (G47 polish, USER DECIDED 2026-12-15; QB F12): shown only while a ghost is
// drawn, it says which robot is which in words ("Main  Truth", "Ghost  Estimate"), so the dimmed copy is never told
// apart by its look alone. The swatches repeat the look: solid for the main robot, see-through and dashed for the ghost.
// PoseSourceControl.tsx places it in the row above the view.

/** The legend's words (sentence case; the copy lint reads them). */
export const POSE_LEGEND_TEXT = {
  name: 'Robots in the view',
  main: 'Main',
  ghost: 'Ghost',
} as const;

export default function PoseLegend({ main, ghost }: { main: string; ghost: string }) {
  return (
    <div className="f3-legend" role="group" aria-label={POSE_LEGEND_TEXT.name} data-f3-pose-legend>
      <span className="f3-legend-item">
        <span className="f3-legend-swatch main" aria-hidden />
        <span className="f3-legend-key">{POSE_LEGEND_TEXT.main}</span>
        <span className="f3-legend-word">{main}</span>
      </span>
      <span className="f3-legend-item">
        <span className="f3-legend-swatch ghost" aria-hidden />
        <span className="f3-legend-key">{POSE_LEGEND_TEXT.ghost}</span>
        <span className="f3-legend-word">{ghost}</span>
      </span>
    </div>
  );
}

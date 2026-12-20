// The Groundwork mark and the "A GROUNDWORK ROBOTICS PROJECT" line (brand brief 4.6), in currentColor: the mark
// takes --text (Graphite-like on Paper, Paper-like on Ink) and the line --muted (styles in theme.css, .gw-endorse).
import { GROUNDWORK_LINE } from '@shared/names';
import { GW_PATHS, GW_STROKE, GW_VIEWBOX } from './groundworkGeometry';

/** The mark alone, decorative (the line beside it names it). */
export function GroundworkMark({ className }: { className?: string }) {
  return (
    <svg className={className ? `gw-mark ${className}` : 'gw-mark'} viewBox={GW_VIEWBOX} aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth={GW_STROKE} strokeLinecap="butt" fill="none">
        {GW_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

/** The mark and the line, side by side. */
export function GroundworkEndorsement() {
  return (
    <>
      <GroundworkMark />
      <span className="gw-endorse-line">{GROUNDWORK_LINE}</span>
    </>
  );
}

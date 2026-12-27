// The mark beside every Red and Blue choice or label: a circle for red and a square for blue, so the two alliances differ
// in shape as well as color (styles/theme/status.css .alliance-mark).  The word always stands beside it.
import { parseAlliance } from '../robot/allianceRule';

export function AllianceMark({ alliance }: { alliance: 'red' | 'blue' }) {
  return <span className={`alliance-mark ${alliance}`} aria-hidden />;
}

/** The mark beside an option of a robot chooser whose options are all Red or Blue: it chooses the alliance. */
export function OptionMark({ option, options }: { option: string; options: readonly string[] }) {
  const alliance = options.every((o) => parseAlliance(o)) ? parseAlliance(option) : null;
  return alliance && <AllianceMark alliance={alliance} />;
}

// The mark beside every Red and Blue choice or label: a circle for red and a square for blue, so the two alliances differ
// in shape as well as color (styles/theme/status.css .alliance-mark).  The word always stands beside it.
export function AllianceMark({ alliance }: { alliance: 'red' | 'blue' }) {
  return <span className={`alliance-mark ${alliance}`} aria-hidden />;
}

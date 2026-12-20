// The Groundwork Robotics mark (brand brief 4.2 and 4.3): the electrical ground symbol, a stem over three bars of
// widths 3 : 2 : 1, 18 units apart, all strokes 10 units with butt caps, on a 100 unit box.  One color, never in a
// container, at least 16 px, with at least one bar thickness (10 units) of clear space.  Kinetic shows it only with
// GROUNDWORK_LINE (shared/names.ts).  Pure data, so the app (GroundworkMark.tsx), index.html, docs/assets, the
// docs.css mask, and tests/brand/groundwork.test.mjs share one source.

export const GW_VIEWBOX = '0 0 100 100';
export const GW_STROKE = 10;
/** Stem, bar 1 (90 wide), bar 2 (60), bar 3 (30). */
export const GW_PATHS = ['M50,18 V46', 'M5,46 H95', 'M20,64 H80', 'M35,82 H65'] as const;

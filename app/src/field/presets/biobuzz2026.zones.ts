// BIOBUZZ 2026-27 field zones (PRACTICE-MATCH-SPEC §4.4; item 7b plan S2, C9, C11). Hand-written coordinates only, in
// Pedro inches (origin at the red audience corner, +x from the red wall toward blue, field 141.348 in square), taken from
// the numbers already in the generated preset `biobuzz2026.ts`. No CAD is read or shipped here.
//
// Each LOADING ZONE and GARDEN rectangle must equal a `rect` op of `BIOBUZZ_2026` (tests/practice/zones.test.mjs checks
// it, so the two cannot drift). The halves split the field at the center line (x = 70.674, the preset's dashed line);
// `perimeter` is the whole floor inside the walls. Zone names come from the manual's terms.
import type { FieldZone } from './index.ts';

/** A rect zone from a preset `rect` op's corner, width, and height (Pedro inches). */
function rectZone(id: string, name: string, alliance: FieldZone['alliance'], x: number, y: number, w: number, h: number): FieldZone {
  return { id, name, alliance, shape: { type: 'rect', cx: x + w / 2, cy: y + h / 2, w, h, rotationDeg: 0 } };
}

const S = 141.348;
const MID = S / 2;

export const BIOBUZZ_2026_ZONES: readonly FieldZone[] = Object.freeze([
  // LOADING ZONES: preset rect ops {x 0, y 94.584, w 11.573, h 22.69} (red) and {x 129.775, y 24.074} (blue).
  rectZone('loading.red', 'Red LOADING ZONE', 'red', 0, 94.584, 11.573, 22.69),
  rectZone('loading.blue', 'Blue LOADING ZONE', 'blue', 129.775, 24.074, 11.573, 22.69),
  // GARDENS: the 22.69 x 2 in tape strips, preset rect ops {x 0.574, y 0.574} (red) and {x 118.084, y 138.774} (blue).
  rectZone('garden.red', 'Red GARDEN', 'red', 0.574, 0.574, 22.69, 2),
  rectZone('garden.blue', 'Blue GARDEN', 'blue', 118.084, 138.774, 22.69, 2),
  // Alliance halves: red at low x, blue at high x, split at the center line.
  rectZone('half.red', 'Red half', 'red', 0, 0, MID, S),
  rectZone('half.blue', 'Blue half', 'blue', MID, 0, MID, S),
  rectZone('perimeter', 'Field (inside the perimeter)', null, 0, 0, S, S),
]);

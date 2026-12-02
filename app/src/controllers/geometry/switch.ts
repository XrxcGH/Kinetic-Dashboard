// Nintendo Switch Pro-style geometry (CONTROLLERS-SPEC section 3.2): Xbox-like offset sticks.  The glyphs sit at their
// physical positions, so the bottom button reads "B" although its SDK field is a (browsers map by position).  The
// Capture button has no SDK field, so it is decoration only.
import type { FamilyGeom } from './shapes.ts';
import { bumper, dpad, dpadHub, faceButtons, guide, padBody, pill, rr, stick, trigger } from './shapes.ts';

const PRINTED = { a: 'B', b: 'A', x: 'Y', y: 'X' } as const;

export const SWITCH_GEOM: FamilyGeom = {
  viewBox: [640, 440],
  body: [padBody({ a: 150, b: 490, top: 78, bot: 430, innerY: 335 }), dpadHub(238, 262), rr(268, 164, 14, 14, 3)],
  controls: [
    trigger('left_trigger', 138, 4, 64, 36),
    trigger('right_trigger', 438, 4, 64, 36),
    bumper('left_bumper', 112, 46, 126, 24, 'L'),
    bumper('right_bumper', 402, 46, 126, 24, 'R'),
    ...stick('left', 172, 168, 44, 'left'),
    ...dpad(238, 262),
    ...stick('right', 402, 262, 44, 'right'),
    ...faceButtons(468, 168, 36, 18, (id) => ({ text: PRINTED[id] })),
    pill('back', 258, 116, 24, 10, 'left'),
    pill('start', 358, 116, 24, 10, 'right'),
    guide(360, 171, 11, 'right'),
  ],
};

// Xbox-style geometry (CONTROLLERS-SPEC section 3.2): offset sticks (left stick high, right stick low), D-pad low left,
// face buttons high right.  Used by the Xbox, Xbox 360, and Xbox One / Series variants (names differ only).  An original,
// simplified silhouette: no logos and no brand colors.
import type { FamilyGeom } from './shapes.ts';
import { bumper, dpad, dpadHub, faceButtons, guide, padBody, pill, stick, trigger } from './shapes.ts';

export const XBOX_GEOM: FamilyGeom = {
  viewBox: [640, 440],
  body: [padBody({ a: 150, b: 490, top: 78, bot: 430, innerY: 335 }), dpadHub(238, 262)],
  controls: [
    trigger('left_trigger', 138, 4, 64, 36),
    trigger('right_trigger', 438, 4, 64, 36),
    bumper('left_bumper', 112, 46, 126, 24, 'LB'),
    bumper('right_bumper', 402, 46, 126, 24, 'RB'),
    ...stick('left', 172, 168, 44, 'left'),
    ...dpad(238, 262),
    ...stick('right', 402, 262, 44, 'right'),
    ...faceButtons(468, 168, 36, 18, (id) => ({ text: id.toUpperCase() })),
    pill('back', 262, 160, 24, 16, 'left'),
    pill('start', 354, 160, 24, 16, 'right'),
    guide(320, 118, 20, 'left'),
  ],
};

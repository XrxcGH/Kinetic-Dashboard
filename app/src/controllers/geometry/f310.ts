// Logitech F310-style geometry (CONTROLLERS-SPEC section 3.2): D-pad high left, face buttons high right, and both sticks
// low and centered, like a DualShock.  The Mode button has no SDK field, so it is decoration only.
import type { FamilyGeom } from './shapes.ts';
import { bumper, circle, dpad, dpadHub, faceButtons, guide, padBody, pill, stick, trigger } from './shapes.ts';

export const F310_GEOM: FamilyGeom = {
  viewBox: [640, 440],
  body: [padBody({ a: 160, b: 480, top: 80, bot: 432, innerY: 350, innerL: 205, innerR: 435 }), dpadHub(165, 170), circle(320, 222, 7)],
  controls: [
    trigger('left_trigger', 136, 4, 66, 36),
    trigger('right_trigger', 438, 4, 66, 36),
    bumper('left_bumper', 112, 46, 124, 24, 'LB'),
    bumper('right_bumper', 404, 46, 124, 24, 'RB'),
    ...dpad(165, 170),
    ...faceButtons(475, 170, 36, 17, (id) => ({ text: id.toUpperCase() })),
    pill('back', 258, 163, 28, 14, 'left'),
    pill('start', 354, 163, 28, 14, 'right'),
    guide(320, 128, 16, 'left'),
    ...stick('left', 238, 286, 40, 'left'),
    ...stick('right', 402, 286, 40, 'right'),
  ],
};

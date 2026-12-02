// Generic controller geometry (CONTROLLERS-SPEC section 3.2): a plain rounded body with the SDK's Xbox-style positions,
// for pads Kinetic cannot identify.
import type { FamilyGeom } from './shapes.ts';
import { bumper, dpad, dpadHub, faceButtons, guide, pill, rr, stick, trigger } from './shapes.ts';

export const GENERIC_GEOM: FamilyGeom = {
  viewBox: [640, 420],
  body: [rr(24, 80, 592, 326, 90), dpadHub(238, 262)],
  controls: [
    trigger('left_trigger', 138, 4, 64, 36),
    trigger('right_trigger', 438, 4, 64, 36),
    bumper('left_bumper', 112, 46, 126, 24, 'LB'),
    bumper('right_bumper', 402, 46, 126, 24, 'RB'),
    ...stick('left', 172, 172, 44, 'left'),
    ...dpad(238, 262),
    ...stick('right', 402, 262, 44, 'right'),
    ...faceButtons(468, 172, 36, 18, (id) => ({ text: id.toUpperCase() })),
    pill('back', 262, 164, 24, 16, 'left'),
    pill('start', 354, 164, 24, 16, 'right'),
    guide(320, 124, 18, 'left'),
  ],
};

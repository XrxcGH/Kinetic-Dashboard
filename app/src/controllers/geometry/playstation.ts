// PlayStation-style geometry (CONTROLLERS-SPEC section 3.2): symmetric sticks low in the middle, D-pad high left, face
// buttons high right drawn as plain shapes (cross, circle, square, triangle; no brand colors), and the touchpad.  Used by
// DualShock 4, DualSense, and PS4-compatible pads.
import type { FamilyGeom } from './shapes.ts';
import { bumper, dpad, dpadHub, faceButtons, guide, padBody, pill, rr, stick, trigger } from './shapes.ts';

const SHAPE = { a: 'cross', b: 'circle', x: 'square', y: 'triangle' } as const;

export const PLAYSTATION_GEOM: FamilyGeom = {
  viewBox: [640, 440],
  body: [padBody({ a: 150, b: 490, top: 76, bot: 430, innerY: 352, innerL: 200, innerR: 440 }), dpadHub(160, 168)],
  controls: [
    trigger('left_trigger', 130, 4, 70, 36),
    trigger('right_trigger', 440, 4, 70, 36),
    bumper('left_bumper', 110, 46, 120, 22, 'L1'),
    bumper('right_bumper', 410, 46, 120, 22, 'R1'),
    { id: 'touchpad', kind: 'touchpad', d: rr(244, 84, 152, 84, 14), box: { x: 244, y: 84, w: 152, h: 84 }, anchor: [396, 126], side: 'right' },
    pill('back', 206, 92, 16, 26, 'left'),
    pill('start', 418, 92, 16, 26, 'right'),
    ...dpad(160, 168),
    ...faceButtons(480, 168, 38, 18, (id) => ({ shape: SHAPE[id] })),
    ...stick('left', 232, 282, 42, 'left'),
    ...stick('right', 408, 282, 42, 'right'),
    guide(320, 286, 14, 'left'),
  ],
};

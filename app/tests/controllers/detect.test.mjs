// Family detection from Gamepad.id and the standard-mapping conversion (CONTROLLERS-SPEC section 5.1).
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { F310_D_MODE_WARNING, XINPUT_NOTE, detectFamily, fromGamepad, vendorProduct } from '../../src/controllers/detect.ts';
import { isPressed } from '../../src/controllers/checks.ts';

test('ids from Chromium and Firefox', () => {
  assert.deepEqual(vendorProduct('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), { vendor: '054c', product: '09cc' });
  assert.deepEqual(vendorProduct('54c-5c4-Wireless Controller'), { vendor: '054c', product: '05c4' });
  assert.deepEqual(vendorProduct('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), {});
});

test('detectFamily', () => {
  const x = detectFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'standard');
  assert.equal(x.variant, 'xbox');
  assert.equal(x.note, XINPUT_NOTE);
  assert.equal(x.raw, false);
  assert.equal(detectFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)', 'standard').variant, 'ds4');
  assert.equal(detectFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'standard').variant, 'ds4');
  assert.equal(detectFamily('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'standard').variant, 'dualsense');
  assert.equal(detectFamily('DualSense Edge (Vendor: 054c Product: 0df2)', 'standard').variant, 'dualsense');
  const f = detectFamily('Logitech Dual Action (Vendor: 046d Product: c216)', '');
  assert.equal(f.variant, 'f310');
  assert.equal(f.warning, F310_D_MODE_WARNING);
  assert.equal(f.raw, true);
  assert.equal(detectFamily('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'standard').variant, 'switchpro');
  const g = detectFamily('Some Pad (Vendor: 1234 Product: 5678)', '');
  assert.equal(g.variant, 'generic');
  assert.equal(g.raw, true);
  assert.equal(detectFamily('', 'standard').variant, 'generic');
  assert.equal(detectFamily(undefined, undefined).raw, true);
});

function fakePad(over = {}) {
  const buttons = Array.from({ length: 18 }, () => ({ pressed: false, value: 0 }));
  return { id: 'pad', index: 0, mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons, ...over };
}

test('standard mapping: axes pass through, triggers from buttons 6 and 7, threshold 0.5', () => {
  const pad = fakePad({ axes: [0.25, -0.98, 1.2, 0] });
  pad.buttons[0] = { pressed: true, value: 1 };
  pad.buttons[6] = { pressed: true, value: 0.49 };
  pad.buttons[7] = { pressed: true, value: 0.5 };
  pad.buttons[12] = { pressed: true, value: 1 };
  pad.buttons[16] = { pressed: true, value: 1 };
  const input = fromGamepad(pad, 'xbox');
  assert.deepEqual(input.axes, { lx: 0.25, ly: -0.98, rx: 1, ry: 0 });
  assert.deepEqual(input.triggers, { lt: 0.49, rt: 0.5 });
  assert.equal(input.buttons.a, true);
  assert.equal(input.buttons.dpad_up, true);
  assert.equal(input.buttons.guide, true);
  assert.equal(input.buttons.b, false);
  assert.equal(isPressed(input, 'left_trigger'), false);
  assert.equal(isPressed(input, 'right_trigger'), true);
  assert.equal(input.raw, undefined);
});

test('buttons[17] is the touchpad on PlayStation variants only', () => {
  const pad = fakePad();
  pad.buttons[17] = { pressed: true, value: 1 };
  assert.equal(fromGamepad(pad, 'ds4').buttons.touchpad, true);
  assert.equal(fromGamepad(pad, 'dualsense').buttons.touchpad, true);
  assert.equal(fromGamepad(pad, 'xbox').buttons.touchpad, undefined);
  assert.equal(fromGamepad(pad, 'switchpro').buttons.touchpad, undefined);
});

test('a non-standard pad keeps the raw arrays', () => {
  const pad = fakePad({ mapping: '', axes: [0.5, 0, 0, 0, -1] });
  pad.buttons[3] = { pressed: true, value: 1 };
  const input = fromGamepad(pad, 'generic');
  assert.equal(input.raw.mapping, '');
  assert.equal(input.raw.axes.length, 5);
  assert.equal(input.raw.buttons[3], 1);
});

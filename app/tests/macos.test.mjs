// Unit tests for shared/macos.ts: the frame each platform gets, the traffic lights' position and reserve, and the
// Command-for-Control key mapping that lets guestKeyAction (shared/titlebar.ts) serve macOS.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAC_TRAFFIC_LIGHTS_RESERVE, macKeyInput, macTitlebarReserve, trafficLightPosition, windowFrame } from '../shared/macos.ts';
import { frameMode, guestKeyAction, overlayHeightFor } from '../shared/titlebar.ts';

test('windowFrame: macOS gets Kinetic’s bar unless the setting asks for the system one', () => {
  assert.equal(windowFrame('darwin', 'custom', false), 'overlay');
  assert.equal(windowFrame('darwin', undefined, false), 'overlay');
  assert.equal(windowFrame('darwin', 'native', false), 'native');
  // "Increase contrast" on macOS does not force the system frame (no forced colors there).
  assert.equal(windowFrame('darwin', 'custom', true), 'overlay');
});

test('windowFrame: Windows and Linux follow frameMode unchanged', () => {
  for (const platform of ['win32', 'linux']) {
    for (const setting of ['custom', 'native', undefined]) {
      for (const hc of [false, true]) assert.equal(windowFrame(platform, setting, hc), frameMode(platform, setting, hc));
    }
  }
  assert.equal(windowFrame('win32', 'custom', false), 'overlay');
  assert.equal(windowFrame('linux', 'custom', false), 'native');
});

test('trafficLightPosition: 14 DIPs from the left, centered in the bar at every UI scale', () => {
  assert.deepEqual(trafficLightPosition(40), { x: 14, y: 13 });
  assert.deepEqual(trafficLightPosition(overlayHeightFor(1.5)), { x: 14, y: 23 });
  assert.deepEqual(trafficLightPosition(overlayHeightFor(0.9)), { x: 14, y: 12 });
  for (const bad of [NaN, Infinity, 0, -5, undefined, '40']) assert.deepEqual(trafficLightPosition(bad), { x: 14, y: 13 });
});

test('macTitlebarReserve: the traffic lights’ DIPs in CSS px at each UI scale', () => {
  assert.equal(MAC_TRAFFIC_LIGHTS_RESERVE, 78);
  assert.equal(macTitlebarReserve(1), 78);
  assert.equal(macTitlebarReserve(0.9), 87);
  assert.equal(macTitlebarReserve(1.25), 63);
  assert.equal(macTitlebarReserve(1.5), 52);
  for (const bad of [NaN, 0, -1, undefined]) assert.equal(macTitlebarReserve(bad), 78);
});

test('macKeyInput: Command answers to the Ctrl keys of the window key map; Control does not', () => {
  const down = (k) => ({ type: 'keyDown', key: k.key, code: k.code, control: !!k.control, meta: !!k.meta, shift: !!k.shift, alt: false, isAutoRepeat: false });
  const guest = { isGuest: true, isPackaged: true };
  // Cmd+comma and Cmd+= in a robot web page.
  assert.deepEqual(guestKeyAction(macKeyInput(down({ key: ',', code: 'Comma', meta: true })), guest), { kind: 'send', action: 'settings' });
  assert.deepEqual(guestKeyAction(macKeyInput(down({ key: '=', code: 'Equal', meta: true })), guest), { kind: 'send', action: 'zoom-in' });
  // A physical Control (read as Meta) does nothing there.
  assert.equal(guestKeyAction(macKeyInput(down({ key: ',', code: 'Comma', control: true })), guest), null);
  // Development builds: Cmd+R reloads and Cmd+Shift+I opens the developer tools.
  const dev = { isGuest: false, isPackaged: false };
  assert.deepEqual(guestKeyAction(macKeyInput(down({ key: 'r', meta: true })), dev), { kind: 'reload' });
  assert.deepEqual(guestKeyAction(macKeyInput(down({ key: 'I', shift: true, meta: true })), dev), { kind: 'devTools' });
  // Keys without a modifier are unchanged (F10 still moves to the menus from a robot web page).
  assert.deepEqual(guestKeyAction(macKeyInput(down({ key: 'F10' })), guest), { kind: 'send', action: 'menus' });
  // The input is copied, not changed.
  const src = down({ key: 'a', meta: true });
  const out = macKeyInput(src);
  assert.equal(src.meta, true);
  assert.equal(out.control, true);
  assert.equal(out.meta, false);
});

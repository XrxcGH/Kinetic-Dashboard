// The run view (app/src/tuning/RunOverlay.tsx and runOverlay.css; SOLO-TESTING-SPEC §2.8) in a real DOM (jsdom): role
// alertdialog with focus on STOP, the legend texts, one polite live region that never announces the seconds, "Show the
// graph" shrinks it to a band without stopping (the one click that does not stop), the page under a full view is inert,
// terminal states offer Close, and no hard-coded colors.  No team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './dom.mjs';
import { read } from '../fix19/bundle.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('overlay', [
    `export * from './src/tuning/RunOverlay.tsx';`,
    `export { LEGENDS, LEGENDS_NO_PAD } from './src/tuning/runModel.ts';`,
    `export { useRemote } from './src/tuning/useGamepadRemote.ts';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

/** Gamepad X stops runs (a page holds the remote, it is on, and the library has it), or not. */
const padStops = (on) => M.useRemote.setState({ holders: on ? 1 : 0, enabled: true, feature: on ? true : undefined });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const base = (p = {}) => ({ mode: 'full', state: 'running', title: 'Forward ramp', legend: 'powered', onStop() {}, onDismiss() {}, ...p });
const view = () => D.win.document.querySelector('[data-run-overlay]');

test('alertdialog, focus on STOP, the powered legend, and an inert page under the full view', async () => {
  padStops(true);
  let stops = 0;
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ elapsedS: 7, capS: 45, keyNumber: 'Pushed 41.8 in of 48', onStop: () => stops++ })));
  const v = view();
  assert.ok(v.parentElement === D.win.document.body, 'rendered through a portal');
  const dlg = v.querySelector('[role="alertdialog"][aria-modal="true"]');
  assert.ok(dlg);
  // the description is real text (the state word and the instruction), not the aria-hidden big word
  const desc = D.win.document.getElementById(dlg.getAttribute('aria-describedby'));
  assert.ok(desc && /Running/.test(desc.textContent), 'aria-describedby names the state in text');
  const stop = v.querySelector('[data-run-stop]');
  assert.equal(D.win.document.activeElement === stop, true, 'focus on STOP');
  assert.match(stop.textContent, /STOP/);
  assert.match(v.textContent, /Running/);
  assert.match(v.textContent, /Pushed 41\.8 in of 48/);
  assert.match(v.textContent, /0:07 of 0:45/);
  assert.match(v.textContent, new RegExp(M.LEGENDS.powered.replace(/\./g, '\\.')));
  assert.equal(D.win.document.getElementById('root').hasAttribute('inert'), true);
  await M.act(async () => stop.click());
  assert.equal(stops, 1);
  await ui.unmount();
  assert.equal(D.win.document.getElementById('root').hasAttribute('inert'), false, 'inert ends with the view');
});

test('the legend names gamepad X only when X really stops the run', async () => {
  padStops(false);
  const ui = await D.mount(M.createElement(M.RunOverlay, base()));
  assert.ok(view().textContent.includes(M.LEGENDS_NO_PAD.powered));
  assert.doesNotMatch(view().textContent, /gamepad/);
  await M.act(async () => padStops(true));
  assert.ok(view().textContent.includes(M.LEGENDS.powered));
  await ui.unmount();
});

test('"Show the graph" shrinks the view to a band and never stops; the page stays inert', async () => {
  let stops = 0;
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ onStop: () => stops++ })));
  const btn = view().querySelector('[data-run-nostop]');
  assert.equal(btn.textContent, 'Show the graph');
  await M.act(async () => btn.click());
  assert.equal(stops, 0);
  assert.ok(view().classList.contains('ro-band'));
  assert.equal(D.win.document.getElementById('root').hasAttribute('inert'), true);
  await ui.unmount();
});

test('the countdown is announced once ("Starting"), never each second; legends for hand, band, and OpMode runs', async () => {
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ state: 'counting', secondsLeft: 3 })));
  assert.match(view().querySelector('.ro-word').textContent, /Starting in 3/);
  const live = view().querySelectorAll('[aria-live]');
  assert.equal(live.length, 1);
  assert.equal(live[0].getAttribute('aria-live'), 'polite');
  assert.equal(live[0].textContent, 'Starting');
  await ui.render(M.createElement(M.RunOverlay, base({ state: 'counting', secondsLeft: 2 })));
  assert.equal(view().querySelector('[aria-live]').textContent, 'Starting');
  assert.equal(view().querySelector('[data-run-nostop]') === null, true, 'no graph during the countdown');
  padStops(true);
  for (const legend of ['hand', 'band', 'opmode']) {
    await ui.render(M.createElement(M.RunOverlay, base({ legend })));
    assert.ok(view().textContent.includes(M.LEGENDS[legend]), legend);
  }
  await ui.unmount();
});

test('a band-view run leaves the page usable; terminal states show the reason and Close', async () => {
  let dismissed = 0;
  const ui = await D.mount(M.createElement(M.RunOverlay, base({ mode: 'band', legend: 'band', onDismiss: () => dismissed++ })));
  assert.equal(D.win.document.getElementById('root').hasAttribute('inert'), false);
  assert.ok(view().classList.contains('ro-band'));
  await ui.render(M.createElement(M.RunOverlay, base({ mode: 'band', state: 'stopped', reason: 'Stopped with a key.', legend: 'band', onDismiss: () => dismissed++ })));
  assert.match(view().textContent, /Stopped with a key\./);
  const close = view().querySelector('.ro-close');
  assert.equal(close.textContent, 'Close');
  assert.equal(view().querySelector('[data-run-stop]') === null, true);
  // the STOP press that ended it never also closes it: Close works only a moment after the end
  await M.act(async () => close.click());
  assert.equal(dismissed, 0, 'an immediate click on Close is ignored');
  await M.act(async () => wait(M.CLOSE_ARM_MS + 50));
  await M.act(async () => close.click());
  assert.equal(dismissed, 1);
  await ui.unmount();
});

test('no hard-coded colors; reduced motion; words wrap', () => {
  for (const f of ['src/tuning/RunOverlay.tsx', 'src/tuning/runOverlay.css']) assert.doesNotMatch(read(f), /#[0-9a-fA-F]{3,8}\b|rgba?\(/, f);
  const css = read('src/tuning/runOverlay.css');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.ro-word \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.ro-stop \{[^}]*min-height: clamp\(120px/);
  assert.doesNotMatch(read('src/tuning/RunOverlay.tsx'), /preventDefault/, 'never swallows Space');
});

// Every box for a typed number: a decimal comma is a decimal point, an unclear number changes nothing, and the arrow keys
// step within the limits.  A browser's own number box drops the comma of "2,5" on an English computer and reads 25, so
// none may be left in src/.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { APP, setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  globalThis.devicePixelRatio = 1;
  D = await setupDom('numberboxes', [
    `export { NumberInput } from './src/components/pickers.tsx';`,
    `export { NumberInput as FormNumberInput } from './src/widgets/basic/form.tsx';`,
    `export { readInputs, NumberField } from './src/pages/mechanisms/TestCard.tsx';`,
    `export { inputGroup } from './src/widgets/special/InputGroupWidget.tsx';`,
    `export { inputWidgets } from './src/widgets/basic/inputs.tsx';`,
    `export { readouts } from './src/widgets/basic/ReadoutsWidget.tsx';`,
    `export { WidgetSettingsModal } from './src/dashboard/WidgetSettingsModal.tsx';`,
    `export { useLayout } from './src/dashboard/layoutStore.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Types `text` the way a person does: focus, then one more character at a time. */
async function type(el, text) {
  const set = Object.getOwnPropertyDescriptor(D.win.HTMLInputElement.prototype, 'value').set;
  await M.act(async () => el.focus());
  for (let i = text ? 1 : 0; i <= text.length; i++) {
    await M.act(async () => {
      set.call(el, text.slice(0, i));
      el.dispatchEvent(new D.win.Event('input', { bubbles: true }));
    });
  }
}
const key = (el, k) => M.act(async () => { el.dispatchEvent(new D.win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); await wait(5); });
const blur = (el) => M.act(async () => el.blur());

test('no browser number box is left in src', () => {
  const left = readdirSync(path.join(APP, 'src'), { recursive: true })
    .filter((f) => f.endsWith('.tsx'))
    .filter((f) => /\btype=(?:"number"|'number'|\{[^}]*['"]number['"][^}]*\})/.test(readFileSync(path.join(APP, 'src', f), 'utf8')));
  assert.deepEqual(left, []);
});

test('the shared box: 2,5 is 2.5, and an unclear number changes nothing', async () => {
  const got = [];
  const ui = await D.mount(M.createElement(M.NumberInput, { value: 7, onChange: (v) => got.push(v), min: 0, max: 100, ariaLabel: 'Gain' }));
  const el = ui.host.querySelector('input');
  for (const [text, want] of [['2,5', [2.5]], ['2.5', [2.5]], ['250', [100]], ['1,000', []], ['1.234,5', []], ['2..5', []], ['25x', []], ['', []]]) {
    got.length = 0;
    await type(el, text);
    assert.deepEqual(got, [], `${text}: nothing before Enter`);
    if (text === '1,000') assert.equal(el.getAttribute('aria-invalid'), 'true');
    await key(el, 'Enter');
    await blur(el);
    assert.deepEqual(got, want, text);
    assert.equal(el.value, '7', 'it shows the real value again');
  }
  await ui.unmount();
});

test('the arrow keys step from the typed number and stay within the limits', async () => {
  const got = [];
  const ui = await D.mount(M.createElement(M.NumberInput, { value: 0.2, onChange: (v) => got.push(v), step: 0.1, min: 0, max: 0.4 }));
  const el = ui.host.querySelector('input');
  await M.act(async () => el.focus());
  await key(el, 'ArrowUp');
  assert.equal(el.value, '0.3');
  await key(el, 'ArrowUp');
  await key(el, 'ArrowUp');
  assert.equal(el.value, '0.4');
  await type(el, '0,1');
  await key(el, 'ArrowDown');
  await key(el, 'ArrowDown');
  assert.equal(el.value, '0');
  await type(el, '1,000');
  await key(el, 'ArrowUp');
  assert.equal(el.value, '1,000', 'no step from an unclear number');
  await type(el, '0,3');
  await blur(el);
  assert.deepEqual(got, [0.3]);
  await ui.unmount();
});

test('card settings: a comma works, and what the box refuses is gone when it loses focus', async () => {
  const got = [];
  const ui = await D.mount(M.createElement(M.FormNumberInput, { value: 7, onChange: (v) => got.push(v) }));
  const el = ui.host.querySelector('input');
  await type(el, '2,5');
  assert.equal(got.at(-1), 2.5);
  got.length = 0;
  await type(el, 'abc');
  await blur(el);
  assert.deepEqual(got, []);
  assert.equal(el.value, '7');
  await ui.unmount();
});

test('mechanism tests: 2,5 is 2.5, and an unclear number keeps the test from starting', async () => {
  const inputs = [{ key: 'rate', label: 'Volts per second', default: 1, min: 0.25, max: 3000 }];
  assert.deepEqual(M.readInputs(inputs, { rate: '2,5' }), { values: { rate: 2.5 }, problem: null });
  assert.match(M.readInputs(inputs, { rate: '1,000' }).problem, /Type a number from 0.25/);
  const got = [];
  const ui = await D.mount(M.createElement(M.NumberField, { label: 'Top speed', value: 7, onCommit: (v) => got.push(v) }));
  const el = ui.host.querySelector('input');
  await type(el, '2,5');
  await key(el, 'Enter');
  await type(el, '1,000');
  await key(el, 'Enter');
  assert.deepEqual(got, [2.5]);
  assert.equal(el.value, '7');
  await ui.unmount();
});

const topic = { name: 'Arm/target', type: 'double', kind: 'number', writable: true };
const card = (name) => (name === 'Number input' ? M.inputWidgets.find((w) => w.type === 'number-input') : M.inputGroup);
const CONFIG = { 'Number input': { binding: { kind: 'topic', name: topic.name } }, 'Robot inputs': { items: [{ topic: topic.name }] } };
for (const name of Object.keys(CONFIG)) test(`${name}: 2,5 reaches the robot as 2.5, and an unclear number never does`, async () => {
  const ui = await D.mount(M.createElement(card(name).component, { config: CONFIG[name], setConfig() {}, width: 300, height: 160, editing: false, id: 'w' }));
  let sock;
  await M.act(async () => { sock = D.connect(); sock.deliver({ t: 'topics', topics: [topic] }); sock.deliver({ t: 'values', ts: 2000, v: { [topic.name]: 7 } }); await wait(40); });
  const el = ui.host.querySelector('input');
  assert.ok(el, ui.host.textContent);
  await type(el, '1,000');
  await key(el, 'Enter');
  assert.deepEqual(sock.of('set').map((m) => m.value), []);
  await type(el, '2,5');
  await key(el, 'Enter');
  assert.deepEqual(sock.of('set').map((m) => m.value), [2.5]);
  await ui.unmount();
});

test('Readouts settings: Decimals takes 0 to 6, or empty for automatic', async () => {
  const items = [{ label: 'Speed', topic: 'Drive/Speed', format: 'number', precision: 1 }];
  const got = [];
  const ui = await D.mount(M.createElement(M.readouts.settings, { config: { items }, setConfig: (c) => got.push(c.items[0].precision) }));
  const el = [...ui.host.querySelectorAll('label')].find((l) => /^Decimals/.test(l.textContent)).querySelector('input');
  await type(el, '3');
  assert.equal(got.at(-1), 3);
  await type(el, '9');
  assert.equal(got.at(-1), 6);
  await type(el, '');
  assert.equal(got.at(-1), undefined);
  await ui.unmount();
});

test('Widget settings: Enter in a size box saves the size just typed', async () => {
  const widget = { id: 'w1', type: 'not-installed', title: 'Card', x: 0, y: 0, w: 4, h: 4, config: {} };
  await M.act(async () => M.useLayout.setState({ name: 'T', layout: { version: 1, tabs: [{ id: 't1', name: 'Tab', mode: 'none', widgets: [widget] }] }, loaded: true, activeTabId: 't1', locked: false }));
  let closed = 0;
  const ui = await D.mount(M.createElement(M.WidgetSettingsModal, { tabId: 't1', widgetId: 'w1', onClose: () => closed++ }));
  const el = D.win.document.querySelector('[aria-label="Width in cells"]');
  await type(el, '1,000');
  assert.equal(el.getAttribute('aria-invalid'), 'true');
  await type(el, '12');
  await key(el, 'Enter');
  assert.equal(M.useLayout.getState().layout.tabs[0].widgets[0].w, 12);
  assert.equal(closed, 1);
  await ui.unmount();
});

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
    `export { allWidgets } from './src/dashboard/registry.ts';`,
    `export { useReducer } from 'react';`,
    `export { useTypedValue } from './src/components/NumberBox.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { RatesCard } from './src/pages/settings/RatesCard.tsx';`,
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
  await blur(el);
  got.length = 0;
  await type(el, 'abc');
  await blur(el);
  assert.deepEqual(got, []);
  assert.equal(el.value, '7');
  await ui.unmount();
});

test('card settings: an unclear number typed key by key leaves no prefix behind, and the text is not rewritten', async () => {
  let value = 7;
  let rerender;
  const Box = () => ((rerender = M.useReducer((n) => n + 1, 0)[1]), box());
  const box = () => M.createElement(M.FormNumberInput, { value, onChange: (v) => { value = v; rerender(); } });
  const ui = await D.mount(M.createElement(Box));
  const el = ui.host.querySelector('input');
  for (const text of ['2,800', '1,000', '1,000,000', '-12,500', '12x']) {
    await type(el, text);
    assert.equal(el.value, text, 'the text stays as typed');
    assert.equal(value, 7, text);
    await blur(el);
    assert.equal(el.value, '7');
  }
  await type(el, '2,80');
  assert.equal(value, 2.8, 'a clear number counts while it is typed');
  assert.equal(el.value, '2,80');
  await type(el, '');
  assert.equal(value, undefined);
  await type(el, '1,000');
  assert.equal(value, 7);
  await ui.unmount();
});

test('outside a form with Save, a message says why the number did not change', async () => {
  const ui = await D.mount(M.createElement('div', null, M.createElement(M.NumberInput, { value: 7, onChange() {} }), M.createElement(M.ToastHost)));
  await type(ui.host.querySelector('input'), '1,000');
  await blur(ui.host.querySelector('input'));
  assert.match(ui.host.textContent, /"1,000" is not clear\. Type it with no thousands separator\. The old value stays\./);
  await ui.unmount();
});

test('a box that stores while typing goes back to the value before the typing, once', async () => {
  const got = [];
  let t;
  const Probe = () => ((t = M.useTypedValue(7, (v) => got.push(v))), null);
  const ui = await D.mount(M.createElement(Probe));
  t.refuse();
  assert.deepEqual(got, [], 'nothing was typed');
  t.store(1);
  t.refuse();
  t.refuse();
  assert.deepEqual(got, [1, 7]);
  t.end();
  t.refuse();
  assert.deepEqual(got, [1, 7]);
  await ui.unmount();
});

test('Settings > Appearance: a period of 50,5 is about 50 ms, never 505, and 1,000 changes nothing', async () => {
  const ui = await D.mount(M.createElement(M.RatesCard));
  const el = ui.host.querySelector('.settings-period .settings-period-input');
  const before = el.value;
  await type(el, '1,000');
  await blur(el);
  assert.equal(el.value, before);
  await type(el, '50,5');
  await key(el, 'Enter');
  assert.equal(el.value, '51');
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

test('Number input on a whole-number tunable: 1.150 is refused with the reason, and nothing is sent', async () => {
  const field = { id: 'Shooter.speed', group: 'Shooter', name: 'speed', type: 'int', value: 1200, defaultValue: 1200 };
  const ui = await D.mount([
    M.createElement(M.ToastHost, { key: 't' }),
    M.createElement(card('Number input').component, { key: 'w', config: { binding: { kind: 'tunable', id: field.id } }, setConfig() {}, width: 300, height: 160, editing: false, id: 'w' }),
  ]);
  let sock;
  await M.act(async () => { sock = D.connect(); sock.deliver({ t: 'tunables', groups: [{ name: 'Shooter', fields: [field] }] }); await wait(40); });
  const el = ui.host.querySelector('input');
  assert.ok(el, ui.host.textContent);
  await type(el, '1.150');
  await key(el, 'Enter');
  const sent = () => sock.sent.filter((m) => /1\.15|1150/.test(JSON.stringify(m)));
  assert.deepEqual(sent(), []);
  assert.match(ui.host.textContent, /"1\.150" is not a whole number\. This value takes whole numbers only\./);
  await type(el, '1150');
  await key(el, 'Enter');
  assert.equal(sent().length, 1);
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
  await key(el, 'Enter');
  assert.equal(closed, 0, 'an unclear number keeps the dialog open');
  assert.equal(M.useLayout.getState().layout.tabs[0].widgets[0].w, 4);
  assert.match(D.win.document.querySelector('.modal [role="alert"]').textContent, /"1,000" is not clear/);
  await type(el, '12');
  await key(el, 'Enter');
  assert.equal(M.useLayout.getState().layout.tabs[0].widgets[0].w, 12);
  assert.equal(closed, 1);
  await ui.unmount();
});

test('Widget settings: Save with the mouse stores what is typed, and waits for an unclear number', async () => {
  const max = { type: 'test-max', name: 'Test', category: 'Basic', component: () => null, defaultConfig: () => ({}), defaultSize: { w: 4, h: 4 }, settings: (p) => M.createElement('div', null, M.createElement(M.FormNumberInput, { ariaLabel: 'Live', value: p.config.live, onChange: (live) => p.setConfig({ live }) }), M.createElement(M.NumberInput, { ariaLabel: 'Left', value: p.config.left, onChange: (left) => p.setConfig({ left }) })) };
  M.allWidgets.push(max);
  const widget = { id: 'w2', type: 'test-max', title: 'Card', x: 0, y: 0, w: 4, h: 4, config: { live: 7, left: 7 } };
  await M.act(async () => M.useLayout.setState({ name: 'T', layout: { version: 1, tabs: [{ id: 't1', name: 'Tab', mode: 'none', widgets: [widget] }] }, loaded: true, activeTabId: 't1', locked: false }));
  let closed = 0;
  const ui = await D.mount(M.createElement(M.WidgetSettingsModal, { tabId: 't1', widgetId: 'w2', onClose: () => closed++ }));
  const doc = D.win.document;
  const saveBtn = [...doc.querySelectorAll('.modal button')].find((b) => b.textContent === 'Save');
  const save = async () => {
    await M.act(async () => saveBtn.focus()); // what a press does first: the box is left
    await M.act(async () => saveBtn.click());
  };
  for (const label of ['Live', 'Left']) {
    const el = doc.querySelector(`[aria-label="${label}"]`);
    await type(el, '2,800');
    await save();
    assert.equal(closed, 0, label);
    assert.equal(el.value, '2,800');
    assert.equal(doc.activeElement === el, true, 'the box to correct has the focus');
    assert.match(doc.querySelector('.modal [role="alert"]').textContent, /"2,800" is not clear/);
    await type(el, '2800');
  }
  await save();
  assert.equal(closed, 1);
  assert.deepEqual(M.useLayout.getState().layout.tabs[0].widgets[0].config, { live: 2800, left: 2800 });
  await ui.unmount();
});

test('Widget settings: Enter in an option box saves what is typed, except in a box to search or add with', async () => {
  const text = (p, k, own) => M.createElement('input', { 'aria-label': k, value: p.config[k] ?? '', onChange: (e) => p.setConfig({ [k]: e.target.value }), ...(own ? { 'data-own-enter': '' } : {}) });
  const settings = (p) => M.createElement('div', null,
    M.createElement(M.FormNumberInput, { ariaLabel: 'live', value: p.config.live, onChange: (live) => p.setConfig({ live }) }),
    M.createElement(M.NumberInput, { ariaLabel: 'left', value: p.config.left, onChange: (left) => p.setConfig({ left }) }),
    text(p, 'text'),
    text(p, 'find', true),
    M.createElement('input', { type: 'checkbox', 'aria-label': 'check' }),
    M.createElement('textarea', { 'aria-label': 'lines' }));
  M.allWidgets.push({ type: 'test-enter', name: 'Test', category: 'Basic', component: () => null, defaultConfig: () => ({}), defaultSize: { w: 4, h: 4 }, settings });
  const doc = D.win.document;
  const box = (label) => doc.querySelector(`.modal [aria-label="${label}"]`);
  const config = () => M.useLayout.getState().layout.tabs[0].widgets[0].config;
  let closed = 0;
  const open = async () => {
    const widget = { id: 'w3', type: 'test-enter', title: 'Card', x: 0, y: 0, w: 4, h: 4, config: { live: 7, left: 7 } };
    await M.act(async () => M.useLayout.setState({ name: 'T', layout: { version: 1, tabs: [{ id: 't1', name: 'Tab', mode: 'none', widgets: [widget] }] }, loaded: true, activeTabId: 't1', locked: false }));
    closed = 0;
    return D.mount(M.createElement(M.WidgetSettingsModal, { tabId: 't1', widgetId: 'w3', onClose: () => closed++ }));
  };
  const enter = async (el) => {
    const e = new D.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await M.act(async () => { el.focus(); el.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  for (const [label, typed, want] of [['live', '2,5', 2.5], ['left', '2,5', 2.5], ['text', 'in', 'in']]) {
    const ui = await open();
    if (label !== 'text') {
      await type(box(label), '2,800');
      assert.equal(await enter(box(label)), true);
      assert.equal(closed, 0, `${label}: an unclear number keeps the dialog open`);
      assert.equal(box(label).value, '2,800');
      assert.equal(doc.activeElement === box(label), true);
      assert.match(doc.querySelector('.modal [role="alert"]').textContent, /"2,800" is not clear/);
    }
    await type(box(label), typed);
    assert.equal(await enter(box(label)), true, 'the press clicks no button afterwards');
    assert.equal(closed, 1, label);
    assert.equal(config()[label], want);
    await ui.unmount();
  }
  const ui = await open();
  for (const label of ['find', 'check', 'lines']) {
    assert.equal(await enter(box(label)), false, label);
    assert.equal(closed, 0, label);
  }
  await ui.unmount();
});

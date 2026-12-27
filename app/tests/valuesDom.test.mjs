// Values in a real DOM (jsdom, a fake robot socket): a tunable box that was only clicked into sends nothing, and the shot
// table card sends every column of a table with more than two.
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let ui;
let sock;
globalThis.devicePixelRatio = 1; // uPlot reads it at load
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (msg) => M.act(async () => { sock.deliver(msg); await wait(30); });
const field = (name, type, value) => ({ id: `Demo.${name}`, group: 'Demo', className: 'Demo', name, type, value, defaultValue: value, modified: false, saved: false });
const robot = (name, type, value) => send({ t: 'tunables', groups: [{ name: 'Demo', className: 'Demo', fields: [field(name, type, value)] }] });
const tunes = () => sock.of('tune').map((m) => m.value);
const $$ = (sel) => [...D.win.document.querySelectorAll(sel)];
const button = (re) => $$('button').find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''));
const press = async (re) => {
  await M.act(async () => { button(re).click(); await wait(10); });
};
const answer = () => M.act(async () => {
  for (const m of sock.sent) if (m.req != null && !m.answered) { m.answered = true; sock.deliver({ t: 'result', re: m.req, ok: true }); }
  await wait(10);
});
const focus = (el) => M.act(async () => el.focus());
const blur = (el) => M.act(async () => { el.blur(); await wait(10); });
const type = (el, text) => M.act(async () => {
  Object.getOwnPropertyDescriptor(D.win.HTMLInputElement.prototype, 'value').set.call(el, text);
  el.dispatchEvent(new D.win.Event('input', { bubbles: true }));
});

before(async () => {
  D = await setupDom('values', [
    `export { TunableEditor } from './src/components/tunables/TunableEditor.tsx';`,
    `export { shotTableWidget } from './src/widgets/special/ShotTableWidget.tsx';`,
    `export { useShotDrafts } from './src/tuning/shotTable.ts';`,
    `export { toggleSwitch, toggleButton } from './src/widgets/basic/inputs.tsx';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());
afterEach(async () => {
  await ui?.unmount();
  M.useRobot.getState().disconnect();
});

function Box({ id }) {
  const f = M.useRobot((s) => s.tunableById[id]);
  return f ? M.createElement(M.TunableEditor, { field: f }) : null;
}

const CASES = [
  ['kP', 'double', 30, 45, '35', 35],
  ['NAME', 'String', 'a', 'b', 'c', 'c'],
  ['LIST', 'double[]', [30, 1], [45, 2], '35', [35, 2]],
  ['GRID', 'double[][]', [[30, 1], [5, 6]], [[45, 1], [5, 7]], '35', [[35, 1], [5, 7]]],
];
test('a number whose object is not there shows No value, not 0, and leaving the box sends nothing', async () => {
  await M.act(async () => { sock = D.connect(); });
  await robot('kP', 'double', null);
  ui = await D.mount(M.createElement(Box, { id: 'Demo.kP' }));
  const box = $$('input')[0];
  assert.equal(box.value, '');
  assert.equal(box.placeholder, 'No value');
  await focus(box);
  await blur(box);
  assert.deepEqual(tunes(), []);
  await robot('kP', 'double', 2);
  assert.equal(box.value, '2');
});
test('a missing value of any other type shows No value too, and a missing switch cannot be pressed', async () => {
  await M.act(async () => { sock = D.connect(); });
  const enumField = { ...field('MODE', 'enum', null), enumValues: ['FAST', 'SLOW'] };
  const fields = [field('ON', 'boolean', null), field('NAME', 'String', null), enumField, field('LIST', 'double[]', null), field('GRID', 'double[][]', null), field('NONE', 'double[]', [])];
  await send({ t: 'tunables', groups: [{ name: 'Demo', className: 'Demo', fields }] });
  const show = async (name) => {
    await ui?.unmount();
    ui = await D.mount(M.createElement(Box, { id: `Demo.${name}` }));
    return ui.host;
  };
  const on = await show('ON');
  assert.match(on.textContent, /No value/);
  assert.doesNotMatch(on.textContent, /false/);
  assert.equal(on.querySelector('[role="switch"], input').disabled, true);
  assert.equal((await show('NAME')).querySelector('input').placeholder, 'No value');
  const select = (await show('MODE')).querySelector('select');
  assert.equal(select.selectedOptions[0]?.textContent, 'No value');
  assert.match((await show('LIST')).textContent, /No value/);
  assert.match((await show('GRID')).textContent, /No value/);
  assert.match((await show('NONE')).textContent, /Empty list/);
  assert.deepEqual(tunes(), []);
});
test('the Toggle switch and Toggle button cards show No value for a missing boolean, and a click sends nothing', async () => {
  await M.act(async () => { sock = D.connect(); });
  for (const def of [M.toggleSwitch, M.toggleButton]) {
    await robot('ON', 'boolean', null);
    await ui?.unmount();
    const props = { config: { binding: { kind: 'tunable', id: 'Demo.ON' } }, setConfig() {}, width: 200, height: 80, widgetId: 'w1' };
    ui = await D.mount(M.createElement(def.component, props));
    const control = () => ui.host.querySelector('[role="switch"], input, button');
    assert.match(ui.host.textContent, /No value/);
    assert.doesNotMatch(ui.host.textContent, /Off/);
    assert.equal(control().disabled, true);
    await M.act(async () => control().click());
    assert.deepEqual(tunes(), []);
    await robot('ON', 'boolean', false);
    assert.match(ui.host.textContent, /Off/);
    assert.equal(control().disabled, false);
  }
});
test('the Toggle switch is small only where its text has no room beside the big one', async () => {
  await M.act(async () => { sock = D.connect(); });
  const big = async (value, width) => {
    await robot('ON', 'boolean', value);
    await ui?.unmount();
    ui = await D.mount(M.createElement(M.toggleSwitch.component, { config: { binding: { kind: 'tunable', id: 'Demo.ON' } }, setConfig() {}, width, height: 80, widgetId: 'w1' }));
    return !!ui.host.querySelector('.switch.big');
  };
  assert.equal(await big(null, 92), false, 'No value in the smallest card');
  assert.equal(await big(false, 92), true, 'Off in the smallest card');
  assert.equal(await big(null, 160), true, 'No value in a wider card');
});
for (const [name, kind, old, newer, typed, sent] of CASES) {
  test(`${kind}: only an edited box is sent after another laptop changed the value`, async () => {
    await M.act(async () => { sock = D.connect(); });
    await robot(name, kind, old);
    ui = await D.mount(M.createElement(Box, { id: `Demo.${name}` }));
    const el = $$('input')[0];
    const first = String([newer].flat(2)[0]);

    await focus(el);
    await robot(name, kind, newer);
    await blur(el);
    assert.deepEqual(tunes(), [], 'untouched: nothing sent');
    assert.equal(el.value, first, 'the newer value shows');

    await robot(name, kind, old);
    await focus(el);
    await type(el, typed);
    await type(el, String([old].flat(2)[0]));
    await robot(name, kind, newer);
    await blur(el);
    assert.deepEqual(tunes(), [], 'edited back to the same text: nothing sent');
    assert.equal(el.value, first);

    await focus(el);
    await type(el, typed);
    await blur(el);
    assert.deepEqual(tunes(), [sent], 'a real edit is sent once');
    await answer();
  });
}

const HOOD = [[24, 1000, 0.21], [36, 1150, 0.34], [48, 1300, 0.47]];
const card = async (table) => {
  M.useShotDrafts.setState({ drafts: {} });
  D.win.localStorage.clear();
  await M.act(async () => { sock = D.connect(); });
  await robot('SHOT_TABLE', 'double[][]', table);
  const W = M.shotTableWidget;
  const config = { ...W.defaultConfig(), showChart: false };
  ui = await D.mount(M.createElement(W.component, { id: 'w', config, setConfig() {}, width: 700, height: 500, editing: false }));
};

for (const table of [HOOD, HOOD.map((r, i) => [...r, 5 + 2 * i])]) {
  const cols = table[0].length;
  test(`${cols} columns: added and removed rows keep every column through Try, Keep on robot, and Copy as Java`, async () => {
    await card(table);
    await press(/^Delete row 1$/);
    await press(/Add row/);
    await press(/^\s*Try \(live\)/);
    assert.deepEqual(tunes()[0], [table[1], table[2], [53, 1300, ...table[2].slice(2)]]);
    await answer();

    let copied = '';
    Object.defineProperty(D.win.navigator, 'clipboard', { value: { writeText: async (t) => { copied = t; } }, configurable: true });
    await press(/Copy as Java/);
    for (const line of copied.split('\n')) assert.equal(line.split(/, /).length, cols, copied);
  });

  test(`${cols} columns: a table whose rows were all replaced still sends every column`, async () => {
    await card(table);
    for (let i = 0; i < 3; i++) await press(/^Delete row 1$/);
    await press(/Add row/);
    await press(/Keep on robot/);
    assert.deepEqual(tunes(), [[[36, 1200, ...table[1].slice(2)]]]);
    await answer();
  });
}

// LIB-0: when KineticAuto reports that START runs nothing, every place with a START button says so
// (src/robot/autoNotice.ts), and a normal auto, an older library, a TeleOp, and a status from the last run say nothing.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

const STATUS = 'Kinetic/Auto/Status';
const WARNINGS = 'Kinetic/Auto/Warnings';
const PICKED = 'The picked auto “Left Side” is not on the robot. Pick an auto: without one, START runs nothing';
const WORD = 'Options.alliance is “bleu”, which is not red or blue, so it is not used: write "red" or "blue"';
const GONE = 'The default auto “Far 5” is not on the robot. Pick an auto: without one, START runs nothing';
let D;
let M;
let page;
let sock;
let ts = 1000;
before(async () => {
  D = await setupDom('autonotice', [
    `export { opModeControl } from './src/widgets/basic/robot.tsx';`,
    `export { ChooserGroup } from './src/widgets/special/ChooserWidgets.tsx';`,
    `export { AutoNoticeBadge } from './src/components/AutoNoticeCallout.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { OpModeRunner } from './src/components/OpModeRunner.tsx';`,
  ], { beforeLoad: (win) => (globalThis.MutationObserver = win.MutationObserver) });
  M = D.M;
  const h = M.createElement;
  const card = (id, width, height) => h('div', { id }, h(M.opModeControl.component, { config: {}, setConfig() {}, width, height, editing: false, id }));
  page = await D.mount(
    h('div', null, card('full', 400, 200), card('compact', 260, 80), card('micro', 260, 40), h('div', { id: 'choices' }, h(M.ChooserGroup, { topics: null })), h('div', { id: 'head' }, h(M.AutoNoticeBadge)), h('div', { id: 'toasts' }, h(M.ToastHost)), h('div', { id: 'runner' }, h(M.OpModeRunner, { flavor: 'AUTONOMOUS', storageKey: 't' }))),
  );
  await M.act(async () => {
    sock = D.connect();
    sock.deliver({ t: 'opmodes', list: [{ name: 'Match Auto', flavor: 'AUTONOMOUS', group: '' }, { name: 'Second Auto', flavor: 'AUTONOMOUS', group: '' }, { name: 'Drive', flavor: 'TELEOP', group: '' }] });
    sock.deliver({ t: 'topics', topics: [{ name: 'Auto/Routine', type: 'string', kind: 'chooser', writable: true, meta: { options: ['A'] } }, { name: STATUS, type: 'string' }, { name: WARNINGS, type: 'string[]' }] });
  });
});
after(() => D?.cleanup());

const wait = (ms) => M.act(() => new Promise((r) => setTimeout(r, ms)));
const state = (st, name = 'Match Auto') => sock.deliver({ t: 'opmodeState', name: st === 'STOPPED' ? null : name, state: st, ts: ++ts });
const report = (status, warnings = []) => sock.deliver({ t: 'values', ts: ++ts, v: { [STATUS]: status, [WARNINGS]: warnings } });
const of = (id) => page.host.querySelector(`#${id}`);
const SAYS = /START runs nothing|not running/i;
const quiet = () => ['full', 'compact', 'micro', 'choices', 'runner'].filter((id) => SAYS.test(of(id).textContent) || /START runs nothing/.test(of(id).innerHTML));

test('without an auto, the card in every layout, Auto choices, and the runner say it, and START and STOP stay on', async () => {
  await M.act(async () => (state('INIT'), report('idle'), report('error', ['Something else', GONE])));
  await wait(80);
  assert.match(of('full').textContent, /No auto picked: START runs nothing/);
  for (const id of ['compact', 'micro']) assert.match(of(id).textContent, /START runs nothing/, id);
  for (const id of ['choices', 'runner']) assert.match(of(id).textContent, /No auto picked: START runs nothing\..*“Far 5” is not on the robot/, id);
  assert.doesNotMatch(page.host.innerHTML, /Press START when the robot is clear/);
  for (const b of of('full').querySelectorAll('button')) if (/START|STOP/.test(b.textContent)) assert.equal(b.disabled, false, b.textContent);
  await M.act(async () => state('RUNNING'));
  await wait(80);
  assert.match(of('full').textContent, /The auto is not running/);
  assert.match(of('toasts').textContent, /The auto is not running.*Far 5. is not on the robot/, 'also on a page without START');
  assert.match(of('toasts').textContent, /Pick an auto, then press INIT again\./);
  for (const id of ['full', 'choices', 'runner', 'toasts']) assert.doesNotMatch(of(id).textContent, /START runs nothing/, `${id}: START was already pressed`);
  await M.act(async () => (report('idle'), state('STOPPED')));
  await wait(80);
  assert.deepEqual(quiet(), []);
});

test('the runner says it beside its buttons, and its page beside Auto choices', async () => {
  await M.act(async () => (state('INIT'), report('error', [GONE])));
  await wait(80);
  const step = of('runner').querySelector('.sp-steps').parentElement;
  assert.match(step.textContent, /START runs nothing/, 'in the step of the START button');
  assert.match(of('head').textContent, /START runs nothing/);
  await M.act(async () => (report('idle'), state('STOPPED')));
  await wait(80);
  assert.match(step.textContent, /Step 2/);
  assert.equal(of('head').textContent, '');
});

test('an auto initialized elsewhere can be started in the runner and is named there; a TeleOp cannot', async () => {
  const picker = () => of('runner').querySelector('select');
  const start = () => [...of('runner').querySelectorAll('button')].find((b) => /^\s*START/.test(b.textContent));
  await M.act(async () => (state('RUNNING'), state('STOPPED'), state('INIT', 'Second Auto')));
  await wait(80);
  assert.equal(picker().value, '', 'the pick stays the person\'s: tests/opModePick.test.mjs');
  assert.equal(start().disabled, false);
  assert.match(start().textContent, /Second Auto/);
  await M.act(async () => (state('STOPPED'), state('INIT', 'Drive')));
  await wait(80);
  assert.equal(picker().value, '');
  assert.equal(start().disabled, true);
  await M.act(async () => (state('RUNNING', 'Drive'), state('STOPPED'))); // the next INIT replaces nothing (robot/initGuard.ts)
});

test('an auto that collision mode refuse keeps from starting says so in INIT, before its other warnings', async () => {
  await M.act(async () => (state('INIT'), report('error', ['The auto “A” does not start: its paths enter no-go areas (collision mode refuse)', 'Path 1 enters “Box”'])));
  await wait(80);
  assert.match(of('runner').textContent, /The auto has an error: START runs nothing\..*does not start: its paths enter no-go areas/);
  await M.act(async () => (report('idle'), state('STOPPED')));
  await wait(80);
  assert.deepEqual(quiet(), []);
});

test('a picked auto that is gone is named once, not called "no pick", and START is named once (M-18)', async () => {
  await M.act(async () => (state('INIT'), report('error', [PICKED])));
  await wait(80);
  for (const id of ['choices', 'runner']) {
    const said = of(id).textContent;
    assert.match(said, /Picked auto missing: START runs nothing\. The picked auto “Left Side” is not on the robot\. Pick an auto\./, id);
    assert.doesNotMatch(said, /No auto picked|without one/, id);
  }
  assert.match(of('full').textContent, /Picked auto missing: START runs nothing/);
  await M.act(async () => (report('idle'), state('STOPPED')));
  await wait(80);
});

test('a misspelled alliance in the code shows beside START, and once more after START (M-23)', async () => {
  const says = (id) => /Check the alliance|alliance in the code is misspelled/.test(of(id).innerHTML);
  const all = ['full', 'compact', 'micro', 'choices', 'runner', 'head'];
  await M.act(async () => (state('INIT'), report('idle'), report('ready', ['Something else', WORD])));
  await wait(80);
  for (const id of all) assert.ok(says(id), id);
  assert.match(of('runner').textContent, /The alliance in the code is misspelled\. Options\.alliance is “bleu”.*: write "red" or "blue"\. The connection bar shows the alliance in use\./);
  assert.deepEqual(quiet(), [], 'START works');
  assert.equal(says('toasts'), false);
  await M.act(async () => state('RUNNING'));
  await wait(80);
  assert.ok(says('toasts'));
  // the next INIT has not reported yet, and a corrected one has no warning
  await M.act(async () => (state('STOPPED'), state('INIT')));
  await wait(80);
  assert.deepEqual(all.filter(says), []);
  await M.act(async () => report('ready'));
  await wait(80);
  assert.deepEqual(all.filter(says), []);
  await M.act(async () => (report('idle'), state('STOPPED')));
  await wait(80);
});

test('a normal auto says nothing, also with other warnings', async () => {
  await M.act(async () => (state('INIT'), report('ready', ['The path enters a no-go area'])));
  await wait(80);
  assert.deepEqual(quiet(), []);
  await M.act(async () => (state('RUNNING'), report('running')));
  await wait(80);
  assert.deepEqual(quiet(), []);
});

test("an error from the last run, and a TeleOp, say nothing", async () => {
  await M.act(async () => (state('INIT'), report('error', [GONE])));
  await wait(80);
  assert.notDeepEqual(quiet(), []);
  await M.act(async () => (state('STOPPED'), state('INIT')));
  await wait(80);
  assert.deepEqual(quiet(), [], 'the next autonomous has not reported yet');
  await M.act(async () => (state('STOPPED'), state('INIT', 'Drive'), report('error', [GONE])));
  await wait(80);
  assert.deepEqual(quiet(), []);
});
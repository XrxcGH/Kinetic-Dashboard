// Esc stops the robot on every page: outside OpMode Control one short notice names the OpMode it stopped, and the hints of
// a field that Esc also clears say so while an OpMode may be running.  A real DOM with a fake robot socket.  Generic
// names only.
// Run: npm test
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { APP, setupDom } from './dom.mjs';
import fs from 'node:fs';
import path from 'node:path';

let D;
let M;
let sock;
let toasts;
let card;
before(async () => {
  D = await setupDom('esc-notice', [
    `export * as auto from './src/robot/autoStop.ts';`,
    `export { withEscNote } from './src/tuning/escStop.ts';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { fieldToolList } from './src/widgets/special/fieldToolList.ts';`,
    `export { hudNotes } from './src/autobuilder/canvas/hudLayer.ts';`,
    `export { basicWidgets } from './src/widgets/basic/index.ts';`,
  ]);
  M = D.M;
  process.on('unhandledRejection', () => undefined); // a command still waiting at the disconnect
});
after(() => D?.cleanup());
afterEach(async () => {
  await card?.unmount();
  await toasts?.unmount();
  card = toasts = null;
  await M.act(async () => M.useRobot.getState().disconnect());
});

const inAct = (fn) => M.act(async () => void (await fn()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (name, st, ts) => inAct(() => sock.deliver({ t: 'opmodeState', name, state: st, ts }));
const esc = () => inAct(() => M.auto.onEscStop({ key: 'Escape' }));
const answer = (ok = true) => inAct(() => sock.deliver({ t: 'result', re: sock.of('opmode').at(-1).req, ok, ...(ok ? {} : { error: 'busy' }) }));
/** Each test has its own OpMode name, because a notice stays up for a few seconds. */
let run = '';
const notices = () => (toasts.host.querySelector('.toast-stack').textContent.match(/Esc sent STOP to [^.]*\./g) ?? []).filter((x) => x.includes(run));

async function open(page, name) {
  run = name;
  await inAct(() => {
    sock = D.connect();
    sock.deliver({ t: 'topics', topics: [{ name: 'Lift/Goal', type: 'double', writable: true }, { name: 'Auto/Note', type: 'string', writable: true }] });
    M.useNav.setState({ page });
  });
  toasts = await D.mount(M.createElement(M.ToastHost));
}

test('Esc on another page says once which OpMode it stopped, after the robot accepted the STOP', async () => {
  await open('dashboard', 'Drive');
  await state('Drive', 'RUNNING', 2000);
  await esc();
  assert.equal(sock.of('opmode').at(-1).action, 'stop');
  assert.deepEqual(notices(), [], 'not before the robot answered');
  await answer();
  assert.deepEqual(notices(), ['Esc sent STOP to Drive.']);
});

test('no notice on OpMode Control, for a refused STOP, or when no OpMode is known', async () => {
  await open('driver', 'Slow drive');
  await state(run, 'RUNNING', 3000);
  await esc();
  await answer();
  assert.deepEqual(notices(), []);
  await inAct(() => M.useNav.setState({ page: 'dashboard' }));
  await esc();
  await answer(false);
  assert.deepEqual(notices(), []);
  assert.match(toasts.host.textContent, /could not stop the OpMode/);
  await inAct(() => M.useRobot.setState({ opModeState: null }));
  await esc();
  await answer();
  assert.deepEqual(notices(), []);
});

test('while a timed run owns its STOP, its own view says it', async () => {
  await open('dashboard', 'Left auto');
  await state('Left auto', 'RUNNING', 4000);
  const release = M.auto.claimAutoStop();
  await inAct(() => {
    M.auto.onEscStop({ key: 'Escape' });
    void M.useRobot.getState().opMode('stop'); // the run's own stop input answers the same key
  });
  await inAct(() => sleep(10));
  release();
  assert.equal(sock.of('opmode').length, 1);
  await answer();
  assert.deepEqual(notices(), []);
});

test('a test whose own text already says that the OpMode ended gets no second notice', async () => {
  await open('mechanisms', 'Lift test');
  await state(run, 'RUNNING', 4500);
  await esc();
  assert.match(M.withEscNote('Stopped with Esc.'), /STOP went to Lift test too/);
  await answer();
  assert.deepEqual(notices(), []);
  await esc();
  await answer();
  assert.deepEqual(notices(), ['Esc sent STOP to Lift test.'], 'the next Esc is on its own');
});

/** For a second after its end, another INIT can take the place of an OpMode, and Esc still sends STOP. */
const afterGap = () => inAct(() => new Promise((ok) => setTimeout(ok, 1100)));

test('the hint of a field says what Esc does now', async () => {
  await open('dashboard', 'Drive');
  await state('Drive', 'RUNNING', 5000);
  const def = (type) => M.basicWidgets.find((d) => d.type === type);
  const el = (type, name, width) => M.createElement(def(type).component, { id: 'w', config: { binding: { kind: 'topic', name } }, setConfig() {}, width, height: 100, editing: false });
  card = await D.mount(el('number-input', 'Lift/Goal', 300));
  const hint = () => card.host.querySelector('.bw-input-hint').textContent;
  await inAct(() => card.host.querySelector('input').focus());
  assert.equal(hint(), 'Enter sends, Esc stops the robot');
  await state('Drive', 'STOPPED', 6000);
  await afterGap();
  assert.equal(hint(), 'Enter sends, Esc cancels');
  await state('Drive', 'RUNNING', 7000);
  await card.render(el('number-input', 'Lift/Goal', 150));
  assert.equal(hint(), 'Esc stops the robot', 'a narrow card keeps the part that matters');
});

test('the tips of the measure tools say so while Esc also stops the robot', async () => {
  const measure = (escStops) => M.fieldToolList({ config: {}, setConfig() {}, tool: 'measure', escStops, setTool() {}, clearMeasure() {} })[0].title;
  assert.match(measure(false), /; Esc stops$/);
  assert.match(measure(true), /end it with this button, because Esc stops the robot$/);
  const tip = () => M.hudNotes({ s: { tool: 'measure' } }, { P: {} }).at(-1).text;
  await open('autobuilder', 'Drive');
  await state('Drive', 'RUNNING', 8000);
  assert.equal(tip(), 'Drag to measure a distance. Esc stops the robot too.');
  await state('Drive', 'STOPPED', 9000);
  await afterGap();
  assert.equal(tip(), 'Drag to measure a distance. Esc to stop.');
  assert.match(fs.readFileSync(path.join(APP, 'src/widgets/special/fieldMarks.ts'), 'utf8'), /Esc \$\{f\.escStops \? 'stops the robot' : 'to stop'\}/);
});

test('no page and no guide says that Esc only cancels', () => {
  const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');
  for (const f of ['src/widgets/basic/inputs.tsx', 'src/widgets/special/InputGroupWidget.tsx']) assert.doesNotMatch(read(f), /['`][^'`]*Esc cancels[^'`]*['`]/, f);
  assert.match(read('../docs/practice-match.md'), /\*\*Escape\*\* comes back too, but it also stops a running OpMode/);
  assert.match(read('../docs/dashboard.md'), /\| \*\*Esc\*\* \| Stop the running OpMode \(on every page\), and clear the selection \|/);
});

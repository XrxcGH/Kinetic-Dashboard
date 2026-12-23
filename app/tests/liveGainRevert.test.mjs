// Live PID gains on the Tunables page (src/robot/gainStarts.ts, components/tunables/revertAll.ts, pages/TunablesPage.tsx)
// in jsdom with a fake robot socket: "Started at", the Modified mark and count, the row's Revert, and Revert all.
// SAFETY cases: a reconnect, a restarted robot program, another robot, and a withdrawn topic never revert to a value
// from an earlier session, and competition mode or a lost connection sends nothing.
// Run: npm test
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
let ui;
let sock;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GAINS = ['kP', 'kI'].map((g) => ({ name: `Arm/${g}`, type: 'double', writable: true, meta: { role: 'gain', group: 'Arm', gain: g } }));
const field = (modified) => ({
  id: 'Demo.speed', group: 'Demo', className: 'Demo', name: 'speed', type: 'double', value: modified ? 2 : 1, defaultValue: 1, modified, saved: false,
});
const tunables = (modified) => ({ t: 'tunables', groups: [{ name: 'Demo', className: 'Demo', fields: [field(modified)] }] });

const send = (msg, s = sock) => M.act(async () => { s.deliver(msg); await wait(30); });
const values = (v, s = sock) => send({ t: 'values', ts: 2000, v }, s);
const open = async (v) => {
  await M.act(async () => { sock = D.connect(); });
  await send({ t: 'topics', topics: GAINS });
  await send(tunables(false));
  if (v) await values(v);
};
const row = (n = 'Arm/kP') => D.win.document.querySelector(`[data-topic="${n}"]`);
const revertBtn = (n) => row(n).querySelector('.tn-revert');
const button = (re) => [...D.win.document.querySelectorAll('button')].find((b) => re.test(b.textContent));
const modifiedCount = () => D.win.document.querySelector('.tn-filter .tn-filter-n').textContent;
const press = (b) => M.act(async () => { b.click(); await wait(10); });
/** Answers every request so far, as the robot does. */
const answer = (s = sock) => M.act(async () => {
  for (const m of s.sent) if (m.req != null && !m.answered) { m.answered = true; s.deliver({ t: 'result', re: m.req, ok: true }); }
  await wait(10);
});
const sets = (s = sock) => s.of('set').map((m) => [m.name, m.value]);

before(async () => {
  D = await setupDom('livegains', [
    `export { default as TunablesPage } from './src/pages/TunablesPage.tsx';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
    `export { gainStart, useGainStarts } from './src/robot/gainStarts.ts';`,
    `export { revertGain } from './src/components/tunables/revertAll.ts';`,
  ]);
  M = D.M;
  D.win.Element.prototype.getClientRects = () => [{}];
});
after(() => D?.cleanup());
beforeEach(async () => {
  ui = await D.mount(M.createElement('div', null, M.createElement(M.TunablesPage), M.createElement(M.DialogHost)));
});
afterEach(async () => {
  await ui.unmount();
  M.useRobot.getState().setCompetitionLocal(false);
  M.useRobot.getState().disconnect();
});

test('shows the first value seen, marks a change, counts it, and reverts through a normal set', async () => {
  await open({ 'Arm/kP': 3, 'Arm/kI': 0 });
  assert.match(row().textContent, /Started at 3/);
  assert.equal(/Modified/.test(row().textContent), false);
  assert.equal(revertBtn().disabled, true);
  assert.equal(modifiedCount(), '0');

  await values({ 'Arm/kP': 4 });
  assert.match(row().textContent, /Started at 3.*Modified/);
  assert.equal(row().classList.contains('modified'), true);
  assert.equal(modifiedCount(), '1');
  assert.equal(revertBtn('Arm/kI').disabled, true, 'the other gain did not change');

  await press(revertBtn());
  assert.deepEqual(sets(), [['Arm/kP', 3]]);
  await answer();
  await values({ 'Arm/kP': 3 });
  assert.equal(/Modified/.test(row().textContent), false);
  assert.equal(modifiedCount(), '0');
});

test('the Modified filter and the search list gains', async () => {
  await open({ 'Arm/kP': 3, 'Arm/kI': 0 });
  await values({ 'Arm/kP': 4 });
  await press(D.win.document.querySelector('.tn-filter'));
  assert.equal(!!row('Arm/kP'), true);
  assert.equal(!!row('Arm/kI'), false);
  assert.match(D.win.document.querySelector('.tn-count').textContent, /^1 of 3 fields$/);
  await press(button(/^Saved on robot|Saved on robot/));
  assert.equal(!!row('Arm/kP'), false, 'a gain is never saved on the robot');
});

test('Revert all: gains alone send only sets; with a changed field it also sends tuneRevert', async () => {
  await open({ 'Arm/kP': 3, 'Arm/kI': 0 });
  await values({ 'Arm/kP': 4, 'Arm/kI': 1 });
  await press(button(/Revert all/));
  const dialog = () => D.win.document.querySelector('[role="alertdialog"]');
  assert.match(dialog().textContent, /2 live gains go back/);
  assert.equal(sets().length, 0, 'nothing goes out before OK');
  await press([...dialog().querySelectorAll('button')].find((b) => /Revert all/.test(b.textContent)));
  assert.deepEqual(sets(), [['Arm/kP', 3], ['Arm/kI', 0]]);
  assert.equal(sock.of('tuneRevert').length, 0);
  await answer();

  await send(tunables(true));
  await press(button(/Revert all/));
  assert.match(dialog().textContent, /changed field goes back.*2 live gains/);
  await press([...dialog().querySelectorAll('button')].find((b) => /Revert all/.test(b.textContent)));
  assert.equal(sock.of('tuneRevert').length, 1);
  await answer();
  assert.equal(sets().length, 4);
  await answer();
});

test('a reconnect starts over: the old start is gone at once, before and after hello, and the new value is the start', async () => {
  await open({ 'Arm/kP': 3 });
  await values({ 'Arm/kP': 4 });
  await M.act(async () => { M.useRobot.getState().connect('127.0.0.1', 8099); });
  const { FakeSocket } = await import('./solo/dom.mjs');
  const next = FakeSocket.all.at(-1);
  await M.act(async () => next.open());
  assert.equal(M.useRobot.getState().status, 'connected', 'connected before hello');
  assert.equal(M.useRobot.getState().values['Arm/kP'], 4, 'the store still has the old value');
  assert.equal(M.gainStart('Arm/kP'), undefined);
  assert.equal(await M.revertGain('Arm/kP', 'Arm kP'), false);
  assert.equal(next.of('set').length, 0);

  sock = next;
  await send({ t: 'hello', protocol: 1, ts: 1, features: { tunables: true } });
  assert.equal(M.gainStart('Arm/kP'), undefined, 'the stale store value is not taken as the start');
  await send({ t: 'topics', topics: GAINS });
  await values({ 'Arm/kP': 7 });
  assert.match(row().textContent, /Started at 7/);
  assert.equal(modifiedCount(), '0');
  assert.match(ui.host.textContent, /Kinetic connected again at \d{1,2}:\d\d.*, so Started at is the value each gain had then/);
  await values({ 'Arm/kP': 8 });
  await press(revertBtn());
  assert.deepEqual(sets(), [['Arm/kP', 7]]);
  await answer();
});

test('a reconnect with no changed gain says nothing about the starting values', async () => {
  await open({ 'Arm/kP': 3 });
  await M.act(async () => { M.useGainStarts.setState({ retakenAt: null }); });
  await open({ 'Arm/kP': 3 });
  assert.match(row().textContent, /Started at 3/);
  assert.doesNotMatch(ui.host.textContent, /connected again/);
});

test('a new hello on the same socket, and a withdrawn topic, forget the start', async () => {
  await open({ 'Arm/kP': 3 });
  await send({ t: 'hello', protocol: 1, ts: 1, features: { tunables: true } });
  assert.equal(M.gainStart('Arm/kP'), undefined);
  await values({ 'Arm/kP': 5 });
  assert.equal(M.gainStart('Arm/kP'), 5);
  await send({ t: 'unannounce', names: ['Arm/kP'] });
  assert.equal(M.gainStart('Arm/kP'), undefined);
  await send({ t: 'announce', topics: GAINS });
  await values({ 'Arm/kP': 6 });
  assert.equal(M.gainStart('Arm/kP'), 6);
});

test('a reconnect while the Revert all dialog is open sends nothing from the earlier session', async () => {
  await open({ 'Arm/kP': 3 });
  await values({ 'Arm/kP': 4 });
  await press(button(/Revert all/));
  await open({ 'Arm/kP': 9 });
  const dialog = D.win.document.querySelector('[role="alertdialog"]');
  await press([...dialog.querySelectorAll('button')].find((b) => /Revert all/.test(b.textContent)));
  await answer();
  assert.deepEqual(sets(), []);
});

test('offline and competition mode: Revert is off, and a direct call sends nothing', async () => {
  await open({ 'Arm/kP': 3 });
  await values({ 'Arm/kP': 4 });
  await M.act(async () => M.useRobot.getState().setCompetitionLocal(true));
  assert.equal(revertBtn().disabled, true);
  assert.equal(button(/Revert all/).disabled, true);
  assert.equal(await M.revertGain('Arm/kP', 'Arm kP'), false);
  await M.act(async () => M.useRobot.getState().setCompetitionLocal(false));
  assert.equal(await M.revertGain('Arm/kP', 'Arm kP'), false, 'still disconnected');
  assert.equal(sock.of('set').length, 0);
});

test('while the robot code locks live tuning, Revert is off', async () => {
  await open({ 'Arm/kP': 3 });
  await values({ 'Arm/kP': 4 });
  await send({ t: 'hello', protocol: 1, ts: 1, features: { tunables: true, liveTuning: false } });
  await values({ 'Arm/kP': 4 });
  await values({ 'Arm/kP': 5 });
  assert.match(row().textContent, /Modified/);
  assert.equal(revertBtn().disabled, true);
});

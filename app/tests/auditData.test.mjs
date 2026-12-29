// Fixes of the 1.9.25 audit in a real DOM: the page gives a damaged settings file its values back, an imported season pack
// that loads late still picks the tag layout, the Red and Blue marks on a robot's alliance chooser, and the keyboard
// focus after a card's own buttons.  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { HELLO, setupDom } from './solo/dom.mjs';
import { decodePack } from './practice/packs.mjs';

const pack = { ...decodePack(), id: 'other-season', name: 'Other', tagLayout: 'decode' };
const calls = [];
let settings = { theme: 'dark' };
let packsReady;
const updates = { supported: true, autoDownload: true, allowPrerelease: false, currentVersion: '1.0.0', lastChecked: null, state: { kind: 'idle' } };
const answers = {
  'update.status': async () => updates,
  'update.setOptions': async () => updates,
  'app.getSettings': async () => settings,
  'app.restoreSettings': async (copy) => (settings = { ...copy, ...settings }),
  'seasons.list': async () => (await new Promise((r) => (packsReady = r)), [{ name: 'other-season' }]),
  'seasons.read': async () => JSON.stringify(pack),
};
let D;
let M;
before(async () => {
  D = await setupDom(
    'auditdata',
    [
      `export { loadAppSettings, peekAppSetting } from './src/lib/appSettings.ts';`,
      `export { UpdatesPanel } from './src/shell/update/UpdatesPanel.tsx';`,
      `export { openTagMapEditor } from './src/pages/vision/TagMapEditor.tsx';`,
      `export { openAccuracyTest } from './src/pages/vision/AccuracyTest.tsx';`,
      `export { default as DetectionsCard } from './src/pages/vision/DetectionsCard.tsx';`,
      `export { useSeason } from './src/lib/season.ts';`,
      `export { ChooserControl } from './src/widgets/special/ChooserWidgets.tsx';`,
      `export { splitChooser } from './src/widgets/basic/inputs.tsx';`,
      `export { restoreFocus } from './src/lib/focus.ts';`,
      `export { WidgetFrame } from './src/dashboard/WidgetFrame.tsx';`,
    ],
    {
      beforeLoad: (win) => {
        globalThis.devicePixelRatio = 1;
        globalThis.MutationObserver = win.MutationObserver;
        win.Element.prototype.getClientRects = () => [{}]; // jsdom has no layout
        win.localStorage.setItem('kinetic.appSettings', JSON.stringify({ theme: 'light', 'season.active': 'other-season' }));
        win.HTMLCanvasElement.prototype.getContext = () => null;
        win.CSS = globalThis.CSS = { escape: (s) => s };
        win.kineticNative = { on: () => () => {}, invoke: async (channel, ...args) => (calls.push([channel, ...args]), (await answers[channel]?.(...args)) ?? null) };
      },
    },
  );
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms = 60) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const doc = () => D.win.document;
const copy = () => JSON.parse(D.win.localStorage.getItem('kinetic.appSettings'));

test('a settings file without what the page still has gets the page copy, and the file wins where both have a value', async () => {
  await M.act(async () => M.loadAppSettings());
  assert.deepEqual(calls.find(([c]) => c === 'app.restoreSettings')?.[1], { theme: 'light', 'season.active': 'other-season' });
  assert.equal(M.peekAppSetting('theme'), 'dark');
  assert.equal(M.peekAppSetting('season.active'), 'other-season');
  assert.deepEqual(copy(), { theme: 'dark', 'season.active': 'other-season' }, 'the page copy follows the file at once');
});

test('turning off automatic downloads reaches the page copy, so a damaged settings file cannot turn them on again', async () => {
  const p = await D.mount(M.createElement(M.UpdatesPanel));
  await wait();
  const sw = [...p.host.querySelectorAll('[role="switch"]')][0];
  await M.act(async () => sw.click());
  await wait();
  assert.deepEqual(calls.find(([c]) => c === 'update.setOptions')?.[1], { autoDownload: false });
  assert.equal(copy().updateAutoDownload, false);
  assert.equal(calls.some(([c, patch]) => c === 'app.setSettings' && 'updateAutoDownload' in patch), false, 'the main process saved it already');
  await p.unmount();
});

test('an imported pack that loads after a vision tool opened still picks its tag layout; a pick by hand stays', async () => {
  await M.act(async () => (M.openTagMapEditor(), M.openAccuracyTest()));
  await wait();
  const pickers = () => [...doc().querySelectorAll('select')].filter((s) => [...s.options].some((o) => o.value === 'decode'));
  assert.deepEqual(pickers().map((s) => s.value), ['biobuzz', 'biobuzz']);
  await M.act(async () => {
    pickers()[1].value = 'intothedeep';
    pickers()[1].dispatchEvent(new D.win.Event('change', { bubbles: true }));
  });
  await M.act(async () => packsReady());
  await wait();
  assert.deepEqual(pickers().map((s) => s.value), ['decode', 'intothedeep']);
  await M.act(async () => [...doc().querySelectorAll('.modal [aria-label="Close"]')].forEach((b) => b.click()));
  assert.equal(pickers().length, 0);
});

test('a season with no tag layout opens the vision tools on the team\'s own tags, never with an old season\'s', async () => {
  const before = M.useSeason.getState().imported;
  const entry = before.find((e) => e.id === pack.id);
  await M.act(async () => M.useSeason.setState({ imported: [{ ...entry, pack: { ...entry.pack, tagLayout: undefined, fieldPreset: undefined } }] }));
  await M.act(async () => (M.openTagMapEditor(), M.openAccuracyTest()));
  await wait();
  const pickers = () => [...doc().querySelectorAll('select')].filter((s) => [...s.options].some((o) => o.value === 'decode'));
  assert.deepEqual(pickers().map((s) => s.value), [`own:${pack.id}`, `own:${pack.id}`]);
  assert.equal((doc().body.textContent.match(/field has no tag layout in Kinetic/g) ?? []).length, 2);
  await M.act(async () => {
    pickers()[0].value = 'biobuzz';
    pickers()[0].dispatchEvent(new D.win.Event('change', { bubbles: true }));
  });
  assert.deepEqual(pickers().map((s) => s.value), ['biobuzz', `own:${pack.id}`]);
  await M.act(async () => [...doc().querySelectorAll('.modal [aria-label="Close"]')].forEach((b) => b.click()));
  await M.act(async () => M.useSeason.setState({ imported: before }));
});

test('Tag detections checks against the layout of the season in use, and says when it has none', async () => {
  const sock = D.connect();
  await M.act(async () => {
    sock.deliver(HELLO);
    const names = ['id', 'x', 'y', 'z', 'yaw', 'pitch', 'roll'].map((l) => `Cam/det/${l}`);
    sock.deliver({ t: 'topics', topics: names.map((name) => ({ name, type: 'double[]', writable: false })) });
    sock.deliver({ t: 'values', ts: 1000, v: Object.fromEntries(names.map((n) => [n, n.endsWith('/id') ? [20] : [1]])) });
  });
  const p = await D.mount(M.createElement(M.DetectionsCard));
  await wait();
  assert.match(p.host.textContent, /Field poses from the DECODE tag layout/);
  await M.act(async () => M.useSeason.setState((s) => ({ imported: s.imported.map((e) => ({ ...e, pack: { ...e.pack, tagLayout: undefined, fieldPreset: undefined } })) })));
  await wait();
  assert.match(p.host.textContent, /This season.s field has no tag layout in Kinetic/);
  assert.match(p.host.textContent, /No layout/);
  // A tag the team measured is known, as in the Tag map.
  const key = 'kinetic.tagMap.teamTags';
  const own = (id) => D.win.localStorage.setItem(key, JSON.stringify({ [`own:${pack.id}`]: [{ id, name: 'Mine', size: 3, x: 1, y: 2, z: 3, yawDeg: 0, tiltDeg: 0 }] }));
  own(20);
  await wait(700);
  assert.match(p.host.textContent, /Has a field pose/);
  assert.match(p.host.textContent, /Field poses from the tags your team measured/);
  own(21);
  await wait(700);
  assert.match(p.host.textContent, /Tag has no field pose/);
  D.win.localStorage.removeItem(key);
  await p.unmount();
});

test('a chooser of Red and Blue has their marks, another one has none', async () => {
  const sock = D.connect();
  await M.act(async () => {
    sock.deliver(HELLO);
    const chooser = (name, options) => ({ name, type: 'string', kind: 'chooser', writable: true, meta: { options } });
    sock.deliver({ t: 'topics', topics: [chooser('Auto/Alliance', ['Red', 'Blue']), chooser('Auto/Color', ['Red', 'Green'])] });
    sock.deliver({ t: 'values', ts: 1000, v: { 'Auto/Alliance': 'Red', 'Auto/Color': 'Red' } });
  });
  const marks = async (el) => {
    const p = await D.mount(el);
    await wait();
    const out = [...p.host.querySelectorAll('button')].map((b) => [b.textContent.replace('✓', ''), b.querySelector('.alliance-mark')?.className ?? null]);
    await p.unmount();
    return out;
  };
  const both = [['Red', 'alliance-mark red'], ['Blue', 'alliance-mark blue']];
  assert.deepEqual(await marks(M.createElement(M.ChooserControl, { name: 'Auto/Alliance' })), both);
  assert.deepEqual(await marks(M.createElement(M.splitChooser.component, { config: { topic: 'Auto/Alliance' }, width: 300, height: 60 })), both);
  assert.deepEqual(await marks(M.createElement(M.ChooserControl, { name: 'Auto/Color' })), [['Red', null], ['Green', null]]);
});

test('the alliance chooser says when nobody picked, and when the OpMode does not use the pick; a click still picks', async () => {
  const sock = D.connect();
  const match = (meta) => ({ name: 'Match/Alliance', type: 'string', writable: true, meta: { role: 'matchAlliance', ...meta } });
  await M.act(async () => {
    sock.deliver(HELLO);
    sock.deliver({ t: 'topics', topics: [{ name: 'Auto/Alliance', type: 'string', kind: 'chooser', writable: true, meta: { options: ['Red', 'Blue'] } }, match({ pick: '', default: true })] });
    sock.deliver({ t: 'values', ts: 1000, v: { 'Auto/Alliance': 'Red', 'Match/Alliance': 'red' } });
  });
  const p = await D.mount(M.createElement(M.ChooserControl, { name: 'Auto/Alliance' }));
  await wait();
  const red = () => [...p.host.querySelectorAll('button')].find((b) => b.textContent === 'Red');
  assert.match(p.host.textContent, /Nobody picked\. Red is the default\./);
  assert.ok(red().classList.contains('unused'), 'not drawn like a pick');
  const announce = async (meta) => (await M.act(async () => sock.deliver({ t: 'announce', topics: [match(meta)] })), wait());
  // The default of the next OpMode does not reach the chooser's own topic: the outline still agrees with the words.
  await M.act(async () => sock.deliver({ t: 'values', ts: 1100, v: { 'Match/Alliance': 'blue' } }));
  await wait();
  assert.match(p.host.textContent, /Nobody picked\. Blue is the default\./);
  assert.deepEqual([...p.host.querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent), ['Blue']);
  await M.act(async () => sock.deliver({ t: 'values', ts: 1200, v: { 'Match/Alliance': 'red' } }));
  await announce({ pick: 'a-1' });
  assert.doesNotMatch(p.host.textContent, /default|fixed/);
  assert.equal(red().className, 'active');
  await announce({ pick: 'a-1', inUse: 'blue' });
  assert.match(p.host.textContent, /fixed to Blue\. Red stays for the next one\./);
  assert.ok(red().classList.contains('unused'));
  for (const b of p.host.querySelectorAll('button')) assert.equal(b.disabled, false);
  await p.unmount();
});

test('the focus goes back to the card when the button that had it is hidden', () => {
  const box = doc().createElement('div');
  box.innerHTML = '<main class="page" tabindex="-1"><div id="card" tabindex="0"><span id="acts" style="visibility:hidden"><button id="gear">Settings</button></span><button id="other">Other</button></div></main>';
  doc().body.append(box);
  const at = () => doc().activeElement.id || doc().activeElement.tagName;
  const el = (id) => doc().getElementById(id);
  M.restoreFocus(el('gear'));
  assert.equal(at(), 'card');
  M.restoreFocus(el('gear'), () => el('other'));
  assert.equal(at(), 'other', 'a place the caller names comes first');
  el('acts').style.visibility = 'visible';
  M.restoreFocus(el('gear'));
  assert.equal(at(), 'gear');
  box.remove();
});

test('the remove button of a card leaves the focus on the next card', async () => {
  const card = (id) => M.createElement(M.WidgetFrame, { key: id, tabId: 't', inst: { id, type: 'list', title: id, x: 0, y: 0, w: 4, h: 4, config: {} }, editing: true, selected: false, fresh: false, drop: null, onSettings() {}, onContextMenu() {} });
  const p = await D.mount(M.createElement('div', { className: 'dash-grid-area' }, card('one'), card('two')));
  const remove = p.host.querySelector('[aria-label="Remove one"]');
  remove.focus();
  await M.act(async () => remove.click());
  doc().activeElement.blur(); // the card is gone
  await wait(320);
  assert.equal(doc().activeElement.getAttribute('data-widget-id'), 'two');
  await p.unmount();
});

// The Flywheel tuner's units (widgets/special/TunerWidgets.tsx), in a real DOM: it writes the unit the robot declares,
// as the Mechanisms card does, and only the label changes: every number it sends is the same for any unit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';
import { bandFloorFor, speedScale } from '../src/tuning/speedUnits.ts';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('tuner-units', [`export { ControlTuner, TunerSettings, FLYWHEEL_DEFAULTS, PID_DEFAULTS } from './src/widgets/special/TunerWidgets.tsx';`,
    `export { ShotTableEditor } from './src/widgets/special/ShotTableWidget.tsx';`,
    `export { SHOT_TABLE_DEFAULTS } from './src/tuning/shotTable.ts';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : () => {}), set: (o, k, v) => ((o[k] = v), true) });
  D.win.HTMLCanvasElement.prototype.getContext = () => ctx;
  globalThis.Path2D ??= class { moveTo() {} lineTo() {} rect() {} arc() {} closePath() {} addPath() {} };
});
after(() => D?.cleanup());

const GAIN = 'Constants.Shooter.FLYWHEEL_P';
const HISTORY = [{ time: 1, gains: { [GAIN]: 7, 'topic:Launcher/kV': 0.004 } }];
const robot = (units, type = 'flywheel') => {
  const u = units ? { units } : {};
  const t = (name, tType, meta, writable = false) => [name, { name, type: tType, writable, meta: { group: 'Launcher', ...meta } }];
  return {
    status: 'connected', source: 'live', topicsListed: true,
    topics: Object.fromEntries([
      t('Launcher/Setpoint', 'double', { role: 'setpoint', ...u, mech: { type, units: units ?? '', min: 0, max: 6000 } }, true),
      t('Launcher/Measured', 'double', { role: 'measured', ...u }),
      t('Launcher/kV', 'double', { role: 'gain', gain: 'kV' }, true),
    ]),
    values: { 'Launcher/Setpoint': 3000, 'Launcher/Measured': 2948, 'Launcher/kV': 0.002 },
    tunableById: { [GAIN]: { id: GAIN, group: 'Constants.Shooter', name: 'FLYWHEEL_P', className: 'Constants.Shooter', type: 'double', value: 5, defaultValue: 5, saved: false, modified: false } },
  };
};
const strip = (el) => el.querySelector('[aria-label="Live values"]').textContent.replace(/\s+/g, ' ').trim();
const mountTuner = async (state, config, mode = 'flywheel') => {
  await D.M.act(async () => D.M.useRobot.setState(state));
  return D.mount(D.M.createElement(D.M.ControlTuner, { mode, config, setConfig() {} }));
};

test('the tuner writes the unit the robot declares, and a unit you typed stays', async () => {
  const cases = [
    ['rpm', {}, 'rpm'],
    ['rev/s', {}, 'rev/s'],
    [undefined, {}, 'ticks/s'],
    ['ticks/s', {}, 'ticks/s'],
    ['rpm', { units: 'wheel rpm' }, 'wheel rpm'],
  ];
  for (const [declared, extra, shown] of cases) {
    const h = await mountTuner(robot(declared), { ...D.M.FLYWHEEL_DEFAULTS, ...extra });
    assert.equal(strip(h.host), `Target 3000Actual 2948Error -52 ${shown}`, `declared ${declared}`);
    await h.unmount();
  }
});

test('the settings say which unit the card shows', async () => {
  await D.M.act(async () => D.M.useRobot.setState(robot('rpm')));
  const h = await D.mount(D.M.createElement(D.M.TunerSettings, { mode: 'flywheel', config: D.M.FLYWHEEL_DEFAULTS, setConfig() {} }));
  assert.match(h.host.textContent, /The card shows the unit your robot sends, rpm\./);
  await h.unmount();
});

test('every number the tuner sends is the same, whatever the unit', async () => {
  const { M, win } = D;
  const runs = [];
  for (const units of ['ticks/s', 'rpm', undefined]) {
    const sent = [];
    const ok = async () => ({ ok: true });
    const state = {
      ...robot(units),
      tune: (id, v) => (sent.push(['tune', id, v]), ok()),
      setTopic: (name, v) => (sent.push(['setTopic', name, v]), ok()),
      tuneSave: (ids) => (sent.push(['tuneSave', ids]), ok()),
    };
    const press = async (el) => M.act(async () => { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true })); await D.flush(); });
    const byText = (h, re) => [...h.host.querySelectorAll('button')].find((b) => re.test(b.textContent));
    const h = await mountTuner(state, { ...M.FLYWHEEL_DEFAULTS, gainIds: [GAIN, 'topic:Launcher/kV'], history: HISTORY });
    // a quick step on each gain, Keep on robot, and a tried set put back
    for (const b of [...h.host.querySelectorAll('button')].filter((x) => /^[+−-]\s?\d+\s?%$/.test(x.textContent.trim()))) await press(b);
    const steps = sent.length;
    await press(byText(h, /Keep on robot/));
    await press(h.host.querySelector('.sp-history-item'));
    await M.act(async () => D.flush());
    await h.unmount();
    assert.ok(steps >= 2, `the quick steps sent ${steps}`);
    assert.deepEqual(sent.slice(steps), [['tuneSave', [GAIN]], ['tune', GAIN, 7], ['setTopic', 'Launcher/kV', 0.004]]);
    runs.push(sent);
  }
  assert.deepEqual(runs[1], runs[0], 'rpm sends what ticks/s sends');
  assert.deepEqual(runs[2], runs[0]);
});

test('the at-speed band and the smallest step fit the units, and a floor you typed stays', () => {
  for (const [units, floor, step] of [['ticks/s', 25, 50], ['', 25, 50], ['rpm', 50, 100], ['RPM', 50, 100], ['rev/s', 1, 2], ['rotations per second', 1, 2], ['rad/s', 5, 10], ['deg/s', 300, 600], ['furlongs/s', 0, 1e-6]]) {
    assert.equal(bandFloorFor(25, units), floor, units);
    assert.equal(speedScale(units).minStep, step, units);
    assert.equal(bandFloorFor(3, units), 3, units);
    assert.equal(bandFloorFor(25, units, true), 25, units);
  }
});

test('a flywheel in rev/s: the settings name the floor the card uses', async () => {
  await D.M.act(async () => D.M.useRobot.setState(robot('rev/s')));
  const text = async (config) => {
    const h = await D.mount(D.M.createElement(D.M.TunerSettings, { mode: 'flywheel', config, setConfig() {} }));
    const t = h.host.textContent;
    await h.unmount();
    return t;
  };
  assert.match(await text(D.M.FLYWHEEL_DEFAULTS), /Leave the floor empty for the one that fits the unit, 1 rev\/s\./);
});

test('the floor box is empty while the floor is automatic, keeps a typed 25, and goes back when it is emptied', async () => {
  const { M, win } = D;
  await M.act(async () => M.useRobot.setState(robot('rpm')));
  let config = { ...M.FLYWHEEL_DEFAULTS };
  const el = () => M.createElement(M.TunerSettings, { mode: 'flywheel', config, setConfig: (p) => (config = { ...config, ...p }) });
  const h = await D.mount(el());
  const box = () => h.host.querySelector('[aria-label="Band floor"]');
  const type = async (text) => {
    await M.act(async () => {
      box().focus();
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(box(), text);
      box().dispatchEvent(new win.Event('input', { bubbles: true }));
    });
    await M.act(async () => box().blur());
    await h.render(el());
  };
  assert.deepEqual([box().value, box().placeholder], ['', '50']);
  for (const [text, floor] of [['30', 30], ['25', 25], ['', 50], ['25', 25]]) {
    await type(text);
    assert.equal(box().value, text);
    assert.equal(bandFloorFor(config.bandFloor, 'rpm', config.bandFloorTyped), floor, text);
  }
  await h.unmount();
});

test('the shot table writes the unit the robot sends and shows its other columns', async () => {
  const { M } = D;
  const id = 'Constants.Shooter.SHOT_TABLE';
  const table = (value) => ({ [id]: { id, group: 'Constants.Shooter', name: 'SHOT_TABLE', className: 'Constants.Shooter', type: 'double[][]', value, defaultValue: value, saved: false, modified: false } });
  const mount = async (units, value) => {
    await M.act(async () => M.useRobot.setState({ ...robot(units), tunableById: table(value) }));
    return D.mount(M.createElement(M.ShotTableEditor, { config: { ...M.SHOT_TABLE_DEFAULTS, tunableId: id }, setConfig() {} }));
  };
  let h = await mount('rev/s', [[24, 40.5, 0.21, 5], [36, 48.2, 0.34567, 7]]);
  assert.doesNotMatch(h.host.innerHTML, /ticks\/s/);
  assert.match(h.host.innerHTML, /Row 1 speed \(rev\/s\)/);
  assert.doesNotMatch(h.host.textContent, /outside 200/);
  const heads = [...h.host.querySelectorAll('.sp-edit-table th')].map((x) => x.textContent.replace(/\s+/g, ' ').trim());
  assert.equal(heads.includes('Column 3') && heads.includes('Column 4'), true, heads.join('|'));
  const cells = [...h.host.querySelectorAll('.sp-edit-table tbody td.mono')].map((x) => x.textContent);
  assert.deepEqual(cells.filter((c) => ['0.21', '5', '0.3457', '7'].includes(c)), ['0.21', '5', '0.3457', '7']);
  await h.unmount();
  h = await mount(undefined, [[24, 1000], [36, 1150]]);
  assert.match(h.host.innerHTML, /Row 1 speed \(ticks\/s\)/);
  assert.doesNotMatch(h.host.textContent, /Column 3/);
  await h.unmount();
});

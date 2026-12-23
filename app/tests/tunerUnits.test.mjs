// The Flywheel tuner's units (widgets/special/TunerWidgets.tsx), in a real DOM: it writes the unit the robot declares,
// as the Mechanisms card does, and only the label changes: every number it sends is the same for any unit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('tuner-units', [`export { ControlTuner, TunerSettings, FLYWHEEL_DEFAULTS, PID_DEFAULTS } from './src/widgets/special/TunerWidgets.tsx';`]);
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

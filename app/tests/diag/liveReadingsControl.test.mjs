// C8 (1.9.1): one switch per place.  The Hardware page's Live readings is one switch with its rate beside it (enabled
// only while on) and the cost in one short line; it asks for every device (scope 'all', robot/hw.ts set).  The Hubs
// card and the Hub health widget each have one Live hub readings switch, hub readings only at 1 Hz, with no rate (user,
// 2026-12-17).  The motor current's "Turn on at 2 Hz" button stays gone.  Neither request is made in competition mode or
// during a replay.  Checked in the source, like the other health wiring tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
/** The text from `export function name` to the next top-level `export`. */
const fnBody = (src, name) => {
  const at = src.indexOf(`export function ${name}`);
  assert.ok(at >= 0, `${name} exists`);
  const end = src.indexOf('\nexport ', at + 1);
  return src.slice(at, end < 0 ? undefined : end);
};

const MONITOR = 'widgets/special/HardwareMonitorWidget.tsx';
const WIDGET = 'widgets/special/HubHealthWidget.tsx';
const HEALTH = 'pages/hardware/HealthSection.tsx';
const PAGE = 'pages/HardwarePage.tsx';

test('the control: one Live readings switch, its rate beside it (enabled only while on), and the cost line', () => {
  const ctl = fnBody(read(MONITOR), 'HwMonitorSwitch');
  assert.equal((ctl.match(/<Switch\b/g) ?? []).length, 1, 'one switch');
  assert.match(ctl, /label="Live readings"/);
  assert.equal((ctl.match(/<select\b/g) ?? []).length, 1, 'one rate menu');
  assert.match(ctl, /aria-label="Live readings rate"/);
  assert.match(ctl, /disabled=\{off \|\| !enabled\}/, 'the rate is enabled only while live readings are on');
  assert.ok(!/>\s*Rate\s*</.test(ctl), 'no separate Rate label');
  assert.match(ctl, /\{cost && <span className="hint">\{LIVE_READINGS_COST\}<\/span>\}/);
  assert.match(read(MONITOR), /export const LIVE_READINGS_COST = "Adds to the robot's loop time";/);
});

test('the control sends the same requests as before and nothing without a live robot connection', () => {
  const ctl = fnBody(read(MONITOR), 'HwMonitorSwitch');
  assert.match(ctl, /onChange=\{\(v\) => set\(v\)\}/, 'the switch: the user request on or off at the current rate');
  assert.match(ctl, /onChange=\{\(e\) => set\(true, Number\(e\.target\.value\)\)\}/, 'the rate: the same request at the new rate');
  assert.match(ctl, /s\.status === 'connected' && s\.source === 'live'/);
  assert.match(ctl, /const off = busy \|\| !connected;/);
  assert.match(ctl, /\[1, 2, 5, 10, 20\]\.map/);
});

test('the health cards: one Live hub readings switch each, hub readings only, no rate and no Turn on at 2 Hz', () => {
  for (const rel of [WIDGET, HEALTH]) {
    const src = read(rel);
    assert.equal((src.match(/<Switch\b/g) ?? []).length, 1, `${rel}: one switch`);
    assert.match(src, /label="Live hub readings"/, `${rel}: the switch says it covers the hubs`);
    assert.match(src, /onChange=\{setLive\}/, `${rel}: the switch is the hub-only choice`);
    assert.ok(!src.includes('HwMonitorSwitch'), `${rel}: no every-device switch or rate menu`);
    assert.ok(!/<select\b/.test(src), `${rel}: no rate menu`);
    assert.ok(!src.includes('Turn on at 2 Hz'), `${rel}: no Turn on at 2 Hz`);
    assert.ok(!/bus time|loop time/i.test(src.replace(/^\s*(\/\/|\*).*$/gm, '')), `${rel}: the cost is said once, by the Hardware page control`);
  }
  const motor = fnBody(read(WIDGET), 'MotorCurrentTable');
  assert.ok(!/\.set\(/.test(motor), 'the motor current sends nothing itself');
  assert.ok(!/<button\b/.test(motor), 'no button in the motor current hint');
  assert.match(motor, /Turn on the Hardware page's Live readings at/);
  // On the Hardware page itself the hint points to the control at the top of the page, not to "the Hardware page".
  assert.match(motor, /Motor current needs Live readings at \$\{MOTOR_CURRENT_MAX_HZ\} Hz or slower\. Turn them on at the top of this page\./);
  assert.match(read('pages/hardware/HealthSection.tsx'), /<MotorCurrentTable title="Motor current" page \/>/);
});

test('the every-device control is on the Hardware page once, not on the Hubs card', () => {
  assert.equal((read(PAGE).match(/<HwMonitorSwitch\b/g) ?? []).length, 1, 'once on the Hardware page (top right)');
  assert.match(fnBody(read(MONITOR), 'HwMonitorSwitch'), /'Read every device at the chosen rate'/);
});

test('the health cards ask for hub readings only at 1 Hz, never in competition mode or a replay', () => {
  const hook = read('components/diag/useHubSampling.ts');
  assert.match(hook, /const auto = useDiagSettings\(\)\.autoHubSampling;/, 'the switch starts from the setting');
  assert.match(hook, /return \{ live: override \?\? auto, setLive \};/);
  assert.match(hook, /competitionLocal \|\| s\.source === 'replay'/);
  assert.match(hook, /request\(id, \{ scope: 'hubs', hz: HUB_SAMPLING_HZ \}\)/);
  assert.match(hook, /export const HUB_SAMPLING_HZ = 1;/);
  assert.match(read(HEALTH), /useHubSampling\(ref, 'hubsCard'\)/);
  assert.match(read(WIDGET), /useHubSampling\(ref, 'hubHealthWidget'\)/);
  // with hub readings and live readings both off, the Hubs card points at its own switch
  assert.match(read(HEALTH), /connected && !live && !monitorOn && diag && rows\.length > 0/);
  assert.match(read(HEALTH), /Turn on Live hub readings to see each hub's voltage, current, and temperature\./);
});

// C8 (1.9.1): one Live readings control on Health.  The Hubs card's "Live hub readings" switch, the motor current's
// "Turn on at 2 Hz" button, and the separate Rate label became one switch with its rate beside it (enabled only while
// on) and the cost in one short line.  What is sent to the robot stays the same: the switch is the user's scope 'all'
// request (robot/hw.ts set), the health cards' hub-only request stays automatic, and neither is made in competition
// mode or during a replay.  Checked in the source, like the other health wiring tests.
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

test('Health has no other live readings controls: no Live hub readings switch, no Turn on at 2 Hz', () => {
  for (const rel of [WIDGET, HEALTH]) {
    const src = read(rel);
    assert.ok(!src.includes('Live hub readings'), `${rel}: no Live hub readings switch`);
    assert.ok(!src.includes('Turn on at 2 Hz'), `${rel}: no Turn on at 2 Hz`);
    assert.ok(!/<Switch\b/.test(src), `${rel}: no switch of its own`);
    assert.ok(!/bus time|loop time/i.test(src.replace(/^\s*(\/\/|\*).*$/gm, '')), `${rel}: the cost is said once, by the control`);
  }
  const motor = fnBody(read(WIDGET), 'MotorCurrentTable');
  assert.ok(!/\.set\(/.test(motor), 'the motor current sends nothing itself');
  assert.ok(!/<button\b/.test(motor), 'no button in the motor current hint');
});

test('the Hub health card and the Hardware page show the one control', () => {
  assert.match(read(WIDGET), /<div className="diag-widget-bar">\s*<HwMonitorSwitch small \/>/);
  assert.match(read(WIDGET), /import \{ HwMonitorSwitch \} from '\.\/HardwareMonitorWidget';/);
  assert.equal((read(PAGE).match(/<HwMonitorSwitch\b/g) ?? []).length, 1, 'once on the Hardware page (top right)');
  assert.ok(!read(HEALTH).includes('HwMonitorSwitch'), 'not repeated on the Hubs card');
});

test('the health cards still ask for hub readings on their own, never in competition mode or a replay', () => {
  const hook = read('components/diag/useHubSampling.ts');
  assert.match(hook, /const live = useDiagSettings\(\)\.autoHubSampling;/);
  assert.match(hook, /competitionLocal \|\| s\.source === 'replay'/);
  assert.match(hook, /request\(id, \{ scope: 'hubs', hz: HUB_SAMPLING_HZ \}\)/);
  assert.match(hook, /export const HUB_SAMPLING_HZ = 1;/);
  assert.match(read(HEALTH), /useHubSampling\(ref, 'hubsCard'\)/);
  assert.match(read(WIDGET), /useHubSampling\(ref, 'hubHealthWidget'\)/);
  // with hub readings off in Settings and live readings off, the Hubs card points at the one control
  assert.match(read(HEALTH), /connected && !live && !monitorOn && diag && rows\.length > 0/);
  assert.match(read(HEALTH), /Turn on live readings \(top right\) to see each hub's voltage, current, and temperature\./);
});

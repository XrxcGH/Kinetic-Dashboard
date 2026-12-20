// FTC constants gathered into shared/program/ftc.ts and shared/platform/ftc-rc.ts (item 12 plan P3): every old export
// keeps its exact value (a snapshot of 1.9.7), and each is now read from the FTC modules.  No UI change: the values are
// the ones every page already showed.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as FTC from '../../shared/program/ftc.ts';
import * as RC from '../../shared/platform/ftc-rc.ts';
import { DEFAULT_PORT, DEFAULT_ROBOT_HOST, FALLBACK_PORT, MATCH_RULES } from '../../shared/protocol.ts';
import { GENERIC_RESULTS, NO_SEASON_TIMING } from '../../shared/season.ts';
import { DEFAULT_ROBOT_SIZE_IN } from '../../src/lib/fieldDefaults.ts';
import * as Power from '../../src/robot/powerLimits.ts';

const src = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('protocol: ports, host, and match rules keep their values and come from the FTC modules', () => {
  assert.equal(DEFAULT_PORT, 5810);
  assert.equal(FALLBACK_PORT, 5812);
  assert.equal(DEFAULT_ROBOT_HOST, '192.168.43.1');
  assert.deepEqual(MATCH_RULES, { telemetry: 'R704', wireless: 'R904' });
  assert.equal(DEFAULT_PORT, RC.FTC_RC_PORTS.default);
  assert.equal(FALLBACK_PORT, RC.FTC_RC_PORTS.fallback);
  assert.equal(DEFAULT_ROBOT_HOST, RC.FTC_RC_DEFAULT_HOST);
  assert.equal(MATCH_RULES, FTC.FTC_MATCH_RULES);
});

test('season: no-pack timing and result words are unchanged', () => {
  assert.deepEqual(NO_SEASON_TIMING, {
    autoS: 30,
    transitionS: 0,
    teleopS: 120,
    totalS: 150,
    cues: [{ id: 'endgame', label: 'Endgame', phase: 'teleop', kind: 'teleop', remainingS: 20, atS: 130, style: 'endgame' }],
    periods: [
      { id: 'auto', label: 'Autonomous', kind: 'auto', startS: 0, endS: 30, seconds: 30, driverControl: false, penalized: false },
      { id: 'teleop', label: 'TeleOp', kind: 'teleop', startS: 30, endS: 150, seconds: 120, driverControl: true, penalized: false },
    ],
  });
  assert.ok(Object.isFrozen(NO_SEASON_TIMING) && Object.isFrozen(NO_SEASON_TIMING.cues) && Object.isFrozen(NO_SEASON_TIMING.periods[0]));
  assert.deepEqual(GENERIC_RESULTS, [
    { id: 'score', label: 'Score', symbol: '✓', tone: 'ok', hit: true },
    { id: 'high', label: 'High', symbol: '↑', tone: 'warn', hit: false },
    { id: 'low', label: 'Low', symbol: '↓', tone: 'warn', hit: false },
    { id: 'miss', label: 'Miss', symbol: '✕', tone: 'err', hit: false },
  ]);
  assert.ok(Object.isFrozen(GENERIC_RESULTS));
  assert.notEqual(GENERIC_RESULTS[0], FTC.FTC_GENERIC_RESULTS[0], 'the season list is its own copy');
});

test('field and robot: the default robot size is the FTC limit', () => {
  assert.equal(DEFAULT_ROBOT_SIZE_IN, 18);
  assert.equal(DEFAULT_ROBOT_SIZE_IN, FTC.FTC_DEFAULT_ROBOT_SIZE_IN);
});

test('power limits, battery thresholds, and Robot health defaults are unchanged', () => {
  const snapshot = {
    BATTERY_LOW: 12,
    BATTERY_WARN: 12.6,
    BROWNOUT_V: 9,
    HUB_MIN_INPUT_V: 8,
    HUB_LED_ORANGE_V: 7,
    HUB_GAP_V: 0.5,
    MOTOR_BAR_MAX_A: 10,
    HUB_FIRMWARE_FLOOR: '1.8.2',
    NO_BATTERY_V: 0.5,
  };
  for (const [k, v] of Object.entries(snapshot)) assert.equal(Power[k], v, k);
  assert.deepEqual(Power.DIAG_SETTING_DEFAULTS, { motorWarnAmps: 8, testerLimitAmps: 8, autoHubSampling: true });
  assert.deepEqual(Power.MOTOR_WARN_AMPS_RANGE, { min: 1, max: 15 });
  assert.deepEqual(Power.TESTER_LIMIT_AMPS_RANGE, { min: 0.1, max: 15 });
  assert.equal(Power.batteryLevel(11.9), 'low');
  assert.equal(Power.batteryLevel(12), 'warn');
  assert.equal(Power.batteryLevel(12.6), 'good');
  assert.equal(Power.BATTERY_LOW, FTC.FTC_BATTERY.low);
  assert.equal(Power.BATTERY_WARN, FTC.FTC_BATTERY.warn);
  assert.equal(Power.BROWNOUT_V, RC.FTC_RC_POWER.brownoutV);
  assert.equal(Power.HUB_FIRMWARE_FLOOR, RC.FTC_RC_POWER.hubFirmwareFloor);
  assert.deepEqual(Power.DIAG_SETTING_DEFAULTS, RC.FTC_RC_DIAG_DEFAULTS);
});

test('connection presets: the same three addresses, read from the platform module', () => {
  assert.deepEqual(RC.FTC_RC_ADDRESS_PRESETS, [
    { id: 'hub', addr: '192.168.43.1', label: 'Control Hub', hint: 'Robot Wi-Fi', menuLabel: 'Control Hub Wi-Fi' },
    { id: 'phone', addr: '192.168.49.1', label: 'Phone Robot Controller', hint: 'Wi-Fi Direct', menuLabel: 'Phone Robot Controller (Wi-Fi Direct)' },
    { id: 'sim', addr: 'localhost', label: 'Simulator', hint: 'On this laptop', menuLabel: 'Simulator on this laptop' },
  ]);
  // robot/selectors.ts pulls in the robot store, so its ROBOT_HOSTS is checked in its source: the list itself.
  assert.match(src('src/robot/selectors.ts'), /\nexport const ROBOT_HOSTS = FTC_RC_ADDRESS_PRESETS;\n/);
});

test('Settings > Network: the robot-name team pattern is unchanged and read from the platform module', () => {
  assert.equal(RC.FTC_RC_ROBOT_NAME_TEAM.source, '^(\\d{1,6})-RC$');
  assert.equal(RC.FTC_RC_ROBOT_NAME_TEAM.flags, '');
  assert.equal(RC.FTC_RC_ROBOT_NAME_TEAM.exec('12345-RC')?.[1], '12345');
  assert.equal(RC.FTC_RC_ROBOT_NAME_TEAM.exec('12345-rc'), null);
  assert.equal(RC.FTC_RC_ROBOT_NAME_TEAM.exec('1234567-RC'), null);
  const net = src('src/pages/settings/NetworkTab.tsx');
  assert.match(net, /FTC_RC_ROBOT_NAME_TEAM\.exec\(robotName \?\? ''\)/);
  assert.doesNotMatch(net, /-RC\$\//, 'no second copy of the pattern');
});

test('the FTC modules are plain data with no imports', () => {
  for (const rel of ['shared/program/ftc.ts', 'shared/platform/ftc-rc.ts']) assert.doesNotMatch(src(rel), /^import /m, rel);
  assert.equal(FTC.FTC_PROGRAM_ID, 'ftc');
  assert.equal(FTC.FTC_PACK_PROGRAM, 'FTC');
  assert.equal(RC.FTC_RC_PLATFORM_ID, 'ftc-rc');
});

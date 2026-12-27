// One battery rule set (1.9.13, audit M3): robot/powerLimits.ts batteryLevel with
// hysteresis and a card's own limits, the under-load status, the one wording table (BATTERY_TEXT), the level tracker
// the status bar, the Battery card, and Test Day share, and lib/format.ts legendDecimals (audit L43).
// Pure modules, loaded directly.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BATTERY_HYSTERESIS_V,
  BATTERY_LIMITS,
  BATTERY_LOW,
  BATTERY_TEXT,
  BATTERY_WARN,
  BROWNOUT_V,
  batteryLevel,
  batteryLevelTracker,
  batteryStatus,
  isDefaultBatteryLimits,
} from '../src/robot/powerLimits.ts';
import { formatNumber, legendDecimals, unitsInLabel } from '../src/lib/format.ts';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

test('the limits and the one wording table (Good, Getting low, Low: charge it; Replace is retired)', () => {
  assert.equal(BATTERY_WARN, 12.6);
  assert.equal(BATTERY_LOW, 12);
  assert.equal(BATTERY_HYSTERESIS_V, 0.05);
  assert.deepEqual(BATTERY_LIMITS, { warnBelow: 12.6, errBelow: 12 });
  assert.deepEqual(
    Object.fromEntries(Object.entries(BATTERY_TEXT).map(([k, v]) => [k, `${v.icon} ${v.word} (${v.tone})`])),
    {
      good: '✓ Good (ok)',
      warn: '! Getting low (warn)',
      low: '✕ Low: charge it (err)',
      load: '• Under load (off)',
      brownout: '✕ Possible brownout (err)',
      old: '• Not live (off)',
    },
  );
  for (const v of Object.values(BATTERY_TEXT)) assert.doesNotMatch(v.word, /Replace/);
});

test('batteryLevel without a last level: the raw limits', () => {
  assert.equal(batteryLevel(11.99), 'low');
  assert.equal(batteryLevel(12), 'warn');
  assert.equal(batteryLevel(12.59), 'warn');
  assert.equal(batteryLevel(12.6), 'good');
});

test('hysteresis: worse at once, better only 0.05 V past the limit (12.58 to 12.61 stays warn, 12.65 is good)', () => {
  assert.equal(batteryLevel(12.61, 'warn'), 'warn');
  assert.equal(batteryLevel(12.64, 'warn'), 'warn');
  assert.equal(batteryLevel(12.65, 'warn'), 'good');
  assert.equal(batteryLevel(12.59, 'good'), 'warn', 'a drop below the limit shows at once');
  assert.equal(batteryLevel(12.04, 'low'), 'low');
  assert.equal(batteryLevel(12.05, 'low'), 'warn');
  assert.equal(batteryLevel(12.7, 'low'), 'good', 'a fresh battery after a low one');
  assert.equal(batteryLevel(11.5, 'good'), 'low');
  // A sequence wandering around 12.6 V (the simulator's noise) settles and does not flap.
  const t = batteryLevelTracker();
  const seen = [12.62, 12.58, 12.61, 12.59, 12.62, 12.6, 12.63, 12.59].map((v) => t.level(v));
  assert.deepEqual(seen, ['good', 'warn', 'warn', 'warn', 'warn', 'warn', 'warn', 'warn']);
  assert.equal(t.level(12.65), 'good');
  assert.equal(t.peek(), 'good');
  t.reset();
  assert.equal(t.peek(), null);
});

test("a card's own limits get the same hysteresis around its own limits", () => {
  const own = { warnBelow: 13, errBelow: 12.5 };
  assert.equal(isDefaultBatteryLimits(own), false);
  assert.equal(isDefaultBatteryLimits({ warnBelow: 12.6, errBelow: 12 }), true);
  const t = batteryLevelTracker(own);
  assert.deepEqual([12.98, 13.02, 13.04, 13.05].map((v) => t.level(v)), ['warn', 'warn', 'warn', 'good']);
  assert.equal(batteryLevel(12.52, 'low', own), 'low');
  assert.equal(batteryLevel(12.55, 'low', own), 'warn');
});

test('while an OpMode runs, a battery that was low at rest keeps its word; with no reading at rest it is only under load', () => {
  assert.equal(batteryStatus(11.4, true, 'low'), 'low');
  assert.equal(batteryStatus(12.2, true, 'warn'), 'warn');
  assert.equal(batteryStatus(9, true, 'low'), 'brownout');
  assert.equal(batteryStatus(11.4, true, null), 'load');
  assert.equal(batteryStatus(11.4, false, null), 'load', 'the connection was lost before any reading at rest');
});

test('under load: neutral while an OpMode runs, red only at or below 9 V (or a lower card Low limit)', () => {
  assert.equal(BROWNOUT_V, 9);
  assert.equal(batteryStatus(12.48, true, 'good'), 'load');
  assert.equal(batteryStatus(9.01, true, 'good'), 'load');
  assert.equal(batteryStatus(9, true, 'good'), 'brownout');
  assert.equal(batteryStatus(11.5, false, 'low'), 'low', 'at rest: the level');
  assert.equal(batteryStatus(7, true, 'good', { warnBelow: 7.5, errBelow: 6 }), 'load', 'a 6 V card: brownout at its own Low');
  assert.equal(batteryStatus(6, true, 'good', { warnBelow: 7.5, errBelow: 6 }), 'brownout');
});

test('the status bar, the Battery card, and Test Day read one shared level; the level freezes while an OpMode runs', () => {
  const sel = read('robot/selectors.ts');
  assert.match(sel, /const sharedLevel = batteryLevelTracker\(\);/);
  assert.match(sel, /return atRest \? sharedLevel\.level\(volts\) : sharedLevel\.peek\(\);/);
  assert.match(sel, /export function useBatteryStatus\(\)/);
  const bar = read('shell/ConnectionBar.tsx');
  assert.match(bar, /const batteryNow = useBatteryStatus\(\);/);
  assert.match(bar, /batteryNow \? BATTERY_TEXT\[batteryNow\.status\] : null/);
  const live = read('pages/testday/LivePanel.tsx');
  assert.match(live, /const battery = useBatteryStatus\(\);/);
  assert.match(live, /\{battery\.status === 'load' \? ' under load' : ''\}/);
  assert.doesNotMatch(live, /toFixed\(2\)/, 'the volts through formatVolts');
  // Test Day's check and Drive Tuning's note use the same words.
  assert.match(read('pages/testday/autoChecks.ts'), /const word = BATTERY_TEXT\[level\]\.word\.toLowerCase\(\);/);
  assert.match(read('pages/drivetuning/pageState.ts'), /BATTERY_TEXT\[status \?\? k\]\.word\.toLowerCase\(\)/);
});

test('legendDecimals: decimals by units (Q7d); other units keep the automatic decimals', () => {
  for (const u of ['ticks/s', 'rpm', 'counts', 'tps', ' Ticks/s ', '(ticks/s)']) assert.equal(legendDecimals(u), 0, u);
  for (const u of ['deg', 'in', 'ms', '%', '°']) assert.equal(legendDecimals(u), 1, u);
  for (const u of ['V', 'A', 's', 'volts']) assert.equal(legendDecimals(u), 2, u);
  for (const u of ['', null, undefined, 'm/s²', 'furlongs']) assert.equal(legendDecimals(u), undefined, String(u));
  assert.equal(unitsInLabel('Measured (ticks/s)'), 'ticks/s');
  assert.equal(unitsInLabel('tx (deg)'), 'deg');
  assert.equal(unitsInLabel('Measured'), null);
  assert.equal(unitsInLabel(undefined), null);
  // The audit's legends: 1.813 ticks/s prints "2", 3.316 deg prints "3.3", -10.151 deg prints "-10.2".
  assert.equal(formatNumber(1.813, legendDecimals('ticks/s')), '2');
  assert.equal(formatNumber(3.316, legendDecimals('deg')), '3.3');
  assert.equal(formatNumber(-10.151, legendDecimals('deg')), '-10.2');
  const graphs = read('widgets/basic/GraphWidget.tsx');
  assert.match(graphs, /legendDecimals\(typeof metaUnits === 'string' && metaUnits\.trim\(\) \? metaUnits : unitsInLabel\(s\.label\)\)/);
  assert.match(graphs, /formatNumber\(n, decimals\)\.replace\(\/\^-\(0\(\\\.0\+\)\?\)\$\/, '\$1'\)/, 'no "-0" in a legend');
});

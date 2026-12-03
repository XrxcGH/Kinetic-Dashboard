// Servo range finder numbers (components/servoRange.ts; MECHANISM-TOOLS-SPEC §4.8 (e), item 7a A5): positions clamp to
// 0..1 and to the marked range; the fine jog is 0.005 and 0.01; Mark min and Mark max give a range only when min is below
// max; named positions are unique uppercase Java constants (never a keyword); the robot's clamp and PWM range commands
// come in an order KineticDeviceTester accepts at every step; the PWM limits are the tester's; analog feedback maps
// 0 to 3.3 V to 0 to 1.  Generic names only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FEEDBACK_MAX_VOLTS,
  PWM_DEFAULT,
  PWM_US,
  SERVO_JOG_STEPS,
  SERVO_QUICK,
  addPreset,
  clampCommands,
  clampToRange,
  feedbackPosition,
  isPresetName,
  jogPosition,
  markRange,
  normalizePresetName,
  parsePresets,
  posText,
  presetNameProblem,
  presetProblems,
  presetsJava,
  pwmCommands,
  pwmRangeProblem,
  pwmWiderThanDefault,
  rangeFromMarks,
  roundPosition,
  validRange,
} from '../src/components/servoRange.ts';
import { DEVICE_TESTER_CHECKS } from '../shared/protocol.ts';
import { JAVA_KEYWORDS, isJavaIdentifier, setpointNameProblem } from '../src/mechanisms/validate.ts';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------------------------------------ clamp and jog

test('positions stay inside 0 to 1, rounded to 0.001; junk is no position', () => {
  assert.equal(roundPosition(0.12345), 0.123);
  assert.equal(roundPosition(-0.2), 0);
  assert.equal(roundPosition(1.7), 1);
  for (const bad of [NaN, Infinity, '0.5', null, undefined]) assert.equal(roundPosition(bad), null, String(bad));
  assert.equal(posText(0.35), '0.350');
  assert.equal(posText(null), '—');
});

test('commands clamp to the marked range; without one, only to 0 to 1', () => {
  const r = { min: 0.2, max: 0.8 };
  assert.equal(clampToRange(0.1, r), 0.2);
  assert.equal(clampToRange(0.95, r), 0.8);
  assert.equal(clampToRange(0.5, r), 0.5);
  assert.equal(clampToRange(1.4, null), 1);
  assert.equal(clampToRange(-1, undefined), 0);
  // a broken range (min not below max, or outside 0..1) is no range: it never clamps everything to one point
  assert.equal(validRange({ min: 0.6, max: 0.6 }), null);
  assert.equal(validRange({ min: 0.7, max: 0.3 }), null);
  assert.equal(validRange({ min: -0.1, max: 0.5 }), null);
  assert.equal(clampToRange(0.9, { min: 0.7, max: 0.3 }), 0.9);
  for (const q of SERVO_QUICK) assert.ok(clampToRange(q, r) >= r.min && clampToRange(q, r) <= r.max, `quick ${q}`);
});

test('the fine jog is 0.005 and 0.01 and stops at the marked ends', () => {
  assert.deepEqual([...SERVO_JOG_STEPS], [0.005, 0.01]);
  assert.equal(jogPosition(0.5, 0.005, null), 0.505);
  assert.equal(jogPosition(0.5, -0.01, null), 0.49);
  // many small steps stay exact (no 0.30000000000000004)
  let p = 0.3;
  for (let i = 0; i < 20; i++) p = jogPosition(p, 0.005, null);
  assert.equal(p, 0.4);
  assert.equal(jogPosition(0.795, 0.01, { min: 0.2, max: 0.8 }), 0.8, 'stops at max');
  assert.equal(jogPosition(0.2, -0.005, { min: 0.2, max: 0.8 }), 0.2, 'stops at min');
  assert.equal(jogPosition(0.998, 0.01, null), 1);
});

test('Mark min and Mark max give a range only when min is below max, and say what is missing', () => {
  let m = { min: null, max: null };
  assert.equal(rangeFromMarks(m).ok, false);
  m = markRange(m, 'min', 0.1234);
  assert.equal(m.min, 0.123);
  const half = rangeFromMarks(m);
  assert.equal(half.ok, false);
  assert.match(half.why, /Mark max too/);
  m = markRange(m, 'max', 0.87);
  assert.deepEqual(rangeFromMarks(m), { ok: true, range: { min: 0.123, max: 0.87 } });
  const crossed = rangeFromMarks(markRange(m, 'min', 0.9));
  assert.equal(crossed.ok, false);
  assert.match(crossed.why, /must be below max/);
  assert.match(rangeFromMarks({ min: null, max: 0.5 }).why, /Mark min too/);
});

// ------------------------------------------------------------------------------------------------ the robot's clamp

/** KineticDeviceTester.clampCommand: each servoMin / servoMax keeps min below max, or the robot refuses it. */
function robotClamp(cmds, start = null) {
  let c = start;
  for (const [prop, v] of cmds) {
    assert.ok(v >= 0 && v <= 1, `${prop} ${v} in 0..1`);
    let lo = c ? c[0] : 0;
    let hi = c ? c[1] : 1;
    if (prop === 'servoMin') lo = v;
    else hi = v;
    assert.ok(lo < hi, `${prop} ${v}: min ${lo} below max ${hi}`);
    c = [lo, hi];
  }
  return c;
}

test('the clamp commands reach any range from any earlier clamp, one accepted step at a time', () => {
  const starts = [null, [0, 1], [0.1, 0.2], [0.8, 0.9], [0.45, 0.55]];
  const targets = [{ min: 0.1, max: 0.2 }, { min: 0.8, max: 0.95 }, { min: 0, max: 1 }, { min: 0.3, max: 0.31 }];
  for (const s of starts) {
    for (const t of targets) assert.deepEqual(robotClamp(clampCommands(t), s), [t.min, t.max], `${JSON.stringify(s)} -> ${JSON.stringify(t)}`);
    assert.deepEqual(robotClamp(clampCommands(null), s), [0, 1], 'no range: 0 to 1');
  }
});

// ------------------------------------------------------------------------------------------------ named positions

test('preset names are uppercase Java identifiers: never a keyword, never a leading digit', () => {
  for (const ok of ['OPEN', 'CLOSED', 'LOW_BASKET', 'POS2', 'A']) {
    assert.equal(presetNameProblem(ok, []), null, ok);
    assert.ok(isJavaIdentifier(ok), `${ok} is a Java identifier`);
    assert.equal(setpointNameProblem(ok), null, `${ok} is also a wizard setpoint name`);
  }
  for (const bad of ['', '2OPEN', 'open', 'LOW BASKET', 'LOW-BASKET', '_OPEN', 'ÖFFNEN', 'OPEN$']) {
    assert.ok(presetNameProblem(bad, []), `${JSON.stringify(bad)} is refused`);
  }
  // every Java keyword is lowercase (or _), so no keyword passes the rule even when typed in capitals and normalized
  for (const k of JAVA_KEYWORDS) {
    assert.ok(presetNameProblem(k, []), `keyword ${k} is refused`);
    const n = normalizePresetName(k);
    if (!presetNameProblem(n, [])) assert.ok(isJavaIdentifier(n) && !JAVA_KEYWORDS.has(n), `${k} -> ${n} is a usable identifier`);
  }
});

test('typed names are normalized to constants; a name used twice on one servo is refused', () => {
  assert.equal(normalizePresetName('  low basket '), 'LOW_BASKET');
  assert.equal(normalizePresetName('lowBasket'), 'LOW_BASKET');
  assert.equal(normalizePresetName('high-chamber'), 'HIGH_CHAMBER');
  assert.equal(normalizePresetName('open'), 'OPEN');
  assert.match(presetNameProblem('OPEN', ['OPEN']), /already a position/);
  let list = [];
  let r = addPreset(list, 'open', 0.42);
  assert.ok(r.ok);
  list = r.presets;
  assert.deepEqual(list, [{ name: 'OPEN', value: 0.42 }]);
  r = addPreset(list, 'Open', 0.1);
  assert.equal(r.ok, false, 'OPEN again (any case) is refused');
  r = addPreset(list, '2 open', 0.1);
  assert.equal(r.ok, false);
  r = addPreset(list, 'closed', 0.87654);
  assert.ok(r.ok);
  assert.deepEqual(r.presets.at(-1), { name: 'CLOSED', value: 0.877 });
  const names = r.presets.map((p) => p.name);
  assert.equal(new Set(names).size, names.length, 'unique');
});

test('each preset says what is wrong: a bad or repeated name, or a value outside the marked range', () => {
  const list = [
    { name: 'OPEN', value: 0.3 },
    { name: 'OPEN', value: 0.5 },
    { name: 'wide', value: 0.5 },
    { name: 'FAR', value: 0.95 },
  ];
  const p = presetProblems(list, { min: 0.2, max: 0.8 });
  assert.equal(p[0], null);
  assert.match(p[1], /already a position/);
  assert.match(p[2], /capital letters/);
  assert.match(p[3], /outside the marked range \(0\.200 to 0\.800\)/);
  assert.equal(presetProblems([{ name: 'FAR', value: 0.95 }], null)[0], null, 'no range: anything from 0 to 1');
  assert.deepEqual(parsePresets([{ name: 'A', value: 0.1 }, { name: 3, value: 1 }, null, { name: 'B', value: NaN }, 'x']), [{ name: 'A', value: 0.1 }]);
  assert.deepEqual(parsePresets('junk'), []);
});

test('Copy as Java: the range and the named positions as constants; the servo name only in a comment', () => {
  const text = presetsJava('claw "front"\nx', { min: 0.12, max: 0.87 }, [
    { name: 'OPEN', value: 0.3 },
    { name: 'bad name', value: 0.5 },
  ]);
  assert.equal(
    text,
    [
      '// Servo "claw "front" x": positions from the Kinetic range finder (0 to 1, commanded).',
      'public static final double MIN_POSITION = 0.120;',
      'public static final double MAX_POSITION = 0.870;',
      'public static final double OPEN = 0.300;',
      '',
    ].join('\n'),
  );
});

// ------------------------------------------------------------------------------------------------ PWM range

test('the PWM limits are the tester’s; a range is checked before it is sent', () => {
  assert.equal(PWM_US.min, DEVICE_TESTER_CHECKS.pwmMinUs);
  assert.equal(PWM_US.max, DEVICE_TESTER_CHECKS.pwmMaxUs);
  assert.deepEqual(PWM_DEFAULT, { low: 600, high: 2400 });
  assert.equal(pwmRangeProblem(PWM_DEFAULT), null);
  assert.equal(pwmRangeProblem({ low: 500, high: 2500 }), null);
  assert.match(pwmRangeProblem({ low: 400, high: 2400 }), /500 to 2,500/);
  assert.match(pwmRangeProblem({ low: 600, high: 2600 }), /500 to 2,500/);
  assert.match(pwmRangeProblem({ low: 1500, high: 1500 }), /below/);
  assert.match(pwmRangeProblem({ low: NaN, high: 2400 }), /both ends/);
  assert.equal(pwmWiderThanDefault({ low: 500, high: 2400 }), true);
  assert.equal(pwmWiderThanDefault({ low: 700, high: 2300 }), false);
});

test('the PWM commands keep low below high at each step (the robot refuses otherwise), and skip unchanged ends', () => {
  const apply = (from, cmds) => {
    let r = { ...from };
    for (const [prop, v] of cmds) {
      r = prop === 'pwmLow' ? { ...r, low: v } : { ...r, high: v };
      assert.ok(r.low < r.high, `${prop} ${v}`);
    }
    return r;
  };
  const cases = [
    [PWM_DEFAULT, { low: 500, high: 2500 }],
    [{ low: 500, high: 900 }, { low: 1000, high: 2000 }],
    [{ low: 2000, high: 2500 }, { low: 500, high: 1000 }],
    [PWM_DEFAULT, { low: 600, high: 2500 }],
  ];
  for (const [from, to] of cases) assert.deepEqual(apply(from, pwmCommands(from, to)), to);
  assert.deepEqual(pwmCommands(PWM_DEFAULT, { low: 600, high: 2500 }), [['pwmHigh', 2500]]);
  assert.deepEqual(pwmCommands(PWM_DEFAULT, PWM_DEFAULT), []);
});

// ------------------------------------------------------------------------------------------------ feedback

test('analog feedback: 0 to 3.3 V is 0 to 1; no reading, no position', () => {
  assert.equal(FEEDBACK_MAX_VOLTS, 3.3);
  assert.equal(feedbackPosition(1.65), 0.5);
  assert.equal(feedbackPosition(0), 0);
  assert.equal(feedbackPosition(3.6), 1);
  assert.equal(feedbackPosition(undefined), null);
  assert.equal(feedbackPosition('1.2'), null);
});

// ------------------------------------------------------------------------------------------------ the module

test('the module is pure (relative .ts runtime imports only) and generic', () => {
  const src = read('src/components/servoRange.ts');
  for (const m of src.matchAll(/^import (?!type )[^;]*from '([^']+)'/gm)) assert.match(m[1], /^\.\.?\/.*\.ts$/, m[1]);
  assert.doesNotMatch(src, /\bfrom 'react'|useRobot|document\.|window\./);
  for (const rel of ['src/components/servoRange.ts', 'src/components/ServoRangeFinder.tsx', 'src/components/servoRange.css']) {
    assert.ok(!/\b38063\b/.test(read(rel)), rel);
  }
});

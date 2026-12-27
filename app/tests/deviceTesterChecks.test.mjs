// Device Tester checks and servo setup (7a L5, MECHANISM-TOOLS-SPEC §4.8 (d), (e), (g), T28 robot side): the hwSet props
// in protocol.ts, the robot library's KineticDeviceTester.java, and ClientCommands' "hwSet needs prop" text list the same
// props; the check limits, result texts, and topic agree; and the pair-nudge helpers. KineticDeviceTester is in ftc/,
// which the library tests cannot load without the FTC SDK, so its constants are read from the source here.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEVICE_TESTER_CHECKS,
  PAIR_NUDGE_STATUSES,
  SIGN_CHECK_RESULTS,
  TESTER_PAIR_RESULT_TOPIC,
  pairNudgeName,
  pairNudgeStatus,
  testerTopic,
} from '../shared/protocol.ts';

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const tester = read('robot/src/com/kinetic/ftc/KineticDeviceTester.java');
const commands = read('robot/src/com/kinetic/core/ClientCommands.java');
const protocol = read('app/shared/protocol/client.ts');

/** The value after `NAME = ` in a Java constant declaration (several may share one statement). */
function javaConst(name) {
  const m = new RegExp(`\\b${name} = ([^,;]+)[,;]`).exec(tester);
  assert.ok(m, `KineticDeviceTester declares ${name}`);
  return m[1].trim();
}

/** The string a Java expression of concatenated literals spells ("a" + "b"). */
function concat(expr) {
  return [...expr.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('');
}

/** The props of a "..., x, or y" list. */
function propList(text) {
  return text.replace(/, or /, ', ').split(',').map((s) => s.trim()).filter(Boolean);
}

/** The HwSetCmd.prop union in protocol/client.ts. */
function hwSetProps() {
  const m = /export interface HwSetCmd \{[\s\S]*?prop:([\s\S]*?);/.exec(protocol);
  assert.ok(m, 'protocol/client.ts declares HwSetCmd.prop');
  return [...m[1].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]);
}

test('protocol.ts, the Device Tester, and ClientCommands list the same hwSet props', () => {
  const union = hwSetProps();
  const testerProps = propList(concat(/static final String PROPS = ([\s\S]*?);/.exec(tester)[1]));
  const commandsText = concat(/"hwSet needs prop: ([\s\S]*?)\);/.exec(commands)[0].replace(/\);$/, ''));
  assert.ok(commandsText.startsWith('hwSet needs prop: '), commandsText);
  const commandsProps = propList(commandsText.slice('hwSet needs prop: '.length));
  const sorted = (a) => [...a].sort();
  assert.deepEqual(sorted(testerProps), sorted(union));
  assert.deepEqual(sorted(commandsProps), sorted(union));
  for (const p of ['signCheck', 'pairNudge', 'servoMin', 'servoMax', 'pwmLow', 'pwmHigh', 'pwmEnable', 'watch']) {
    assert.ok(union.includes(p), `HwSetCmd.prop has ${p}`);
    assert.match(tester, new RegExp(`"${p}"`), `the tester handles ${p}`);
  }
});

test('DEVICE_TESTER_CHECKS equals the Device Tester constants', () => {
  const c = DEVICE_TESTER_CHECKS;
  const num = (name) => Number(javaConst(name));
  assert.equal(num('SIGN_MIN_POWER'), c.signMinPower);
  assert.equal(num('SIGN_MAX_POWER'), c.signMaxPower);
  assert.equal(num('SIGN_MS'), c.signMs);
  assert.equal(num('MIN_TICKS'), c.minTicks);
  assert.equal(num('STALL_AMPS'), c.stallAmps);
  assert.equal(num('PAIR_MIN_POWER'), c.pairMinPower);
  assert.equal(num('PAIR_MAX_POWER'), c.pairMaxPower);
  assert.equal(num('PAIR_MS'), c.pairMs);
  assert.equal(num('PAIR_TICKS'), c.divergeTicks);
  assert.equal(num('PAIR_FRACTION'), c.divergeFraction);
  assert.equal(num('PWM_MIN_US'), c.pwmMinUs);
  assert.equal(num('PWM_MAX_US'), c.pwmMaxUs);
  // the spec's ranges (§4.8 d, e): sign check 0.15 to 0.25 power for 250 to 400 ms; SDK default PWM 600 to 2,400 µs
  assert.ok(c.signMinPower >= 0.15 && c.signMaxPower <= 0.25 && c.signMs >= 250 && c.signMs <= 400);
  assert.ok(c.pwmMinUs <= c.pwmDefaultLowUs && c.pwmDefaultHighUs <= c.pwmMaxUs);
  assert.equal(c.pwmDefaultLowUs, 600);
  assert.equal(c.pwmDefaultHighUs, 2400);
});

test('the result texts and the pair topic match the Device Tester', () => {
  const sign = ['SIGN_OK', 'SIGN_REVERSED', 'NO_CHANGE', 'SIGN_STALLED'].map((n) => concat(javaConst(n)));
  assert.deepEqual(sign, [...SIGN_CHECK_RESULTS]);
  const pair = ['PAIR_OK', 'PAIR_DIVERGED', 'PAIR_OPPOSITE', 'NO_CHANGE'].map((n) => concat(javaConst(n)));
  assert.deepEqual(pair, [...PAIR_NUDGE_STATUSES]);
  assert.equal(concat(javaConst('PAIR_TOPIC')), TESTER_PAIR_RESULT_TOPIC);
  assert.equal(TESTER_PAIR_RESULT_TOPIC, 'Tester/Pair/Result');
  // the per-motor topic the tester builds is the one testerTopic names
  assert.match(tester, /return "Tester\/" \+ motor \+ "\/SignCheck";/);
  assert.equal(testerTopic('lift', 'SignCheck'), 'Tester/lift/SignCheck');
});

test('pairNudgeName joins the two names with a line break', () => {
  assert.equal(pairNudgeName('liftLeft', 'liftRight'), 'liftLeft\nliftRight');
  // the tester splits on the one line break
  assert.match(tester, /name\.indexOf\('\\n'\)/);
});

test('pairNudgeStatus reads the status before ": "', () => {
  assert.equal(pairNudgeStatus('ok: liftLeft moved 182 and liftRight 176 ticks together'), 'ok');
  assert.equal(pairNudgeStatus('diverged: liftLeft moved 40 and liftRight 2 ticks; stopped after 0.08 s'), 'diverged');
  assert.equal(
    pairNudgeStatus('opposite: a moved 15 and b -6 ticks, in opposite directions (stopped after 0.06 s); reverse one'),
    'opposite',
  );
  assert.equal(pairNudgeStatus('no encoder change: a moved 1 and b 0 ticks'), 'no encoder change');
  assert.equal(pairNudgeStatus('ok'), 'ok');
  assert.equal(pairNudgeStatus(''), null);
  assert.equal(pairNudgeStatus(undefined), null);
  assert.equal(pairNudgeStatus(null), null);
  assert.equal(pairNudgeStatus('Stopped: something else'), null);
});

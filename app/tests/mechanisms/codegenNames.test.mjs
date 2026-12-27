// Generated code names (MECHANISM-TOOLS-SPEC §4.2.1 and the "any FTC team" rule): no team names in the generated text,
// Java keywords and bad identifiers refused, and every device name escaped as a Java string.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateMechanism } from '../../src/mechanisms/codegen.ts';
import { javaString, mechanismClassName } from '../../src/mechanisms/java/javaText.ts';
import { JAVA_KEYWORDS } from '../../src/mechanisms/validate.ts';
import { EXAMPLES, exampleLift } from './codegenExamples.mjs';

const TEAM_TOKENS = /\b(18233|38063)\b|BioBuzz|DECODE|INTO THE DEEP|limelight-field-centric|better-positioning/i;

test('the generated code holds no team names (only the names the setup gives it)', () => {
  for (const [name, make] of Object.entries(EXAMPLES)) {
    const r = generateMechanism(name, make(), { date: '2026-12-05' });
    assert.ok(r.ok, name);
    assert.doesNotMatch(r.text, TEAM_TOKENS, name);
    // the only quoted strings are the device names and the mechanism (topic) name
    const strings = [...r.text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
    const allowed = new Set([name, ...make().motors.map((x) => x.name), make().limitSwitch, make().units,
      'V', 'V/(in/s)', 'V/(in/s^2)', 'V/in', 'V/(in*s)', 'V/(deg/s)', 'V/(deg/s^2)', 'V/deg', 'V/(deg*s)',
      'V/(ticks/s)', 'V/(ticks/s^2)', 'V/ticks', 'gain']);
    for (const s of strings) assert.ok(allowed.has(s), `${name}: unexpected string "${s}"`);
  }
});

test('Java keywords are refused as mechanism names', () => {
  for (const kw of ['class', 'int', 'new', 'enum', 'var', 'record', 'true', 'null', '_']) {
    assert.ok(JAVA_KEYWORDS.has(kw), kw);
    const r = generateMechanism(kw, exampleLift(), { date: '2026-12-05' });
    assert.equal(r.ok, false, kw);
    assert.ok(r.errors.some((e) => /keyword/.test(e)), `${kw}: ${r.errors.join(' ')}`);
  }
});

test('names that are not Java identifiers are refused with a readable reason', () => {
  for (const [bad, why] of [['Lift Arm', /spaces/], ['3Lift', /digit/], ['', /name/], ['Lift-2', /letters, digits/]]) {
    const r = generateMechanism(bad, exampleLift(), { date: '2026-12-05' });
    assert.equal(r.ok, false, bad);
    assert.ok(r.errors.some((e) => why.test(e)), `${JSON.stringify(bad)}: ${r.errors.join(' ')}`);
  }
});

test('bad setpoint names and a bad package are refused', () => {
  const m = exampleLift();
  m.setpoints = [{ name: 'high', value: 10 }];
  const r = generateMechanism('Lift', m, { date: '2026-12-05' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /capital letters/.test(e)));
  const p = generateMechanism('Lift', exampleLift(), { date: '2026-12-05', packageName: 'org.first.class' });
  assert.equal(p.ok, false);
  assert.ok(p.errors.some((e) => /package/.test(e)));
});

test('class names: capital first letter, "Mechanism" added once', () => {
  assert.equal(mechanismClassName('Lift'), 'LiftMechanism');
  assert.equal(mechanismClassName('intakeArm'), 'IntakeArmMechanism');
  assert.equal(mechanismClassName('LiftMechanism'), 'LiftMechanism');
  const r = generateMechanism('wrist', { ...EXAMPLES.Arm() }, { date: '2026-12-05' });
  assert.ok(r.ok);
  assert.equal(r.fileName, 'WristMechanism.java');
  assert.match(r.text, /^public class WristMechanism \{$/m);
  assert.match(r.text, /new KineticMechanismControl\("wrist", KineticMechanismControl\.Type\.ARM\)/);
});

test('device names are escaped as Java strings', () => {
  assert.equal(javaString('liftLeft'), '"liftLeft"');
  assert.equal(javaString('a"b\\c'), '"a\\"b\\\\c"');
  assert.equal(javaString('tab\there\nnew'), '"tab\\there\\nnew"');
  assert.equal(javaString('bell\u0007'), '"bell\\u0007"');
  const m = exampleLift();
  m.motors[0].name = 'left "lift" motor';
  const r = generateMechanism('Lift', m, { date: '2026-12-05' });
  assert.ok(r.ok);
  assert.match(r.text, /MOTOR = "left \\"lift\\" motor"/);
});

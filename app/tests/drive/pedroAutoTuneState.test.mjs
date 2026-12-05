// Unit tests for src/tuning/drive/pedroAutoTune.ts (item 10 S40; DRIVE-TUNING-SPEC §5.3): the per-procedure result-key
// maps onto the Pedro 3 target map, the session reducer (step cards, the "cannot stop" red card, STOP), the inputs form,
// and the procedure drift check against shared/pedroFingerprints.json.  No upstream procedure code is used here: the
// fingerprint tests run on small synthetic sources.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PEDRO_FINGERPRINT_RULE,
  PEDRO_FINGERPRINTS,
  PEDRO_IDLE_SESSION,
  pedroNoStopSteps,
  pedroProcedures,
  checkPedroProcedure,
  mapPedroResults,
  pedroCodeText,
  pedroDriftWarning,
  pedroFingerprint,
  pedroInputDefaults,
  pedroInputErrors,
  pedroProcedureFor,
  pedroSessionReduce,
  pedroStepCannotStop,
  pedroStopPlan,
} from '../../src/tuning/drive/pedroAutoTune.ts';
import { pedro3Targets } from '../../src/tuning/drive/profiles/pedro3.ts';

const TARGET_IDS = new Set(pedro3Targets.map((t) => t.id));

// ------------------------------------------------------------------------------------------------ key maps

test('every key map target is a Pedro 3 target, and procedure kinds, names, and files are unique', () => {
  for (const p of pedroProcedures) {
    for (const [key, rule] of Object.entries(p.keys)) {
      if ('target' in rule) assert.ok(TARGET_IDS.has(rule.target), `${p.pedroName}: ${key} → ${rule.target} is not in profiles/pedro3.ts`);
    }
  }
  for (const field of ['kind', 'pedroName', 'file']) {
    const values = pedroProcedures.map((p) => p[field]);
    assert.equal(new Set(values).size, values.length, `duplicate ${field}`);
  }
});

test('Foresight results map all 17 numbers, including the label keys with spaces', () => {
  const results = {
    maxAchievableForwardVelocity: '62.97',
    maxAchievableStrafeVelocity: '52.77',
    naturalForwardDeceleration: '31.24',
    naturalStrafeDeceleration: '61.53',
    headingBrakingLinearCoefficient: '0.0440',
    headingBrakingQuadraticCoefficient: '0.00506',
    'heading kP': '4.363',
    forwardBrakingLinearCoefficient: '0.0855',
    forwardBrakingQuadraticCoefficient: '7.87E-4',
    strafeBrakingLinearCoefficient: '0.0378',
    strafeBrakingQuadraticCoefficient: '0.00167',
    'forwardTranslational Primary kP': '0.2195',
    'forwardTranslational Secondary kP': '0.0811',
    'strafeTranslational Primary kP': '0.2626',
    'strafeTranslational Secondary kP': '0.0970',
    'coast kV': '0.01709',
    'brake kV': '0.01453',
  };
  const r = mapPedroResults('Foresight Tuner', results);
  assert.equal(r.procedure?.kind, 'foresight');
  assert.equal(r.mapped.length, 17);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.invalid, []);
  const by = Object.fromEntries(r.mapped.map((m) => [m.key, m]));
  assert.equal(by['heading kP'].targetId, 'ForesightConfig.headingFeedback.kP');
  assert.equal(by['heading kP'].value, 4.363);
  assert.equal(by['coast kV'].targetId, 'ForesightConfig.coast.kV');
  assert.equal(by['forwardTranslational Secondary kP'].targetId, 'ForesightConfig.forwardTranslational.secondary');
  assert.equal(by.forwardBrakingQuadraticCoefficient.value, 7.87e-4);
  assert.equal(by.forwardBrakingQuadraticCoefficient.target.call, 'Matrix.diag');
});

test('a NaN, a wrong sign, or an unknown key is never mapped', () => {
  const r = mapPedroResults('Foresight Tuner', { 'heading kP': 'NaN', 'coast kV': '-0.01', naturalForwardDeceleration: 'Infinity', 'new key': '3' });
  assert.deepEqual(r.mapped, []);
  assert.deepEqual(
    r.invalid.map((i) => [i.key, i.reason]),
    [
      ['heading kP', 'Not a finite number, so it is never written.'],
      ['coast kV', 'Must be greater than 0.'],
      ['naturalForwardDeceleration', 'Not a finite number, so it is never written.'],
    ],
  );
  assert.deepEqual(r.unknown, [{ key: 'new key', raw: '3' }]);
});

test('directions map to the target constants; names and statuses are information only', () => {
  const m = mapPedroResults('Mecanum Tuner', { frontLeftName: 'leftFront', frontLeftDirection: 'REVERSE', backRightDirection: 'DcMotorSimple.Direction.FORWARD', frontRightDirection: 'SIDEWAYS' });
  assert.deepEqual(m.mapped.map((x) => [x.targetId, x.value]), [
    ['MecanumConfig.frontLeftDirection', 'REVERSE'],
    ['MecanumConfig.backRightDirection', 'FORWARD'],
  ]);
  assert.deepEqual(m.info, [{ key: 'frontLeftName', raw: 'leftFront' }]);
  assert.deepEqual(m.invalid.map((x) => x.reason), ['Not one of FORWARD or REVERSE.']);

  // Pinpoint: a custom pod type is information (ticksPerUnit carries the value); REVERSED is Pinpoint's own spelling.
  const p = mapPedroResults('Pinpoint Tuner', { name: 'pinpoint', podType: 'Custom', ticksPerUnit: '19.89', xPodDirection: 'REVERSED', xPodOffset: '-3.5' });
  assert.deepEqual(p.mapped.map((x) => [x.targetId, x.value]), [
    ['PinpointConfig.ticksPerUnit', 19.89],
    ['PinpointConfig.xPodDirection', 'REVERSED'],
    ['PinpointConfig.xPodOffset', -3.5],
  ]);
  assert.deepEqual(p.info.map((x) => x.key), ['name', 'podType']);
  assert.deepEqual(mapPedroResults('Pinpoint Tuner', { podType: 'goBILDA_SWINGARM_POD' }).mapped[0].value, 'goBILDA_SWINGARM_POD');

  // Two-wheel pods report REVERSED; the target is an Encoder constant (REVERSE).
  const t = mapPedroResults('Two Wheel Tuner', { xPodDirection: 'REVERSED', yPodDirection: 'FORWARD', logoDirection: 'UP', forwardTicksPerInch: '505.3' });
  assert.deepEqual(t.mapped.map((x) => [x.targetId, x.value]), [
    ['TwoWheelConfig.xPodDirection', 'REVERSE'],
    ['TwoWheelConfig.yPodDirection', 'FORWARD'],
    ['TwoWheelConfig.imu.logo', 'UP'],
  ]);
  assert.deepEqual(t.info.map((x) => x.key), ['forwardTicksPerInch']);

  assert.deepEqual(mapPedroResults('Tests', { Completed: '8' }).info, [{ key: 'Completed', raw: '8' }]);
});

test('a renamed procedure is recognized by its result keys; an unknown one keeps every key raw', () => {
  assert.equal(pedroProcedureFor('My Drive Tuning', ['coast kV', 'heading kP'])?.kind, 'foresight');
  assert.equal(pedroProcedureFor('ForesightTuner')?.kind, 'foresight');
  assert.equal(pedroProcedureFor('three wheel + imu tuner')?.kind, 'threeWheelImu');
  assert.equal(pedroProcedureFor('Custom', ['name']), null, 'one shared key is not enough');
  // ThreeWheel keys without the IMU ones prefer the plain three-wheel map.
  assert.equal(pedroProcedureFor(undefined, ['leftPodY', 'strafePodX', 'turnTicksToRadians'])?.kind, 'threeWheel');
  const r = mapPedroResults('Something Else', { a: '1', b: '2' });
  assert.equal(r.procedure, null);
  assert.deepEqual(r.unknown.map((u) => u.key), ['a', 'b']);
});

// ------------------------------------------------------------------------------------------------ session

const reduce = (events, s = PEDRO_IDLE_SESSION) =>
  events.reduce((acc, e) => pedroSessionReduce(acc, 'phase' in e ? { kind: 'state', state: e } : { kind: 'message', message: e }), s);

test('the session follows the cards and flags steps that cannot stop before they start', () => {
  let s = reduce([
    { phase: 'connecting', host: '192.168.43.1', procedure: 'Foresight Tuner' },
    { phase: 'running', host: '192.168.43.1', procedure: 'Foresight Tuner' },
    { type: 'init', name: 'Foresight Tuner' },
    { type: 'confirm', requestId: 1, title: 'Max Forward Velocity', message: 'Drives forward.' },
  ]);
  assert.equal(s.procedure, 'Foresight Tuner');
  assert.equal(s.card.kind, 'confirm');
  assert.equal(s.card.cannotStop, true);
  assert.deepEqual(pedroStopPlan(s), { abort: true });

  s = reduce([{ type: 'opModeRunning', requestId: 2, canStop: false, name: 'Max Forward Velocity' }], s);
  assert.equal(s.card.kind, 'running');
  assert.equal(s.card.warnNow, false, 'the red card was shown before the step started');
  assert.deepEqual(pedroStopPlan(s), { abort: true });

  // A step Kinetic did not know: warn now, and remember it for the next confirm of that name.
  s = reduce([
    { type: 'confirm', requestId: 3, title: 'Spin Test', message: 'Spins.' },
    { type: 'opModeRunning', requestId: 4, canStop: false, name: 'Spin Test' },
  ], s);
  assert.equal(s.card.warnNow, true);
  assert.deepEqual(s.noStopSteps, ['Spin Test']);
  s = reduce([{ type: 'confirm', requestId: 5, title: 'Spin Test', message: 'Spins again.' }], s);
  assert.equal(s.card.cannotStop, true);

  s = reduce([{ type: 'opModeRunning', requestId: 6, canStop: true, name: 'Hold Test' }], s);
  assert.deepEqual(pedroStopPlan(s), { stopOpMode: 6, abort: true });

  s = reduce([{ type: 'complete', results: { 'heading kP': '4.3' }, resultCode: 'code' }, { phase: 'complete', host: '192.168.43.1' }], s);
  assert.equal(s.card, null);
  assert.deepEqual(s.results, { 'heading kP': '4.3' });
  assert.equal(s.resultCode, 'code');
  assert.deepEqual(s.steps, ['Max Forward Velocity', 'Spin Test', 'Spin Test']);

  // A new connection starts over but keeps the learned step names.
  const next = reduce([{ phase: 'connecting', host: '192.168.43.1' }], s);
  assert.equal(next.results, undefined);
  assert.deepEqual(next.steps, []);
  assert.deepEqual(next.noStopSteps, ['Spin Test']);
});

test('errors and ended connections clear the card', () => {
  const s = reduce([
    { phase: 'running' },
    { type: 'inputs', requestId: 1, fields: [] },
    { type: 'error', message: 'Heading kP is not finite.' },
  ]);
  assert.equal(s.card, null);
  assert.equal(s.error, 'Heading kP is not finite.');
  const e = reduce([{ phase: 'running' }, { type: 'confirm', requestId: 1, title: 'Setup', message: '' }, { phase: 'error', error: 'Lost.' }]);
  assert.equal(e.card, null);
  assert.equal(e.error, 'Lost.');
  assert.equal(reduce([{ phase: 'alreadyConnected' }]).state.phase, 'alreadyConnected');
});

test('every Foresight step is a no-stop step; names match ignoring case and spaces', () => {
  assert.equal(pedroNoStopSteps.length, 10);
  assert.ok(pedroStepCannotStop('max forward  velocity'));
  assert.ok(!pedroStepCannotStop('Hold Test'));
  assert.ok(pedroStepCannotStop('Hold Test', ['Hold Test']));
});

// ------------------------------------------------------------------------------------------------ inputs

const FIELDS = [
  { key: 'name', label: 'HardwareMap Name', type: 'STRING', default: 'pinpoint' },
  { key: 'dist', label: 'Distance', type: 'DOUBLE', min: 12, max: 120 },
  { key: 'trials', label: 'Trials', type: 'INT', min: 1 },
  { key: 'rev', label: 'Reversed', type: 'BOOLEAN' },
  { key: 'pods', label: 'Pod type', type: 'ENUM', options: ['SWING_ARM', 'FOUR_BAR'] },
  { key: 'cap', label: 'Cap', type: 'DOUBLE', max: -1 },
];

test('input defaults use Pedro defaults, then safe starting values inside the bounds', () => {
  assert.deepEqual(pedroInputDefaults(FIELDS), { name: 'pinpoint', dist: 12, trials: 1, rev: false, pods: 'SWING_ARM', cap: -1 });
  assert.deepEqual(pedroInputErrors(FIELDS, pedroInputDefaults(FIELDS)), {});
});

test('input errors follow the types, whole numbers, bounds, and options', () => {
  assert.deepEqual(pedroInputErrors(FIELDS, { name: 3, dist: 200, trials: 1.5, rev: 'yes', pods: 'OTHER', cap: 0 }), {
    name: 'Enter text.',
    dist: 'Use a value from 12 to 120.',
    trials: 'Enter a whole number.',
    rev: 'Choose yes or no.',
    pods: 'Choose one of the options.',
    cap: 'Use a value of at most -1.',
  });
  assert.deepEqual(pedroInputErrors(FIELDS, { name: '', dist: Number.NaN, trials: 0, rev: true, pods: 'FOUR_BAR', cap: -2 }), {
    dist: 'Enter a number.',
    trials: 'Use a value of at least 1.',
  });
});

// ------------------------------------------------------------------------------------------------ drift check

test('the fingerprint file is well formed: rule, hex digests, statuses, and known fixes', () => {
  assert.equal(PEDRO_FINGERPRINTS.rule, PEDRO_FINGERPRINT_RULE);
  assert.equal(PEDRO_FINGERPRINTS.format, 1);
  const files = new Set(pedroProcedures.map((p) => p.file.replace(/\.java$/, '')));
  const seen = new Set();
  for (const [cls, entry] of Object.entries(PEDRO_FINGERPRINTS.procedures)) {
    assert.ok(files.has(cls), `${cls} is not a known procedure file`);
    assert.ok(entry.versions.length > 0);
    for (const v of entry.versions) {
      assert.match(v.sha256, /^[0-9a-f]{64}$/);
      assert.ok(!seen.has(v.sha256), 'one digest, one version');
      seen.add(v.sha256);
      assert.ok(['current', 'older'].includes(v.status));
      assert.ok(v.upstream && v.basis);
      for (const f of v.missing) assert.ok(['nanGuards', 'overrunAbort', 'driftAbort', 'distanceInput'].includes(f));
      assert.equal(v.status === 'current', v.missing.length === 0);
    }
  }
  const older = PEDRO_FINGERPRINTS.procedures.ForesightTuner.versions.find((v) => v.status === 'older');
  assert.deepEqual(older.missing, ['nanGuards', 'overrunAbort', 'driftAbort']);
});

const SAMPLE = [
  '\uFEFFpackage org.example.team.pedro;',
  '',
  'import com.example.Thing;',
  'import static java.lang.Math.*;',
  '',
  '/** A sample procedure. */',
  'public class Sample { // trailing note',
  '    String s = "a  // not a comment";',
  "    char c = '\\'';",
  '    int x = 1 /* inline */ + 2;',
  '}',
  '',
].join('\n');

test('the code text ignores comments, whitespace, line endings, package, and imports, but not code or strings', async () => {
  assert.equal(pedroCodeText(SAMPLE), "publicclassSample{Strings=\"a  // not a comment\";charc='\\'';intx=1+2;}");
  const moved = SAMPLE.replace('org.example.team.pedro', 'org.firstinspires.ftc.teamcode.pedro.procedures').replace('import com.example.Thing;\n', '').replace(/\n/g, '\r\n').replace('// trailing note', '// another note');
  assert.equal(await pedroFingerprint(moved), await pedroFingerprint(SAMPLE));
  assert.notEqual(await pedroFingerprint(SAMPLE.replace('1 /* inline */ + 2', '1 + 3')), await pedroFingerprint(SAMPLE));
  assert.notEqual(await pedroFingerprint(SAMPLE.replace('"a  // not', '"a // not')), await pedroFingerprint(SAMPLE));
  assert.match(await pedroFingerprint(SAMPLE), /^[0-9a-f]{64}$/);
});

test('checkPedroProcedure: an unknown copy, an unknown file, and the warning for an older version', async () => {
  const unknown = await checkPedroProcedure('TeamCode/src/main/java/x/ForesightTuner.java', SAMPLE);
  assert.equal(unknown.procedure, 'ForesightTuner');
  assert.equal(unknown.status, 'unknown');
  assert.equal(pedroDriftWarning('ForesightTuner.java', unknown), null);
  const other = await checkPedroProcedure('C:\\team\\Constants.java', SAMPLE);
  assert.equal(other.procedure, null);
  assert.equal(
    pedroDriftWarning('ForesightTuner.java', { procedure: 'ForesightTuner', sha256: '0'.repeat(64), status: 'older', missing: ['nanGuards', 'overrunAbort', 'driftAbort'] }),
    'ForesightTuner.java matches an older Pedro Quickstart procedure, which lacks its NaN guards, its overrun abort, and its drift abort from the current upstream version. Update it from the Pedro Quickstart before you run it.',
  );
  assert.equal(
    pedroDriftWarning('Tests.java', { procedure: 'Tests', sha256: '0'.repeat(64), status: 'older', missing: [] }),
    'Tests.java matches an older Pedro Quickstart procedure. Update it from the Pedro Quickstart before you run it.',
  );
  assert.equal(pedroDriftWarning('MecanumTuner.java', { procedure: 'MecanumTuner', sha256: '0'.repeat(64), status: 'current', missing: [] }), null);
});

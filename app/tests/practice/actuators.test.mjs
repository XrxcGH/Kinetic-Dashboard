// Actuator heads-up (item 11 S26, PRACTICE-MATCH-SPEC T23): configured motors, servos, and Expansion Hubs counted against
// the season pack's `actuators` rule, the pinned line "Motors 6 of 8, servos 9 of 8 (R503)", never the word "legal", the
// note that unconfigured hardware is not seen, and the one slot line in the Hubs card header (plan C10).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTUATOR_NOTE, actuatorHeadsUp, actuatorRule, countActuators } from '../../src/practice/actuators.ts';
import { validateSeason } from '../../shared/season.ts';
import { biobuzzPack, decodePack } from './packs.mjs';

const biobuzz = validateSeason(JSON.parse(readFileSync(new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url), 'utf8'))).pack;

const motor = (name, hubName = 'Control Hub', port = 0) => ({ name, type: 'DcMotor', className: 'DcMotorImplEx', hubName, port });
const servo = (name, type = 'Servo') => ({ name, type, className: 'ServoImplEx', hubName: 'Control Hub', port: 0 });
const hub = (name, hubInfo) => ({ name, type: 'LynxModule', className: 'LynxModule', hub: { address: 2, parent: true, firmware: null, serial: null, ...hubInfo } });
const CONTROL_HUB = hub('Control Hub', { address: 173, embedded: true });
const EXPANSION_HUB = (n = 2) => hub(`Expansion Hub ${n}`, { address: n, parent: false, serial: `DQ${n}` });

const many = (n, make) => Array.from({ length: n }, (_, i) => make(`d${i}`));

test('the shipped BIOBUZZ pack names R503 with 8 motors, 8 servos, and 1 Expansion Hub', () => {
  assert.ok(biobuzz, 'the shipped pack validates');
  const found = actuatorRule(biobuzz);
  assert.equal(found?.rule.id, 'R503');
  assert.deepEqual(found?.check, { kind: 'actuators', motors: 8, servos: 8, expansionHubs: 1 });
});

test('the line is pinned: "Motors 6 of 8, servos 9 of 8 (R503)"', () => {
  const devices = [CONTROL_HUB, EXPANSION_HUB(), ...many(6, (n) => motor(`m${n}`)), ...many(9, (n) => servo(`s${n}`))];
  const h = actuatorHeadsUp(biobuzz, devices);
  assert.equal(h.text, 'Motors 6 of 8, servos 9 of 8 (R503)');
  assert.equal(h.ruleId, 'R503');
  assert.equal(h.over, true);
  assert.deepEqual(
    h.parts.map((p) => [p.kind, p.count, p.limit, p.over]),
    [
      ['motors', 6, 8, false],
      ['servos', 9, 8, true],
    ],
  );
});

test('within the limits: counts only, not over', () => {
  const h = actuatorHeadsUp(biobuzz, [CONTROL_HUB, ...many(4, (n) => motor(`m${n}`)), servo('claw'), servo('spin', 'CRServo')]);
  assert.equal(h.text, 'Motors 4 of 8, servos 2 of 8 (R503)');
  assert.equal(h.over, false);
});

test('never says "legal", and the note says unconfigured hardware is not seen', () => {
  const lines = [
    actuatorHeadsUp(biobuzz, [CONTROL_HUB, motor('m')]).text,
    actuatorHeadsUp(biobuzz, [CONTROL_HUB, EXPANSION_HUB(2), EXPANSION_HUB(3), ...many(9, (n) => motor(`m${n}`))]).text,
    ACTUATOR_NOTE,
  ];
  for (const line of lines) assert.doesNotMatch(line, /legal/i, line);
  assert.match(ACTUATOR_NOTE, /unconfigured hardware is not seen/);
  const src = readFileSync(new URL('../../src/pages/hardware/ActuatorHeadsUp.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src.replace(/^\/\/.*$/gm, ''), /legal/i, 'the component adds no "legal" wording');
});

test('counting: CRServos are servos, each name once, sensors and hubs are not actuators', () => {
  const devices = [
    CONTROL_HUB,
    motor('left'),
    motor('left'),
    motor('right'),
    servo('claw'),
    servo('spin', 'CRServo'),
    { name: 'imu', type: 'IMU', className: 'BHI260IMU' },
    { name: 'dist', type: 'DistanceSensor', className: 'Rev2mDistanceSensor' },
  ];
  assert.deepEqual(countActuators(devices), { motors: 2, servos: 2, expansionHubs: 0 });
  assert.deepEqual(countActuators(undefined), { motors: 0, servos: 0, expansionHubs: null });
});

test('Expansion Hubs: counted beside an identified Control Hub, shown only when over the limit', () => {
  // libraries after 1.8.2: hub.embedded; older ones: the SDK's "(embedded)" serial
  assert.equal(countActuators([CONTROL_HUB, EXPANSION_HUB()]).expansionHubs, 1);
  assert.equal(countActuators([hub('Control Hub', { address: 173, serial: '(embedded)' }), EXPANSION_HUB(2), EXPANSION_HUB(3)]).expansionHubs, 2);
  // a phone Robot Controller (or an unidentified built-in module): unknown, never a guess
  assert.equal(countActuators([EXPANSION_HUB(2), EXPANSION_HUB(3)]).expansionHubs, null);
  assert.equal(actuatorHeadsUp(biobuzz, [EXPANSION_HUB(2), EXPANSION_HUB(3), motor('m')]).text, 'Motors 1 of 8, servos 0 of 8 (R503)');

  assert.equal(actuatorHeadsUp(biobuzz, [CONTROL_HUB, EXPANSION_HUB(), motor('m')]).text, 'Motors 1 of 8, servos 0 of 8 (R503)');
  const over = actuatorHeadsUp(biobuzz, [CONTROL_HUB, EXPANSION_HUB(2), EXPANSION_HUB(3), motor('m')]);
  assert.equal(over.text, 'Motors 1 of 8, servos 0 of 8, Expansion Hubs 2 of 1 (R503)');
  assert.equal(over.over, true);
});

test('the pack decides: its own limits, only the limits it names, nothing without the rule or a configuration', () => {
  // the DECODE test pack: 8 motors and 10 servos, no hub limit
  const decode = actuatorHeadsUp(decodePack(), [CONTROL_HUB, EXPANSION_HUB(2), EXPANSION_HUB(3), ...many(9, (n) => servo(`s${n}`))]);
  assert.equal(decode.text, 'Motors 0 of 8, servos 9 of 10 (R503)');
  assert.equal(decode.over, false);

  const motorsOnly = biobuzzPack();
  const r = motorsOnly.rules.find((x) => x.id === 'R503');
  r.check = [{ kind: 'startBox', in: [18, 18, 18] }, { kind: 'actuators', motors: 8 }];
  assert.equal(actuatorHeadsUp(motorsOnly, [motor('m')]).text, 'Motors 1 of 8 (R503)');

  const none = biobuzzPack();
  none.rules = none.rules.filter((x) => x.id !== 'R503');
  assert.equal(actuatorRule(none), null);
  assert.equal(actuatorHeadsUp(none, [motor('m')]), null);
  assert.equal(actuatorHeadsUp(null, [motor('m')]), null);
  assert.equal(actuatorHeadsUp(biobuzz, undefined), null, 'no configuration yet');
  assert.equal(actuatorHeadsUp(biobuzz, null), null);
});

test('one slot line: the Hubs card header mounts the heads-up in data-slot="r503"', () => {
  const src = readFileSync(new URL('../../src/pages/hardware/HealthSection.tsx', import.meta.url), 'utf8');
  assert.match(src, /<div className="diag-slot" data-slot="r503"><ActuatorHeadsUp devices=\{devices\} \/><\/div>/);
  assert.equal(src.match(/<ActuatorHeadsUp\b/g)?.length, 1);
});

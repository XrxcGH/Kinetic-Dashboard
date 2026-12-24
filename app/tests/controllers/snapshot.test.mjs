// Robot gamepad snapshot decoding against the fixture shared with the Java
// GamepadSnapshot test, plus the status chip.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GAMEPAD_BITS, GAMEPAD_FLAGS, GAMEPAD_SNAPSHOT_LENGTH, GAMEPAD_SNAPSHOT_VERSION } from '../../shared/protocol.ts';
import {
  ROBOT_SOURCE_NOTE, SNAPSHOT_WAIT_MS, decodeSnapshot, familyFromType, robotPadStatus, snapshotSummaryKey, summaryFromKey,
} from '../../src/controllers/snapshot.ts';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/gamepad-snapshot.json', import.meta.url), 'utf8'));
const values = (flags) => [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, flags];

test('the fixture layout matches the protocol constants', () => {
  assert.equal(fixture.version, GAMEPAD_SNAPSHOT_VERSION);
  assert.equal(fixture.length, GAMEPAD_SNAPSHOT_LENGTH);
  assert.deepEqual(fixture.bits, [...GAMEPAD_BITS]);
  assert.deepEqual(fixture.flags, { ...GAMEPAD_FLAGS });
});

test('every sample decodes to its sticks, triggers, bits, flags, and fingers', () => {
  for (const s of fixture.samples) {
    const d = decodeSnapshot(s.values);
    assert.equal(d.status, 'ok', s.name);
    assert.deepEqual(d.input.axes, s.expect.sticks, s.name);
    assert.deepEqual(d.input.triggers, s.expect.triggers, s.name);
    assert.deepEqual(d.bits, s.expect.buttons, s.name);
    assert.deepEqual(d.flags, s.expect.flags, s.name);
    assert.deepEqual(d.input.touch ?? {}, s.expect.touch, s.name);
    for (const b of s.expect.buttons) if (!b.startsWith('touchpad_finger')) assert.equal(d.input.buttons[b], true, `${s.name}: ${b}`);
  }
});

test('a different version or length is "unsupported"; no value is "none"', () => {
  for (const s of fixture.invalid) assert.equal(decodeSnapshot(s.values).status, s.expect.status, s.name);
  assert.equal(decodeSnapshot(undefined).status, 'none');
  assert.equal(decodeSnapshot('1,2,3').status, 'none');
});

test('type names map to families', () => {
  assert.equal(familyFromType('XBOX_360'), 'xbox');
  assert.equal(familyFromType('LOGITECH_F310'), 'f310');
  assert.equal(familyFromType('SONY_PS4'), 'ps4compat');
  assert.equal(familyFromType('SONY_PS4_SUPPORTED_BY_KERNEL'), 'ps4compat');
  assert.equal(familyFromType('UNKNOWN'), null);
  assert.equal(familyFromType(''), null);
});

test('status chips', () => {
  const base = { live: true, replay: false, feature: true, decoded: decodeSnapshot(values(1)), waitedMs: 0 };
  assert.equal(robotPadStatus({ ...base, live: false }).state, 'notConnected');
  assert.equal(robotPadStatus({ ...base, feature: false }).state, 'noFeature');
  assert.equal(robotPadStatus({ ...base, feature: false }).hint, 'Update the Kinetic library in your TeamCode.');
  assert.equal(robotPadStatus({ ...base, decoded: { status: 'none' } }).chip, 'Waiting for the robot');
  assert.equal(robotPadStatus({ ...base, decoded: { status: 'none' }, waitedMs: SNAPSHOT_WAIT_MS }).chip, 'Robot does not report gamepads');
  assert.equal(robotPadStatus({ ...base, decoded: { status: 'unsupported' } }).state, 'unsupported');
  const notAssigned = robotPadStatus({ ...base, decoded: decodeSnapshot(values(0)), playstation: true });
  assert.equal(notAssigned.state, 'notAssigned');
  assert.match(notAssigned.hint, /Start \+ A for gamepad 1 or Start \+ B for gamepad 2/);
  assert.match(notAssigned.hint, /usually Options \+ Cross/);
  assert.equal(robotPadStatus({ ...base, decoded: decodeSnapshot(values(3)) }).state, 'injected');
  assert.equal(robotPadStatus({ ...base, decoded: decodeSnapshot(values(9)) }).state, 'noOpMode');
  // a silent robot, and one that has not sent its gamepad again since the reconnect: nothing reads as live
  const silent = robotPadStatus({ ...base, silent: true, old: true });
  assert.deepEqual([silent.state, silent.chip, silent.tone], ['notResponding', 'The robot is not responding', 'muted']);
  assert.deepEqual([robotPadStatus({ ...base, old: true }).chip, robotPadStatus({ ...base, old: true }).tone], ['Waiting for the robot', 'info']);
  const connected = robotPadStatus({ ...base, type: 'XBOX_360' });
  assert.equal(connected.chip, 'Connected through the Driver Station');
  assert.equal(connected.hint, 'Type: XBOX_360');
  // a replay never says the library is missing
  assert.equal(robotPadStatus({ ...base, replay: true, feature: false, decoded: { status: 'none' }, waitedMs: 9999 }).chip, 'Waiting for the robot');
  assert.match(ROBOT_SOURCE_NOTE, /\(R704\)/);
});

test('the status summary key ignores stick and button values and keeps the flags', () => {
  const moved = values(1);
  moved[1] = 0.5;
  moved[7] = 3;
  assert.equal(snapshotSummaryKey(moved), snapshotSummaryKey(values(1)), 'a value change keeps the key');
  assert.notEqual(snapshotSummaryKey(values(1)), snapshotSummaryKey(values(9)));
  for (const s of fixture.samples) assert.deepEqual(summaryFromKey(snapshotSummaryKey(s.values)), { status: 'ok', flags: s.expect.flags }, s.name);
  assert.deepEqual(summaryFromKey(snapshotSummaryKey(undefined)), { status: 'none' });
  assert.deepEqual(summaryFromKey(snapshotSummaryKey([2, ...values(1).slice(1)])), { status: 'unsupported' });
  // the chip from the summary equals the chip from the full decode
  for (const f of [0, 1, 3, 9]) {
    const base = { live: true, replay: false, feature: true, waitedMs: 0 };
    assert.deepEqual(robotPadStatus({ ...base, decoded: summaryFromKey(snapshotSummaryKey(values(f))) }), robotPadStatus({ ...base, decoded: decodeSnapshot(values(f)) }));
  }
});

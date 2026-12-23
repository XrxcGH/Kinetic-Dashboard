// The drive mode convention (FIVE-FEATURES-DECISIONS section 3): src/widgets/special/driveMode.ts (the topics the Drive
// mode card finds, and what it shows), the card's wiring (registry, the TeleOp default tab, its help), and the robot
// library's matching names in Kinetic.java and KineticRoles.java.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DRIVE_MODES, DRIVE_MODE_TOPIC, driveModeLabel, driveModeTopics, driveModeView, parseDriveMode } from '../src/widgets/special/driveMode.ts';
import { slotDef } from '../src/dashboard/defaultTabDefs.ts';
import { CARD_HELP, slotHelp } from '../src/dashboard/slotHelp.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const REQ = 'Drive/Mode request';
const RESET = 'Drive/Reset heading';

/** The topics Kinetic.driveMode() and Kinetic.driveHeading(...) publish. */
function robotTopics({ reset = true, requestWritable = true } = {}) {
  return {
    [DRIVE_MODE_TOPIC]: {
      name: DRIVE_MODE_TOPIC,
      type: 'string',
      writable: false,
      meta: { role: 'driveMode', label: 'Drive mode', request: REQ, ...(reset ? { reset: RESET } : {}) },
    },
    [REQ]: { name: REQ, type: 'string', kind: 'text', writable: requestWritable },
    ...(reset ? { [RESET]: { name: RESET, type: 'boolean', kind: 'button', writable: true } } : {}),
  };
}

test('parseDriveMode reads field and robot in any case, and nothing else', () => {
  assert.equal(parseDriveMode('field'), 'field');
  assert.equal(parseDriveMode(' Robot '), 'robot');
  for (const v of ['', 'FIELD-centric', null, undefined, 0]) assert.equal(parseDriveMode(v), null, String(v));
  assert.deepEqual(
    DRIVE_MODES.map((m) => [m.mode, m.label, m.short]),
    [
      ['field', 'Field-centric', 'Field'],
      ['robot', 'Robot-centric', 'Robot'],
    ],
  );
  assert.equal(driveModeLabel('robot'), 'Robot-centric');
});

test('the card finds the mode by role, then by name, with the request and Reset heading topics its meta names', () => {
  assert.deepEqual(driveModeTopics(robotTopics()), { mode: DRIVE_MODE_TOPIC, request: REQ, reset: RESET });
  assert.deepEqual(driveModeTopics(robotTopics({ reset: false })), { mode: DRIVE_MODE_TOPIC, request: REQ, reset: undefined });
  // A request topic the robot does not accept writes to is no request.
  assert.equal(driveModeTopics(robotTopics({ requestWritable: false })).request, undefined);
  // Any name, found by its role.
  const own = { 'Teleop/Mode': { name: 'Teleop/Mode', type: 'string', meta: { role: 'driveMode' } } };
  assert.deepEqual(driveModeTopics(own), { mode: 'Teleop/Mode', request: undefined, reset: undefined });
  // By name, without a role (an app reading a recording of another tool, for example).
  assert.equal(driveModeTopics({ [DRIVE_MODE_TOPIC]: { name: DRIVE_MODE_TOPIC, type: 'string' } }).mode, DRIVE_MODE_TOPIC);
  // A meta that names a topic the robot does not publish.
  const ghost = { [DRIVE_MODE_TOPIC]: { name: DRIVE_MODE_TOPIC, type: 'string', meta: { role: 'driveMode', request: 'Nope', reset: 7 } } };
  assert.deepEqual(driveModeTopics(ghost), { mode: DRIVE_MODE_TOPIC, request: undefined, reset: undefined });
  assert.deepEqual(driveModeTopics({}), { mode: undefined, request: undefined, reset: undefined });
});

test("the card shows the robot's mode, and a request the robot code has not applied yet as pending", () => {
  const t = driveModeTopics(robotTopics());
  assert.deepEqual(driveModeView(t, { [DRIVE_MODE_TOPIC]: 'robot', [REQ]: '' }), { reported: 'robot', pending: null });
  assert.deepEqual(driveModeView(t, { [DRIVE_MODE_TOPIC]: 'robot', [REQ]: 'field' }), { reported: 'robot', pending: 'field' });
  // Applied: the robot reports it (the library clears the request too).
  assert.deepEqual(driveModeView(t, { [DRIVE_MODE_TOPIC]: 'field', [REQ]: 'field' }), { reported: 'field', pending: null });
  assert.deepEqual(driveModeView(t, {}), { reported: null, pending: null });
  assert.deepEqual(driveModeView(driveModeTopics({}), { [DRIVE_MODE_TOPIC]: 'field' }), { reported: null, pending: null });
});

test('the Drive mode card is registered, sits on the TeleOp tab over the drive, and has its help', () => {
  const index = read('src/widgets/special/index.ts');
  assert.match(index, /import \{ driveModeWidget \} from '\.\/DriveModeWidget';/);
  assert.match(index, /\n {2}driveModeWidget,\n/);
  const widget = read('src/widgets/special/DriveModeWidget.tsx');
  assert.match(widget, /type: 'driveMode'/);
  assert.match(widget, /minSize: \{ w: 3, h: 2 \}/);
  // Competition mode keeps the dashboard off the robot: the card says so instead of offering a switch.
  assert.match(widget, /const competition = useCompetitionOff\(\);/);
  assert.match(widget, /if \(competition\)\n\s*return \(\n\s*<WidgetState\n\s*kind="offline"\n\s*title="Competition mode is on"/);
  // Toggle buttons with aria-pressed (the robot's mode), never radios.
  assert.match(widget, /aria-pressed=\{active\}/);
  assert.match(widget, /setTopic\(t\.request, m\)/);
  const s = slotDef('teleop.driveMode');
  assert.deepEqual([s.type, s.title, s.x, s.y, s.w, s.h], ['driveMode', 'Drive mode', 10, 7, 7, 2]);
  assert.deepEqual(slotHelp('teleop.driveMode').map((h) => h.id), ['driveMode']);
  assert.equal(CARD_HELP.driveMode.doc.anchor, 'drive-mode');
});

test("the robot library's drive mode names, role, and wire words match the app's", () => {
  const java = read('../robot/src/com/kinetic/Kinetic.java');
  assert.match(java, /public static final String DRIVE_MODE_TOPIC = "Drive\/Mode";/);
  assert.match(java, /public static final String DRIVE_MODE_REQUEST_TOPIC = "Drive\/Mode request";/);
  assert.match(java, /public static final String RESET_HEADING_TOPIC = "Drive\/Reset heading";/);
  assert.match(java, /FIELD\("field"\), ROBOT\("robot"\);/);
  const match = read('../robot/src/com/kinetic/MatchState.java');
  assert.match(match, /"request", Kinetic\.DRIVE_MODE_REQUEST_TOPIC, "reset", Kinetic\.RESET_HEADING_TOPIC/);
  const roles = read('../robot/src/com/kinetic/KineticRoles.java');
  assert.match(roles, /public static final String DRIVE_MODE = "driveMode";/);
});

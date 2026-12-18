// Bindings data (CONTROLLERS-SPEC sections 3.4, 6.1 to 6.3, and 6.6): migration, which profile and map are shown,
// edits, merge precedence (user > robot > guesses), the tunable heuristic on a neutral constants enum, ControlMapValue
// import, JSON round trip, CSV quoting and BOM, Java escaping, and the action autocomplete.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_TELEOPS, addMapForOpMode, chooseMap, chooseProfile, confirmBinding, deleteBinding, deleteProfile, duplicateProfile,
  emptySettings, ensureProfile, migrateControls, newMap, newProfile, normalizeBinding, renameProfile, restoreBinding,
  setProfileRobot, updatePad, upsertBinding, userEdit,
} from '../../src/controllers/bindingsModel.ts';
import {
  bindingsCsv, copyAsJava, csvField, findProfileByName, importProfile, javaString, parseProfileJson, profileJsonText,
} from '../../src/controllers/bindingsIO.ts';
import {
  controlMapTopics, copyRobotLabels, fallbackRobotOpMode, matchRobotMap, mergedView, parseControlMapValue, robotBindings, robotLabeledOpModes, robotMaps,
} from '../../src/controllers/importRobot.ts';
import { applyTunableSuggestions, isControlEnum, suggestFromTunables, tunableLabel } from '../../src/controllers/importTunables.ts';
import { actionCandidates, profileActions, robotActions, suggestActions } from '../../src/controllers/actionSuggest.ts';
import { FAMILIES } from '../../src/controllers/families.ts';

let seq = 0;
const b = (pad, control, action, extra = {}) => ({ id: `t${++seq}`, pad, control, action, mode: 'press', source: 'user', confirmed: true, ...extra });

function sampleProfile() {
  const p = newProfile('Practice bot', 1000);
  const m = p.maps[0];
  m.pads[1].bindings.push(b(1, 'left_stick', 'Drive', { mode: 'axis' }), b(1, 'a', 'Reset heading', { with: ['left_bumper'], note: 'Hold 0.5 s' }));
  m.pads[2].bindings.push(b(2, 'dpad_left', 'Red alliance', { initOnly: true }), b(2, 'y', 'Guess', { source: 'scan', confirmed: false }));
  return p;
}

// ------------------------------------------------------------------------------------------------ model

test('settings migrate from absent (and damaged) to version 1', () => {
  assert.deepEqual(migrateControls(undefined), { version: 1, profiles: [], activeProfileId: null, pinned: false });
  assert.deepEqual(migrateControls('junk'), emptySettings());
  const s = migrateControls({ profiles: [{ id: 'p1', name: 'A', maps: [{ id: 'm1', pads: { 1: { bindings: [{ id: 'x', control: 'LB + Cross', action: 'Go' }] } } }] }, { name: 'no id' }], activeProfileId: 'p1', pinned: true });
  assert.equal(s.version, 1);
  assert.equal(s.profiles.length, 1);
  assert.equal(s.activeProfileId, 'p1');
  assert.equal(s.pinned, true);
  const m = s.profiles[0].maps[0];
  assert.equal(m.name, ALL_TELEOPS);
  assert.equal(m.pads[1].role, 'Driver');
  assert.equal(m.pads[2].role, 'Operator');
  assert.equal(m.pads[1].family, 'auto');
  assert.deepEqual(m.pads[1].bindings[0], { id: 'x', pad: 1, control: 'a', with: ['left_bumper'], action: 'Go', mode: 'press', source: 'user', confirmed: true });
});

test('normalizeBinding keeps unknown controls and defaults the mode', () => {
  assert.equal(normalizeBinding({ control: 'Paddle 1', action: 'Turbo' }, 1).control, 'Paddle 1');
  assert.equal(normalizeBinding({ control: 'ls', action: 'Drive' }, 1).mode, 'axis');
  assert.equal(normalizeBinding({ control: '', action: 'x' }, 1), null);
  assert.equal(normalizeBinding({ control: 'a', action: 'x', source: 'tunable' }, 2).confirmed, false);
  assert.equal(normalizeBinding({ control: 'a', action: 'x'.repeat(200) }, 1).action.length, 80);
});

test('which profile and map are shown', () => {
  let s = emptySettings();
  const a = newProfile('A', 1);
  const r = newProfile('Robot one', 1, 'Robot one');
  s = { ...s, profiles: [a, r], activeProfileId: a.id };
  assert.equal(chooseProfile(s, 'Robot one').id, r.id);
  assert.equal(chooseProfile(s, 'Other').id, a.id);
  assert.equal(chooseProfile({ ...s, pinned: true }, 'Robot one').id, a.id);
  assert.equal(chooseProfile(emptySettings(), 'x'), null);
  // map: chosen, then the active OpMode, then All TeleOps
  const added = addMapForOpMode(s, a.id, 'Driver TeleOp', 2);
  s = added.settings;
  const prof = s.profiles.find((p) => p.id === a.id);
  assert.equal(prof.maps.length, 2);
  assert.equal(chooseMap(prof, null, 'Driver TeleOp').opMode, 'Driver TeleOp');
  assert.equal(chooseMap(prof, null, 'Other').name, ALL_TELEOPS);
  assert.equal(chooseMap(prof, prof.maps[0].id, 'Driver TeleOp').id, prof.maps[0].id);
  assert.equal(addMapForOpMode(s, a.id, 'Driver TeleOp', 3).settings, s, 'no second map for the same OpMode');
});

test('the first edit creates "My robot" or the robot name', () => {
  const e = ensureProfile(emptySettings(), null, 5);
  assert.equal(e.profile.name, 'My robot');
  assert.equal(e.settings.activeProfileId, e.profile.id);
  assert.equal(e.profile.maps[0].name, ALL_TELEOPS);
  const named = ensureProfile(emptySettings(), 'Sim robot', 5);
  assert.equal(named.profile.name, 'Sim robot');
  assert.equal(named.profile.robotName, 'Sim robot');
});

test('edits: upsert, move pads, delete with undo, confirm, pad role and family, profiles', () => {
  const p = newProfile('P', 1);
  let s = { ...emptySettings(), profiles: [p], activeProfileId: p.id };
  const mid = p.maps[0].id;
  const x = b(1, 'a', 'Shoot', { source: 'scan', confirmed: false });
  s = upsertBinding(s, p.id, mid, x, 10);
  assert.equal(s.profiles[0].updated, 10);
  assert.equal(s.profiles[0].maps[0].updated, 10);
  s = upsertBinding(s, p.id, mid, userEdit({ ...x, pad: 2, action: 'Shoot far' }), 11);
  let m = s.profiles[0].maps[0];
  assert.equal(m.pads[1].bindings.length, 0);
  assert.deepEqual(m.pads[2].bindings.map((y) => [y.action, y.source, y.confirmed]), [['Shoot far', 'user', true]]);
  const d = deleteBinding(s, p.id, mid, x.id, 12);
  assert.equal(d.removed.binding.id, x.id);
  assert.equal(d.settings.profiles[0].maps[0].pads[2].bindings.length, 0);
  s = restoreBinding(d.settings, p.id, mid, d.removed, 13);
  assert.equal(s.profiles[0].maps[0].pads[2].bindings[0].id, x.id);
  s = upsertBinding(s, p.id, mid, b(1, 'b', 'Guess', { source: 'tunable', confirmed: false, id: 'g1' }), 14);
  s = confirmBinding(s, p.id, mid, 'g1', 15);
  assert.equal(s.profiles[0].maps[0].pads[1].bindings[0].confirmed, true);
  s = updatePad(s, p.id, mid, 2, { role: ' Gunner ', family: 'ds4' }, 16);
  m = s.profiles[0].maps[0];
  assert.equal(m.pads[2].role, 'Gunner');
  assert.equal(m.pads[2].family, 'ds4');
  s = updatePad(s, p.id, mid, 2, { role: '' }, 17);
  assert.equal(s.profiles[0].maps[0].pads[2].role, 'Operator');
  s = renameProfile(s, p.id, 'Comp bot', 18);
  assert.equal(s.profiles[0].name, 'Comp bot');
  s = setProfileRobot(s, p.id, 'Sim', 19);
  assert.equal(s.profiles[0].robotName, 'Sim');
  s = setProfileRobot(s, p.id, null, 20);
  assert.equal('robotName' in s.profiles[0], false);
  s = duplicateProfile(s, p.id, 21);
  assert.equal(s.profiles.length, 2);
  assert.equal(s.profiles[1].name, 'Comp bot copy');
  assert.notEqual(s.profiles[1].id, p.id);
  assert.notEqual(s.profiles[1].maps[0].id, mid);
  assert.equal(s.activeProfileId, s.profiles[1].id);
  const del = deleteProfile(s, {}, s.profiles[1].id, 22);
  assert.deepEqual(Object.keys(del.removed), [s.profiles[1].id]);
  assert.equal(del.settings.activeProfileId, p.id);
});

// ------------------------------------------------------------------------------------------------ robot

const controlMapValue = {
  v: 1,
  name: 'Driver TeleOp',
  bindings: [
    { pad: 1, control: 'left_stick', action: 'Drive', mode: 'axis' },
    { pad: 1, control: 'a', action: 'Feed', mode: 'press' },
    { pad: 1, control: 'left_bumper+a', action: 'Reset heading', mode: 'press' },
    { pad: 2, control: 'right_trigger', action: 'Flywheel', mode: 'hold', note: 'Over 0.2' },
    { pad: 3, control: 'b', action: 'bad pad' },
  ],
};

test('ControlMapValue import: topics by role or prefix, JSON text or object, combos', () => {
  const topics = {
    'Kinetic/Controls/Driver TeleOp': { name: 'Kinetic/Controls/Driver TeleOp', meta: { role: 'controlMap' } },
    'Team/Map': { name: 'Team/Map', meta: { role: 'controlMap' } },
    'Kinetic/Controls/Old': { name: 'Kinetic/Controls/Old' },
    'Shooter/Velocity': { name: 'Shooter/Velocity' },
  };
  assert.deepEqual(controlMapTopics(topics), ['Kinetic/Controls/Driver TeleOp', 'Kinetic/Controls/Old', 'Team/Map']);
  assert.equal(parseControlMapValue('{bad'), null);
  assert.equal(parseControlMapValue({ v: 2, name: 'x', bindings: [] }), null);
  const v = parseControlMapValue(JSON.stringify(controlMapValue));
  assert.equal(v.bindings.length, 4, 'the bad pad is dropped');
  const maps = robotMaps(topics, { 'Kinetic/Controls/Driver TeleOp': controlMapValue, 'Team/Map': { v: 1, name: 'Auto map', opMode: 'Red Auto', bindings: [] } });
  assert.equal(maps.length, 2);
  const rb = robotBindings(maps[0]);
  assert.equal(rb.length, 4);
  assert.deepEqual(rb[2].with, ['left_bumper']);
  assert.equal(rb[2].control, 'a');
  assert.ok(rb.every((x) => x.source === 'robot' && x.confirmed && x.ref.topic === 'Kinetic/Controls/Driver TeleOp'));
  assert.equal(rb[0].id, robotBindings(maps[0])[0].id, 'stable ids');
  assert.equal(matchRobotMap(maps, 'Driver TeleOp').topic, 'Kinetic/Controls/Driver TeleOp');
  assert.equal(matchRobotMap(maps, 'Red Auto').topic, 'Team/Map');
  assert.equal(matchRobotMap(maps, 'Nothing'), null);
  // Kinetic.controls() ("Default") applies to every OpMode without a map of its own, and when no OpMode runs
  const def = { topic: 'Kinetic/Controls/Default', value: { v: 1, name: 'Default', bindings: [] } };
  const withDefault = [...maps, def];
  assert.equal(matchRobotMap(withDefault, 'Main TeleOp'), def);
  assert.equal(matchRobotMap(withDefault, null), def);
  assert.equal(matchRobotMap(withDefault, 'Driver TeleOp').topic, 'Kinetic/Controls/Driver TeleOp', 'an OpMode map beats the Default map');
  const allTeleOps = { topic: 'Team/All', value: { v: 1, name: ALL_TELEOPS, bindings: [] } };
  assert.equal(matchRobotMap([allTeleOps], 'TeleOp Red'), allTeleOps);
  assert.deepEqual(robotActions(maps), ['Drive', 'Feed', 'Reset heading', 'Flywheel']);
});

test('no OpMode running and no map for every OpMode: the last one run, else the first labeled TeleOp', () => {
  const rm = (name, opMode) => ({ topic: `Kinetic/Controls/${name}`, value: { v: 1, name, ...(opMode ? { opMode } : {}), bindings: [] } });
  const maps = [rm('Robot Check'), rm('Main TeleOp'), rm('Tuner map', 'Shooter Tuner')];
  assert.deepEqual(robotLabeledOpModes(maps), ['Robot Check', 'Main TeleOp', 'Shooter Tuner']);
  const teleOps = ['Main TeleOp', 'Robot Check', 'Shooter Tuner'];
  assert.deepEqual(fallbackRobotOpMode(maps, 'Shooter Tuner', teleOps), { opMode: 'Shooter Tuner', why: 'last' });
  assert.deepEqual(fallbackRobotOpMode(maps, 'Not labeled', teleOps), { opMode: 'Main TeleOp', why: 'first' });
  assert.deepEqual(fallbackRobotOpMode(maps, null, ['Other TeleOp', 'Robot Check']), { opMode: 'Robot Check', why: 'first' });
  assert.equal(fallbackRobotOpMode(maps, null, ['Other TeleOp']), null);
  assert.equal(fallbackRobotOpMode([], 'Main TeleOp', teleOps), null);
  // a map for every OpMode (Kinetic.controls() "Default") is what the page shows: no fallback
  assert.equal(fallbackRobotOpMode([...maps, rm('Default')], 'Main TeleOp', teleOps), null);
  assert.deepEqual(robotLabeledOpModes([...maps, rm('Default'), rm(ALL_TELEOPS)]), ['Robot Check', 'Main TeleOp', 'Shooter Tuner']);
});

test('merge precedence: user > robot > guesses', () => {
  const m = newMap(1);
  m.pads[1].bindings.push(
    b(1, 'a', 'My feed'), // user: hides the robot's "Feed"
    b(1, 'left_stick', 'Guess drive', { source: 'tunable', confirmed: false }), // hidden by the robot's Drive
    b(1, 'x', 'Guess x', { source: 'scan', confirmed: false }), // shown: nobody else has x
  );
  const robot = robotBindings({ topic: 'Kinetic/Controls/Driver TeleOp', value: parseControlMapValue(controlMapValue) });
  const view = mergedView(m, robot);
  const rows = view.map((r) => `${r.origin}:${r.binding.control}${r.binding.with ? '+' + r.binding.with.join('+') : ''}:${r.binding.action}`);
  assert.deepEqual(rows, ['map:a:My feed', 'robot:left_stick:Drive', 'robot:a+left_bumper:Reset heading', 'robot:right_trigger:Flywheel', 'map:x:Guess x']);
  assert.equal(mergedView(null, robot).length, 4);
  // copy robot labels: the ones the map lacks become source robot entries; a guess on the same slot gives way
  const c = copyRobotLabels(m, robot, 50);
  assert.equal(c.added, 3);
  assert.equal(c.map.updated, 50);
  const ones = c.map.pads[1].bindings.map((x) => `${x.source}:${x.control}:${x.action}`);
  assert.deepEqual(ones, ['user:a:My feed', 'scan:x:Guess x', 'robot:left_stick:Drive', 'robot:a:Reset heading']);
  assert.equal(copyRobotLabels(c.map, robot, 60).added, 0);
});

// ------------------------------------------------------------------------------------------------ tunables

const BUTTONS = ['A', 'B', 'X', 'Y', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT', 'LEFT_BUMPER', 'RIGHT_BUMPER', 'BACK', 'START'];
const field = (name, value, extra = {}) => ({
  id: `RobotConstants.Controls.${name}`,
  group: 'RobotConstants.Controls',
  name,
  className: 'org.example.RobotConstants$Controls',
  type: 'enum',
  value,
  defaultValue: value,
  saved: false,
  modified: false,
  enumValues: BUTTONS,
  ...extra,
});

test('the tunable heuristic: a neutral constants enum gives unconfirmed labels; other enums are ignored', () => {
  const fields = [
    field('SHOOT_BUTTON', 'DPAD_UP'),
    field('FIELD_CENTRIC_TOGGLE', 'BACK'),
    field('ALLIANCE', 'RED', { enumValues: ['RED', 'BLUE'] }), // not a gamepad enum
    field('DRIVE_MODE', 'FAST', { enumValues: ['A', 'B', 'X', 'SLOW', 'FAST'] }), // too few buttons
    field('UNSET_BUTTON', 'NONE', { enumValues: [...BUTTONS, 'NONE'] }), // value is not a control
    field('SPEED', 0.5, { type: 'double', enumValues: undefined }),
  ];
  assert.equal(isControlEnum(fields[0]), true);
  assert.equal(isControlEnum(fields[2]), false);
  assert.equal(isControlEnum(fields[3]), false);
  assert.equal(isControlEnum(fields[4]), false);
  const sug = suggestFromTunables(fields, { 'RobotConstants.Controls.SHOOT_BUTTON': '  Fires one ring.\n  Hold for rapid fire. ' });
  assert.equal(sug.length, 2);
  const shoot = sug[0].binding;
  assert.equal(shoot.action, 'Shoot');
  assert.equal(shoot.control, 'dpad_up');
  assert.equal(shoot.mode, 'press');
  assert.equal(shoot.pad, 1);
  assert.equal(shoot.source, 'tunable');
  assert.equal(shoot.confirmed, false);
  assert.equal(shoot.note, 'Fires one ring. Hold for rapid fire.');
  assert.deepEqual(shoot.ref, { tunableId: 'RobotConstants.Controls.SHOOT_BUTTON' });
  assert.equal(sug[0].group, 'RobotConstants.Controls');
  assert.equal(sug[1].binding.action, 'Field centric toggle');
  assert.equal(sug[1].binding.mode, 'toggle');
  assert.equal(tunableLabel('shootButton'), 'Shoot');
  assert.equal(tunableLabel('INTAKE_KEY'), 'Intake');
  assert.equal(tunableLabel('BUTTON'), 'Button');
});

test('a changed tunable value moves its guess; a confirmed one is left alone', () => {
  let m = newMap(1);
  let r = applyTunableSuggestions(m, suggestFromTunables([field('SHOOT_BUTTON', 'DPAD_UP')]), 10);
  assert.deepEqual(r.added, ['RobotConstants.Controls.SHOOT_BUTTON']);
  m = r.map;
  r = applyTunableSuggestions(m, suggestFromTunables([field('SHOOT_BUTTON', 'DPAD_UP')]), 11);
  assert.deepEqual(r.unchanged, ['RobotConstants.Controls.SHOOT_BUTTON']);
  assert.equal(r.map, m);
  r = applyTunableSuggestions(m, suggestFromTunables([field('SHOOT_BUTTON', 'DPAD_DOWN')]), 12);
  assert.deepEqual(r.moved, ['RobotConstants.Controls.SHOOT_BUTTON']);
  assert.equal(r.map.pads[1].bindings.length, 1);
  assert.equal(r.map.pads[1].bindings[0].control, 'dpad_down');
  const confirmed = { ...r.map, pads: { ...r.map.pads, 1: { ...r.map.pads[1], bindings: [{ ...r.map.pads[1].bindings[0], confirmed: true }] } } };
  const r2 = applyTunableSuggestions(confirmed, suggestFromTunables([field('SHOOT_BUTTON', 'A')]), 13);
  assert.equal(r2.map.pads[1].bindings[0].control, 'dpad_down');
});

// ------------------------------------------------------------------------------------------------ I/O

test('JSON round trip regenerates ids and leaves guesses out by default', () => {
  const p = sampleProfile();
  const text = profileJsonText(p);
  assert.ok(text.endsWith('\n'));
  const j = JSON.parse(text);
  assert.equal(j.kinetic, 'controls');
  assert.equal(j.version, 1);
  assert.equal(j.profile.maps[0].pads[2].bindings.length, 1, 'the scan guess is left out');
  assert.equal(JSON.parse(profileJsonText(p, { includeUnconfirmed: true })).profile.maps[0].pads[2].bindings.length, 2);
  const back = parseProfileJson(text);
  assert.equal(back.ok, true);
  const q = back.value;
  assert.notEqual(q.id, p.id);
  assert.notEqual(q.maps[0].id, p.maps[0].id);
  assert.notEqual(q.maps[0].pads[1].bindings[0].id, p.maps[0].pads[1].bindings[0].id);
  const strip = (x) => x.maps[0].pads[1].bindings.map(({ id, ...rest }) => rest);
  assert.deepEqual(strip(q), strip(p));
  assert.equal(parseProfileJson('nope').ok, false);
  assert.match(parseProfileJson('{"kinetic":"other"}').error, /not a Kinetic controls file/);
  assert.match(parseProfileJson('{"kinetic":"controls","version":2}').error, /version 2/);
  // unknown controls survive
  const unk = parseProfileJson(JSON.stringify({ kinetic: 'controls', version: 1, profile: { name: 'U', maps: [{ pads: { 1: { bindings: [{ control: 'Paddle 1', action: 'Turbo' }] } } }] } }));
  assert.equal(unk.value.maps[0].pads[1].bindings[0].control, 'Paddle 1');
});

test('import: a new name is added; a collision merges (default) or replaces', () => {
  const local = sampleProfile();
  let s = { ...emptySettings(), profiles: [local], activeProfileId: local.id };
  const other = parseProfileJson(profileJsonText({ ...sampleProfile(), name: 'Other' })).value;
  assert.equal(importProfile(s, other, 'merge', 9).profiles.length, 2);
  const same = parseProfileJson(profileJsonText(sampleProfile())).value;
  same.maps[0].pads[1].bindings[0].action = 'Drive fast';
  same.maps[0].pads[1].bindings.push(b(1, 'b', 'Brake'));
  assert.equal(findProfileByName(s, 'practice BOT').id, local.id);
  const merged = importProfile(s, same, 'merge', 9);
  assert.equal(merged.profiles.length, 1);
  const pad1 = merged.profiles[0].maps[0].pads[1].bindings.map((x) => x.action);
  // the imported bindings win on the same pad, control, and modifiers
  assert.deepEqual(pad1, ['Drive fast', 'Reset heading', 'Brake']);
  assert.equal(merged.profiles[0].id, local.id);
  const replaced = importProfile(s, same, 'replace', 9);
  assert.equal(replaced.profiles[0].id, local.id);
  assert.equal(replaced.profiles[0].maps[0].pads[2].bindings.length, 1);
});

test('CSV: header, RFC 4180 quoting, BOM, CRLF, and physical names per family', () => {
  assert.equal(csvField('plain'), 'plain');
  assert.equal(csvField('a, b'), '"a, b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField('two\nlines'), '"two\nlines"');
  const p = sampleProfile();
  p.maps[0].pads[1].bindings[1].action = 'Reset, "heading"';
  const csv = bindingsCsv(p.maps[0], (pad) => (pad === 1 ? FAMILIES.xbox : FAMILIES.ds4));
  assert.ok(csv.startsWith('\uFEFFpad,role,control,physical,modifiers,action,mode,init_only,note,source,confirmed\r\n'));
  assert.ok(csv.endsWith('\r\n'));
  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 4, 'header + 3 confirmed rows');
  assert.equal(lines[1], '1,Driver,left_stick,Left stick,,Drive,axis,no,,user,yes');
  assert.equal(lines[2], '1,Driver,a,A,left_bumper,"Reset, ""heading""",press,no,Hold 0.5 s,user,yes');
  assert.equal(lines[3], '2,Operator,dpad_left,D-pad left,,Red alliance,press,yes,,user,yes');
  assert.equal(bindingsCsv(p.maps[0], () => FAMILIES.ds4, { includeUnconfirmed: true }).trim().split('\r\n').length, 5);
});

test('Copy as Java: the snippet and its escaping', () => {
  const m = newMap(1, 'Driver TeleOp');
  m.pads[1].bindings.push(
    b(1, 'left_stick', 'Drive', { mode: 'axis' }),
    b(1, 'right_bumper', 'Intake', { mode: 'hold' }),
    b(1, 'a', 'Reset heading', { with: ['left_bumper'], note: 'Hold 0.5 s' }),
  );
  m.pads[2].bindings.push(b(2, 'dpad_left', 'Red alliance', { initOnly: true }), b(2, 'y', 'Guess', { source: 'scan', confirmed: false }));
  assert.equal(
    copyAsJava(m),
    [
      'Kinetic.controls("Driver TeleOp")',
      '    .driver("left_stick", "Drive").axis()',
      '    .driver("right_bumper", "Intake").hold()',
      '    .driver("left_bumper+a", "Reset heading").press().note("Hold 0.5 s")',
      '    .operator("dpad_left", "Red alliance").press().initOnly();',
    ].join('\n'),
  );
  assert.equal(javaString('Say "hi" \\ now'), '"Say \\"hi\\" \\\\ now"');
  assert.equal(javaString('Café ✓'), '"Café ✓"');
  assert.equal(javaString('a\nb'), '"a\\nb"');
  const other = newMap(1, 'Comp TeleOp');
  other.name = 'Comp';
  other.pads[1].bindings.push(b(1, 'b', 'Other', { mode: 'other' }));
  assert.equal(copyAsJava(other), 'Kinetic.controls("Comp")\n    .opMode("Comp TeleOp")\n    .driver("b", "Other").mode("other");');
  assert.equal(copyAsJava(newMap(1)), 'Kinetic.controls();', 'the All TeleOps map is the robot\'s Default map');
});

test('action autocomplete: named commands, then robot, then profile; case-insensitive de-duplication', () => {
  const src = { named: ['Shoot', 'Intake', ' '], robot: ['shoot', 'Drive', 'Feed'], profile: ['Drive', 'Park', 'intake'] };
  assert.deepEqual(actionCandidates(src), ['Shoot', 'Intake', 'Drive', 'Feed', 'Park']);
  assert.deepEqual(suggestActions(src, 'in'), ['Intake']);
  assert.deepEqual(suggestActions(src, 'E'), ['Intake', 'Drive', 'Feed']);
  assert.deepEqual(suggestActions(src, '', 2), ['Shoot', 'Intake']);
  assert.deepEqual(profileActions(sampleProfile()), ['Drive', 'Reset heading', 'Red alliance', 'Guess']);
  assert.deepEqual(profileActions(null), []);
});

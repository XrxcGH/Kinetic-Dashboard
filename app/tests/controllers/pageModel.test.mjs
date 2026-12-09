// Controllers page helpers (CONTROLLERS-SPEC sections 4.1, 4.2, 5.1, 6.1, and 6.4): the remembered page state, which
// source is shown, the laptop pad slots, where an edit lands, scan hits as unconfirmed guesses, the table's source
// badge, and the roving focus keys of the callouts and the compact list.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UI_KEY, defaultUi, editTarget, guessText, importScanHits, laptopSlots, normalizeUi, replaceMap, scanGroups, scanHitBinding, shownSource, sourceBadge,
} from '../../src/controllers/ui/pageModel.ts';
import { rovingTarget } from '../../src/controllers/ui/roving.ts';
import { ALL_TELEOPS, emptySettings, newMap, newProfile } from '../../src/controllers/bindingsModel.ts';

const hit = (o = {}) => ({ opMode: 'Driver TeleOp', file: 'C:/team/TeamCode/src/main/java/Drive.java', line: 12, snippet: 'if (gamepad2.a) intake.reverse();', pad: 2, control: 'a', mode: 'hold', action: 'Intake reverse', ...o });

test('page state: the key, the defaults, and damaged storage', () => {
  assert.equal(UI_KEY, 'kinetic.controllers.ui');
  const d = defaultUi();
  assert.equal(d.source, undefined);
  assert.equal(d.announce, false);
  assert.deepEqual(d.laptop, { 1: null, 2: null });
  assert.deepEqual(normalizeUi(null), d);
  assert.deepEqual(normalizeUi('junk'), d);
  assert.deepEqual(normalizeUi([1, 2]), d);
  const n = normalizeUi({ source: 'robot', announce: true, laptop: { 1: 2, 2: 'x' }, deadzone: { laptop: 0.1234, robot: 9 } });
  assert.equal(n.source, 'robot');
  assert.equal(n.announce, true);
  assert.deepEqual(n.laptop, { 1: 2, 2: null });
  assert.equal(n.deadzone.laptop, 0.12);
  assert.equal(n.deadzone.robot, d.deadzone.robot);
  assert.equal(normalizeUi({ source: 'virtual' }).source, undefined);
});

test('shown source: the saved choice always wins; otherwise Robot only when connected with the feature', () => {
  assert.equal(shownSource('laptop', true, true), 'laptop');
  assert.equal(shownSource('robot', false, false), 'robot');
  assert.equal(shownSource(undefined, true, true), 'robot');
  assert.equal(shownSource(undefined, true, false), 'laptop');
  assert.equal(shownSource(undefined, false, true), 'laptop');
});

test('laptop slots: picks when connected, else the first two connected pads', () => {
  assert.deepEqual(laptopSlots([], { 1: null, 2: null }), { 1: null, 2: null });
  assert.deepEqual(laptopSlots([0], { 1: null, 2: null }), { 1: 0, 2: null });
  assert.deepEqual(laptopSlots([0, 3], { 1: null, 2: null }), { 1: 0, 2: 3 });
  assert.deepEqual(laptopSlots([0, 3], { 1: 3, 2: null }), { 1: 3, 2: 0 });
  assert.deepEqual(laptopSlots([0, 3], { 1: 5, 2: 0 }), { 1: 3, 2: 0 });
  // the same pad is never shown twice
  assert.deepEqual(laptopSlots([1], { 1: 1, 2: 1 }), { 1: 1, 2: null });
});

test('edit target: creates the profile and its All TeleOps map on the first edit', () => {
  const t = editTarget(emptySettings(), 'Robot 7', null, null, 1000);
  assert.equal(t.settings.profiles.length, 1);
  assert.equal(t.settings.profiles[0].name, 'Robot 7');
  assert.equal(t.map.name, ALL_TELEOPS);
  assert.equal(t.settings.activeProfileId, t.profileId);
  // a profile without maps gets one
  const bare = { ...newProfile('Bare', 1), maps: [] };
  const s = { ...emptySettings(), profiles: [bare], activeProfileId: bare.id };
  const t2 = editTarget(s, null, null, null, 2000);
  assert.equal(t2.profileId, bare.id);
  assert.equal(t2.settings.profiles[0].maps.length, 1);
  // the running OpMode's map wins over All TeleOps; an explicit map id wins over both
  const p = newProfile('P', 1);
  const op = newMap(1, 'Driver TeleOp');
  const withOp = { ...emptySettings(), profiles: [{ ...p, maps: [...p.maps, op] }], activeProfileId: p.id };
  assert.equal(editTarget(withOp, null, 'Driver TeleOp', null, 3).map.id, op.id);
  assert.equal(editTarget(withOp, null, 'Driver TeleOp', p.maps[0].id, 3).map.id, p.maps[0].id);
});

test('replaceMap swaps one map and touches its profile', () => {
  const p = newProfile('P', 1);
  const s = { ...emptySettings(), profiles: [p], activeProfileId: p.id };
  const m = { ...p.maps[0], name: 'Changed' };
  const out = replaceMap(s, p.id, m, 50);
  assert.equal(out.profiles[0].maps[0].name, 'Changed');
  assert.equal(out.profiles[0].updated, 50);
  assert.equal(s.profiles[0].maps[0].name, ALL_TELEOPS);
});

test('scan hits become unconfirmed guesses with their source line', () => {
  const b = scanHitBinding(hit());
  assert.equal(b.pad, 2);
  assert.equal(b.control, 'a');
  assert.equal(b.mode, 'hold');
  assert.equal(b.action, 'Intake reverse');
  assert.equal(b.source, 'scan');
  assert.equal(b.confirmed, false);
  assert.deepEqual(b.ref, { file: hit().file, line: 12, snippet: hit().snippet });
  // unknown pad → gamepad 1 with a note; no action → the snippet
  const u = scanHitBinding(hit({ pad: null, action: '' }));
  assert.equal(u.pad, 1);
  assert.match(u.note, /Gamepad not known/);
  assert.match(u.action, /^Code: if \(gamepad2\.a\)/);
  // a combo and PlayStation names normalize
  const c = scanHitBinding(hit({ control: 'cross', with: ['left_bumper', 'cross'] }));
  assert.equal(c.control, 'a');
  assert.deepEqual(c.with, ['left_bumper']);
  assert.equal(scanHitBinding(hit({ control: '  ' })), null);
});

test('scan import skips slots that already have a label and duplicate hits', () => {
  const m = newMap(1, 'Driver TeleOp');
  m.pads[2].bindings.push({ id: 'b1', pad: 2, control: 'b', action: 'Mine', mode: 'press', source: 'user', confirmed: true });
  const r = importScanHits(m, [hit(), hit({ line: 40 }), hit({ control: 'b' }), hit({ control: 'x', pad: 1 })], 99);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 2);
  assert.equal(r.map.updated, 99);
  assert.equal(r.map.pads[2].bindings.find((b) => b.id === 'b1').action, 'Mine');
  assert.equal(r.map.pads[1].bindings.length, 1);
  // nothing new → the same map object
  const again = importScanHits(r.map, [hit()], 100);
  assert.equal(again.added, 0);
  assert.equal(again.map, r.map);
});

test('scan groups: the preferred OpMode first, then by name', () => {
  const g = scanGroups([hit({ opMode: 'B' }), hit({ opMode: 'A' }), hit({ opMode: 'Driver TeleOp' }), hit({ opMode: '' })], 'Driver TeleOp');
  assert.deepEqual(
    g.map((x) => x.opMode),
    ['Driver TeleOp', 'A', 'B', 'Unknown OpMode'],
  );
});

test('source badges: words, not color alone', () => {
  const base = { id: 'x', pad: 1, control: 'a', action: 'Go', mode: 'press' };
  assert.equal(sourceBadge({ origin: 'robot', binding: { ...base, source: 'robot', confirmed: true } }).text, 'From robot');
  assert.equal(sourceBadge({ origin: 'map', binding: { ...base, source: 'user', confirmed: true } }).text, 'Yours');
  assert.equal(sourceBadge({ origin: 'map', binding: { ...base, source: 'robot', confirmed: true } }).text, 'Copied from robot');
  const t = sourceBadge({ origin: 'map', binding: { ...base, source: 'tunable', confirmed: false } });
  assert.equal(t.text, 'Unconfirmed guess');
  assert.match(t.detail, /pad is not known/);
  const s = sourceBadge({ origin: 'map', binding: { ...base, source: 'scan', confirmed: false, ref: { file: 'C:\\a\\Drive.java', line: 4 } } });
  assert.match(s.detail, /Drive\.java:4/);
  assert.equal(guessText(1), '1 guess');
  assert.equal(guessText(3, 'unconfirmed '), '3 unconfirmed guesses');
});

test('roving keys: arrows wrap, Home and End jump, other keys do not move', () => {
  assert.equal(rovingTarget('ArrowRight', 0, 3), 1);
  assert.equal(rovingTarget('ArrowDown', 2, 3), 0);
  assert.equal(rovingTarget('ArrowLeft', 0, 3), 2);
  assert.equal(rovingTarget('ArrowUp', 1, 3), 0);
  assert.equal(rovingTarget('Home', 2, 3), 0);
  assert.equal(rovingTarget('End', 0, 3), 2);
  assert.equal(rovingTarget('Tab', 0, 3), null);
  assert.equal(rovingTarget('ArrowRight', 0, 0), null);
  assert.equal(rovingTarget('ArrowRight', -1, 4), 0);
  assert.equal(rovingTarget('ArrowLeft', -1, 4), 3);
});

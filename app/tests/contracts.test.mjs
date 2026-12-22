// Consistency checks for the contracts that later steps build on: the Controllers constants in shared/protocol.ts
// against the hand-written fixtures (control ids, gamepad snapshots), the project-file names in shared/names.ts, the
// team identity helpers (lib/teamIdentity.ts), and the moved color math and presets.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTROL_IDS,
  GAMEPAD_BITS,
  GAMEPAD_FLAGS,
  GAMEPAD_MONITOR_LEASE_MS,
  GAMEPAD_MONITOR_RENEW_MS,
  GAMEPAD_SNAPSHOT_LENGTH,
  GAMEPAD_SNAPSHOT_VERSION,
  GAMEPAD_TOPICS,
  MATCH_RULES,
  TOPIC_ROLES,
} from '../shared/protocol.ts';
import { CONTROLS_BACKUP_SUFFIX, CONTROLS_FILE, CONTROLS_FILE_MAX_BYTES, KINETIC_ASSETS_SEGMENTS } from '../shared/names.ts';
import { BLACK, WHITE, contrast, mix, parseHex, toHex } from '../shared/colorMath.ts';
import { ACCENT_PRESETS, DEFAULT_ACCENT } from '../src/lib/accentPresets.ts';
import { DEFAULT_THEME_ID, THEME_PRESETS } from '../src/lib/themePresets.ts';
import { DEFAULT_THEME_COLORS, THEME_COLORS_KEY } from '../src/lib/themeModel.ts';
import {
  EMPTY_TEAM,
  TEAM_IDENTITY_KEY,
  normalizeTeamIdentity,
  normalizeTeamName,
  normalizeTeamNumber,
  teamLabel,
  teamLine,
} from '../src/lib/teamIdentity.ts';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

// ------------------------------------------------------------------------------------------------ control ids

test('CONTROL_IDS equals the control-ids fixture, in order', () => {
  const ids = fixture('control-ids.json');
  assert.deepEqual([...CONTROL_IDS], ids.ids);
  assert.equal(new Set(CONTROL_IDS).size, CONTROL_IDS.length);
});

test('control-ids fixture: every case maps to a known id; combos use known modifiers; unknown ids are not ids', () => {
  const f = fixture('control-ids.json');
  const known = new Set(CONTROL_IDS);
  for (const id of known) assert.ok(f.cases.some((c) => c.in === id && c.id === id), `identity case for ${id}`);
  for (const c of f.cases) assert.ok(known.has(c.id), `${JSON.stringify(c.in)} -> ${c.id}`);
  for (const c of f.combos) for (const w of c.with) assert.ok(known.has(w), `${c.in}: modifier ${w}`);
  for (const u of f.unknown) {
    assert.equal(u.id, u.in, 'unknown kept verbatim');
    assert.ok(!known.has(u.id));
  }
  // the spec's required aliases are present
  const byIn = new Map(f.cases.map((c) => [c.in, c.id]));
  assert.equal(byIn.get('ls'), 'left_stick');
  assert.equal(byIn.get('l3'), 'left_stick_button');
  assert.equal(byIn.get('lsb'), 'left_stick_button');
  assert.equal(byIn.get('cross'), 'a');
  assert.equal(byIn.get('X'), 'x', '"X" is always the SDK field x');
  assert.ok(f.combos.some((c) => c.in === 'lb+a'));
  assert.ok(f.combos.some((c) => c.in === 'Left Bumper + Cross'));
});

// ------------------------------------------------------------------------------------------------ gamepad snapshot

/** A reference decoder of the snapshot layout (CONTROLLERS-SPEC section 9.1), only to check the fixture. */
function decode(values) {
  if (!Array.isArray(values) || values.length !== GAMEPAD_SNAPSHOT_LENGTH || values[0] !== GAMEPAD_SNAPSHOT_VERSION) {
    return { status: 'unsupported' };
  }
  const bits = values[7];
  const buttons = GAMEPAD_BITS.filter((_, i) => Math.floor(bits / 2 ** i) % 2 === 1);
  const touch = {};
  if (buttons.includes('touchpad_finger_1')) touch.f1 = [values[8], values[9]];
  if (buttons.includes('touchpad_finger_2')) touch.f2 = [values[10], values[11]];
  const flags = {};
  for (const [k, bit] of Object.entries(GAMEPAD_FLAGS)) flags[k] = (values[12] & bit) !== 0;
  return {
    status: 'ok',
    sticks: { lx: values[1], ly: values[2], rx: values[3], ry: values[4] },
    triggers: { lt: values[5], rt: values[6] },
    buttons,
    flags,
    touch,
  };
}

test('gamepad snapshot constants match the fixture', () => {
  const f = fixture('gamepad-snapshot.json');
  assert.equal(f.version, GAMEPAD_SNAPSHOT_VERSION);
  assert.equal(f.length, GAMEPAD_SNAPSHOT_LENGTH);
  assert.deepEqual(f.bits, [...GAMEPAD_BITS]);
  assert.deepEqual(f.flags, { ...GAMEPAD_FLAGS });
  assert.equal(GAMEPAD_BITS.length, 18);
  assert.ok(2 ** GAMEPAD_BITS.length < 2 ** 21, 'bits fit below 2^21');
});

test('gamepad snapshot fixture: every sample decodes as expected; every bit and flag is covered', () => {
  const f = fixture('gamepad-snapshot.json');
  const seenBits = new Set();
  const seenFlags = new Set();
  for (const s of f.samples) {
    assert.equal(s.values.length, GAMEPAD_SNAPSHOT_LENGTH, s.name);
    assert.deepEqual(decode(s.values), s.expect, s.name);
    for (const b of s.expect.buttons) seenBits.add(b);
    for (const [k, on] of Object.entries(s.expect.flags)) if (on) seenFlags.add(k);
  }
  assert.deepEqual([...seenBits].sort(), [...GAMEPAD_BITS].sort());
  assert.deepEqual([...seenFlags].sort(), Object.keys(GAMEPAD_FLAGS).sort());
  assert.ok(f.invalid.some((s) => s.values.length === GAMEPAD_SNAPSHOT_LENGTH && s.values[0] !== GAMEPAD_SNAPSHOT_VERSION), 'a wrong version');
  assert.ok(f.invalid.some((s) => s.values.length !== GAMEPAD_SNAPSHOT_LENGTH), 'a wrong length');
  for (const s of f.invalid) assert.deepEqual(decode(s.values), s.expect, s.name);
});

test('gamepad monitor and Controllers constants', () => {
  assert.equal(GAMEPAD_MONITOR_RENEW_MS, 2000);
  assert.equal(GAMEPAD_MONITOR_LEASE_MS, 5000);
  assert.ok(GAMEPAD_MONITOR_RENEW_MS < GAMEPAD_MONITOR_LEASE_MS, 'renewals arrive before the lease runs out');
  assert.deepEqual(GAMEPAD_TOPICS, {
    pad1: 'Kinetic/Gamepad1',
    pad2: 'Kinetic/Gamepad2',
    type1: 'Kinetic/Gamepad1/Type',
    type2: 'Kinetic/Gamepad2/Type',
    controlsPrefix: 'Kinetic/Controls/',
  });
  assert.deepEqual(MATCH_RULES, { telemetry: 'R704', wireless: 'R904' });
  for (const r of ['gamepad', 'gamepadType', 'controlMap', 'gamePiece', 'loopTime']) assert.ok(TOPIC_ROLES.includes(r), r);
});

test('project file names', () => {
  assert.deepEqual([...KINETIC_ASSETS_SEGMENTS], ['TeamCode', 'src', 'main', 'assets', 'kinetic']);
  assert.equal(CONTROLS_FILE, 'controls.json');
  assert.equal(CONTROLS_BACKUP_SUFFIX, '.kinetic-bak');
  assert.equal(CONTROLS_FILE_MAX_BYTES, 262144);
});

// ------------------------------------------------------------------------------------------------ team identity

test('team identity: normalized number and name', () => {
  assert.equal(TEAM_IDENTITY_KEY, 'teamIdentity');
  assert.deepEqual(EMPTY_TEAM, { number: '', name: '' });
  assert.deepEqual(normalizeTeamIdentity(null), { number: '', name: '' });
  assert.deepEqual(normalizeTeamIdentity('12345'), { number: '', name: '' });
  assert.deepEqual(normalizeTeamIdentity({ number: ' #12 345 ', name: '  Robo   Rangers ' }), { number: '12345', name: 'Robo Rangers' });
  assert.equal(normalizeTeamNumber('1234567'), '123456', 'at most 6 digits');
  assert.equal(normalizeTeamNumber(98765), '98765');
  assert.equal(normalizeTeamNumber('abc'), '');
  assert.equal(normalizeTeamNumber(undefined), '');
  assert.equal(normalizeTeamName('Line\nbreak\tand\u0007bell sep'), 'Line break and bell sep');
  assert.equal(normalizeTeamName('x'.repeat(80)).length, 60);
  assert.equal(normalizeTeamName(42), '42');
  // normalizing twice changes nothing
  const once = normalizeTeamIdentity({ number: '0012', name: ` ${'é'.repeat(70)} ` });
  assert.deepEqual(normalizeTeamIdentity(once), once);
  assert.equal(once.number, '12', 'leading zeros are dropped (FTC team numbers have none)');
});

test('team identity: label and line for each empty and filled case', () => {
  assert.equal(teamLabel({ number: '12345', name: 'Robo Rangers' }), 'Team 12345');
  assert.equal(teamLabel({ number: '', name: 'Robo Rangers' }), '');
  assert.equal(teamLabel(null), '');
  assert.equal(teamLine({ number: '12345', name: 'Robo Rangers' }), 'Team 12345 Robo Rangers');
  assert.equal(teamLine({ number: '12345', name: '' }), 'Team 12345');
  assert.equal(teamLine({ number: '', name: 'Robo Rangers' }), 'Robo Rangers');
  assert.equal(teamLine({ number: '', name: '' }), '');
  assert.equal(teamLine(undefined), '');
});

// ------------------------------------------------------------------------------------------------ color math

test('color math and presets moved out of appearance.ts', () => {
  assert.deepEqual(parseHex('#6B4A94'), [107, 74, 148]);
  assert.deepEqual(parseHex(' 6b4a94 '), [107, 74, 148]);
  assert.equal(parseHex('#fff'), null);
  assert.equal(parseHex(null), null);
  assert.equal(toHex([300, -5, 127.6]), '#ff0080');
  assert.equal(Math.round(contrast(WHITE, BLACK)), 21);
  assert.equal(contrast([10, 20, 30], [10, 20, 30]), 1);
  assert.deepEqual(mix(BLACK, WHITE, 0.5), [127.5, 127.5, 127.5]);
  assert.equal(DEFAULT_ACCENT, '#6b4a94');
  assert.equal(ACCENT_PRESETS.length, 9);
  assert.equal(ACCENT_PRESETS[0].hex, DEFAULT_ACCENT);
  for (const p of ACCENT_PRESETS) assert.ok(parseHex(p.hex), p.name);
});

test('theme presets (THEME-SPEC 1.3): the contract the Settings gallery, the audit, and the exports build on', () => {
  assert.equal(THEME_COLORS_KEY, 'themeColors');
  assert.equal(DEFAULT_THEME_ID, 'iris');
  assert.deepEqual(DEFAULT_THEME_COLORS, { preset: 'iris', primary: '', accent: '', linkAccent: false, from: 'iris' });
  assert.equal(THEME_PRESETS.length, 10);
  assert.equal(new Set(THEME_PRESETS.map((p) => p.id)).size, 10, 'unique ids');
  for (const p of THEME_PRESETS) {
    assert.deepEqual(Object.keys(p).sort(), ['accent', 'accentName', 'id', 'name', 'primary', 'primaryName']);
    assert.match(p.id, /^[a-z]+$/);
    assert.match(p.primary, /^#[0-9a-f]{6}$/);
    assert.match(p.accent, /^#[0-9a-f]{6}$/);
    // "Groundwork" (the default) is the longest; the UI audit checks the gallery card at every window size.
    assert.ok(p.name.length <= 10, `${p.name} fits a gallery card`);
  }
  assert.equal(THEME_PRESETS[0].primary, DEFAULT_ACCENT);
  // Graphite (second) is fixed: its pair is its chrome (Iris Deep title bars, Iris accent); the others follow the accent presets
  assert.deepEqual(THEME_PRESETS[1], { id: 'graphite', name: 'Graphite', primaryName: 'Iris Deep', primary: '#4e356e', accentName: 'Iris', accent: DEFAULT_ACCENT });
  assert.deepEqual(
    THEME_PRESETS.filter((p) => p.id !== 'graphite').map((p) => p.accent),
    ACCENT_PRESETS.map((p) => p.hex),
  );
  // the module has no runtime imports, so the UI audit can load it with a plain import (or its regex fallback)
  const src = readFileSync(new URL('../src/lib/themePresets.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import (?!type )/m);
});

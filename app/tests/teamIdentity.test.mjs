// Unit tests for src/lib/teamIdentity.ts (the team number and name of Settings > Network, shown in the status bar and
// on exported images), plus source checks that the status bar's fit levels drop the team label in the planned order
// and that nothing assumes a team number.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMPTY_TEAM,
  normalizeTeamIdentity,
  normalizeTeamName,
  normalizeTeamNumber,
  TEAM_IDENTITY_KEY,
  TEAM_NAME_MAX_LENGTH,
  TEAM_NUMBER_MAX_DIGITS,
  teamLabel,
  teamLine,
} from '../src/lib/teamIdentity.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('normalizeTeamIdentity: missing, null, and wrong shapes give the empty team', () => {
  assert.equal(TEAM_IDENTITY_KEY, 'teamIdentity');
  assert.deepEqual(EMPTY_TEAM, { number: '', name: '' });
  for (const v of [undefined, null, '', 0, 12345, '12345', true, []]) {
    assert.deepEqual(normalizeTeamIdentity(v), { number: '', name: '' }, `input ${JSON.stringify(v)}`);
  }
  assert.deepEqual(normalizeTeamIdentity({}), { number: '', name: '' });
  assert.deepEqual(normalizeTeamIdentity({ number: null, name: null }), { number: '', name: '' });
  assert.deepEqual(normalizeTeamIdentity({ number: {}, name: ['a'] }), { number: '', name: '' });
  // a fresh object every time, so a caller cannot change the frozen default
  const a = normalizeTeamIdentity(null);
  a.number = '1';
  assert.equal(normalizeTeamIdentity(null).number, '');
  assert.ok(Object.isFrozen(EMPTY_TEAM));
});

test('normalizeTeamNumber: digits only, at most 6, no leading zeros', () => {
  assert.equal(TEAM_NUMBER_MAX_DIGITS, 6);
  assert.equal(normalizeTeamNumber('12345'), '12345');
  assert.equal(normalizeTeamNumber(' #12 345 '), '12345');
  assert.equal(normalizeTeamNumber('Team 7-1'), '71');
  assert.equal(normalizeTeamNumber('123456'), '123456', 'six digits fit');
  assert.equal(normalizeTeamNumber('1234567'), '123456', 'a seventh digit is dropped');
  assert.equal(normalizeTeamNumber('0042'), '42', 'FTC team numbers have no leading zeros');
  assert.equal(normalizeTeamNumber('FTC #0412'), '412');
  assert.equal(normalizeTeamNumber('000'), '0');
  assert.equal(normalizeTeamNumber(98765), '98765');
  assert.equal(normalizeTeamNumber(NaN), '');
  assert.equal(normalizeTeamNumber(Infinity), '');
  assert.equal(normalizeTeamNumber('abc'), '');
  assert.equal(normalizeTeamNumber('１２３'), '', 'full-width digits are not ASCII digits');
  assert.equal(normalizeTeamNumber(null), '');
  assert.equal(normalizeTeamNumber(undefined), '');
});

test('normalizeTeamName: control characters, spaces, and the 60-character cap', () => {
  assert.equal(TEAM_NAME_MAX_LENGTH, 60);
  assert.equal(normalizeTeamName('  Robo   Rangers  '), 'Robo Rangers');
  assert.equal(normalizeTeamName('Line\nbreak\tand\u0007bell'), 'Line break and bell');
  assert.equal(normalizeTeamName('a\u0000b\u001fc\u007fd\u0085e\u009ff'), 'a b c d e f', 'C0, DEL, and C1 controls');
  assert.equal(normalizeTeamName('one\u2028two\u2029three'), 'one two three', 'line and paragraph separators');
  assert.equal(normalizeTeamName('\n\t '), '');
  assert.equal(normalizeTeamName('x'.repeat(80)), 'x'.repeat(60));
  assert.equal(normalizeTeamName('x'.repeat(60)), 'x'.repeat(60), 'exactly 60 is kept');
  // the cap counts characters, not UTF-16 units, so an emoji is never cut in half
  const emoji = '🤖'.repeat(70);
  assert.equal(Array.from(normalizeTeamName(emoji)).length, 60);
  assert.ok(!/[\ud800-\udbff]$/.test(normalizeTeamName(emoji)), 'no lone high surrogate at the end');
  // a space at the cut is trimmed
  assert.equal(normalizeTeamName(`${'x'.repeat(59)} yz`), 'x'.repeat(59));
  assert.equal(normalizeTeamName(42), '42');
  assert.equal(normalizeTeamName(null), '');
  assert.equal(normalizeTeamName({ toString: () => 'no' }), '', 'objects are not stringified');
});

test('normalizeTeamIdentity: idempotent, and extra keys are dropped', () => {
  const once = normalizeTeamIdentity({ number: '00 12', name: ` ${'é'.repeat(70)} `, color: '#fff' });
  assert.deepEqual(Object.keys(once).sort(), ['name', 'number']);
  assert.deepEqual(normalizeTeamIdentity(once), once);
  assert.equal(once.number, '12');
  assert.equal(once.name, 'é'.repeat(60));
});

test('teamLabel: "Team <n>" only when a number is set', () => {
  assert.equal(teamLabel({ number: '12345', name: 'Robo Rangers' }), 'Team 12345');
  assert.equal(teamLabel({ number: '123456', name: '' }), 'Team 123456');
  assert.equal(teamLabel({ number: '', name: 'Robo Rangers' }), '');
  assert.equal(teamLabel({ number: '', name: '' }), '');
  assert.equal(teamLabel({ number: ' 12 ', name: '' }), 'Team 12', 'an unnormalized number is cleaned');
  assert.equal(teamLabel(null), '');
  assert.equal(teamLabel(undefined), '');
});

test('teamLine: number and name, either one, or nothing', () => {
  assert.equal(teamLine({ number: '12345', name: 'Robo Rangers' }), 'Team 12345 Robo Rangers');
  assert.equal(teamLine({ number: '12345', name: '' }), 'Team 12345');
  assert.equal(teamLine({ number: '', name: 'Robo Rangers' }), 'Robo Rangers');
  assert.equal(teamLine({ number: '', name: '' }), '');
  assert.equal(teamLine({ number: '', name: '  ' }), '', 'a name of only spaces counts as empty');
  assert.equal(teamLine(null), '');
  assert.equal(teamLine(undefined), '');
});

// ------------------------------------------------------------------------------------------------ status bar levels

test('status bar: the team label gives way after the robot name and before the connection text shortens', () => {
  const src = read('../src/shell/StatusBar.tsx');
  const lv = Object.fromEntries([...src.matchAll(/const (LV_[A-Z_]+) = (\d+);/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(lv, { LV_NO_VERSION: 1, LV_NO_ROBOT_NAME: 2, LV_NO_TEAM: 3, LV_SHORT_CONN: 4, LV_NO_BATTERY: 5, LV_TIGHT: 6, LV_SHORT_FAULT: 7 });
  assert.match(src, /useFitLevel\(barRef, LV_SHORT_FAULT, fitKey\)/, 'the fit runs up to the last level (the fault chip shortens last)');
  assert.match(src, /const fitKey = \[[^\]]*teamText[^\]]*\]/, 'the fit key includes the team label');
  assert.match(src, /teamText && level < LV_NO_TEAM/, 'the label shows only when set and below its level');
  assert.match(src, /className="statusbar-team"/);
  // the middle tooltip starts with the visible team label (tests/statusBarTooltip.test.mjs), and the team line (with the
  // team name) follows as detail when it says more
  assert.match(src, /centerTooltip\(\{\s*team: teamText,/, 'the middle tooltip starts with the visible team label');
  assert.match(src, /detail: \[fullTeam !== teamText \? fullTeam : null,/, 'then the team line with the name');
});

test('status bar and Settings: no team number is assumed anywhere', () => {
  for (const rel of ['../src/shell/StatusBar.tsx', '../src/pages/settings/NetworkTab.tsx', '../src/lib/teamIdentity.ts']) {
    const src = read(rel);
    // no default number literal handed to the team setter or the label
    assert.doesNotMatch(src, /setTeam\(\{\s*number:\s*'\d/, `${rel} sets a fixed team number`);
    assert.doesNotMatch(src, /number:\s*'\d+'/, `${rel} has a fixed team number`);
  }
});

test('Settings > Network: the Team card comes first, with its scroll id', () => {
  const src = read('../src/pages/settings/NetworkTab.tsx');
  const order = ['<TeamCard />', '<ConnectionCard />', '<RatesCard />'].map((s) => src.indexOf(s));
  assert.ok(order.every((i) => i >= 0), 'all three cards are rendered');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Team, then Robot connection, then Update rates');
  assert.match(src, /<Card id="team" title="Team" sub="Shown in the status bar and on exported images\."/);
  // keyboard order inside the card: Team number, Team name, Clear
  const card = src.slice(src.indexOf('function TeamCard'), src.indexOf('function TeamField'));
  const pos = [/id="set-team-number"/, /id="set-team-name"/, />\s*Clear\s*</].map((re) => card.search(re));
  assert.ok(pos.every((i) => i >= 0), 'number, name, and Clear are all in the card');
  assert.deepEqual([...pos].sort((a, b) => a - b), pos);
  assert.match(card, /inputMode="numeric"/);
  // the number field keeps only digits itself; a maxLength would cut a pasted "Team 12345" before the digits are kept
  const numberField = card.slice(card.indexOf('id="set-team-number"'), card.indexOf('id="set-team-name"'));
  assert.doesNotMatch(numberField, /maxLength=/);
  assert.match(numberField, /clean=\{normalizeTeamNumber\}/);
});

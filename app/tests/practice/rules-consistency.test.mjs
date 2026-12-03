// Rules consistency (7b S2, PRACTICE-MATCH-SPEC §7): the shipped season pack's `telemetry` and `wireless` rule ids equal
// MATCH_RULES in shared/protocol.ts (CONTROLLERS-SPEC, competition mode), so the practice-only wording and the
// competition-mode switch name the same rules. Every shipped pack is checked, so a new season pack cannot drift.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { MATCH_RULES } from '../../shared/protocol.ts';
import { validateSeason } from '../../shared/season.ts';

const dir = new URL('../../shared/seasons/', import.meta.url);
const packs = readdirSync(dir)
  .filter((f) => f.endsWith('.season.json'))
  .map((f) => [f, JSON.parse(readFileSync(new URL(f, dir), 'utf8'))]);

test('at least the BIOBUZZ pack ships', () => {
  assert.ok(packs.some(([f]) => f === 'ftc-2026-biobuzz.season.json'));
});

test('telemetry and wireless rule ids equal MATCH_RULES in every shipped pack', () => {
  for (const [file, raw] of packs) {
    const { pack, errors } = validateSeason(raw);
    assert.deepEqual(errors, [], file);
    const byRole = Object.fromEntries(pack.rules.filter((r) => r.role).map((r) => [r.role, r.id]));
    assert.deepEqual(byRole, { telemetry: MATCH_RULES.telemetry, wireless: MATCH_RULES.wireless }, file);
  }
});

// Unit tests for src/components/tunables/search.ts (DEFAULT-TABS-SPEC U6): the tunable search shared by the Tunables
// page and the dashboard Tunables card.  Every id, type, and doc term that matched before still matches; label, units,
// role, and description terms now match; the Modified, Saved, and Read-only filters are unchanged.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldMatches, fieldSearchText, searchTerms } from '../src/components/tunables/search.ts';

const NONE = { modified: false, saved: false, readOnly: false };

/** The search as it was in pages/tunables/tree.ts before the move (id, type, doc text, and marker only). */
function legacyMatches(f, terms, filters, doc) {
  if (filters.modified && !f.modified) return false;
  if (filters.saved && !f.saved) return false;
  if (filters.readOnly && !f.readOnly) return false;
  if (!terms.length) return true;
  const hay = `${f.id} ${f.type} ${doc?.doc ?? ''} ${doc?.marker ?? ''}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

const field = (extra = {}) => ({
  id: 'RobotConstants.Shooter.FLYWHEEL_IDLE_TPS',
  group: 'RobotConstants.Shooter',
  name: 'FLYWHEEL_IDLE_TPS',
  className: 'org.firstinspires.ftc.teamcode.RobotConstants$Shooter',
  type: 'double',
  value: 900,
  defaultValue: 900,
  saved: false,
  modified: false,
  ...extra,
});

const FIELDS = [
  field(),
  field({ id: 'RobotConstants.Shooter.SHOT_TABLE', name: 'SHOT_TABLE', type: 'double[][]', modified: true }),
  field({ id: 'RobotConstants.Drive.MAX_SPEED', group: 'RobotConstants.Drive', name: 'MAX_SPEED', type: 'int', saved: true, modified: true }),
  field({ id: 'Arm.LOCKED', group: 'Arm', name: 'LOCKED', type: 'boolean', readOnly: true, readOnlyReason: 'static final' }),
  field({
    id: 'Arm.TARGET_DEG',
    group: 'Arm',
    name: 'TARGET_DEG',
    type: 'double',
    label: 'Arm target',
    units: 'deg',
    role: 'setpoint',
    description: 'Where the arm holds while scoring',
    declared: true,
    min: 0,
    max: 90,
  }),
  field({ id: 'Intake.MODE', group: 'Intake', name: 'MODE', type: 'enum', enumValues: ['IN', 'OUT'] }),
];

const DOCS = [undefined, { doc: 'Flywheel speed while idle, in ticks per second', marker: 'TUNE' }, { doc: '', marker: 'VERIFY' }];

const FILTERS = [
  NONE,
  { modified: true, saved: false, readOnly: false },
  { modified: false, saved: true, readOnly: false },
  { modified: false, saved: false, readOnly: true },
  { modified: true, saved: true, readOnly: false },
];

/** Terms taken from the ids, types, and docs (whole words, pieces, and two-term searches). */
const OLD_TERMS = [
  [],
  ['robotconstants'],
  ['shooter'],
  ['flywheel_idle'],
  ['tps'],
  ['double'],
  ['double[][]'],
  ['int'],
  ['boolean'],
  ['enum'],
  ['arm.target'],
  ['ticks', 'idle'],
  ['tune'],
  ['verify'],
  ['drive', 'max'],
  ['nothing-like-this'],
  ['shooter', 'drive'],
];

test('searchTerms: lower case, split on white space, empty terms dropped', () => {
  assert.deepEqual(searchTerms(''), []);
  assert.deepEqual(searchTerms('   '), []);
  assert.deepEqual(searchTerms('  Shooter   IDLE\tTps '), ['shooter', 'idle', 'tps']);
});

test('every id, type, and doc term that matched before still matches (and nothing that did not match now does)', () => {
  for (const f of FIELDS)
    for (const doc of DOCS)
      for (const filters of FILTERS)
        for (const terms of OLD_TERMS) {
          const before = legacyMatches(f, terms, filters, doc);
          // Fields without metadata: identical to the old search in both directions.
          if (!f.label && !f.units && !f.role && !f.description) {
            assert.equal(fieldMatches(f, terms, filters, doc), before, `${f.id} ${JSON.stringify(terms)} ${JSON.stringify(filters)}`);
          } else if (before) {
            assert.equal(fieldMatches(f, terms, filters, doc), true, `${f.id} ${JSON.stringify(terms)}`);
          }
        }
});

test('label, units, role, and description terms now match', () => {
  const f = FIELDS.find((x) => x.id === 'Arm.TARGET_DEG');
  for (const q of ['arm target', 'TARGET', 'deg', 'setpoint', 'scoring', 'holds while', 'arm setpoint deg']) {
    assert.equal(fieldMatches(f, searchTerms(q), NONE), true, q);
  }
  // Only the metadata has these words, so the old search missed them.
  for (const q of ['setpoint', 'scoring', 'holds']) assert.equal(legacyMatches(f, searchTerms(q), NONE), false, q);
  // Every term must match somewhere.
  assert.equal(fieldMatches(f, searchTerms('setpoint flywheel'), NONE), false);
});

test('metadata that is not a string is ignored', () => {
  const f = field({ label: 42, units: null, role: { x: 1 }, description: ['scoring'] });
  assert.equal(fieldMatches(f, ['42'], NONE), false);
  assert.equal(fieldMatches(f, ['scoring'], NONE), false);
  assert.equal(fieldMatches(f, ['flywheel'], NONE), true);
  assert.doesNotThrow(() => fieldSearchText(f));
});

test('filters are unchanged: Modified, Saved, and Read-only each narrow, and they combine', () => {
  const ids = (filters, terms = []) => FIELDS.filter((f) => fieldMatches(f, terms, filters)).map((f) => f.id);
  const legacyIds = (filters, terms = []) => FIELDS.filter((f) => legacyMatches(f, terms, filters)).map((f) => f.id);
  for (const filters of FILTERS) assert.deepEqual(ids(filters), legacyIds(filters));
  assert.deepEqual(ids({ modified: true, saved: false, readOnly: false }), ['RobotConstants.Shooter.SHOT_TABLE', 'RobotConstants.Drive.MAX_SPEED']);
  assert.deepEqual(ids({ modified: false, saved: true, readOnly: false }), ['RobotConstants.Drive.MAX_SPEED']);
  assert.deepEqual(ids({ modified: false, saved: false, readOnly: true }), ['Arm.LOCKED']);
  assert.deepEqual(ids({ modified: true, saved: true, readOnly: false }), ['RobotConstants.Drive.MAX_SPEED']);
  // A filter applies before the search: a matching term never brings back a filtered-out field.
  assert.deepEqual(ids({ modified: true, saved: false, readOnly: false }, ['flywheel']), []);
});

test('the doc text and marker from the project sources still match', () => {
  const f = field();
  const doc = { doc: 'Flywheel speed while idle, in ticks per second', marker: 'TUNE' };
  assert.equal(fieldMatches(f, ['ticks', 'second'], NONE, doc), true);
  assert.equal(fieldMatches(f, ['tune'], NONE, doc), true);
  assert.equal(fieldMatches(f, ['tune'], NONE), false);
});

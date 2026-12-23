// Unit tests for src/dashboard/slotCoverage.ts: "What's missing?" (DEFAULT-TABS-SPEC §2.5).  The layout is built from
// the default tab data (defaultTabDefs.ts) the way the generated layout saves it (config.slot plus config.roles).
// Fixtures are generic and simulator-shaped; no team's names.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverageOf, driveFound, summarizeCoverage } from '../src/dashboard/slotCoverage.ts';
import { DEFAULT_TAB_DEFS } from '../src/dashboard/defaultTabDefs.ts';
import { helpFor } from '../src/dashboard/slotHelp.ts';

/** A topic map from [name, type, meta?, extra?] rows. */
function topics(rows) {
  const out = {};
  for (const [name, type, meta, extra] of rows) out[name] = { name, type, writable: false, ...(meta ? { meta } : {}), ...(extra ?? {}) };
  return out;
}

/** The default tabs as a saved layout: one card per slot, keys empty, binds in config.roles. */
function defaultLayout() {
  return {
    tabs: DEFAULT_TAB_DEFS.map((t, i) => ({
      id: `tab${i}`,
      name: t.name,
      widgets: t.columns.flatMap((c) =>
        c.slots.map((s) => ({
          id: s.slot,
          type: s.type,
          title: s.title,
          config: { ...structuredClone(s.config ?? {}), slot: s.slot, ...(s.roles ? { roles: structuredClone(s.roles) } : {}) },
        })),
      ),
    })),
  };
}

const robot = (rows, extra = {}) => ({ topics: topics(rows), topicsListed: true, source: 'live', ...extra });
const byKey = (entries) => new Map(entries.map((e) => [e.key, e]));

// Simulator-shaped: older names, a pose, a button, a chooser, drive motors, and a camera.
const SIM = [
  ['Robot/Battery', 'double'],
  ['Robot/Status', 'string'],
  ['Robot/StatusLevel', 'string'],
  ['Limelight/valid', 'boolean'],
  ['Limelight/tagCount', 'double'],
  ['Shooter/VelocityTps', 'double'],
  ['Shooter/TargetTps', 'double'],
  ['Field/Robot', 'double[]', undefined, { kind: 'pose' }],
  ['Shooter/Record row', 'boolean', undefined, { kind: 'button', writable: true }],
  ['Auto/Route', 'string', { options: ['Left', 'Right'] }, { kind: 'chooser', writable: true }],
  ['HW/frontLeft/power', 'double'],
  ['HW/frontRight/power', 'double'],
  ['HW/backLeft/power', 'double'],
  ['HW/backRight/power', 'double'],
];

test('every entry is checking until the topic list arrives; a replay counts as listed', () => {
  const entries = coverageOf(defaultLayout(), { topics: {}, topicsListed: false });
  assert.ok(entries.length > 0);
  assert.ok(entries.every((e) => e.found === 'checking'));
  const sum = summarizeCoverage(entries);
  assert.equal(sum.checking, true);
  assert.equal(sum.found, 0);
  assert.deepEqual(sum.missing, [], 'nothing is listed as missing while checking');

  const replay = coverageOf(defaultLayout(), { topics: topics(SIM), topicsListed: false, source: 'replay' });
  assert.ok(replay.every((e) => e.found !== 'checking'));
});

test('binds count once per bind and role; statusLevel is not counted; buttons and commands count once', () => {
  const entries = coverageOf(defaultLayout(), robot([]));
  const keys = entries.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length, 'no duplicate keys');
  assert.equal(keys.filter((k) => k === 'battery').length, 1, 'the Battery on several tabs counts once');
  assert.ok(!keys.some((k) => k.endsWith(':statusLevel')), 'statusLevel only colors a glyph');
  assert.ok(keys.includes('status:status'));
  assert.ok(keys.includes('mechanism:measured') && keys.includes('mechanism:setpoint'), 'the graph lines count by role');
  assert.ok(keys.includes('mechanism'), 'the Mechanisms card counts on its own');
  assert.ok(keys.includes('robotButtons') && !keys.includes('commands'), 'Robot buttons and Commands are the same thing');
  for (const k of ['setpoints', 'tunables', 'camera', 'autoChoices', 'drive', 'position', 'heading', 'speed', 'gamePiece', 'vision', 'tagCount', 'loopTime']) {
    assert.ok(keys.includes(k), `${k} is a discovery point`);
  }
  // The first card that needs it is where "Go to card" goes.
  const battery = byKey(entries).get('battery');
  assert.equal(battery.tabName, 'Setup');
  assert.equal(battery.cardId, 'setup.battery');
  assert.equal(battery.slot, 'setup.battery');
  // Every entry has help words.
  for (const e of entries) assert.ok(helpFor(e.help).notFound, e.key);
});

test('nothing published: every entry is missing, and the summary lists them', () => {
  const entries = coverageOf(defaultLayout(), robot([]));
  assert.ok(entries.every((e) => e.found === false));
  const sum = summarizeCoverage(entries);
  assert.equal(sum.found, 0);
  assert.equal(sum.total, entries.length);
  assert.equal(sum.missing.length, entries.length);
});

test('the simulator: everything but the game piece, the loop time, setpoints, and tunables is found', () => {
  const entries = coverageOf(defaultLayout(), robot(SIM, { hello: { cameras: [{ name: 'Limelight' }] } }));
  const found = byKey(entries);
  for (const k of ['battery', 'status:status', 'vision', 'tagCount', 'position', 'heading', 'mechanism', 'mechanism:measured', 'mechanism:setpoint', 'robotButtons', 'autoChoices', 'drive', 'camera']) {
    assert.equal(found.get(k)?.found, true, k);
  }
  assert.equal(found.get('heading').found, true, 'heading from the main pose');
  assert.equal(found.get('speed').found, true, 'speed from the main pose');
  for (const k of ['gamePiece', 'loopTime', 'setpoints', 'tunables']) assert.equal(found.get(k)?.found, false, k);
  const sum = summarizeCoverage(entries);
  assert.deepEqual(sum.missing.map((e) => e.key).sort(), ['gamePiece', 'loopTime', 'setpoints', 'tunables']);
  assert.equal(sum.found + sum.missing.length, sum.total);
  // "{n} cards are waiting for data" counts the distinct cards the missing entries point at.
  assert.equal(sum.missingCards, new Set(sum.missing.map((e) => e.cardId)).size);
  assert.ok(sum.missingCards >= 1 && sum.missingCards <= sum.missing.length);
});

test('summarizeCoverage: missingCards counts each card once, and is 0 while checking', () => {
  const e = (key, cardId, found) => ({ key, help: key, tabId: 't', tabName: 'Setup', cardId, cardTitle: cardId, found });
  const sum = summarizeCoverage([e('gamePiece', 'readouts', false), e('tagCount', 'readouts', false), e('loopTime', 'status', false), e('battery', 'battery', true)]);
  assert.deepEqual([sum.total, sum.found, sum.missing.length, sum.missingCards, sum.checking], [4, 1, 3, 2, false]);
  const checking = summarizeCoverage([e('gamePiece', 'readouts', false), e('battery', 'battery', 'checking')]);
  assert.deepEqual([checking.checking, checking.missing.length, checking.missingCards], [true, 0, 0]);
  assert.deepEqual(summarizeCoverage([]), { found: 0, total: 0, checking: false, missing: [], missingCards: 0 });
});

test('roles with other names are found by role; tunables and setpoint tunables count', () => {
  const rows = [
    ['Bot/Volts', 'double', { role: 'batteryVolts' }],
    ['Claw/Holding', 'boolean', { role: 'gamePiece' }],
    ['Arm/Pos', 'double', { role: 'measured', group: 'Arm' }],
    ['Arm/Goal', 'double', { role: 'setpoint', group: 'Arm' }],
  ];
  const tunableById = {
    'Consts.Arm.TARGET': { id: 'Consts.Arm.TARGET', group: 'Consts.Arm', name: 'TARGET', type: 'double', value: 0, role: 'setpoint', declared: true, min: 0, max: 90 },
  };
  const found = byKey(coverageOf(defaultLayout(), robot(rows, { tunableById })));
  for (const k of ['battery', 'gamePiece', 'mechanism', 'mechanism:measured', 'mechanism:setpoint', 'setpoints', 'tunables']) assert.equal(found.get(k).found, true, k);
});

test('a key the user chose (a hand-edited layout keeps its bind) counts when that topic is published', () => {
  const layout = {
    tabs: [{ id: 't', name: 'Mine', widgets: [{ id: 'w', type: 'gauge', title: 'Volts', config: { topic: 'Hub/Volts', roles: [{ key: 'topic', bind: 'battery' }] } }] }],
  };
  assert.equal(coverageOf(layout, robot([['Hub/Volts', 'double']]))[0].found, true);
  assert.equal(coverageOf(layout, robot([['Robot/Battery', 'double']]))[0].found, false, 'the chosen topic wins over a found one');
});

test('list layouts are searched, and a card with a topic of its own needs that topic', () => {
  const layout = {
    tabs: [
      {
        id: 't',
        name: 'Mine',
        widgets: [
          { id: 'plain', type: 'gauge', title: 'Arm', config: { topic: 'Arm/Pos' } },
          { id: 'list', type: 'list-layout', title: 'List', config: {}, children: [{ id: 'cam', type: 'camera', title: 'Camera', config: {} }] },
        ],
      },
    ],
  };
  const entries = coverageOf(layout, robot([]));
  assert.deepEqual(entries.map((e) => [e.key, e.cardId]), [['topic:Arm/Pos', 'plain'], ['camera', 'cam']]);
});

test('counters.inputRows replaces the built-in estimate for Robot inputs cards', () => {
  const layout = defaultLayout();
  const none = byKey(coverageOf(layout, robot(SIM), { inputRows: () => 0 }));
  assert.equal(none.get('robotButtons').found, false);
  const some = byKey(coverageOf(layout, robot([]), { inputRows: () => 2 }));
  assert.equal(some.get('robotButtons').found, true);
  assert.equal(some.get('setpoints').found, true);
});

test('driveFound: wheels by role, a two-sided drive, motor names, and not enough wheels', () => {
  const wheel = (name, w, role = 'wheelPower', group = 'Drive') => [name, 'double', { role, wheel: w, group }];
  assert.equal(driveFound(topics([wheel('D/a', 'fl'), wheel('D/b', 'fr'), wheel('D/c', 'bl'), wheel('D/d', 'br')])), true);
  assert.equal(driveFound(topics([wheel('T/l', 'l'), wheel('T/r', 'r')])), true, 'a two-sided drive');
  assert.equal(driveFound(topics([wheel('D/a', 'fl'), wheel('D/b', 'fr'), wheel('D/c', 'bl')])), false, 'three wheels');
  assert.equal(
    driveFound(topics([wheel('D/a', 'fl'), wheel('D/b', 'fr'), wheel('E/c', 'bl', 'wheelPower', 'Other'), wheel('E/d', 'br', 'wheelPower', 'Other')])),
    false,
    'wheels of two groups do not make one drive',
  );
  assert.equal(driveFound(topics([['HW/lf/power', 'double'], ['HW/rf/power', 'double'], ['HW/lb/power', 'double'], ['HW/rb/power', 'double']])), true);
  assert.equal(driveFound(topics([['HW/leftDrive/power', 'double'], ['HW/rightDrive/power', 'double']])), true, 'tank motors by name');
  assert.equal(driveFound(topics([['HW/arm/power', 'double'], ['HW/intake/power', 'double']])), false);
  assert.equal(driveFound({}), false);
});

test('a topic a card names itself counts once, unless a bind already finds it', () => {
  const card = (id, config, extra = {}) => ({ id, type: 'number', title: id, config, ...extra });
  const layout = {
    tabs: [
      {
        id: 't',
        name: 'Arm',
        widgets: [
          card('angle', { topic: 'Arm/Angle' }),
          card('again', { topic: 'Arm/Angle' }),
          card('graph', { series: [{ topic: 'Arm/Target' }, { topic: 'Robot/Battery' }] }, { type: 'graph' }),
          card('volts', { topic: '', roles: [{ key: 'topic', bind: 'battery' }] }),
        ],
      },
    ],
  };
  const entries = coverageOf(layout, robot([['Arm/Angle', 'double'], ['Robot/Battery', 'double']]));
  const map = byKey(entries);
  assert.equal(entries.length, 3);
  assert.equal(map.get('topic:Arm/Angle').found, true);
  assert.equal(map.get('topic:Arm/Angle').cardId, 'angle');
  assert.equal(map.get('topic:Arm/Target').found, false);
  assert.equal(map.get('topic:Arm/Target').topic, 'Arm/Target');
  assert.equal(map.has('topic:Robot/Battery'), false, 'the battery bind already finds it');
  assert.equal(helpFor(map.get('topic:Arm/Target').help).id, 'pinnedTopic');
  assert.equal(summarizeCoverage(entries).notSentYet, undefined);
  assert.equal(summarizeCoverage(entries, false).notSentYet, 1, 'before an OpMode it may still come');
});

// 1.9.0 fixes finished by S3W14F: (1) the Mechanisms dial card takes its range from mechanismView.ts groupRange and its
// status from mechStatus (Idle and "No new values for 12 s" too), so it agrees with the Mechanism view card; (2) a
// finished mechanism checks report fills the bring-up step's "____ passed, ____ failed" blanks, in a new starter
// (setUpMechanisms carries the report) and in a checklist that is already open; (3) the MegaTag card's topic names wrap
// instead of clipping.  The pure parts run from an esbuild bundle; the wiring and the CSS are checked as text.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from './bundle.mjs';

let W;
let C;
let cleanW;
let cleanC;
before(async () => {
  ({ mod: W, cleanup: cleanW } = await bundle('dial', [
    `export { dialRange, dialStatus, mechanismTopics, DIAL_START_RANGE } from './src/widgets/special/MechanismWidgets.tsx';`,
  ]));
  ({ mod: C, cleanup: cleanC } = await bundle('blanks', [
    `export { checksBlankIndexes, checksBlankPatches, newChecksReports, setUpMechanisms } from './src/pages/testday/MechanismChecks.tsx';`,
    `export { useMechCards, cardKey } from './src/pages/mechanisms/TestCard.tsx';`,
    `export { useMechPage } from './src/pages/MechanismsPage.tsx';`,
    `export { mechanismBringUpChecklist } from './src/pages/testday/starter.ts';`,
    `export { parseChecklist } from './src/pages/testday/parse.ts';`,
  ]));
});
after(() => {
  cleanW?.();
  cleanC?.();
});

const topic = (name, meta, type = 'double') => ({ name, type, writable: false, meta });
const topicsOf = (...list) => Object.fromEntries(list.map((t) => [t.name, t]));

// ------------------------------------------------------------------------------------------------ (1) dial range

test('1: a lift with soft limits in meta.mech gets them as its dial range, not 0 to 100', () => {
  const topics = topicsOf(
    topic('Lift/Setpoint', { role: 'setpoint', group: 'Lift', units: 'in', mech: { type: 'lift', units: 'in', min: 0, max: 28 } }),
    topic('Lift/Position', { role: 'measured', group: 'Lift', units: 'in' }),
    topic('Lift/AtTarget', { role: 'atTarget', group: 'Lift' }, 'boolean'),
  );
  const m = W.mechanismTopics(topics, 'Lift');
  assert.deepEqual(m.range, { min: 0, max: 28 });
  assert.equal(m.kind, 'lift');
  assert.deepEqual(W.dialRange(m, undefined, [40, 12]), { lo: 0, hi: 28 }, 'a fixed range never grows');
});

test('1: meta.min and meta.max on the measured topic win; a wheel never takes its position limits as a speed range', () => {
  const arm = topicsOf(
    topic('Arm/Setpoint', { role: 'setpoint', group: 'Arm', mech: { type: 'arm', units: 'deg', min: -10, max: 120 } }),
    topic('Arm/Angle', { role: 'measured', group: 'Arm', units: 'deg', min: -20, max: 140 }),
  );
  assert.deepEqual(W.mechanismTopics(arm, 'Arm').range, { min: -20, max: 140 });
  const wheel = topicsOf(
    topic('Shooter/Setpoint', { role: 'setpoint', group: 'Shooter', mech: { type: 'flywheel', units: 'ticks', min: 0, max: 5000 } }),
    topic('Shooter/Velocity', { role: 'measured', group: 'Shooter', units: 'ticks/s' }),
  );
  const m = W.mechanismTopics(wheel, 'Shooter');
  assert.equal(m.range, undefined);
  assert.equal(m.kind, 'flywheel');
});

test('1: the dial counts the group error topic toward the age, as the Mechanism view card does', () => {
  const topics = topicsOf(
    topic('Lift/Setpoint', { role: 'setpoint', group: 'Lift', mech: { type: 'lift', units: 'in', min: 0, max: 28 } }),
    topic('Lift/Position', { role: 'measured', group: 'Lift', units: 'in' }),
    topic('Lift/Error', { role: 'error', group: 'Lift', units: 'in' }),
  );
  assert.equal(W.mechanismTopics(topics, 'Lift').error, 'Lift/Error');
});

test('1: with no fixed range the dial starts at 0 to 1 and grows to a nice number over the values', () => {
  assert.deepEqual(W.DIAL_START_RANGE, { lo: 0, hi: 1 });
  const m = { range: undefined };
  const first = W.dialRange(m, undefined, [undefined, undefined]);
  assert.deepEqual(first, { lo: 0, hi: 1 }, 'not 0 to 100 before a value arrives');
  const grown = W.dialRange(m, first, [1500, 1800]);
  assert.deepEqual(grown, { lo: 0, hi: 2000 });
  assert.equal(W.dialRange(m, grown, [900, 1000]), grown, 'it only grows');
  assert.deepEqual(W.dialRange(m, grown, [-30, 0]), { lo: -35, hi: 2000 });
});

// ------------------------------------------------------------------------------------------------ (1) dial status

test('1: the dial status is the Mechanism view status: at target, moving, idle, stale, and nothing to say', () => {
  const lift = { kind: 'lift' };
  const r = { lo: 0, hi: 28 };
  assert.deepEqual(W.dialStatus(lift, true, 12, 12, r, 0.2), { kind: 'at', icon: '✓', text: 'At target' });
  assert.deepEqual(W.dialStatus(lift, false, 4, 12, r, 0.2), { kind: 'moving', icon: '…', text: 'Moving' });
  assert.deepEqual(W.dialStatus(lift, false, 4, 12, r, 12), { kind: 'stale', icon: '⏸', text: 'No new values for 12 s' });
  assert.deepEqual(W.dialStatus(lift, false, 4, undefined, r, 12), { kind: 'idle', icon: '–', text: 'Idle' }, 'no target: Idle, even with AtTarget false');
  assert.equal(W.dialStatus(lift, undefined, 4, undefined, r, null), null, 'no AtTarget and no target: nothing');
  assert.deepEqual(W.dialStatus(lift, true, 12, 12, r, 600), { kind: 'at', icon: '✓', text: 'At target' }, 'resting at its target is never stale');
  assert.deepEqual(W.dialStatus(lift, false, 4, 12, r, null).kind, 'moving', 'a replay (age not known) is never stale');
});

test('1: a wheel is Off when stopped with a zero target, and stale when its speed stops changing', () => {
  const wheel = { kind: 'flywheel' };
  const r = { lo: 0, hi: 2000 };
  assert.deepEqual(W.dialStatus(wheel, false, 0, 0, r, 30), { kind: 'idle', icon: '–', text: 'Off' });
  assert.deepEqual(W.dialStatus(wheel, undefined, 10, 0, r, 30), { kind: 'idle', icon: '–', text: 'Off' }, 'under 2% of the range is stopped');
  assert.deepEqual(W.dialStatus(wheel, true, 1500, 1500, r, 4), { kind: 'stale', icon: '⏸', text: 'No new values for 4 s' });
  assert.deepEqual(W.dialStatus(wheel, true, 1500, 1500, r, 1), { kind: 'at', icon: '✓', text: 'At target' });
});

test('1: the dial card renders the status as icon plus words, on the shared range, with a ticking age', () => {
  const src = read('src/widgets/special/MechanismWidgets.tsx');
  assert.ok(src.includes("import { growRange as growSeen, type Range } from './mechanismDrawing';"));
  assert.ok(src.includes("import { ageOf, mechStatus, type MechStatus } from './mechanismStatus';"));
  assert.ok(src.includes("import { folderOf, groupItemId, groupRange, legacyTopic, resolveItem, truthy, type ViewKind } from './mechanismView';"));
  assert.doesNotMatch(src, /\?\? \{ lo: 0, hi: 100 \}/);
  assert.doesNotMatch(src, /'… Moving'/, 'the words come from mechStatus');
  assert.match(src, /<span aria-hidden="true">\{status\.icon\}<\/span> \{status\.text\}/);
  assert.match(src, /const ageS = ageLive \? ageOf\(st\.valueTs, \[m\.measured, m\.setpoint, m\.atTarget, m\.error\], now\) : null;/);
  assert.match(src, /const seen = growSeen\(prevSeen, \[measured, target\]\);/, 'the stopped rule uses the range the Mechanism view card grows');
  assert.match(src, /const status = dialStatus\(m, at, measured, target, seen, ageS\);/);
  assert.match(src, /window\.setInterval\(\(\) => setTick\(\(t\) => t \+ 1\), 1000\)/);
});

// ------------------------------------------------------------------------------------------------ (2) blanks

const REPORT = {
  checks: [
    { id: 'directions', result: 'pass', message: '' },
    { id: 'encoder', result: 'pass', message: '' },
    { id: 'runMode', result: 'warn', message: 'liftLeft is RUN_USING_ENCODER.' },
    { id: 'limits', result: 'fail', message: 'The top mark is past the soft limit.' },
  ],
};
const SERVO_REPORT = { checks: [{ id: 'servo', result: 'pass', message: '' }] };

const openChecklist = () => {
  const list = C.parseChecklist(
    C.mechanismBringUpChecklist(
      [
        { name: 'Lift', type: 'lift' },
        { name: 'Claw', type: 'servo' },
      ],
      undefined,
    ),
  );
  const results = Object.fromEntries(list.items.map((it) => [it.id, { blanks: new Array(it.blanks).fill('') }]));
  return { list, results };
};
const stepOf = (list, name) => list.items.find((it) => it.text.includes(`checks for **${name}**`));

test('2: the "____ passed, ____ failed" blanks are found among a step\'s blanks, text first', () => {
  assert.deepEqual(C.checksBlankIndexes({ text: 'Run the mechanism checks: ____ passed, ____ failed', body: [] }), [0, 1]);
  assert.deepEqual(C.checksBlankIndexes({ text: 'Battery ____ V. Run the mechanism checks: ____ passed, ____ failed', body: [] }), [1, 2]);
  assert.deepEqual(C.checksBlankIndexes({ text: 'Run the mechanism checks (____)', body: ['Result: ____ passed, ____ failed'] }), [1, 2]);
  assert.equal(C.checksBlankIndexes({ text: 'Battery: ____ V', body: [] }), null);
});

test('2: a new report is one whose values changed and hold checks, from a checks or a servo check card', () => {
  const prevRun = { values: REPORT };
  const prev = { 'Lift:checks': prevRun, 'Lift:nudge': { values: { a: 1 } } };
  assert.deepEqual(C.newChecksReports(prev, prev), [], 'nothing changed');
  assert.deepEqual(C.newChecksReports({}, { 'Lift:checks': { values: REPORT } }), [{ name: 'Lift', values: REPORT }]);
  assert.deepEqual(C.newChecksReports({}, { 'Claw:servoCheck': { values: SERVO_REPORT } }), [{ name: 'Claw', values: SERVO_REPORT }]);
  assert.deepEqual(C.newChecksReports({}, { 'Lift:nudge': { values: { checks: REPORT.checks } } }), [], 'other cards are not checks');
  assert.deepEqual(C.newChecksReports({}, { 'Lift:checks': { values: null } }), [], 'a refused start has no report');
  assert.deepEqual(C.newChecksReports({}, { 'Lift:checks': { values: { checks: [] } } }), [], 'a report with no checks fills nothing');
  assert.deepEqual(C.newChecksReports({}, { 'Arm:Upper:checks': { values: REPORT } }), [{ name: 'Arm:Upper', values: REPORT }], 'a colon in the name stays');
});

test('2: an open checklist\'s step for the mechanism is filled when its report arrives; the other mechanism\'s stays blank', () => {
  const { list, results } = openChecklist();
  const lift = stepOf(list, 'Lift');
  const claw = stepOf(list, 'Claw');
  const patches = C.checksBlankPatches(list.items, results, [{ name: 'Lift', values: REPORT }]);
  assert.deepEqual(Object.keys(patches), [lift.id]);
  assert.deepEqual(patches[lift.id], ['3 (1 with a warning)', '1']);
  assert.equal(patches[claw.id], undefined);
  const both = C.checksBlankPatches(list.items, results, [
    { name: 'lift', values: REPORT },
    { name: 'Claw', values: SERVO_REPORT },
  ]);
  assert.deepEqual(both[lift.id], ['3 (1 with a warning)', '1'], 'the name matches in any case');
  assert.deepEqual(both[claw.id], ['1', '0']);
});

test('2: typed blanks are kept; blanks an earlier report filled follow the new one', () => {
  const { list, results } = openChecklist();
  const lift = stepOf(list, 'Lift');
  const typed = { ...results, [lift.id]: { blanks: ['5', ''] } };
  assert.deepEqual(C.checksBlankPatches(list.items, typed, [{ name: 'Lift', values: REPORT }]), {}, 'a typed blank is never overwritten');
  const earlier = { ...results, [lift.id]: { blanks: ['3 (1 with a warning)', '1'] } };
  const filled = new Map([[lift.id, ['3 (1 with a warning)', '1']]]);
  const rerun = { checks: [{ id: 'a', result: 'pass' }, { id: 'b', result: 'pass' }] };
  assert.deepEqual(C.checksBlankPatches(list.items, earlier, [{ name: 'Lift', values: rerun }], filled), { [lift.id]: ['2', '0'] });
  assert.deepEqual(C.checksBlankPatches(list.items, earlier, [{ name: 'Lift', values: REPORT }], filled), {}, 'the same values: no change');
});

test('2: a checklist with one unnamed checks step takes a lone report; with no matching step nothing changes', () => {
  const list = C.parseChecklist(C.mechanismBringUpChecklist([], undefined));
  const results = Object.fromEntries(list.items.map((it) => [it.id, { blanks: new Array(it.blanks).fill('') }]));
  const step = list.items.find((it) => /____ passed, ____ failed/.test(it.text));
  const at = C.checksBlankIndexes(step);
  const p = C.checksBlankPatches(list.items, results, [{ name: 'Intake', values: REPORT }]);
  assert.deepEqual([p[step.id][at[0]], p[step.id][at[1]]], ['3 (1 with a warning)', '1']);
  assert.deepEqual(
    C.checksBlankPatches(list.items, results, [
      { name: 'Intake', values: REPORT },
      { name: 'Lift', values: REPORT },
    ]),
    {},
    'two reports and one unnamed step: which one is not known',
  );
  const plain = C.parseChecklist('# T\n\n- [ ] **1.1** Battery: ____ V\n');
  assert.deepEqual(C.checksBlankPatches(plain.items, {}, [{ name: 'Lift', values: REPORT }]), {});
});

test('2: setUpMechanisms carries each set-up mechanism\'s last checks report into the bring-up starter', () => {
  C.useMechPage.setState((s) => ({
    mech: {
      ...s.mech,
      entries: [
        { name: 'Lift', kinetic: { version: 2, type: 'lift', motors: [], gains: {}, units: 'ticks' }, unreadable: false, session: {} },
        { name: 'Claw', kinetic: { version: 2, type: 'servo', motors: [], gains: {}, units: 'ticks' }, unreadable: false, session: {} },
      ],
    },
  }));
  C.useMechCards.setState({ runs: { [C.cardKey('Lift', 'checks')]: { values: REPORT } } });
  const list = C.setUpMechanisms();
  assert.deepEqual(list.map((m) => [m.name, m.type, m.checks ?? null]), [
    ['Lift', 'lift', REPORT],
    ['Claw', 'servo', null],
  ]);
  const text = C.mechanismBringUpChecklist(list, undefined);
  assert.match(text, /checks for \*\*Lift\*\* from the Mechanism checks card: 3 \(1 with a warning\) passed, 1 failed/);
  assert.match(text, /checks for \*\*Claw\*\* from the Mechanism checks card: ____ passed, ____ failed/);
});

test('2: Test Day fills the open session from each report that arrives', () => {
  const src = read('src/pages/TestDayPage.tsx');
  assert.match(src, /return useMechCards\.subscribe\(\(st\) => \{\n\s+const reports = newChecksReports\(prev, st\.runs\);/);
  assert.match(src, /const patches = checksBlankPatches\(list\.items, s\.results, reports, filled\);/);
});

// ------------------------------------------------------------------------------------------------ (3) MegaTag topics

test('3: the MegaTag card\'s topic names wrap (after a "/" first) instead of clipping, with the full name kept', () => {
  const css = read('src/pages/vision/megatag.css');
  const i = css.indexOf('\n.mt-topic {');
  const rule = css.slice(i, css.indexOf('}', i));
  assert.match(rule, /white-space: normal;/);
  assert.match(rule, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(rule, /nowrap|overflow: hidden|text-overflow/);
  const src = read('src/pages/vision/MegaTagCard.tsx');
  assert.match(src, /<span className="mono muted mt-topic" title=\{p\.topic\}>\n\s+<TopicName name=\{p\.topic\} \/>/);
  assert.match(src, /\/<wbr \/>/);
});

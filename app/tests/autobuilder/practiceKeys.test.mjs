// PRACTICE Phase 2 project keys: named-command
// pieces, scores, and mechanismGoal, robot.preload, and robot.envelope parse, round-trip losslessly (unknown keys at
// every level included), and a bad value is dropped with a warning that names it while the file still loads.  The Java
// reader tolerates the same keys (robot/test/com/kinetic/auto/KineticModelTest.java, practiceKeysLoadWithNoWarning).
// Synthetic data only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultProject } from '../../src/autobuilder/model.ts';
import {
  canonicalNamedCommand, patchNamedPieces, patchNamedScores, serializeProject,
} from '../../src/autobuilder/modelSerialize.ts';
import {
  isRobotEnvelope, normalizeProject, parseProjectText, robotEnvelope,
} from '../../src/autobuilder/modelParse.ts';
import { patchRobot } from '../../src/autobuilder/panels/logic.ts';
import { DIR } from './helpers.mjs';

const text = (v) => JSON.stringify(v, null, 2) + '\n';

function parse(raw) {
  const r = typeof raw === 'string' ? parseProjectText(raw) : normalizeProject(raw);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r;
}

/** A default project file with every new key, written in the canonical key order. */
function practiceFile() {
  const base = JSON.parse(serializeProject(defaultProject()));
  base.robot.mechanisms = [
    { name: 'Lift', xIn: 0, yIn: 0, headingDeg: 0 },
    { name: 'Shooter', xIn: -4, yIn: 0, headingDeg: 180 },
  ];
  base.robot.preload = 3;
  base.robot.envelope = {
    longAxis: 'length',
    heightIn: 16,
    extensions: [
      { name: 'Lift', side: 'up', mechanism: 'Lift', inPerUnit: 1, baseIn: 16 },
      { name: 'Intake', side: 'front', mechanicalMaxIn: 6, softwareMaxIn: 5 },
    ],
  };
  base.namedCommands = {
    intake: { previewSeconds: 1.5, description: 'Runs the intake', pieces: { in: 'fill', element: 'pieceA' } },
    score: {
      previewSeconds: 0.8,
      pieces: { out: 2, element: 'pieceA' },
      scores: { achievement: 'goalTip', target: 'goal' },
      mechanismGoal: { mechanism: 'Lift', goal: { kind: 'preset', preset: 'HIGH' }, waitAtGoal: true },
    },
    spinUp: { mechanismGoal: { mechanism: 'Shooter', goal: { kind: 'velocity', value: 1800, units: 'ticks/s' }, waitAtGoal: false } },
    grabOne: { pieces: { in: 1 } },
    park: { mechanismGoal: { mechanism: 'Lift', goal: { kind: 'position', value: 0, units: 'in' }, waitAtGoal: false } },
  };
  return base;
}

test('every new key is parsed, with no warnings', () => {
  const r = parse(text(practiceFile()));
  assert.deepEqual(r.warnings, []);
  const p = r.value;
  assert.equal(p.robot.preload, 3);
  assert.ok(isRobotEnvelope(p.robot.envelope));
  assert.equal(robotEnvelope(p.robot).longAxis, 'length');
  assert.equal(p.robot.envelope.heightIn, 16);
  assert.deepEqual(p.robot.envelope.extensions[0], { name: 'Lift', side: 'up', mechanism: 'Lift', inPerUnit: 1, baseIn: 16 });
  assert.deepEqual(p.robot.envelope.extensions[1], { name: 'Intake', side: 'front', mechanicalMaxIn: 6, softwareMaxIn: 5 });
  const n = p.namedCommands;
  assert.deepEqual(n.intake, { previewSeconds: 1.5, description: 'Runs the intake', pieces: { in: 'fill', element: 'pieceA' } });
  assert.deepEqual(n.score.pieces, { out: 2, element: 'pieceA' });
  assert.deepEqual(n.score.scores, { achievement: 'goalTip', target: 'goal' });
  assert.deepEqual(n.score.mechanismGoal, { mechanism: 'Lift', goal: { kind: 'preset', preset: 'HIGH' }, waitAtGoal: true });
  assert.deepEqual(n.spinUp.mechanismGoal.goal, { kind: 'velocity', value: 1800, units: 'ticks/s' });
  assert.equal(n.spinUp.mechanismGoal.waitAtGoal, false);
  assert.equal(n.grabOne.pieces.in, 1);
  assert.equal(n.park.mechanismGoal.goal.value, 0);
});

test('lossless: parse and save is byte-identical, twice', () => {
  const t = text(practiceFile());
  const saved = serializeProject(parse(t).value);
  assert.equal(saved, t);
  assert.equal(serializeProject(parse(saved).value), t);
});

test('lossless: unknown keys at every new level survive, after the known keys', () => {
  const f = practiceFile();
  f.robot.envelope.extensions[1].note = 'folds down';
  f.robot.envelope.measuredAt = '2026-12-01';
  f.namedCommands.score.pieces.colorSorted = true;
  f.namedCommands.score.scores.level = 2;
  f.namedCommands.score.mechanismGoal.goal.toleranceIn = 0.5;
  f.namedCommands.score.mechanismGoal.timeoutS = 2;
  f.namedCommands.score.extends = 'Lift';
  f.namedCommands.score.tags = ['auto', { x: [1, null] }];
  const t = text(f);
  const r = parse(t);
  assert.deepEqual(r.warnings, []);
  assert.equal(serializeProject(r.value), t);
  const s = r.value.namedCommands.score;
  assert.equal(s.extends, 'Lift');
  assert.deepEqual(Object.keys(s), ['previewSeconds', 'pieces', 'scores', 'mechanismGoal', 'extends', 'tags']);
  assert.deepEqual(Object.keys(s.mechanismGoal), ['mechanism', 'goal', 'waitAtGoal', 'timeoutS']);
  assert.equal(r.value.robot.envelope.measuredAt, '2026-12-01');
  assert.equal(r.value.robot.envelope.extensions[1].note, 'folds down');
});

test('edits through spreads and the dialog helpers keep the keys', () => {
  const p = parse(text(practiceFile())).value;
  const named = { ...p.namedCommands, score: { ...p.namedCommands.score, previewSeconds: 1.2 } };
  const q = { ...p, robot: patchRobot(p.robot, { widthIn: 17 }), namedCommands: named };
  const out = JSON.parse(serializeProject(q));
  assert.equal(out.robot.preload, 3);
  assert.equal(out.robot.envelope.extensions.length, 2);
  assert.equal(out.namedCommands.score.previewSeconds, 1.2);
  assert.deepEqual(out.namedCommands.score.mechanismGoal.goal, { kind: 'preset', preset: 'HIGH' });
  assert.equal(out.namedCommands.score.scores.target, 'goal');
});

test('patchNamedPieces and patchNamedScores: set, clear, and drop an empty block', () => {
  const info = { previewSeconds: 1 };
  const a = patchNamedPieces(info, { in: 'fill' });
  assert.deepEqual(a, { previewSeconds: 1, pieces: { in: 'fill' } });
  assert.deepEqual(info, { previewSeconds: 1 }, 'the input is not changed');
  const b = patchNamedPieces(a, { in: 2, out: 1 });
  assert.deepEqual(b.pieces, { in: 2, out: 1 });
  assert.deepEqual(patchNamedPieces(b, { in: undefined, out: undefined }), { previewSeconds: 1 });
  // an unknown pieces key keeps the block
  assert.deepEqual(patchNamedPieces({ pieces: { in: 1, sorted: true } }, { in: undefined }), { pieces: { sorted: true } });
  const s = patchNamedScores(info, { achievement: ' goalTip ', target: '' });
  assert.deepEqual(s.scores, { achievement: 'goalTip' });
  assert.deepEqual(patchNamedScores(s, { achievement: 'goalTip', target: 'goal' }).scores, { achievement: 'goalTip', target: 'goal' });
  assert.deepEqual(patchNamedScores(s, null), { previewSeconds: 1 });
  assert.deepEqual(patchNamedScores(s, { achievement: '  ' }), { previewSeconds: 1 });
  // a cleared command saves exactly as a plain one
  const plain = canonicalNamedCommand(patchNamedScores(patchNamedPieces(b, { in: undefined, out: undefined }), null));
  assert.equal(JSON.stringify(plain), JSON.stringify({ previewSeconds: 1 }));
});

/** Each case: a patch to the practice file, the warning it gives, and what is left. */
const BAD = [
  ['robot.preload -1', (f) => (f.robot.preload = -1), /^robot\.preload must be a whole number/, (p) => assert.equal(p.robot.preload, undefined)],
  ['robot.preload 2.5', (f) => (f.robot.preload = 2.5), /^robot\.preload must be a whole number/, (p) => assert.equal(p.robot.preload, undefined)],
  ['robot.preload text', (f) => (f.robot.preload = '4'), /^robot\.preload must be a whole number/, (p) => assert.equal(p.robot.preload, undefined)],
  [
    'extension with no side',
    (f) => delete f.robot.envelope.extensions[0].side,
    /^robot\.envelope\.extensions\[0\] needs a name and a side/,
    (p) => assert.deepEqual(p.robot.envelope.extensions.map((x) => x.name), ['Intake']),
  ],
  [
    'extension with a bad side',
    (f) => (f.robot.envelope.extensions[1].side = 'down'),
    /^robot\.envelope\.extensions\[1\] needs a name and a side/,
    (p) => assert.equal(p.robot.envelope.extensions.length, 1),
  ],
  [
    'extension with a negative reach',
    (f) => (f.robot.envelope.extensions[1].mechanicalMaxIn = -2),
    /^robot\.envelope\.extensions\[1\]\.mechanicalMaxIn must be a number of inches/,
    (p) => assert.deepEqual(p.robot.envelope.extensions[1], { name: 'Intake', side: 'front', softwareMaxIn: 5 }),
  ],
  [
    'extension with a text inPerUnit',
    (f) => (f.robot.envelope.extensions[0].inPerUnit = 'x'),
    /^robot\.envelope\.extensions\[0\]\.inPerUnit is not a number/,
    (p) => assert.equal(p.robot.envelope.extensions[0].inPerUnit, undefined),
  ],
  [
    'pieces not an object',
    (f) => (f.namedCommands.intake.pieces = 3),
    /^namedCommands\.intake\.pieces is not an object/,
    (p) => assert.deepEqual(p.namedCommands.intake, { previewSeconds: 1.5, description: 'Runs the intake' }),
  ],
  [
    'pieces.in text',
    (f) => (f.namedCommands.intake.pieces.in = 'all'),
    /^namedCommands\.intake\.pieces\.in must be a whole number of game pieces, 0 or more, or "fill"/,
    (p) => assert.deepEqual(p.namedCommands.intake.pieces, { element: 'pieceA' }),
  ],
  [
    'pieces.out negative',
    (f) => (f.namedCommands.score.pieces.out = -1),
    /^namedCommands\.score\.pieces\.out must be a whole number/,
    (p) => assert.deepEqual(p.namedCommands.score.pieces, { element: 'pieceA' }),
  ],
  [
    'pieces.element empty',
    (f) => (f.namedCommands.score.pieces.element = ''),
    /^namedCommands\.score\.pieces\.element must be a game piece id/,
    (p) => assert.deepEqual(p.namedCommands.score.pieces, { out: 2 }),
  ],
  [
    'scores with no achievement',
    (f) => (f.namedCommands.score.scores = { target: 'goal' }),
    /^namedCommands\.score\.scores needs an achievement id/,
    (p) => assert.equal(p.namedCommands.score.scores, undefined),
  ],
  [
    'scores.target a number',
    (f) => (f.namedCommands.score.scores.target = 2),
    /^namedCommands\.score\.scores\.target must be a target name/,
    (p) => assert.deepEqual(p.namedCommands.score.scores, { achievement: 'goalTip' }),
  ],
  [
    'mechanismGoal with an unknown kind',
    (f) => (f.namedCommands.score.mechanismGoal.goal.kind = 'angle'),
    /^namedCommands\.score\.mechanismGoal needs a mechanism name and a goal of kind preset, position, or velocity/,
    (p) => assert.equal(p.namedCommands.score.mechanismGoal, undefined),
  ],
  [
    'mechanismGoal with no mechanism',
    (f) => delete f.namedCommands.spinUp.mechanismGoal.mechanism,
    /^namedCommands\.spinUp\.mechanismGoal needs a mechanism name/,
    (p) => assert.deepEqual(p.namedCommands.spinUp, {}),
  ],
  [
    'preset goal with no preset',
    (f) => delete f.namedCommands.score.mechanismGoal.goal.preset,
    /^namedCommands\.score\.mechanismGoal is a preset goal with no preset name/,
    (p) => assert.equal(p.namedCommands.score.mechanismGoal, undefined),
  ],
  [
    'velocity goal with a text value',
    (f) => (f.namedCommands.spinUp.mechanismGoal.goal.value = 'fast'),
    /^namedCommands\.spinUp\.mechanismGoal is a velocity goal with a value that is not a number/,
    (p) => assert.equal(p.namedCommands.spinUp.mechanismGoal, undefined),
  ],
  [
    'position goal with a bad extra preset',
    (f) => (f.namedCommands.park.mechanismGoal.goal.preset = 3),
    /^namedCommands\.park\.mechanismGoal\.goal\.preset must be a preset name/,
    (p) => assert.deepEqual(p.namedCommands.park.mechanismGoal.goal, { kind: 'position', value: 0, units: 'in' }),
  ],
  [
    'goal.units a number',
    (f) => (f.namedCommands.spinUp.mechanismGoal.goal.units = 5),
    /^namedCommands\.spinUp\.mechanismGoal\.goal\.units must be text/,
    (p) => assert.deepEqual(p.namedCommands.spinUp.mechanismGoal.goal, { kind: 'velocity', value: 1800 }),
  ],
  [
    'waitAtGoal text',
    (f) => (f.namedCommands.score.mechanismGoal.waitAtGoal = 'yes'),
    /^namedCommands\.score\.mechanismGoal\.waitAtGoal must be true or false/,
    (p) => assert.equal(p.namedCommands.score.mechanismGoal.waitAtGoal, false),
  ],
];

for (const [name, patch, warning, check] of BAD) {
  test(`bad value dropped with a reason: ${name}`, () => {
    const f = practiceFile();
    patch(f);
    const r = parse(text(f));
    assert.equal(r.warnings.length, 1, r.warnings.join(' | '));
    assert.match(r.warnings[0], warning);
    check(r.value);
    // everything else is kept, and the saved file reads back with no warnings
    assert.equal(r.value.namedCommands.intake.previewSeconds, 1.5);
    assert.ok(r.value.robot.envelope.extensions.length >= 1);
    const again = parse(serializeProject(r.value));
    assert.deepEqual(again.warnings, []);
  });
}

test('a missing waitAtGoal reads as false with no warning; a missing pieces or scores is not written', () => {
  const f = practiceFile();
  delete f.namedCommands.spinUp.mechanismGoal.waitAtGoal;
  const r = parse(text(f));
  assert.deepEqual(r.warnings, []);
  assert.equal(r.value.namedCommands.spinUp.mechanismGoal.waitAtGoal, false);
  const out = JSON.parse(serializeProject(r.value));
  assert.equal(out.namedCommands.spinUp.mechanismGoal.waitAtGoal, false);
  assert.ok(!('pieces' in out.namedCommands.spinUp) && !('scores' in out.namedCommands.spinUp));
  // null reads as absent, with no warning
  const g = practiceFile();
  g.robot.preload = null;
  g.robot.envelope = null;
  g.namedCommands.intake.pieces = null;
  g.namedCommands.score.mechanismGoal.waitAtGoal = null;
  const n = parse(text(g));
  assert.deepEqual(n.warnings, []);
  assert.equal(n.value.robot.preload, undefined);
  assert.equal(n.value.robot.envelope, undefined);
  assert.equal(n.value.namedCommands.intake.pieces, undefined);
  assert.equal(n.value.namedCommands.score.mechanismGoal.waitAtGoal, false);
});

test('an envelope in another form is kept as is (an unknown key), not checked, and named in a warning', () => {
  for (const env of [{ maxHeightIn: 42 }, { longAxis: 'diagonal', heightIn: 16, extensions: [] }, { longAxis: 'width', heightIn: 0, extensions: [] }, 'tall', [1]]) {
    const f = practiceFile();
    f.robot.envelope = env;
    // an unknown key goes after the known ones: move it to the end so the file is canonical
    const { envelope, ...rest } = f.robot;
    f.robot = { ...rest, envelope };
    const t = text(f);
    const r = parse(t);
    assert.equal(r.warnings.length, 1, JSON.stringify(env));
    assert.match(r.warnings[0], /^robot\.envelope does not have a long axis, a height, and a list of extensions/);
    assert.equal(robotEnvelope(r.value.robot), null);
    assert.equal(serializeProject(r.value), t, JSON.stringify(env));
  }
  // the shared extras fixture's envelope is such a value: it is kept byte for byte (lossless.test.mjs)
  const fx = parse(readFileSync(join(DIR, 'project-extras.json'), 'utf8'));
  assert.equal(robotEnvelope(fx.value.robot), null);
  assert.deepEqual(fx.value.robot.envelope, { maxHeightIn: 42, extensionIn: [{ side: 'front', in: 6 }] });
});

test('new keys are copies, not shared with the caller or between saves', () => {
  const raw = practiceFile();
  raw.namedCommands.score.tags = ['a'];
  const p = parse(raw).value;
  raw.namedCommands.score.pieces.out = 9;
  raw.namedCommands.score.tags.push('b');
  raw.robot.envelope.extensions[0].baseIn = 99;
  assert.equal(p.namedCommands.score.pieces.out, 2);
  assert.deepEqual(p.namedCommands.score.tags, ['a']);
  assert.equal(p.robot.envelope.extensions[0].baseIn, 16);
  const c = JSON.parse(serializeProject(p));
  c.namedCommands.score.tags.push('c');
  assert.deepEqual(p.namedCommands.score.tags, ['a']);
});

test('a command named "__proto__" stays an ordinary key; old files without the keys save as before', () => {
  const p = parse('{"version":1,"namedCommands":{"__proto__":{"previewSeconds":1,"pieces":{"in":"fill"}}}}').value;
  assert.equal(Object.getPrototypeOf(p.namedCommands), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(p.namedCommands, '__proto__'));
  assert.deepEqual(p.namedCommands['__proto__'].pieces, { in: 'fill' });
  const out = JSON.parse(serializeProject(p));
  assert.ok(Object.prototype.hasOwnProperty.call(out.namedCommands, '__proto__'));
  const d = serializeProject(defaultProject());
  for (const k of ['preload', 'envelope', 'pieces', 'scores', 'mechanismGoal']) assert.ok(!d.includes(`"${k}"`), k);
  const t = readFileSync(join(DIR, 'project.json'), 'utf8');
  const saved = serializeProject(parse(t).value);
  assert.equal(JSON.stringify(JSON.parse(saved)), JSON.stringify(JSON.parse(t)));
});

// G47 automatic binding and the 3D pose source (r3-posesrc: QB-G46 and g47-bind): src/field/3d/autoBind.ts. The root
// prefix found by itself, binding by metadata role and then by the Kinetic names, the shape checks and their reasons,
// the Objects list winning, the season's pieces, the objects drawn, the staged kinds replaced, the field component
// values, the pose source rules (Automatic and a chosen topic) and their per-project setting, and the note's words.
// Synthetic generic names only: no team, no season words.
// Run through the lane guard (memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// localStorage stand-in (the piece settings and the Objects list read it at load)
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
  key: (i) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};

const B = await import('../../src/field/3d/autoBind.ts');
const X = await import('../../src/field/3d/extraObjects.ts');

/** A topic: [name, type, kind?, meta?]. */
const topics = (rows) => Object.fromEntries(rows.map(([name, type, kind, meta]) => [name, { name, type, writable: false, ...(kind ? { kind } : {}), ...(meta ? { meta } : {}) }]));
const pose = (frame = 'ftc', more = {}) => ({ frame, ...more });

/** Two generic season elements: a ball in one color and one in the alliance color. */
const ELEMENTS = [
  { id: 'ball', label: 'Ball', diameterIn: 5, colorName: 'yellow' },
  { id: 'Puck', label: 'Puck', diameterIn: 3, colorName: 'alliance color' },
];

/** A G47 log under a team root, written by a WPILib struct writer (the import's shapes). */
const LOG = topics([
  ['Team/Field/Robot', 'double[]', 'pose', pose('ftc', { struct: 'Pose2d' })],
  ['Team/Field/Truth', 'double[]', 'pose', pose('ftc', { struct: 'Pose2d' })],
  ['Team/Field/Pieces/ball', 'double[]', undefined, pose('ftc', { struct: 'Pose3d[]', stride: 7 })],
  ['Team/Field/Pieces/puck/Red', 'double[]', undefined, pose('ftc', { struct: 'Translation3d[]', stride: 3, units: 'in' })],
  ['Team/Field/Pieces/puck/Blue', 'double[]', undefined, pose('ftc', { struct: 'Translation3d[]', stride: 3, units: 'in' })],
  ['Team/Field/Elements/leftGate', 'double', undefined, { units: 'rad' }],
  ['Team/Field/Shots/TrueArc', 'double[]', undefined, pose('ftc', { struct: 'Translation3d[]', stride: 3, units: 'in' })],
  ['Team/Field/Shots/Predicted', 'double[]', undefined, pose('ftc', { struct: 'Translation3d[]', stride: 3, units: 'in' })],
  ['Team/Field/Paths/Auto', 'double[]', 'path', pose('ftc', { struct: 'Pose2d[]' })],
  ['Team/Match/Phase', 'string', undefined, { role: 'matchPhase' }],
  // an older copy at the top level: one more root, with fewer G47 entries
  ['Field/Robot', 'double[]'],
  ['Drive/Speed', 'double'],
]);

// ------------------------------------------------------------------------------------------------ prefix

test('prefix: none, one root, several roots (most G47 entries, then structs, then the shortest)', () => {
  assert.deepEqual(B.detectLogPrefix(topics([['Drive/Speed', 'double']])), { prefix: '', roots: [] });
  assert.deepEqual(B.detectLogPrefix(topics([['Field/Robot', 'double[]', 'pose']])), { prefix: '', roots: [''] });
  assert.deepEqual(B.detectLogPrefix(topics([['Team/Field/Truth', 'double[]', 'pose']])), { prefix: 'Team/', roots: ['Team/'] });
  assert.deepEqual(B.detectLogPrefix(LOG), { prefix: 'Team/', roots: ['', 'Team/'] });
  // a name that only ends in the letters is no root ("MyField/Robot")
  assert.deepEqual(B.detectLogPrefix(topics([['MyField/Robot', 'double[]', 'pose']])), { prefix: '', roots: [] });
  // a tie in entries: the struct-backed root wins, then the shorter one
  const tie = topics([
    ['A/Field/Robot', 'double[]', 'pose'],
    ['Bb/Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }],
  ]);
  assert.equal(B.detectLogPrefix(tie).prefix, 'Bb/');
  const plain = topics([
    ['Long/Field/Robot', 'double[]', 'pose'],
    ['A/Field/Robot', 'double[]', 'pose'],
  ]);
  assert.equal(B.detectLogPrefix(plain).prefix, 'A/');
});

// ------------------------------------------------------------------------------------------------ binding

test('binding by name under the prefix: poses, pieces (season case, alliance), elements, shots, paths, phase', () => {
  const b = B.autoBind({ topics: LOG, elements: ELEMENTS });
  assert.equal(b.prefix, 'Team/');
  assert.equal(b.robot, 'Team/Field/Robot');
  assert.equal(b.truth, 'Team/Field/Truth');
  assert.deepEqual(
    b.pieces.map((p) => [p.topic, p.elementId, p.alliance, p.known]),
    [
      ['Team/Field/Pieces/ball', 'ball', null, true],
      ['Team/Field/Pieces/puck/Blue', 'Puck', 'blue', true],
      ['Team/Field/Pieces/puck/Red', 'Puck', 'red', true],
    ],
  );
  assert.deepEqual(b.elements, [{ topic: 'Team/Field/Elements/leftGate', componentId: 'leftGate', value: 'number' }]);
  assert.deepEqual(b.shots.map((s) => s.name), ['Predicted', 'TrueArc']);
  assert.deepEqual(b.paths, [{ topic: 'Team/Field/Paths/Auto', name: 'Auto' }]);
  assert.equal(b.phase, 'Team/Match/Phase');
  assert.equal(b.conventional, true);
  assert.deepEqual(b.missing, []);
  // the old top-level copy is not a pose, under another root: it is not bound and not a problem
  assert.deepEqual(b.issues, []);
});

test('binding by metadata role wins over names, with element, alliance, and component from the metadata', () => {
  const t = topics([
    ['Sim/TruePose', 'double[]', 'pose', { role: 'truthPose', frame: 'ftc' }],
    ['Sim/Est', 'double[]', 'pose'],
    ['Sim/Balls', 'double[]', undefined, { role: 'gamePieces', element: 'BALL', stride: 3 }],
    ['Sim/RedPucks', 'double[]', undefined, { role: 'gamePieces', element: 'puck', alliance: 'red' }],
    ['Sim/Gate', 'double', undefined, { role: 'fieldComponent', component: 'leftGate' }],
    ['Sim/Arc', 'double[]', undefined, { role: 'shotPath', stride: 3 }],
    ['Sim/Phase', 'string', undefined, { role: 'matchPhase' }],
    // a name that says truth, under no prefix: the role-tagged truth wins
    ['Field/Truth', 'double[]', 'pose'],
  ]);
  const b = B.autoBind({ topics: t, elements: ELEMENTS });
  assert.equal(b.truth, 'Sim/TruePose');
  assert.deepEqual(b.issues, [{ name: 'Field/Truth', reason: 'Sim/TruePose is the true pose already, so this one is not drawn' }]);
  assert.deepEqual(b.pieces.map((p) => [p.elementId, p.alliance]), [['ball', null], ['Puck', 'red']]);
  assert.deepEqual(b.elements, [{ topic: 'Sim/Gate', componentId: 'leftGate', value: 'number' }]);
  assert.deepEqual(b.shots, [{ topic: 'Sim/Arc', name: 'Arc' }]);
  assert.equal(b.phase, 'Sim/Phase');
  assert.equal(b.conventional, true);
  assert.deepEqual(b.missing, [], 'everything was found');
});

test('shape checks: each entry that cannot be drawn is named with the reason in words', () => {
  const t = topics([
    ['Logs/Field/Robot', 'string'],
    ['Logs/Field/Pieces/ball', 'double[]', undefined, { stride: 4 }],
    ['Logs/Field/Pieces/ball/Green', 'double[]'],
    ['Logs/Field/Shots/Bad', 'double[]', undefined, { stride: 7 }],
    ['Logs/Field/Paths/Nope', 'double[]'],
    ['Logs/Field/Elements/gate', 'boolean'],
    ['Logs/Field/Truth', 'double[]', 'pose'],
  ]);
  const b = B.autoBind({ topics: t, elements: ELEMENTS });
  assert.equal(b.robot, null);
  assert.equal(b.truth, 'Logs/Field/Truth');
  const reasons = Object.fromEntries(b.issues.map((i) => [i.name, i.reason]));
  assert.equal(reasons['Logs/Field/Robot'], 'it is not a pose (x, y, and heading), so it is not drawn');
  assert.equal(reasons['Logs/Field/Pieces/ball'], 'it is not a list of piece positions (3 or 7 numbers each), so it is not drawn');
  assert.match(reasons['Logs/Field/Pieces/ball/Green'], /^a piece entry is Field\/Pieces\/<piece> or Field\/Pieces\/<piece>\/Red or \/Blue/);
  assert.equal(reasons['Logs/Field/Shots/Bad'], 'it is not a list of 3D points (3 numbers each), so it is not drawn');
  assert.equal(reasons['Logs/Field/Paths/Nope'], 'it is not a path, so it is not drawn');
  assert.equal(reasons['Logs/Field/Elements/gate'], 'it is neither a number nor a pose, so no field component moves with it');
  assert.deepEqual([b.pieces.length, b.shots.length, b.paths.length, b.elements.length], [0, 0, 0, 0]);
  // entries that were there but skipped are not also "not found"
  assert.deepEqual(b.missing, ['phase']);
});

test('the season: an unknown piece draws gray and is named; known field components only when the field lists them', () => {
  const t = topics([
    ['Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }],
    ['Field/Pieces/flower', 'double[]', undefined, { stride: 3 }],
    ['Field/Elements/leftGate', 'double'],
    ['Field/Elements/nowhere', 'double'],
  ]);
  const b = B.autoBind({ topics: t, elements: ELEMENTS, componentIds: ['LEFTGATE'] });
  assert.deepEqual(b.pieces, [{ topic: 'Field/Pieces/flower', elementId: 'flower', alliance: null, known: false }]);
  assert.deepEqual(b.elements.map((e) => e.componentId), ['leftGate']);
  const reasons = Object.fromEntries(b.issues.map((i) => [i.name, i.reason]));
  assert.equal(reasons['Field/Pieces/flower'], 'this season has no game piece "flower", so its pieces are drawn gray');
  assert.equal(reasons['Field/Elements/nowhere'], 'the field has no component "nowhere", so nothing moves with it');
  // without the field's list every id binds (r3-fieldcomp not loaded)
  assert.equal(B.autoBind({ topics: t, elements: ELEMENTS }).elements.length, 2);
  // unknown pieces replace no staged pieces
  assert.deepEqual(B.hiddenStagedKinds(b), []);
});

test('the Objects list wins: a listed topic gets no automatic object (the poses still bind)', () => {
  const b = B.autoBind({ topics: LOG, elements: ELEMENTS, manualTopics: ['Team/Field/Pieces/ball', 'Team/Field/Shots/TrueArc', 'Team/Field/Paths/Auto', 'Team/Field/Robot'] });
  assert.deepEqual(b.pieces.map((p) => p.topic), ['Team/Field/Pieces/puck/Blue', 'Team/Field/Pieces/puck/Red']);
  assert.deepEqual(b.shots.map((s) => s.name), ['Predicted']);
  assert.deepEqual(b.paths, []);
  assert.equal(b.robot, 'Team/Field/Robot');
});

test('a source that does not follow G47 gets no note; the Kinetic simulator\'s plain truth binds the poses only', () => {
  // an ordinary live robot: Field/Robot and other poses, no prefix, no struct, no G47 entry
  const robot = topics([
    ['Field/Robot', 'double[]', 'pose', { frame: 'pedro' }],
    ['Field/Target', 'double[]', 'pose'],
  ]);
  const r = B.autoBind({ topics: robot });
  assert.equal(r.conventional, false);
  assert.deepEqual(r.missing, []);
  assert.equal(B.bindNote(r), null);
  // the simulator: Field/Robot and Field/Truth, plain
  const sim = B.autoBind({ topics: topics([['Field/Robot', 'double[]', 'pose'], ['Field/Truth', 'double[]', 'pose']]) });
  assert.equal(sim.truth, 'Field/Truth');
  assert.equal(sim.conventional, false);
  assert.equal(B.bindNote(sim), null);
  // a log with only the robot pose under a root: the note lists what is not there (QB acceptance test 6)
  const only = B.autoBind({ topics: topics([['Team/Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }]]), elements: ELEMENTS });
  assert.equal(only.conventional, true);
  assert.deepEqual(only.missing, ['truth', 'pieces', 'elements', 'shots', 'phase']);
  assert.deepEqual(B.hiddenStagedKinds(only), [], 'no logged pieces: every staged piece stays');
});

test('import notes join the note (an unknown struct), once per entry', () => {
  const skipped = [{ name: 'Team/Drive/Modules', reason: 'Kinetic does not read type struct:SwerveModuleState[]' }];
  const b = B.autoBind({ topics: topics([['Drive/Speed', 'double']]), importSkipped: [...skipped, ...skipped] });
  assert.equal(b.conventional, false);
  assert.deepEqual(b.issues, skipped);
  const note = B.bindNote(b);
  assert.equal(note.missing, null);
  assert.deepEqual(note.issues, ['Team/Drive/Modules: Kinetic does not read type struct:SwerveModuleState[].']);
});

// ------------------------------------------------------------------------------------------------ what it draws

test('objects: pieces with the pack color and size, arcs in distinct colors, paths as ribbons, all "auto:" ids', () => {
  const b = B.autoBind({ topics: LOG, elements: ELEMENTS });
  const objs = B.autoBindObjects(b, ELEMENTS);
  assert.deepEqual(objs.map((o) => [o.id, o.type]), [
    ['auto:pieces:Team/Field/Pieces/ball', 'gamePieces'],
    ['auto:pieces:Team/Field/Pieces/puck/Blue', 'gamePieces'],
    ['auto:pieces:Team/Field/Pieces/puck/Red', 'gamePieces'],
    ['auto:shot:Team/Field/Shots/Predicted', 'trajectory3d'],
    ['auto:shot:Team/Field/Shots/TrueArc', 'trajectory3d'],
    ['auto:path:Team/Field/Paths/Auto', 'trajectory'],
  ]);
  const by = Object.fromEntries(objs.map((o) => [o.id, o]));
  assert.equal(by['auto:pieces:Team/Field/Pieces/ball'].color, X.PIECE_COLOR_NAMES.yellow);
  assert.equal(by['auto:pieces:Team/Field/Pieces/puck/Red'].color, X.PIECE_COLOR_NAMES.red);
  assert.equal(by['auto:pieces:Team/Field/Pieces/puck/Blue'].label, 'Puck (Blue)');
  const model = X.resolvePieceModel(by['auto:pieces:Team/Field/Pieces/ball'], X.extraObjectContext({ elements: ELEMENTS }));
  assert.equal(model.diameterIn, 5);
  assert.equal(model.sizeFrom, 'season');
  assert.notEqual(by['auto:shot:Team/Field/Shots/Predicted'].color, by['auto:shot:Team/Field/Shots/TrueArc'].color);
  assert.equal(by['auto:shot:Team/Field/Shots/TrueArc'].label, 'TrueArc');
  for (const o of objs) assert.equal(o.visible, true);
  assert.deepEqual(B.hiddenStagedKinds(b), ['ball', 'puck'], 'only the kinds the log has');
});

test('field component values by id: numbers and pose numbers, nothing for a missing or bad value', () => {
  const b = B.autoBind({
    topics: topics([
      ['Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }],
      ['Field/Elements/gate', 'double'],
      ['Field/Elements/lift', 'double[]', 'pose'],
      ['Field/Elements/door', 'double'],
    ]),
  });
  assert.deepEqual(B.elementValues(b, { 'Field/Elements/gate': -0.5, 'Field/Elements/lift': [1, 2, 0.1], 'Field/Elements/door': Number.NaN }), { gate: -0.5, lift: [1, 2, 0.1] });
});

// ------------------------------------------------------------------------------------------------ the pose source

test('pose source, Automatic: truth main with the estimate as ghost; the estimate alone for G47; the rank otherwise', () => {
  const both = B.autoBind({ topics: LOG });
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, LOG, both), { main: 'Team/Field/Truth', ghost: 'Team/Field/Robot', mainRole: 'truth' });
  const onlyTopics = topics([['Team/Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }], ['Odo', 'double[]', 'pose']]);
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, onlyTopics, B.autoBind({ topics: onlyTopics })), { main: 'Team/Field/Robot', mainRole: 'estimate' });
  // an ordinary robot keeps poseRank's main pose (an odometry group's pose before Field/Robot) and no ghost
  const robot = topics([
    ['Field/Robot', 'double[]', 'pose'],
    ['Field/Odo', 'double[]', 'pose', { group: 'Odo' }],
    ['Odo/HeadingDeg', 'double', undefined, { role: 'heading', group: 'Odo' }],
  ]);
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, robot, B.autoBind({ topics: robot })), { main: 'Field/Odo', mainRole: 'ranked' });
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, {}, B.autoBind({ topics: {} })), { mainRole: 'ranked' });
  // a truth pose with no Field/Robot: the best ranked other pose that is not a vision pose is the ghost
  const truthOdo = topics([
    ['Field/Truth', 'double[]', 'pose'],
    ['Field/Cam', 'double[]', 'pose', { role: 'visionPose' }],
    ['Field/Odo', 'double[]', 'pose'],
  ]);
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, truthOdo, B.autoBind({ topics: truthOdo })), { main: 'Field/Truth', ghost: 'Field/Odo', mainRole: 'truth' });
  const truthCam = topics([['Field/Truth', 'double[]', 'pose'], ['Field/Cam', 'double[]', 'pose', { role: 'visionPose' }]]);
  assert.deepEqual(B.resolvePoseSource(B.AUTO_POSE_SOURCE, truthCam, B.autoBind({ topics: truthCam })), { main: 'Field/Truth', mainRole: 'truth' });
});

test('a role-tagged piece entry with a G47 name and no element metadata takes the id and alliance from its name', () => {
  const t = topics([['Root/Field/Pieces/puck/Blue', 'double[]', undefined, { role: 'gamePieces', stride: 3 }]]);
  const b = B.autoBind({ topics: t, elements: ELEMENTS });
  assert.deepEqual(b.pieces.map((p) => [p.elementId, p.alliance, p.known]), [['Puck', 'blue', true]]);
});

test('pose source, a chosen topic: the main robot with the automatic main as its ghost; a missing one falls back', () => {
  const b = B.autoBind({ topics: LOG });
  assert.deepEqual(B.resolvePoseSource({ mode: 'topic', topic: 'Team/Field/Robot' }, LOG, b), { main: 'Team/Field/Robot', ghost: 'Team/Field/Truth', mainRole: 'chosen' });
  // the chosen topic is the automatic main pose: the automatic ghost stays
  assert.deepEqual(B.resolvePoseSource({ mode: 'topic', topic: 'Team/Field/Truth' }, LOG, b), { main: 'Team/Field/Truth', ghost: 'Team/Field/Robot', mainRole: 'chosen' });
  // not in this source, or not a pose: Automatic, and it says which topic was missing
  assert.deepEqual(B.resolvePoseSource({ mode: 'topic', topic: 'Gone' }, LOG, b), { main: 'Team/Field/Truth', ghost: 'Team/Field/Robot', mainRole: 'truth', chosenMissing: 'Gone' });
  assert.equal(B.resolvePoseSource({ mode: 'topic', topic: 'Drive/Speed' }, LOG, b).chosenMissing, 'Drive/Speed');
  assert.equal(B.poseWord('Team/Field/Truth', b), 'Actual');
  assert.equal(B.poseWord('Team/Field/Robot', b), 'Estimate');
  assert.equal(B.poseWord('Field/Fused', b), 'Fused');
});

test('pose source setting: per project folder, Automatic removes the entry, malformed values read as Automatic', () => {
  assert.deepEqual(B.readPoseSource(undefined, 'C:/p'), B.AUTO_POSE_SOURCE);
  assert.deepEqual(B.readPoseSource({ 'C:/p': { mode: 'topic', topic: '' } }, 'C:/p'), B.AUTO_POSE_SOURCE);
  assert.deepEqual(B.readPoseSource([1], 'C:/p'), B.AUTO_POSE_SOURCE);
  const one = B.writePoseSource(undefined, 'C:/p', { mode: 'topic', topic: 'Field/Fused' });
  assert.deepEqual(one, { 'C:/p': { mode: 'topic', topic: 'Field/Fused' } });
  const two = B.writePoseSource({ ...one, junk: 5 }, '', { mode: 'topic', topic: 'Field/Truth' });
  assert.deepEqual(two, { 'C:/p': { mode: 'topic', topic: 'Field/Fused' }, '': { mode: 'topic', topic: 'Field/Truth' } });
  assert.deepEqual(B.readPoseSource(two, ''), { mode: 'topic', topic: 'Field/Truth' });
  assert.deepEqual(B.writePoseSource(two, 'C:/p', B.AUTO_POSE_SOURCE), { '': { mode: 'topic', topic: 'Field/Truth' } });
  assert.equal(B.POSE_SOURCE_SETTING_KEY, 'field3d.poseSource');
});

// ------------------------------------------------------------------------------------------------ the note

test('the note: not found in one Oxford-comma sentence, at most three skipped entries, the other roots, and a key', () => {
  const only = B.autoBind({ topics: topics([['Team/Field/Robot', 'double[]', 'pose', { struct: 'Pose2d' }], ['Field/Robot', 'double[]', 'pose']]) });
  const n = B.bindNote(only);
  assert.equal(n.missing, 'Not found: Field/Truth (no ghost), Field/Pieces (the staged pieces stay), Field/Elements (field elements stay at their start), Field/Shots, and Match/Phase.');
  assert.equal(n.roots, 'Reading Team/; the top level also has Field/Robot or Field/Truth.');
  const many = B.autoBind({
    topics: topics([
      ['Field/Truth', 'double[]', 'pose', { struct: 'Pose2d' }],
      ['Field/Shots/A', 'string'],
      ['Field/Shots/B', 'string'],
      ['Field/Shots/C', 'string'],
      ['Field/Shots/D', 'string'],
      ['Field/Shots/E', 'string'],
    ]),
  });
  const m = B.bindNote(many);
  assert.equal(m.issues.length, B.NOTE_ISSUES_SHOWN);
  assert.equal(m.more, 2);
  assert.equal(m.issues[0], 'Field/Shots/A: it is not a list of 3D points (3 numbers each), so it is not drawn.');
  assert.notEqual(m.key, n.key);
  assert.equal(B.bindNote(B.autoBind({ topics: LOG })).roots, 'Reading Team/; the top level also has Field/Robot or Field/Truth.');
});

test('the binding module stays pure and generic: no DOM, no storage writes, no season words or team prefixes (teamAgnostic.test.mjs checks team data)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/field/3d/autoBind.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(document|window|localStorage|writeJSON|setAppSetting)\b/);
  assert.doesNotMatch(src, /AScope|pollen|nectar|biobuzz/i);
  for (const line of src.split('\n')) if (/^import /.test(line) && !/^import type/.test(line)) assert.match(line, /from '\.[^']*\.ts';$/, line);
});

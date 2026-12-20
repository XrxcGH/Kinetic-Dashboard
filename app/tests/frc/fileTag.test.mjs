// Program, units, and platform tags in persisted files (item 12 plan P19, FRC-SPEC §2.4): the tag helpers, and a round
// trip through each file type's own reader and writer.  A file without a tag (every file 1.x saved) reads as FTC,
// inches, and the FTC Robot Controller, and an FTC file saves exactly as before (no tag keys).  Generic data only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../practice/seasonHooks.mjs';

const T = await import('../../shared/fileTag.ts');
const { validateLayout } = await import('../../src/dashboard/layoutPersistence.ts');
const M = await import('../../src/autobuilder/model.ts');
const { parseProjectFile, projectFileText } = await import('../../src/controllers/bindingsIO.ts');
const { parseRecording } = await import('../../src/pages/logs/recording.ts');
const { parsePracticeMatch, practiceJson } = await import('../../src/practice/record.ts');
const { emptyRobot3d, parseRobot3d, robot3dToJson } = await import('../../shared/robot3d.ts');
const { parseSavedViews, savedViewsToJson } = await import('../../src/field/3d/views.ts');
const { selfCheckChecklist } = await import('../../src/pages/testday/selfCheck.ts');
const { reportMarkdown } = await import('../../src/pages/testday/session.ts');
const { parseChecklist } = await import('../../src/pages/testday/parse.ts');

const FRC = { program: 'frc', units: 'm', platform: 'systemcore' };
const FRC_NO_PLATFORM = { program: 'frc', units: 'm' };
const DEFAULTS = { program: 'ftc', units: 'in', platform: 'ftc-rc' };
const TAG_KEYS = ['program', 'units', 'platform'];
const hasNoTag = (o) => TAG_KEYS.every((k) => !(k in o));

// ------------------------------------------------------------------------------------------------ helpers

test('a missing tag reads as FTC, inches, and the FTC Robot Controller', () => {
  assert.deepEqual(T.FILE_TAG_DEFAULTS, DEFAULTS);
  assert.deepEqual(T.readFileTag({}), DEFAULTS);
  assert.deepEqual(T.readFileTag(null), DEFAULTS);
  assert.deepEqual(T.readFileTag({ program: 'frc', units: 'cm', platform: '' }), { ...DEFAULTS, program: 'frc' }, 'unreadable keys read as their defaults');
  assert.deepEqual(T.readFileTag(FRC), FRC);
  assert.deepEqual(T.pickFileTag({ units: 'm', other: 1 }), { units: 'm' });
});

test('stamping: FTC files get no tag keys; other tags go last', () => {
  const base = { version: 1, name: 'x' };
  assert.deepEqual(T.stampFileTag(base, null), base);
  assert.deepEqual(T.stampFileTag(base, DEFAULTS), base);
  assert.deepEqual(T.stampFileTag({ ...base, program: 'frc' }, { program: 'ftc' }), base, 'a default tag removes an old one');
  assert.deepEqual(Object.keys(T.stampFileTag(base, FRC)), ['version', 'name', 'program', 'units', 'platform']);
  assert.deepEqual(T.stampFileTag(base, FRC_NO_PLATFORM), { ...base, program: 'frc', units: 'm' }, 'platform only when given');
  assert.deepEqual(T.stampFileTag(base, { program: 'ftc', platform: 'systemcore' }), { ...base, program: 'ftc', units: 'in', platform: 'systemcore' }, 'FTC on SystemCore');
  assert.equal(T.isDefaultFileTag({ program: 'ftc', units: 'in', platform: 'ftc-rc' }), true);
  assert.equal(T.isDefaultFileTag({ units: 'm' }), false);
});

test('a file for the other program gets a plain sentence', () => {
  assert.equal(T.fileTagMismatch({}, { program: 'ftc' }), null);
  assert.equal(T.fileTagMismatch(FRC, { program: 'ftc' }, 'layout'), 'This layout was saved for FRC, and Kinetic is set to FTC.');
  assert.equal(T.fileTagMismatch({}, { program: 'frc' }, 'path'), 'This path was saved for FTC, and Kinetic is set to FRC.');
  assert.equal(T.fileTagMismatch(FRC, { program: 'frc', platform: 'roborio' }, 'robot model'), 'This robot model was saved for SystemCore, and this robot is the roboRIO.');
  assert.equal(T.fileTagMismatch(FRC, { program: 'frc' }), null, 'no platform asked: the program is enough');
  assert.equal(T.fileTagMismatch({}, { program: 'ftc', platform: 'systemcore' }, 'layout'), 'This layout was saved for the FTC Robot Controller, and this robot is SystemCore.');
});

test('every file type is listed with where its tag lives', () => {
  assert.deepEqual(
    T.FILE_TAG_KINDS.map((k) => `${k.id}:${k.carrier}`),
    ['layout:json', 'project:json', 'path:json', 'auto:json', 'controls:json', 'recording:jsonLines', 'practice:json', 'robot3d:sidecar', 'views3d:json', 'testDayReport:markdown', 'selfCheck:markdown'],
  );
  assert.equal(T.robotModelDir(), 'TeamCode/src/main/assets/kinetic/robot');
  assert.equal(T.robotModelDir('ftc-rc'), 'TeamCode/src/main/assets/kinetic/robot');
  assert.equal(T.robotModelDir('systemcore'), 'src/main/deploy/kinetic/robot');
  assert.equal(T.robotModelDir('roborio'), 'src/main/deploy/kinetic/robot');
});

// ------------------------------------------------------------------------------------------------ round trips per file type

test('layout: the tag survives a save and a load; an old layout loads as FTC', () => {
  const layout = validateLayout({ version: 1, tabs: [{ id: 'tab1', name: 'Drive', widgets: [] }], ...FRC });
  const back = validateLayout(JSON.parse(JSON.stringify(layout)));
  assert.deepEqual(T.readFileTag(back), FRC);
  const old = validateLayout({ version: 1, tabs: [{ id: 'tab1', name: 'Drive', widgets: [] }] });
  assert.ok(hasNoTag(old));
  assert.deepEqual(old, { version: 1, tabs: [{ id: 'tab1', name: 'Drive', widgets: [] }] }, 'an old layout is what it was');
  assert.deepEqual(T.readFileTag(old), DEFAULTS);
});

test('kinetic.project.json: the tag survives a save and a load; an FTC project saves as before', () => {
  const tagged = T.stampFileTag(M.defaultProject(), FRC);
  const text = M.serializeProject(tagged);
  const r = M.parseProjectText(text);
  assert.ok(r.ok);
  assert.deepEqual(T.readFileTag(r.value), FRC);
  assert.equal(M.serializeProject(r.value), text, 'byte-identical on the second save');
  const plain = M.serializeProject(M.defaultProject());
  assert.ok(hasNoTag(JSON.parse(plain)));
  assert.deepEqual(T.readFileTag(JSON.parse(plain)), DEFAULTS);
});

test('.kpath and .kauto: the tag survives a save and a load; FTC files save as before', () => {
  const project = M.defaultProject();
  const path = M.newPath('Score', project);
  const plainText = M.serializePath(path);
  assert.ok(hasNoTag(JSON.parse(plainText)));
  const pr = M.parsePathText(plainText, 'Score');
  assert.ok(pr.ok);
  assert.equal(M.serializePath(pr.value), plainText);
  const tagged = M.parsePathText(M.serializePath(T.stampFileTag(path, FRC)), 'Score');
  assert.ok(tagged.ok);
  assert.deepEqual(T.readFileTag(tagged.value), FRC);
  assert.deepEqual(T.readFileTag(JSON.parse(M.serializePath(tagged.value))), FRC);

  const auto = M.newAuto('Left');
  const autoText = M.serializeAuto(auto);
  assert.ok(hasNoTag(JSON.parse(autoText)));
  const ar = M.parseAutoText(M.serializeAuto(T.stampFileTag(auto, FRC)), 'Left');
  assert.ok(ar.ok);
  assert.deepEqual(T.readFileTag(ar.value), FRC);
  assert.deepEqual(T.readFileTag(JSON.parse(M.serializeAuto(ar.value))), FRC);
  assert.deepEqual(T.readFileTag(M.parseAutoText(autoText, 'Left').value), DEFAULTS);
});

test('controls.json: the tag survives a save and a load; an FTC file saves as before', () => {
  const settings = { profiles: [] };
  const plain = projectFileText(settings);
  assert.equal(plain, '{\n  "kinetic": "controls",\n  "version": 1,\n  "profiles": []\n}\n');
  const parsedPlain = parseProjectFile(plain);
  assert.ok(parsedPlain.ok);
  assert.ok(hasNoTag(parsedPlain.value));
  const text = projectFileText(settings, undefined, FRC_NO_PLATFORM);
  const r = parseProjectFile(text);
  assert.ok(r.ok);
  assert.deepEqual(T.readFileTag(r.value), { ...FRC_NO_PLATFORM, platform: 'ftc-rc' });
  assert.equal(projectFileText(r.value, r.value.removed, T.pickFileTag(r.value)), text, 'byte-identical on the second save');
});

test('recordings: the tag line is read, never counted as a bad line; an old recording reads as FTC', () => {
  const lines = [
    T.fileTagLine(FRC, 1000),
    JSON.stringify({ lt: 1000, m: { t: 'log', ts: 1, level: 'info', src: 'robot', msg: 'hello' } }),
    JSON.stringify({ lt: 1500, m: { t: 'log', ts: 2, level: 'info', src: 'robot', msg: 'again' } }),
  ];
  const rec = parseRecording('match', lines.join('\n'));
  assert.equal(rec.badLines, 0);
  assert.equal(rec.entries.length, 2);
  assert.deepEqual(T.readFileTag(rec.tag), FRC);
  const old = parseRecording('match', lines.slice(1).join('\n'));
  assert.equal(old.tag, undefined);
  assert.deepEqual(T.readFileTag(old.tag), DEFAULTS);
  assert.equal(T.fileTagLine(DEFAULTS, 1000), '', 'an FTC recording gets no tag line');
});

test('practice match logs keep the tag; an old log reads as FTC', () => {
  const rec = { format: 'kinetic.practice/1', id: 'practice-1', startedAt: '2026-12-02T10:00:00.000Z', result: { total: 0 } };
  const tagged = parsePracticeMatch(practiceJson(T.stampFileTag(parsePracticeMatch(rec).match, FRC_NO_PLATFORM)));
  assert.ok(tagged.ok);
  assert.deepEqual(T.readFileTag(tagged.match), { ...FRC_NO_PLATFORM, platform: 'ftc-rc' });
  const old = parsePracticeMatch(rec);
  assert.ok(old.ok);
  assert.ok(hasNoTag(old.match));
  assert.deepEqual(T.readFileTag(old.match), DEFAULTS);
});

test('robot3d.json (the robot model sidecar) keeps the tag; an old sidecar reads as FTC', () => {
  const tagged = T.stampFileTag(emptyRobot3d('Test robot'), FRC);
  const back = parseRobot3d(robot3dToJson(tagged));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(T.readFileTag(back.value), FRC);
  // the sidecar writes keys it does not know first, so the second save is the stable one
  const saved = robot3dToJson(back.value);
  assert.equal(robot3dToJson(parseRobot3d(saved).value), saved);
  const old = parseRobot3d(robot3dToJson(emptyRobot3d('Test robot')));
  assert.ok(hasNoTag(old.value));
  assert.deepEqual(T.readFileTag(old.value), DEFAULTS);
});

test('saved 3D views keep the tag; an old list reads as FTC', () => {
  const back = parseSavedViews(savedViewsToJson([], FRC_NO_PLATFORM));
  assert.deepEqual(back.errors, []);
  assert.deepEqual(T.readFileTag(back.tag), { ...FRC_NO_PLATFORM, platform: 'ftc-rc' });
  const plain = savedViewsToJson([]);
  assert.equal(plain, '{"format":"kinetic.views3d/1","views":[]}');
  assert.equal(parseSavedViews(plain).tag, undefined);
});

test('Markdown files: the tag line round-trips, Test Day skips it, and FTC files are unchanged', () => {
  const ftc = selfCheckChecklist();
  assert.equal(selfCheckChecklist(DEFAULTS), ftc);
  assert.ok(!ftc.startsWith('<!--'));
  assert.deepEqual(T.readMarkdownTag(ftc), DEFAULTS);
  const frc = selfCheckChecklist(FRC);
  assert.equal(frc.split('\n')[0], '<!-- kinetic-file: program=frc units=m platform=systemcore -->');
  assert.deepEqual(T.readMarkdownTag(frc), FRC);
  assert.deepEqual(parseChecklist(frc), parseChecklist(ftc), 'Test Day reads the same checklist');
  assert.equal(T.stampMarkdownTag(frc, null), ftc, 'removing the tag gives the FTC file back');
  assert.equal(T.stampMarkdownTag(T.stampMarkdownTag(ftc, FRC), FRC), frc, 'stamping twice keeps one tag line');
  const crlf = 'a\r\nb\r\n';
  assert.equal(T.stampMarkdownTag(crlf, FRC_NO_PLATFORM), '<!-- kinetic-file: program=frc units=m -->\r\na\r\nb\r\n', 'line endings kept');

  const list = parseChecklist('# Bench\n\n- [ ] **1** Battery\n');
  const session = { startedAt: Date.UTC(2026, 11, 2), results: { 'i-1': { status: 'pass', notes: '', blanks: [], captures: [], doneAt: null } } };
  const report = reportMarkdown(session, list);
  assert.ok(!report.startsWith('<!--'));
  const tagged = reportMarkdown(session, list, FRC);
  assert.deepEqual(T.readMarkdownTag(tagged), FRC);
  // the report's dates are written at call time, so compare everything but the "Started" line
  const strip = (s) => s.split('\n').filter((l) => !l.startsWith('Started ')).join('\n');
  assert.equal(strip(T.stampMarkdownTag(tagged, null)), strip(report));
});

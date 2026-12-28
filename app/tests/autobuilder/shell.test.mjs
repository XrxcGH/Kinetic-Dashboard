// Auto Builder shell IO (pure part, src/autobuilder/ioCore.ts) and the first-run example autos.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFileHash } from '../../shared/protocol.ts';
import {
  autoPathNames, autosUsingPath, collapseDiff, compareWithRobot, copyName, filesForSend, folderFor, folderNameError, formatClockSeconds, freshProject, groupByFolder, laneRows,
  lineDiff, matchesQuery, parseImported, parseLoaded,
} from '../../src/autobuilder/ioCore.ts';
import { EXAMPLE_AUTO_NAMES, EXAMPLE_PATH_NAMES, examplePathsAndAutos } from '../../src/autobuilder/examples.ts';
import { defaultProject, newAuto, newPath } from '../../src/autobuilder/model.ts';
import { serializeAuto, serializePath, serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { tryGenerateTrajectory } from '../../src/autobuilder/math/trajectory.ts';
import { checkTrajectory } from '../../src/autobuilder/math/collision.ts';
import { flipPath } from '../../src/autobuilder/math/frames.ts';
import { buildTimeline, validateCommandTree } from '../../src/autobuilder/math/timeline.ts';

const project = defaultProject();

test('parseLoaded: project, paths, and autos; canonical savedJson; hash of the stored bytes; broken files reported', () => {
  const path = newPath('Left 1', project);
  const pathText = JSON.stringify(path); // not canonical formatting
  const auto = newAuto('Main');
  const r = parseLoaded(
    [
      { path: 'kinetic.project.json', text: serializeProject(project) },
      { path: 'paths/Left 1.kpath', text: pathText },
      { path: 'autos/Main.kauto', text: serializeAuto(auto) },
      { path: 'autos/Broken.kauto', text: '{ "version": 1, ' },
      { path: 'paths/x.kauto', text: '{}' },
    ],
    'project',
  );
  assert.ok(r.project);
  assert.equal(r.projectSavedJson, serializeProject(project));
  assert.equal(r.entries.length, 2);
  assert.equal(r.entries[0].kind, 'path'); // paths first
  assert.equal(r.entries[0].savedJson, serializePath(path));
  assert.equal(r.entries[0].hash, autoFileHash(pathText));
  assert.equal(r.entries[1].name, 'Main');
  assert.deepEqual(
    r.errors.map((e) => e.path),
    ['autos/Broken.kauto', 'paths/x.kauto'],
  );
  assert.match(r.errors[0].error, /JSON/);
});

test('parseLoaded: the file name wins over the name inside', () => {
  const p = { ...newPath('Inside', project) };
  const r = parseLoaded([{ path: 'paths/Outside.kpath', text: serializePath(p) }], 'robot');
  assert.equal(r.entries[0].name, 'Outside');
  assert.equal(r.entries[0].doc.name, 'Outside');
  assert.equal(r.entries[0].origin, 'robot');
});

test('parseImported: by extension', () => {
  assert.equal(parseImported('C:\\x\\Left.kpath', serializePath(newPath('Left', project))).kind, 'path');
  assert.equal(parseImported('Main.kauto', serializeAuto(newAuto('Main'))).kind, 'auto');
  assert.equal(parseImported('kinetic.project.json', serializeProject(project)).kind, 'project');
  assert.ok('error' in parseImported('notes.txt', 'hi'));
  assert.ok('error' in parseImported('bad.kpath', '{"version": 2}'));
});

test('compareWithRobot: same, differs, local-only, never-saved, robot-only', () => {
  const robot = {
    root: '/sdcard/FIRST/kinetic/autos',
    apkTime: null,
    version: 3,
    files: [
      { path: 'kinetic.project.json', size: 1, mtime: 0, hash: 'aaaa0000', source: 'sdcard', sdcard: true, apk: false },
      { path: 'paths/A.kpath', size: 1, mtime: 0, hash: 'bbbb0000', source: 'sdcard', sdcard: true, apk: false },
      { path: 'paths/B.kpath', size: 1, mtime: 0, hash: 'cccc0000', source: 'apk', sdcard: false, apk: true },
      { path: 'autos/Robot only.kauto', size: 1, mtime: 0, hash: 'dddd0000', source: 'sdcard', sdcard: true, apk: false },
    ],
  };
  const { sync, robotOnly } = compareWithRobot(
    [
      { rel: 'kinetic.project.json', hash: 'aaaa0000' },
      { rel: 'paths/A.kpath', hash: 'ffff0000' },
      { rel: 'paths/B.kpath', hash: null },
      { rel: 'paths/C.kpath', hash: '12345678' },
    ],
    robot,
  );
  assert.deepEqual(sync, { 'kinetic.project.json': 'same', 'paths/A.kpath': 'differs', 'paths/B.kpath': 'differs', 'paths/C.kpath': 'local-only' });
  assert.deepEqual(robotOnly.map((f) => f.path), ['autos/Robot only.kauto']);
});

test('filesForSend and path references', () => {
  const auto = {
    ...newAuto('Main'),
    command: {
      type: 'sequential',
      children: [
        { type: 'path', path: 'A' },
        { type: 'parallel', children: [{ type: 'path', path: 'B' }, { type: 'named', name: 'intake' }] },
        { type: 'path', path: 'A' },
        { type: 'path', path: 'Gone' },
      ],
    },
  };
  assert.deepEqual(autoPathNames(auto.command), ['A', 'B', 'Gone']);
  assert.deepEqual(filesForSend('auto', 'Main', auto, new Set(['A', 'B'])), {
    rels: ['kinetic.project.json', 'autos/Main.kauto', 'paths/A.kpath', 'paths/B.kpath'],
    missing: ['Gone'],
  });
  assert.deepEqual(filesForSend('path', 'A', newPath('A', project), new Set(['A'])), { rels: ['kinetic.project.json', 'paths/A.kpath'], missing: [] });
  assert.deepEqual(autosUsingPath([{ name: 'Main', doc: auto }, { name: 'Other', doc: newAuto('Other') }], 'B'), ['Main']);
});

test('lineDiff rebuilds both sides; collapseDiff keeps context around changes', () => {
  const a = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  const bLines = a.split('\n');
  bLines.splice(10, 1, 'changed 10');
  bLines.splice(20, 0, 'inserted');
  const b = bLines.join('\n');
  const ops = lineDiff(a, b);
  assert.ok(ops);
  assert.equal(ops.filter((o) => o.type !== 'add').map((o) => o.text).join('\n'), a);
  assert.equal(ops.filter((o) => o.type !== 'del').map((o) => o.text).join('\n'), b);
  assert.equal(ops.filter((o) => o.type === 'add').length, 2);
  assert.equal(ops.filter((o) => o.type === 'del').length, 1);
  const rows = collapseDiff(ops, 2);
  const skips = rows.filter((r) => r.type === 'skip');
  assert.ok(skips.length >= 2);
  const shown = rows.reduce((n, r) => n + (r.type === 'skip' ? r.count : 1), 0);
  assert.equal(shown, ops.length);
  assert.deepEqual(lineDiff('same\ntext', 'same\ntext').map((o) => o.type), ['same', 'same']);
  assert.equal(lineDiff('a\n'.repeat(10), 'b\n'.repeat(10), 5), null);
});

test('browser: search and folder grouping', () => {
  const items = [
    { key: 'path:b', name: 'Score 2', folder: 'Left' },
    { key: 'path:a', name: 'Score 10', folder: 'Left' },
    { key: 'path:c', name: 'Park', folder: null },
    { key: 'path:d', name: 'Cycle', folder: 'Right' },
    { key: 'path:e', name: 'Lone', folder: '  ' },
  ];
  const g = groupByFolder(items);
  assert.deepEqual(g.map((x) => x.folder), [null, 'Left', 'Right']);
  assert.deepEqual(g[0].items.map((i) => i.name), ['Lone', 'Park']);
  assert.deepEqual(g[1].items.map((i) => i.name), ['Score 2', 'Score 10']); // numeric order
  assert.ok(matchesQuery(items[0], 'left sco'));
  assert.ok(!matchesQuery(items[0], 'right'));
  assert.deepEqual(groupByFolder(items, 'right').map((x) => x.folder), ['Right']);
});

test('copyName and formatClockSeconds', () => {
  const taken = new Set(['A copy', 'A copy 2']);
  assert.equal(copyName('A', (n) => taken.has(n)), 'A copy 3');
  assert.equal(copyName('B', () => false), 'B copy');
  assert.ok(copyName('x'.repeat(64), () => false).length <= 64);
  assert.equal(formatClockSeconds(1.234), '1.23 s');
  assert.equal(formatClockSeconds(-0.001), '0.00 s');
});

test('freshProject: field defaults and the preset no-go areas in the frame', () => {
  const p = freshProject({ frame: 'ftc', robotW: 16, robotL: 17.5 });
  assert.equal(p.frame, 'ftc');
  assert.equal(p.robot.widthIn, 16);
  assert.equal(p.robot.lengthIn, 17.5);
  const hive = p.keepOut.find((k) => k.id === 'preset-hive');
  assert.ok(hive);
  assert.equal(hive.shape.type, 'rect');
  assert.ok(Math.abs(hive.shape.cx) < 1e-9 && Math.abs(hive.shape.cy) < 1e-9); // field center in the FTC frame
  assert.equal(freshProject({ preset: 'unknown-field' }).keepOut.length, 0);
});

test('example autos: valid, collision-free for both alliances in both frames (all no-go areas on), and inside 30 s', () => {
  for (const frame of ['pedro', 'ftc']) {
    const p = freshProject({ frame });
    p.keepOut = p.keepOut.map((k) => ({ ...k, enabled: true }));
    const { paths, autos } = examplePathsAndAutos(p);
    assert.deepEqual(paths.map((x) => x.name), EXAMPLE_PATH_NAMES);
    assert.deepEqual(autos.map((x) => x.name), EXAMPLE_AUTO_NAMES);
    const trajs = {};
    for (const path of paths) {
      assert.equal(path.frame, frame);
      for (const alliance of ['red', 'blue']) {
        const r = tryGenerateTrajectory(alliance === p.defaultAlliance ? path : flipPath(path, p), p);
        assert.equal(r.error, null, `${path.name} ${alliance} ${frame}`);
        assert.deepEqual(checkTrajectory(r.traj, path.name, p, alliance).map((i) => i.message), [], `${path.name} ${alliance} ${frame}`);
        if (alliance === p.defaultAlliance) trajs[path.name] = r.traj;
      }
    }
    const names = new Set(paths.map((x) => x.name));
    for (const a of autos) {
      assert.deepEqual(validateCommandTree(a.command, names, new Set(['score', 'intake'])), []);
      const tl = buildTimeline(a, (n) => trajs[n] ?? null, p, null);
      assert.ok(tl.totalS > 0 && tl.totalS < 30, `${a.name} takes ${tl.totalS} s`);
    }
  }
});

test('steps of an auto that run together get their own rows; an instant step stays in the first row of its lane', () => {
  const step = (t0, t1, lane = 0) => ({ t0, t1, lane });
  assert.deepEqual(laneRows([step(0, 2), step(2, 3), step(2, 2, 1)]), { rows: [0, 0, 1], count: 2 }, 'one after the other');
  assert.deepEqual(laneRows([step(0, 6), step(0, 2), step(2, 4), step(1, 3, 1), step(2, 4, 1), step(2.5, 2.5, 1)]), { rows: [0, 1, 1, 2, 3, 2], count: 4 });
  assert.deepEqual(laneRows([]), { rows: [], count: 2 });
});

test('a typed folder that differs from an existing one only by capitals is the existing one', () => {
  const folders = ['Match', 'Old', null, undefined];
  assert.equal(folderFor(' match ', folders), 'Match');
  assert.equal(folderFor('MATCH', ['match', 'MATCH']), 'MATCH', 'an exact name wins');
  assert.equal(folderFor('New', folders), 'New');
  for (const none of ['', '  ', null, undefined]) assert.equal(folderFor(none, folders), null);
});

test('a folder cannot take the name of another one, capitals ignored; its own name in other capitals works', () => {
  const folders = ['Red', 'Blue', null, undefined, 'Blue'];
  assert.match(folderNameError(' Blue ', 'Red', folders), /already exists/);
  assert.match(folderNameError('blue', 'Red', folders), /“Blue” already exists.*capitals/);
  for (const ok of ['RED', 'Red', 'Green']) assert.equal(folderNameError(ok, 'Red', folders), null, ok);
  assert.equal(folderNameError('red', 'red', ['Red', 'red']), null, 'nothing to rename');
  assert.match(folderNameError(' ', 'Red', folders), /Type a name/);
});

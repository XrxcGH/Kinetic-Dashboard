// Item 8 S22 (POI export): field/3d/poiExport.ts (the Copy as Java snippet, the tunable suggestions, and the Auto
// Builder mechanism points through C10) and the wiring: the one panels.ts line last, the layer rule (the pure module
// imports nothing from autobuilder/ or pages/), the dialog's use of saveProject and useWriteToCode, and the gated audit
// states in their own file. Made-up points, tunables, and projects only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPONENT_NOTE, JAVA_CLASS_NAME, applyMechanismPoints, componentPois, defaultMechanismChoice, fieldAxis, fixed, isJavaIdentifier, javaConstants,
  javaStem, javaStems, hintsFirst, matchTunables, nameWords, numericTunables, planMechanismPoints, poisJava, templateTunableHints, tunableValue,
  unitOfText,
} from '../../src/field/3d/poiExport.ts';
import { parseTemplateProject } from '../../src/lib/templateProject.ts';
import { poiToMechanism } from '../../shared/robot3dFrames.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

/** A made-up point of interest (robot inches from the tracking point). */
function poi(id, over = {}) {
  return { id, name: id, type: 'custom', color: '#2f80ed', label: '', xIn: 0, yIn: 0, zIn: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0, visible: true, notes: '', ...over };
}

const CAMERA = poi('cam', {
  name: 'Camera', type: 'camera', xIn: -4, yIn: 0, zIn: 12, yawDeg: 180, pitchDeg: 30, rollDeg: 180,
  camera: { hfovDeg: 54.5, vfovDeg: 42, resolution: [640, 480], preset: 'limelight3a' },
});
const EXIT = poi('exit', { name: 'Shooter exit', type: 'shooterExit', xIn: 4.344, zIn: 10.458, pitchDeg: 25 });
const ARM_CAM = poi('arm', { name: 'Arm camera', type: 'camera', xIn: 6, yIn: -2.5, zIn: 15, pitchDeg: -20, component: 'Arm', camera: { hfovDeg: 70, vfovDeg: 43, resolution: [1280, 720] } });

/** A made-up tunable field. */
function field(name, over = {}) {
  const group = over.group ?? 'RobotConstants.Vision';
  return { id: `${group}.${name}`, group, name, className: `org.example.${group.replace('.', '$')}`, type: 'double', value: 0, defaultValue: 0, saved: false, modified: false, ...over };
}

// ------------------------------------------------------------------------------------------------ Copy as Java

const GOLDEN = `// Points of interest from the Kinetic 3D Field, robot model "Test robot".
// Robot frame: origin at the tracking point, +X forward, +Y left, +Z up. Inches and degrees.
// Each point can also be read at run time from robot3d.json with KineticRobot.poi("<name>").
// Points on a moving part export their offset with that part at its zero.
public static final class RobotPoints {
    // Camera: KineticRobot.poi("Camera")
    public static final double CAMERA_X_IN = -4.000;
    public static final double CAMERA_Y_IN = 0.000;
    public static final double CAMERA_Z_IN = 12.000;
    public static final double CAMERA_YAW_DEG = 180.000;
    public static final double CAMERA_PITCH_DEG = 30.000;
    public static final double CAMERA_ROLL_DEG = 180.000;
    public static final double CAMERA_HFOV_DEG = 54.500;
    public static final double CAMERA_VFOV_DEG = 42.000;

    // Shooter exit: KineticRobot.poi("Shooter exit")
    public static final double SHOOTER_EXIT_X_IN = 4.344;
    public static final double SHOOTER_EXIT_Y_IN = 0.000;
    public static final double SHOOTER_EXIT_Z_IN = 10.458;
    public static final double SHOOTER_EXIT_YAW_DEG = 0.000;
    public static final double SHOOTER_EXIT_PITCH_DEG = 25.000;
    public static final double SHOOTER_EXIT_ROLL_DEG = 0.000;

    // Arm camera (camera, on Arm at its zero): KineticRobot.poi("Arm camera")
    public static final double ARM_CAMERA_X_IN = 6.000;
    public static final double ARM_CAMERA_Y_IN = -2.500;
    public static final double ARM_CAMERA_Z_IN = 15.000;
    public static final double ARM_CAMERA_YAW_DEG = 0.000;
    public static final double ARM_CAMERA_PITCH_DEG = -20.000;
    public static final double ARM_CAMERA_ROLL_DEG = 0.000;
    public static final double ARM_CAMERA_HFOV_DEG = 70.000;
    public static final double ARM_CAMERA_VFOV_DEG = 43.000;
}
`;

test('Copy as Java: the snippet is golden and stable (identifiers, comments, fixed decimals, camera fields)', () => {
  const text = poisJava('Test robot', [CAMERA, EXIT, ARM_CAM]);
  assert.equal(text, GOLDEN);
  assert.equal(poisJava('Test robot', [CAMERA, EXIT, ARM_CAM]), text, 'the same points give the same text');
  assert.ok(text.startsWith('// Points'), 'no leading blank line');
  assert.ok(text.endsWith('}\n'), 'one final newline');
  assert.equal(JAVA_CLASS_NAME, 'RobotPoints');
  // with no component point the note is left out, and with no model name the header says so plainly
  const plain = poisJava('', [EXIT]);
  assert.ok(plain.startsWith('// Points of interest from the Kinetic 3D Field.\n'));
  assert.ok(!plain.includes(COMPONENT_NOTE));
  // a camera point without camera fields (impossible from the editor, but tolerated) writes no FOV
  assert.ok(!poisJava('', [poi('c', { type: 'camera' })]).includes('HFOV'));
});

test('Copy as Java: numbers are fixed decimals with no locale and no -0, readable by a desktop test', () => {
  assert.equal(fixed(-0), '0.000');
  assert.equal(fixed(-0.0001), '0.000');
  assert.equal(fixed(1234.5), '1234.500', 'no thousands separator');
  assert.equal(fixed(1e-7), '0.000');
  assert.equal(fixed(Number.NaN), '0.000');
  const consts = javaConstants([CAMERA, EXIT]);
  const text = poisJava('', [CAMERA, EXIT]);
  // every constant reads back from the text with a plain regex (the shape QB-G27's desktop test reads)
  for (const c of consts) {
    const m = new RegExp(`public static final double ${c.name} = (-?\\d+\\.\\d{3});`).exec(text);
    assert.ok(m, c.name);
    assert.equal(Number(m[1]), Math.round(c.value * 1000) / 1000, c.name);
  }
  assert.equal(consts.filter((c) => c.poiId === 'cam').length, 8, 'a camera has two more constants');
  assert.equal(consts.filter((c) => c.poiId === 'exit').length, 6);
});

test('Copy as Java: names become unique, valid UPPER_SNAKE identifiers', () => {
  assert.equal(javaStem('Limelight 3A'), 'LIMELIGHT_3A');
  assert.equal(javaStem('shooterExit'), 'SHOOTER_EXIT');
  assert.equal(javaStem('3D camera'), 'POI_3D_CAMERA', 'never starts with a digit');
  assert.equal(javaStem('Café arm'), 'CAFE_ARM', 'accents dropped');
  assert.equal(javaStem('  --  '), 'POI');
  assert.equal(javaStem('class'), 'CLASS', 'upper case is never a keyword');
  assert.equal(javaStem('Intake (front) #2'), 'INTAKE_FRONT_2');
  assert.deepEqual(javaStems([{ name: 'Camera 1' }, { name: 'camera-1' }, { name: 'CAMERA_1' }]), ['CAMERA_1', 'CAMERA_1_2', 'CAMERA_1_3']);
  const pois = [poi('a', { name: 'Camera 1' }), poi('b', { name: 'camera-1' }), poi('c', { name: 'null' }), poi('d', { name: '' })];
  const names = javaConstants(pois).map((c) => c.name);
  assert.equal(new Set(names).size, names.length, 'every constant name is unique');
  for (const n of names) assert.ok(isJavaIdentifier(n), n);
  assert.ok(!isJavaIdentifier('class') && !isJavaIdentifier('3D') && !isJavaIdentifier('_'));
});

test('Copy as Java: names are escaped in comments and in the KineticRobot.poi string', () => {
  const text = poisJava('Model "A"\\u000a', [poi('q', { name: 'Say "hi" \\u000a\nnow' })]);
  // a backslash is doubled, so no \u escape can act in the Java source, and no line break gets into a comment
  assert.ok(!/(^|[^\\])\\u000a/.test(text.replace(/\\\\/g, '')), 'no live unicode escape');
  for (const line of text.split('\n')) if (line.trim()) assert.ok(/^(\s*\/\/|public|\s+public|\})/.test(line), `every line is code or a comment: ${line}`);
  assert.match(text, /KineticRobot\.poi\("Say \\"hi\\" \\\\u000a now"\)/);
  assert.match(text, /robot model "Model "A"\\\\u000a"\./);
});

// ------------------------------------------------------------------------------------------------ tunables

test('tunables: names split into words, axis keywords, and unit words', () => {
  assert.deepEqual(nameWords('CAMERA_X_OFFSET_IN'), ['CAMERA', 'X', 'OFFSET', 'IN']);
  assert.deepEqual(nameWords('cameraXOffset'), ['CAMERA', 'X', 'OFFSET']);
  assert.deepEqual(nameWords('LLHeightMM'), ['LL', 'HEIGHT', 'MM']);
  assert.deepEqual(fieldAxis(['CAMERA', 'RIGHT', 'MM']), { axis: 'y', negate: true });
  assert.deepEqual(fieldAxis(['CAMERA', 'BACK']), { axis: 'x', negate: true });
  assert.deepEqual(fieldAxis(['CAMERA', 'DOWN']), { axis: 'z', negate: true });
  assert.equal(fieldAxis(['CAMERA', 'X', 'Y']), null, 'two axes: not clear');
  assert.equal(fieldAxis(['CAMERA', 'LEFT', 'RIGHT']), null, 'two signs: not clear');
  assert.equal(fieldAxis(['CAMERA', 'OFFSET']), null);
  assert.equal(unitOfText('Millimeters'), 'mm');
  assert.equal(unitOfText(' rad '), 'rad');
  assert.equal(unitOfText('°'), 'deg');
  assert.equal(unitOfText('ticks'), null);
});

test('tunables: suggestions by name, group, and type word, with units from metadata or the name, and sign words', () => {
  const fields = [
    field('CAMERA_FORWARD_IN'),
    field('CAMERA_RIGHT_MM'),
    field('CAMERA_HEIGHT'),
    field('CAMERA_PITCH', { units: 'rad' }),
    field('CAMERA_YAW_DEG', { type: 'int' }),
    field('CAMERA_HEIGHT_PX'),
    field('CAMERA_HFOV_DEG'),
    field('INTAKE_X', { units: 'ticks' }),
    field('X', { group: 'RobotConstants.Drive' }),
    field('EXIT_HEIGHT_IN', { group: 'RobotConstants.Shooter' }),
    field('LIMELIGHT_X_M', { group: 'RobotConstants.Robot' }),
    field('CAMERA_X_IN', { type: 'double[]' }),
    field('CAMERA_NAME', { type: 'string' }),
  ];
  const s = matchTunables([CAMERA, EXIT], fields);
  const rows = s.map((r) => [r.field.name, r.poiName, r.axis, r.negate, r.unit, r.unitFrom, r.reason]);
  assert.deepEqual(rows, [
    ['CAMERA_FORWARD_IN', 'Camera', 'x', false, 'in', 'name', 'name'],
    ['CAMERA_RIGHT_MM', 'Camera', 'y', true, 'mm', 'name', 'name'],
    ['CAMERA_HEIGHT', 'Camera', 'z', false, 'in', 'assumed', 'name'],
    ['CAMERA_PITCH', 'Camera', 'pitch', false, 'rad', 'metadata', 'name'],
    ['CAMERA_YAW_DEG', 'Camera', 'yaw', false, 'deg', 'name', 'name'],
    ['EXIT_HEIGHT_IN', 'Shooter exit', 'z', false, 'in', 'name', 'group'],
    ['LIMELIGHT_X_M', 'Camera', 'x', false, 'm', 'name', 'type'],
  ]);
  // the group's name counts: "Shooter exit" in RobotConstants.Shooter with EXIT in the field name
  const g = matchTunables([EXIT], [field('EXIT_HEIGHT_IN', { group: 'RobotConstants.Shooter' })]);
  assert.equal(g[0].reason, 'group');
  // a name match beats a type match for the same field, whatever the order of the points
  const two = matchTunables([poi('c2', { name: 'Webcam', type: 'camera' }), CAMERA], [field('CAMERA_X_IN')]);
  assert.equal(two[0].poiName, 'Camera');
  // no points, or no fields: nothing
  assert.deepEqual(matchTunables([], fields), []);
  assert.deepEqual(matchTunables([CAMERA], []), []);
});

test('tunables: a point named with a side word (Left camera, Right camera) matches its own fields, not its twin', () => {
  const left = poi('l', { name: 'Left camera', type: 'camera', xIn: 3, yIn: 5 });
  const right = poi('r', { name: 'Right camera', type: 'camera', xIn: 3, yIn: -5 });
  const fields = [field('LEFT_CAMERA_X_IN'), field('RIGHT_CAMERA_Y_IN'), field('RIGHT_CAMERA_RIGHT_IN')];
  const s = matchTunables([left, right], fields);
  assert.deepEqual(
    s.map((r) => [r.field.name, r.poiName, r.axis, r.negate]),
    [
      ['LEFT_CAMERA_X_IN', 'Left camera', 'x', false],
      ['RIGHT_CAMERA_Y_IN', 'Right camera', 'y', false],
      ['RIGHT_CAMERA_RIGHT_IN', 'Right camera', 'y', true],
    ],
  );
  // a plain "Camera" point and a "Left camera" point: LEFT_CAMERA_X_IN goes to the longer name
  assert.equal(matchTunables([poi('c', { name: 'Camera', type: 'camera' }), left], [field('LEFT_CAMERA_X_IN')])[0].poiName, 'Left camera');
});

test('tunables: values in the field units and sign (mm, cm, m, rad, RIGHT), whole numbers for int fields', () => {
  const p = poi('p', { xIn: 2, yIn: -1.25, zIn: 10, yawDeg: 90, pitchDeg: -15 });
  assert.equal(tunableValue(p, 'x', false, 'in', 'double'), 2);
  assert.equal(tunableValue(p, 'x', false, 'mm', 'double'), 50.8);
  assert.equal(tunableValue(p, 'x', false, 'cm', 'double'), 5.08);
  assert.equal(tunableValue(p, 'x', false, 'm', 'double'), 0.0508);
  assert.equal(tunableValue(p, 'y', true, 'mm', 'double'), 31.75, 'RIGHT is minus Y');
  assert.equal(tunableValue(p, 'yaw', false, 'rad', 'double'), 1.570796);
  assert.equal(tunableValue(p, 'pitch', false, 'deg', 'float'), -15);
  assert.equal(tunableValue(p, 'z', false, 'mm', 'int'), 254, 'int fields get whole numbers');
  assert.equal(tunableValue(poi('z'), 'y', true, 'in', 'double'), 0, 'no -0');
  assert.ok(!Object.is(tunableValue(poi('z'), 'y', true, 'in', 'int'), -0));
});

test('tunables: the template seam (hints) wins over the name rules for its field, and needs a real point', () => {
  const fields = [field('MOUNT_A'), field('CAMERA_X_IN'), field('MOUNT_B')];
  const hints = [
    { field: 'RobotConstants.Vision.MOUNT_A', poi: 'camera', axis: 'pitch', unit: 'rad' },
    { field: 'CAMERA_X_IN', poi: 'Shooter exit' },
    { field: 'MOUNT_B', poi: 'No such point', axis: 'x' },
  ];
  const s = matchTunables([CAMERA, EXIT], fields, hints);
  assert.deepEqual(
    s.map((r) => [r.field.name, r.poiName, r.axis, r.negate, r.unit, r.unitFrom, r.reason]),
    [
      ['MOUNT_A', 'Camera', 'pitch', false, 'rad', 'hint', 'hint'],
      ['CAMERA_X_IN', 'Shooter exit', 'x', false, 'in', 'name', 'hint'],
    ],
  );
});

test('tunables: the starter template map hints its POI fields, by runtime path or id, and those rows come first (item 9 S17c)', () => {
  // the template fixture S13 commits (robot/sim/assets/template/kinetic); no target id is assumed, only that some carry `poi`
  const tpl = parseTemplateProject(fs.readFileSync(path.join(APP, '..', 'robot', 'sim', 'assets', 'template', 'kinetic', 'kinetic.template.json'), 'utf8'));
  const poiTargets = tpl.targets.filter((t) => t.poi);
  assert.ok(poiTargets.length > 0, 'the template map places at least one point');
  // the robot's tunables for those entries: the first half found by runtime path (JVM className), the rest by id only
  const fields = poiTargets.map((t, i) => {
    const group = t.classChain.join('.');
    const className = i % 2 === 0 ? t.runtime.path.slice(0, -(t.member.length + 1)).replace(/\.(?=[^.]*$)/, '$') : 'org.example.Other';
    return field(t.member, { group, className, units: '' });
  });
  const other = field('UNRELATED_X_IN', { group: 'RobotConstants.Drive' });
  const hints = templateTunableHints(tpl.targets, [other, ...fields]);
  assert.deepEqual(hints.map((h) => h.field), fields.map((f) => f.id), 'one hint per mapped field, none for a field the map does not name');
  for (const [i, h] of hints.entries()) {
    assert.equal(h.poi, poiTargets[i].poi);
    if (poiTargets[i].note) assert.equal(h.note, poiTargets[i].note);
  }
  // the map's own point, named like the entries' `poi`: every hinted field gets a hint row, and the axis comes from its name
  const point = poi('tpl', { name: poiTargets[0].poi, type: 'camera', xIn: 3, yIn: 2, zIn: 9, yawDeg: 10, pitchDeg: 20, rollDeg: 0 });
  const s = hintsFirst(matchTunables([point], [other, ...fields], hints));
  const mapped = s.filter((r) => r.reason === 'hint');
  assert.ok(mapped.length > 0);
  assert.deepEqual(s.slice(0, mapped.length), mapped, 'the template rows come first');
  for (const r of mapped) {
    const t = poiTargets.find((x) => x.member === r.field.name);
    if (t.poi === point.name && /^(in|deg)$/.test(t.units)) assert.equal(r.unitFrom, 'hint');
  }
  // RIGHT on a template field is Y, negated (the name rule still gives the sign)
  const right = mapped.find((r) => /RIGHT/.test(r.field.name));
  if (right) assert.deepEqual([right.axis, right.negate], ['y', true]);
  // no point of that name: no hint row, and the name rules may still suggest one
  assert.equal(matchTunables([poi('x', { name: 'Elsewhere' })], fields, hints).some((r) => r.reason === 'hint'), false);
  assert.deepEqual(templateTunableHints([], fields), []);
  assert.deepEqual(hintsFirst([]), []);
});

test('the dialog reads the template through the one project loader and puts its rows first', () => {
  const dialog = read('src/pages/field3d/PoiExportDialog.tsx');
  assert.match(dialog, /import \{ useTemplateProject \} from '\.\.\/\.\.\/lib\/useTemplateProject';/);
  assert.match(dialog, /templateTunableHints\(template\.targets, fields\)/);
  assert.match(dialog, /hintsFirst\(matchTunables\(pois, fields, hints\)\)/);
  assert.doesNotMatch(dialog, /kinetic\.template\.json/, 'no second map reader');
});

test('tunables: numericTunables keeps the single-number fields of every group in order', () => {
  const groups = [
    { name: 'RobotConstants.Vision', className: 'x', fields: [field('A'), field('B', { type: 'boolean' }), field('C', { type: 'int' })] },
    { name: 'RobotConstants.Drive', className: 'y', fields: [field('D', { type: 'double[]' }), field('E', { type: 'float' })] },
  ];
  assert.deepEqual(numericTunables(groups).map((f) => f.name), ['A', 'C', 'E']);
});

// ------------------------------------------------------------------------------------------------ mechanism points

test('mechanism points: frame-center conversion with a non-zero trackingOffset (C10), heading = yaw', () => {
  const offset = { xIn: 1.5, yIn: -0.5 };
  const rows = planMechanismPoints([CAMERA, EXIT], [], offset);
  assert.deepEqual(rows[0].after, { xIn: -2.5, yIn: -0.5, headingDeg: 180 });
  assert.deepEqual(rows[1].after, { xIn: 5.844, yIn: -0.5, headingDeg: 0 });
  // the same as robot3dFrames.poiToMechanism (the C10 function), rounded to 4 decimals
  const m = poiToMechanism(EXIT, offset);
  assert.equal(rows[1].after.xIn, Math.round(m.xIn * 1e4) / 1e4);
  // height, pitch, and roll are dropped: only x, y, and heading
  assert.deepEqual(Object.keys(rows[0].after).sort(), ['headingDeg', 'xIn', 'yIn']);
  // a yaw past 180 wraps
  assert.equal(planMechanismPoints([poi('w', { yawDeg: 270 })], [], offset)[0].after.headingDeg, -90);
  assert.ok(rows.every((r) => r.index === -1 && r.before === null));
});

test('mechanism points: name matching is case-insensitive, entries keep kinetic and unknown keys, new ones only when ticked', () => {
  const mechanisms = [
    { name: 'Lift', xIn: -3, yIn: 0, headingDeg: 180 },
    { name: 'shooter EXIT ', xIn: 5, yIn: 0, headingDeg: 0, kinetic: { type: 'flywheel', devices: { motor: 'shooter' } }, color: 'red', notes: { a: 1 } },
  ];
  const before = JSON.stringify(mechanisms);
  const offset = { xIn: 1.5, yIn: -0.5 };
  const rows = planMechanismPoints([CAMERA, EXIT], mechanisms, offset);
  assert.equal(rows[1].index, 1);
  assert.equal(rows[1].mechanismName, 'shooter EXIT ');
  assert.deepEqual(rows[1].before, { xIn: 5, yIn: 0, headingDeg: 0 });
  assert.equal(rows[0].index, -1, 'no mechanism named Camera');
  // the dialog opens with the update ticked and the new point not
  const choice = defaultMechanismChoice(rows);
  assert.deepEqual([...choice], ['exit']);
  const out = applyMechanismPoints(mechanisms, rows, choice);
  assert.equal(out.length, 2, 'nothing added');
  assert.deepEqual(out[0], mechanisms[0], 'other entries untouched');
  assert.deepEqual(out[1], { name: 'shooter EXIT ', xIn: 5.844, yIn: -0.5, headingDeg: 0, kinetic: { type: 'flywheel', devices: { motor: 'shooter' } }, color: 'red', notes: { a: 1 } });
  assert.equal(JSON.stringify(mechanisms), before, 'the input is not changed');
  // ticking the camera adds a plain entry at the end
  const added = applyMechanismPoints(mechanisms, rows, new Set(['exit', 'cam']));
  assert.equal(added.length, 3);
  assert.deepEqual(added[2], { name: 'Camera', xIn: -2.5, yIn: -0.5, headingDeg: 180 });
  // nothing chosen: the same list
  assert.deepEqual(applyMechanismPoints(mechanisms, rows, new Set()), mechanisms);
  // an entry that already holds the values is "same" and not chosen
  const same = planMechanismPoints([EXIT], out, offset);
  assert.equal(same[0].same, true);
  assert.equal(defaultMechanismChoice(same).size, 0);
});

test('component points: listed, marked in the mechanism rows, and noted in the Java text', () => {
  assert.deepEqual(componentPois([CAMERA, EXIT, ARM_CAM]).map((p) => p.id), ['arm']);
  assert.deepEqual(componentPois([poi('x', { component: '  ' })]), [], 'a blank component is none');
  const rows = planMechanismPoints([ARM_CAM, CAMERA], [], { xIn: 0, yIn: 0 });
  assert.equal(rows[0].component, 'Arm');
  assert.equal(rows[1].component, null);
  assert.ok(poisJava('', [ARM_CAM]).includes(`// ${COMPONENT_NOTE}`));
  assert.match(COMPONENT_NOTE, /at its zero/);
});

// ------------------------------------------------------------------------------------------------ wiring

test('the layer rule: poiExport.ts is pure and imports nothing from autobuilder/ or pages/', () => {
  const src = read('src/field/3d/poiExport.ts');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  for (const i of imports) {
    assert.ok(!/autobuilder|pages\/|tuning\/|robot\/|react/.test(i), i);
    assert.ok(i.endsWith('.ts'), `relative .ts import for node: ${i}`);
  }
  assert.doesNotMatch(src, /document\.|window\.|localStorage/);
});

test('the panel: one panels.ts line last, the dialog uses saveProject and useWriteToCode, its own stylesheet', () => {
  const panels = read('src/pages/field3d/panels.ts');
  assert.match(panels, /^import PoiExportPanel from '\.\/PoiExportDialog';$/m);
  const entries = panels.match(/^ {2}\{ id: '[^']+'.*\},$/gm);
  assert.equal(entries.at(-1), "  { id: 'advantageScope', title: 'AdvantageScope', icon: 'folder', component: AdvantageScopePanel },");
  assert.equal(entries.filter((e) => e.includes('PoiExportPanel')).length, 1, 'one line');
  assert.equal(entries.at(-3), "  { id: 'measure', title: 'Measure', icon: 'route', component: MeasurePanel },", 'right after Measure');
  assert.match(read('src/components/icons.tsx'), /^ {2}code: </m, 'the icon exists');
  const dialog = read('src/pages/field3d/PoiExportDialog.tsx');
  assert.match(dialog, /import \{[^}]*\bsaveProject\b[^}]*\} from '\.\.\/\.\.\/autobuilder\/files\/saveFiles';/);
  assert.match(dialog, /import \{ useWriteToCode \} from '\.\.\/\.\.\/tuning\/writeCode';/);
  assert.match(dialog, /editProject\(/);
  assert.match(dialog, /applyMechanismPoints\(/);
  assert.match(dialog, /navigator\.clipboard\.writeText\(/);
  assert.match(dialog, /import '\.\/poiExport\.css';/);
  assert.ok(fs.existsSync(path.join(APP, 'src/pages/field3d/poiExport.css')));
  // the dialog never saves a project nobody opened: Save shows only with a project open
  assert.match(dialog, /if \(made \|\| !open \|\| !picked\.length\) return;/);
  assert.match(dialog, /\{open && \(/);
});

test('the audit states: their own file, gated, registered through addField3dAuditStates, made-up values only', () => {
  const dialog = read('src/pages/field3d/PoiExportDialog.tsx');
  assert.match(dialog, /if \(!started \|\| !canvasAuditOn\(\)\) return;/);
  assert.match(dialog, /addExportAuditStates\(/);
  const audit = read('src/pages/field3d/exportAudit.ts');
  assert.match(audit, /addField3dAuditStates\('r3-export', states\)/);
  for (const n of ['section', 'Copy as Java', 'tunables, no robot', 'mechanism points', 'long name']) assert.ok(audit.includes(`'Export points: ${n}'`), n);
  assert.doesNotMatch(audit, /saveProject|editProject|writeTunables/, 'nothing is saved');
  assert.doesNotMatch(read('src/pages/field3d/auditStates.ts'), /r3-export|exportAudit/, 'auditStates.ts is unchanged');
});

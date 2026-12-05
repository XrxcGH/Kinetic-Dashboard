// Code Editor project index: classes, members, OpMode annotations, go-to-definition, and the Outline tree.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  baseTypeName, buildProjectIndex, findDefinition, indexFile, lineOf, lineStarts, opModeBase, opModes, outline, unquote,
  updateProjectIndex,
} from '../../src/pages/editor/lang/projectIndex.ts';

const MAIN = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotorEx;

@TeleOp(name = "Main Drive", group = "Comp")
@Disabled
public class MainDrive extends LinearOpMode {
    private DcMotorEx leftFront, rightFront;
    public static double SPEED = 0.8;
    private int[] counts = new int[4];

    public enum Mode { SLOW, FAST }

    public MainDrive() {
        super();
    }

    @Override
    public void runOpMode() throws InterruptedException {
        waitForStart();
    }

    private double scale(double input, int... extra) {
        return input * SPEED;
    }
}
`;
const MAIN_PATH = 'C:/team/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/MainDrive.java';

const ROBOT = `package org.firstinspires.ftc.teamcode.robot;
public class Robot {
    public Arm arm;
    public void init() {}
    public static class Arm { public void lift(double power) {} }
}
interface Sensor extends Named, Comparable<Sensor> { double read(); }
`;
const ROBOT_PATH = 'C:/team/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/robot/Robot.java';

const strip = (m) => ({ name: m.name, kind: m.kind, type: m.type, params: m.params, modifiers: m.modifiers, line: m.line });

test('a sample OpMode: package, imports, class facts, and the @TeleOp name', () => {
  const f = indexFile(MAIN_PATH, MAIN);
  assert.equal(f.package, 'org.firstinspires.ftc.teamcode');
  assert.deepEqual(f.imports, [
    'com.qualcomm.robotcore.eventloop.opmode.LinearOpMode',
    'com.qualcomm.robotcore.eventloop.opmode.TeleOp',
    'com.qualcomm.robotcore.hardware.DcMotorEx',
  ]);
  assert.deepEqual(f.classes.map((c) => c.name), ['MainDrive', 'Mode']);
  const c = f.classes[0];
  assert.equal(c.kind, 'class');
  assert.equal(c.qualifiedName, 'org.firstinspires.ftc.teamcode.MainDrive');
  assert.equal(c.outer, null);
  assert.equal(c.extends, 'LinearOpMode');
  assert.deepEqual(c.modifiers, ['public']);
  assert.equal(c.line, 9);
  assert.equal(MAIN.slice(c.nameFrom, c.nameTo), 'MainDrive');
  assert.deepEqual(c.annotations, [{ name: 'TeleOp', args: { name: 'Main Drive', group: 'Comp' } }, { name: 'Disabled', args: {} }]);
  assert.deepEqual(c.opMode, { kind: 'TeleOp', name: 'Main Drive', group: 'Comp', disabled: true });
});

test('fields (several per declaration, arrays), constructor, and methods with varargs', () => {
  const c = indexFile(MAIN_PATH, MAIN).classes[0];
  assert.deepEqual(c.members.map(strip), [
    { name: 'leftFront', kind: 'field', type: 'DcMotorEx', params: [], modifiers: ['private'], line: 10 },
    { name: 'rightFront', kind: 'field', type: 'DcMotorEx', params: [], modifiers: ['private'], line: 10 },
    { name: 'SPEED', kind: 'field', type: 'double', params: [], modifiers: ['public', 'static'], line: 11 },
    { name: 'counts', kind: 'field', type: 'int[]', params: [], modifiers: ['private'], line: 12 },
    { name: 'MainDrive', kind: 'constructor', type: 'MainDrive', params: [], modifiers: ['public'], line: 16 },
    { name: 'runOpMode', kind: 'method', type: 'void', params: [], modifiers: ['public'], line: 21 },
    {
      name: 'scale', kind: 'method', type: 'double', modifiers: ['private'], line: 25,
      params: [{ type: 'double', name: 'input' }, { type: 'int...', name: 'extra' }],
    },
  ]);
  const run = c.members.find((m) => m.name === 'runOpMode');
  assert.deepEqual(run.annotations, [{ name: 'Override', args: {} }]);
  assert.equal(MAIN.slice(run.nameFrom, run.nameTo), 'runOpMode');
  assert.ok(MAIN.slice(run.from, run.to).startsWith('@Override'));
});

test('a nested enum: kind, outer, qualified name, and constants', () => {
  const mode = indexFile(MAIN_PATH, MAIN).classes[1];
  assert.equal(mode.kind, 'enum');
  assert.equal(mode.outer, 'MainDrive');
  assert.equal(mode.qualifiedName, 'org.firstinspires.ftc.teamcode.MainDrive.Mode');
  assert.deepEqual(mode.members.map((m) => [m.name, m.kind, m.type, m.line]), [['SLOW', 'enumConstant', 'Mode', 14], ['FAST', 'enumConstant', 'Mode', 14]]);
});

test('enum body declarations, interfaces, annotation types, generics, and implements', () => {
  const src = `package a.b;
@Autonomous(name = "Left " + "Side", group = "Auto", preselectTeleOp = "Main Drive")
public class Auto<T extends Number> extends Base<T> implements Runnable, java.io.Serializable {
  int grid[];
  public void run() {}
  enum Alliance {
    RED(1), BLUE(-1);
    private final int sign;
    Alliance(int s) { sign = s; }
    int sign() { return sign; }
  }
  interface Callback { void done(String why); }
  @interface Tag { String value() default ""; }
}
`;
  const [auto, alliance, cb, tag] = indexFile('Auto.java', src).classes;
  assert.equal(auto.extends, 'Base');
  assert.deepEqual(auto.implements, ['Runnable', 'java.io.Serializable']);
  assert.deepEqual(auto.typeParams, ['T']);
  assert.equal(auto.members[0].type, 'int[]', 'C-style array dimensions');
  assert.deepEqual(auto.opMode, { kind: 'Autonomous', name: 'Left Side', group: 'Auto', preselectTeleOp: 'Main Drive', disabled: false },
    'literal concatenations are joined into the Driver Station name');
  assert.deepEqual(alliance.members.map((m) => `${m.kind}:${m.name}`), ['enumConstant:RED', 'enumConstant:BLUE', 'field:sign', 'constructor:Alliance', 'method:sign']);
  assert.equal(cb.kind, 'interface');
  assert.deepEqual(cb.members[0].params, [{ type: 'String', name: 'why' }]);
  assert.equal(tag.kind, 'annotation');
  assert.deepEqual(tag.members.map((m) => [m.name, m.kind, m.type]), [['value', 'method', 'String']]);

  const iface = indexFile(ROBOT_PATH, ROBOT).classes.find((c) => c.name === 'Sensor');
  assert.equal(iface.extends, 'Named', 'an interface extends its first listed interface');
  assert.deepEqual(iface.implements, ['Comparable']);
});

test('the project index: Java files only, byName, opModes, opModeBase, and updates', () => {
  let idx = buildProjectIndex([
    { path: MAIN_PATH, text: MAIN },
    { path: ROBOT_PATH, text: ROBOT },
    { path: 'C:/team/README.md', text: 'class NotJava {}' },
  ]);
  assert.deepEqual(idx.files.map((f) => f.path), [MAIN_PATH, ROBOT_PATH]);
  assert.deepEqual(idx.classes.map((c) => c.name), ['MainDrive', 'Mode', 'Robot', 'Arm', 'Sensor']);
  assert.equal(idx.byName.Arm[0].qualifiedName, 'org.firstinspires.ftc.teamcode.robot.Robot.Arm');
  assert.deepEqual(opModes(idx).map((o) => o.opMode.name), ['Main Drive']);
  assert.equal(opModeBase(idx, idx.byName.MainDrive[0]), 'LinearOpMode');
  assert.equal(opModeBase(idx, idx.byName.Robot[0]), null);

  // A team base class: Auto extends BaseAuto extends LinearOpMode.
  idx = updateProjectIndex(idx, 'C:/t/BaseAuto.java', 'public abstract class BaseAuto extends LinearOpMode {}');
  idx = updateProjectIndex(idx, 'C:/t/Blue.java', '@Autonomous public class Blue extends BaseAuto {}');
  assert.equal(opModeBase(idx, idx.byName.Blue[0]), 'LinearOpMode');
  assert.deepEqual(idx.byName.Blue[0].opMode, { kind: 'Autonomous', name: 'Blue', group: '', disabled: false }, 'no name: the class name');
  assert.equal(opModeBase(null, { extends: 'com.qualcomm.robotcore.eventloop.opmode.OpMode' }), 'OpMode');

  // Replace and remove.
  idx = updateProjectIndex(idx, ROBOT_PATH, 'package p; public class Robot2 {}');
  assert.ok(!idx.byName.Robot && idx.byName.Robot2);
  idx = updateProjectIndex(idx, ROBOT_PATH, null);
  assert.ok(!idx.byName.Robot2);
  assert.equal(idx.files.length, 3);
});

test('findDefinition: types first, then members, the current file first; inClass limits members', () => {
  const other = 'C:/team/Other.java';
  const idx = buildProjectIndex([
    { path: ROBOT_PATH, text: ROBOT },
    { path: MAIN_PATH, text: MAIN },
    { path: other, text: 'class Other { void scale() {} Other() {} }' },
  ]);
  const scale = findDefinition(idx, 'scale', MAIN_PATH);
  assert.deepEqual(scale.map((d) => [d.path, d.kind, d.container, d.line]), [[MAIN_PATH, 'method', 'MainDrive', 25], [other, 'method', 'Other', 1]]);
  assert.equal(MAIN.slice(scale[0].from, scale[0].to), 'scale');
  assert.deepEqual(findDefinition(idx, 'scale', other).map((d) => d.path), [other, MAIN_PATH]);
  assert.deepEqual(findDefinition(idx, 'scale', MAIN_PATH, 'Other').map((d) => d.container), ['Other']);

  const arm = findDefinition(idx, 'arm');
  assert.deepEqual(arm.map((d) => [d.kind, d.container]), [['field', 'Robot']]);
  const Arm = findDefinition(idx, 'Arm');
  assert.deepEqual(Arm.map((d) => [d.kind, d.container, d.line]), [['class', 'Robot', 5]]);
  assert.deepEqual(findDefinition(idx, 'Other').map((d) => d.kind), ['class'], 'constructors are not definitions of the name');
  assert.deepEqual(findDefinition(idx, 'SLOW').map((d) => [d.kind, d.container]), [['enumConstant', 'Mode']]);
  assert.deepEqual(findDefinition(idx, 'nothing'), []);
});

test('outline: types > members and nested types in source order, with details and lines', () => {
  const tree = outline(MAIN);
  const shape = (items) => items.map((i) => ({ name: i.name, kind: i.kind, detail: i.detail, line: i.line, children: shape(i.children) }));
  assert.deepEqual(shape(tree), [{
    name: 'MainDrive', kind: 'class', detail: '@TeleOp "Main Drive"', line: 9, children: [
      { name: 'leftFront', kind: 'field', detail: 'DcMotorEx', line: 10, children: [] },
      { name: 'rightFront', kind: 'field', detail: 'DcMotorEx', line: 10, children: [] },
      { name: 'SPEED', kind: 'field', detail: 'double', line: 11, children: [] },
      { name: 'counts', kind: 'field', detail: 'int[]', line: 12, children: [] },
      {
        name: 'Mode', kind: 'enum', detail: '', line: 14, children: [
          { name: 'SLOW', kind: 'enumConstant', detail: '', line: 14, children: [] },
          { name: 'FAST', kind: 'enumConstant', detail: '', line: 14, children: [] },
        ],
      },
      { name: 'MainDrive', kind: 'constructor', detail: '()', line: 16, children: [] },
      { name: 'runOpMode', kind: 'method', detail: '(): void', line: 21, children: [] },
      { name: 'scale', kind: 'method', detail: '(double, int...): double', line: 25, children: [] },
    ],
  }]);
  // Offsets point at the declarations.
  const scale = tree[0].children.at(-1);
  assert.equal(MAIN.slice(scale.nameFrom, scale.nameFrom + 5), 'scale');
  assert.ok(scale.from < scale.nameFrom && scale.nameFrom < scale.to);

  const two = outline(ROBOT);
  assert.deepEqual(two.map((i) => [i.name, i.detail]), [['Robot', ''], ['Sensor', 'extends Named']]);
  assert.deepEqual(two[0].children.map((i) => i.name), ['arm', 'init', 'Arm']);
  assert.deepEqual(two[0].children[2].children.map((i) => [i.name, i.detail]), [['lift', '(double): void']]);
  assert.deepEqual(outline(''), []);
});

test('a broken file still indexes what the parser recovered', () => {
  const f = indexFile('Broken.java', 'public class Broken extends OpMode {\n  private DcMotor arm;\n  public void loop() {\n    arm.setPower(\n');
  assert.equal(f.classes[0]?.name, 'Broken');
  assert.ok(f.classes[0].members.some((m) => m.name === 'arm' && m.type === 'DcMotor'));
});

test('helpers: base type names, line lookup, and unquoting', () => {
  assert.equal(baseTypeName('List<DcMotorEx>'), 'List');
  assert.equal(baseTypeName('DcMotor.RunMode[]'), 'DcMotor.RunMode');
  assert.equal(baseTypeName('int...'), 'int');
  const starts = lineStarts('a\nbc\n\nd');
  assert.deepEqual(starts, [0, 2, 5, 6]);
  assert.deepEqual([0, 1, 2, 4, 5, 6].map((p) => lineOf(starts, p)), [1, 1, 2, 2, 3, 4]);
  assert.equal(unquote('"Drive \\"A\\"\\n\\u0041"'), 'Drive "A"\nA');
  assert.equal(unquote('CONST'), 'CONST');
});

test('members after a nested generic that closes with >> are indexed, at their own offsets', () => {
  const src = 'class Groups {\n  private final Map<String, List<Integer>> groups = null;\n  int after;\n  void more() {}\n}\n';
  const c = indexFile('Groups.java', src).classes[0];
  const byName = Object.fromEntries(c.members.map((m) => [m.name, m]));
  assert.equal(byName.groups.type, 'Map<String, List<Integer>>');
  assert.equal(byName.after.line, 3);
  assert.equal(byName.more.line, 4);
  for (const m of c.members) assert.equal(src.slice(m.nameFrom, m.nameTo), m.name, `${m.name} offsets point at its name`);
});

test('a module word used as a name (Pose2 to) keeps the members after it, with the names as written', () => {
  const src = `package org.firstinspires.ftc.teamcode;
public class RouteAnalysis {
  double moveSeconds(Pose2 from, Pose2 to) { return 0; }
  int with = 1;
  double lookahead() { return 0; }
}`;
  const cls = indexFile('R.java', src).classes[0];
  assert.deepEqual(cls.members.map((m) => m.name), ['moveSeconds', 'with', 'lookahead']);
  assert.deepEqual(cls.members[0].params, [{ type: 'Pose2', name: 'from' }, { type: 'Pose2', name: 'to' }]);
  const w = cls.members[1];
  assert.equal(src.slice(w.nameFrom, w.nameTo), 'with', 'positions are in the text as written');
  assert.deepEqual(outline(src)[0].children.map((c) => c.name), ['moveSeconds', 'with', 'lookahead']);
});

test('an @Utility OpMode is indexed as an OpMode', () => {
  const src = '@Utility(name = "Test Gamepad")\npublic class U extends OpMode { public void init() {} public void loop() {} }';
  assert.deepEqual(indexFile('U.java', src).classes[0].opMode, { kind: 'Utility', name: 'Test Gamepad', group: '', disabled: false });
});

test('a name really spelled t$ or wit$ stays as written next to a module word used as a name', () => {
  const src = `package org.firstinspires.ftc.teamcode;
public class Spellings {
  int t$ = 1;
  double wit$;
  double moveSeconds(Pose2 from, Pose2 to) { return t$; }
  int with = 2;
  String transitiv$() { return "transitive"; }
  int transitive;
}`;
  const cls = indexFile('S.java', src).classes[0];
  const names = ['t$', 'wit$', 'moveSeconds', 'with', 'transitiv$', 'transitive'];
  assert.deepEqual(cls.members.map((m) => m.name), names);
  assert.deepEqual(cls.members[2].params, [{ type: 'Pose2', name: 'from' }, { type: 'Pose2', name: 'to' }]);
  for (const m of cls.members) assert.equal(src.slice(m.nameFrom, m.nameTo), m.name, `${m.name} at its own offsets`);
  assert.deepEqual(outline(src)[0].children.map((c) => c.name), names);
  const def = findDefinition(buildProjectIndex([{ path: 'S.java', text: src }]), 't$');
  assert.equal(def.length, 1, 'the definition of t$ is t$ alone, not the masked to');
});

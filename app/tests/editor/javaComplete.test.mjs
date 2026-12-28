// Code Editor Java completions: receiver types, members, the project index, snippets, imports, and quiet zones
// (comments and strings).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { ensureSyntaxTree } from '@codemirror/language';
import { java } from '@codemirror/lang-java';
import { JAVA_SNIPPET_LABELS, javaCompletionSource } from '../../src/pages/editor/lang/javaComplete.ts';
import { importEdits, packageForPath } from '../../src/pages/editor/lang/javaImports.ts';
import { resolveReceiverType } from '../../src/pages/editor/lang/javaResolve.ts';
import { buildProjectIndex } from '../../src/pages/editor/lang/projectIndex.ts';

const PATH = 'C:/team/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Main.java';

/** An EditorState for `doc` with "|" marking the cursor, parsed to the end (as the editor would be after idle). */
function stateAt(doc, { parse = true } = {}) {
  const pos = doc.indexOf('|');
  assert.ok(pos >= 0, 'the test document needs a | cursor');
  const state = EditorState.create({ doc: doc.slice(0, pos) + doc.slice(pos + 1), extensions: [java()] });
  if (parse) ensureSyntaxTree(state, state.doc.length, 5000);
  return { state, pos };
}

function complete(doc, { index = null, explicit = false, path = PATH, parse = true } = {}) {
  const { state, pos } = stateAt(doc, { parse });
  const result = javaCompletionSource(() => index, { getPath: () => path })(new CompletionContext(state, pos, explicit));
  return { result, state, pos, labels: result ? result.options.map((o) => o.label) : null };
}

/** A LinearOpMode with `body` inside runOpMode() and `fields` among its fields. */
const opMode = (body, fields = '') => `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotorEx;

@TeleOp(name = "Main")
public class Main extends LinearOpMode {
    private DcMotorEx leftFront;
    ${fields}

    @Override
    public void runOpMode() {
        ${body}
    }
}
`;

const ROBOT = `package org.firstinspires.ftc.teamcode.robot;

public class Robot {
    public Drive drive;
    public static final double MAX_SPEED = 1.0;
    private int secret;
    public void init(HardwareMap hw) {}
    public Drive getDrive() { return drive; }
}

class Drive {
    public double heading;
    public void go(double power) {}
}
`;
const INDEX = buildProjectIndex([{ path: 'C:/team/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/robot/Robot.java', text: ROBOT }]);

test('members after leftFront. for a declared DcMotorEx, own and inherited, with signatures', () => {
  const { result, labels, pos } = complete(opMode('leftFront.|'));
  assert.equal(result.from, pos);
  for (const m of ['setVelocity', 'getCurrent', 'setPower', 'setMode', 'getCurrentPosition', 'setDirection', 'getDeviceName']) {
    assert.ok(labels.includes(m), m);
  }
  const setPower = result.options.find((o) => o.label === 'setPower');
  assert.equal(setPower.type, 'method');
  assert.match(setPower.detail, /^\(double \w+\): void$/);
  assert.equal(typeof setPower.apply, 'function', 'methods insert their parentheses');
  const own = result.options.find((o) => o.label === 'setVelocity');
  assert.ok(own.boost > setPower.boost, 'DcMotorEx members rank above inherited DcMotor ones');
  const eq = result.options.find((o) => o.label === 'equals');
  assert.ok(eq && eq.boost < 0, 'Object members are offered last');

  // A partial word: the range starts at the word.
  const partial = complete(opMode('leftFront.setP|'));
  assert.equal(partial.result.from, partial.pos - 4);
  assert.ok(partial.labels.includes('setPower'));
  assert.ok(partial.result.validFor.test('setPow'));
});

test('telemetry. inside a LinearOpMode (and an iterative OpMode)', () => {
  const { labels } = complete(opMode('telemetry.|'));
  for (const m of ['addData', 'addLine', 'update', 'clear', 'setAutoClear']) assert.ok(labels.includes(m), m);
  assert.ok(!labels.includes('setPower'));

  const iterative = `import com.qualcomm.robotcore.eventloop.opmode.OpMode;
public class Loop extends OpMode {
    @Override public void init() {}
    @Override public void loop() { telemetry.| }
}`;
  assert.ok(complete(iterative).labels.includes('addData'));
  assert.ok(complete(opMode('gamepad1.|')).labels.includes('left_stick_y'));
  assert.equal(complete('class Plain { void f() { telemetry.| } }').result, null, 'no OpMode, no telemetry');
});

test('the source also works before the editor finished parsing (it parses on its own)', () => {
  assert.ok(complete(opMode('telemetry.|'), { parse: false }).labels.includes('addData'));
});

test("a project class's members from the index, private ones hidden, statics through the type", () => {
  const fields = 'Robot robot = new Robot();';
  const { labels } = complete(opMode('robot.|', fields), { index: INDEX });
  assert.deepEqual(labels.slice(0, 3), ['drive', 'init', 'getDrive']);
  assert.ok(!labels.includes('secret'), 'private members of another class');
  assert.ok(!labels.includes('MAX_SPEED'), 'statics are not offered on an instance');

  const init = complete(opMode('robot.|', fields), { index: INDEX }).result.options.find((o) => o.label === 'init');
  assert.equal(init.detail, '(HardwareMap hw): void');

  assert.deepEqual(complete(opMode('robot.drive.|', fields), { index: INDEX }).labels.slice(0, 2), ['heading', 'go']);
  assert.deepEqual(complete(opMode('robot.getDrive().|', fields), { index: INDEX }).labels.slice(0, 2), ['heading', 'go']);
  assert.deepEqual(complete(opMode('Robot.|'), { index: INDEX }).labels, ['MAX_SPEED']);
  assert.equal(complete(opMode('robot.|', fields)).result, null, 'without the index the type is unknown');

  // Private members are visible inside their own class.
  const own = complete('class Box { private int size; void f() { this.| } }');
  assert.ok(own.labels.includes('size'));
});

test('receivers: locals, parameters, for-each, arrays, casts, new, hardwareMap lookups, and enums', () => {
  const has = (doc, m) => assert.ok(complete(doc).labels?.includes(m), `${doc.trim().split('\n').pop()} -> ${m}`);
  has(opMode('DcMotorEx arm = hardwareMap.get(DcMotorEx.class, "arm");\n        arm.|'), 'setVelocity');
  has('class A { void f(DcMotorEx p) { p.| } }', 'setVelocity');
  has(opMode('for (DcMotorEx m : motors) { m.| }', 'DcMotorEx[] motors;'), 'setVelocity');
  assert.deepEqual(complete(opMode('motors.|', 'DcMotorEx[] motors;')).labels, ['length']);
  has(opMode('motors[0].|', 'DcMotorEx[] motors;'), 'setVelocity');
  has(opMode('((DcMotorEx) hardwareMap.get(DcMotor.class, "x")).|'), 'setVelocity');
  has(opMode('new ElapsedTime().|'), 'seconds');
  has(opMode('hardwareMap.get(DcMotorEx.class, "x").|'), 'setVelocity');
  has(opMode('"text".|'), 'isEmpty');
  assert.deepEqual(complete(opMode('leftFront.setMode(DcMotor.RunMode.|')).labels,
    ['RUN_WITHOUT_ENCODER', 'RUN_USING_ENCODER', 'RUN_TO_POSITION', 'STOP_AND_RESET_ENCODER']);
  has(opMode('Range.|'), 'clip');
});

test('resolveReceiverType for chained calls', () => {
  const doc = opMode('hardwareMap.get(DcMotorEx.class, "x").getCurrent(CurrentUnit.AMPS);\n' +
    '        telemetry.addData("a", 1).setRetained(true).|', 'Robot robot;');
  const { state, pos } = stateAt(doc);
  const text = state.doc.toString();
  assert.equal(resolveReceiverType(state, text.indexOf('.getCurrent'), null), 'DcMotorEx', 'Class<T> binds T');
  assert.equal(resolveReceiverType(state, text.indexOf('.addData'), null), 'Telemetry');
  assert.equal(resolveReceiverType(state, text.indexOf('.setRetained'), null), 'Telemetry.Item');
  assert.equal(resolveReceiverType(state, pos - 1, null), 'Telemetry.Item');
  assert.equal(resolveReceiverType(state, text.indexOf('.addData') - 'telemetry'.length - 1, null), null, 'no dot, no receiver');

  const r = stateAt(opMode('robot.getDrive().|', 'Robot robot;'));
  assert.equal(resolveReceiverType(r.state, r.pos - 1, INDEX), 'Drive');
  assert.equal(resolveReceiverType(r.state, r.pos - 1, null), null);

  const c = stateAt('class A { void f() { try {} catch (InterruptedException e) { e.|x(); } } }');
  assert.equal(resolveReceiverType(c.state, c.pos - 1, null), 'InterruptedException', 'catch parameters are in scope');
});

test("snippets: 'teleop' and 'hwmotor' exist and carry their imports", () => {
  for (const s of ['teleop', 'hwmotor', 'auto', 'iterative', 'for', 'whileactive', 'tad']) assert.ok(JAVA_SNIPPET_LABELS.includes(s), s);
  const { result } = complete(opMode('tel|'));
  const teleop = result.options.find((o) => o.label === 'teleop');
  assert.equal(typeof teleop.apply, 'function');
  assert.match(teleop.info, /public class Main extends LinearOpMode/, 'the class is named after the file');
  const hw = result.options.find((o) => o.label === 'hwmotor');
  assert.match(hw.info, /DcMotorEx motor = hardwareMap\.get\(DcMotorEx\.class, "motor"\);/);

  const unnamed = complete('|', { explicit: true, path: null }).result.options.find((o) => o.label === 'teleop');
  assert.match(unnamed.info, /public class MyOpMode extends LinearOpMode/);
});

test('the general list: locals first, then fields, inherited OpMode members, keywords, and types', () => {
  const { result, labels } = complete(opMode('int count = 0;\n        c|'));
  assert.equal(labels[0], 'count');
  for (const n of ['leftFront', 'runOpMode', 'waitForStart', 'opModeIsActive', 'telemetry', 'hardwareMap', 'while', 'DcMotorEx']) {
    assert.ok(labels.includes(n), n);
  }
  assert.equal(new Set(labels).size, labels.length, 'no duplicate labels');
  assert.ok(result.options.find((o) => o.label === 'count').boost > result.options.find((o) => o.label === 'leftFront').boost);
  assert.equal(complete(opMode('|')).result, null, 'nothing typed and not explicit: no popup');
  assert.ok(complete(opMode('|'), { explicit: true }).labels.includes('leftFront'));
});

test('choosing a type that is not imported yet brings its import; imported ones do not', () => {
  const { result } = complete(opMode('Se|'), { index: INDEX });
  const opt = (l) => result.options.find((o) => o.label === l);
  assert.equal(typeof opt('Servo').apply, 'function', 'Servo needs an import');
  assert.equal(opt('DcMotorEx').apply, undefined, 'already imported');
  assert.equal(opt('String').apply, undefined, 'java.lang');
  assert.equal(typeof opt('Robot').apply, 'function', 'a team class in another package');
  assert.equal(opt('Robot').detail, 'org.firstinspires.ftc.teamcode.robot');
});

test('importEdits: sorted among the imports, after the package line, never duplicated', () => {
  const doc = opMode('');
  const edits = importEdits(doc, [
    'com.qualcomm.robotcore.hardware.Servo',
    'com.qualcomm.robotcore.hardware.Servo',
    'com.qualcomm.robotcore.hardware.DcMotorEx',
    'java.lang.Math',
    'org.firstinspires.ftc.teamcode.SamePackage',
    'com.qualcomm.robotcore.eventloop.opmode.Autonomous',
  ]);
  const apply = (text, es) => [...es].sort((a, b) => b.from - a.from).reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.from), text);
  const imports = apply(doc, edits).split('\n').filter((l) => l.startsWith('import '));
  assert.deepEqual(imports, [
    'import com.qualcomm.robotcore.eventloop.opmode.Autonomous;',
    'import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;',
    'import com.qualcomm.robotcore.eventloop.opmode.TeleOp;',
    'import com.qualcomm.robotcore.hardware.DcMotorEx;',
    'import com.qualcomm.robotcore.hardware.Servo;',
  ]);

  assert.deepEqual(importEdits('package a;\n\nclass X {}', ['b.C']), [{ from: 10, insert: '\n\nimport b.C;' }]);
  assert.equal(apply('package a;\n\nclass X {}', importEdits('package a;\n\nclass X {}', ['b.C'])), 'package a;\n\nimport b.C;\n\nclass X {}');
  assert.deepEqual(importEdits('class X {}', ['b.C'], undefined, 'org.x'), [{ from: 0, insert: 'package org.x;\n\nimport b.C;\n\n' }]);
  assert.deepEqual(importEdits('class X {}', ['b.C']), [{ from: 0, insert: 'import b.C;\n\n' }]);
  assert.deepEqual(importEdits('import java.util.*;\nclass X {}', ['java.util.List']), [], 'covered by a wildcard');
  assert.deepEqual(importEdits('import static java.lang.Math.abs;\nclass X {}', ['b.C']), [{ from: 0, insert: 'import b.C;\n' }],
    'above static imports');
});

test('packageForPath reads the package from a java/ source folder', () => {
  assert.equal(packageForPath(PATH), 'org.firstinspires.ftc.teamcode');
  assert.equal(packageForPath('C:\\team\\TeamCode\\src\\main\\java\\Main.java'), null, 'the default package');
  assert.equal(packageForPath('/x/Main.java'), null);
  assert.equal(packageForPath(null), null);
});

test('no completions inside comments or strings', () => {
  const none = (body, why) => assert.equal(complete(opMode(body), { explicit: true }).result, null, why);
  none('// leftFront.|', 'line comment');
  none('int a = 1; // tele|', 'line comment after code');
  none('/* leftFront.| */', 'block comment');
  none('/** tele| */', 'Javadoc');
  none('String s = "leftFront.|";', 'closed string');
  none('telemetry.addData("abc|', 'unterminated string');
  none("char c = 'a|", 'unterminated character literal');
  none('String s = """\n          hi leftFront.|\n          """;', 'text block');

  const some = (body, m, why) => assert.ok(complete(opMode(body)).labels?.includes(m), why);
  some('telemetry.addData("abc", leftFront.|', 'setVelocity', 'after a closed string on the same line');
  some('String s = "a\\"b"; leftFront.|', 'setVelocity', 'after an escaped quote');
  some("char c = '\"'; leftFront.|", 'setVelocity', 'a quote inside a character literal');
  some('/* note */ leftFront.|', 'setVelocity', 'after a closed block comment');
});

test('annotations, annotation elements, declaration names, and import paths', () => {
  const ann = complete('package a;\n@|\nclass X {}');
  for (const a of ['TeleOp', 'Autonomous', 'Disabled', 'Override']) assert.ok(ann.labels.includes(a), a);
  assert.equal(typeof ann.result.options.find((o) => o.label === 'TeleOp').apply, 'function', 'brings its import');

  assert.deepEqual(complete('package a;\n@TeleOp(|)\nclass X {}').labels, ['name', 'group']);
  assert.deepEqual(complete(opMode('DcMotorEx |')).labels, ['dcMotorEx', 'motorEx', 'ex']);

  const imp = complete('package a;\nimport com.qualcomm.robotcore.hardware.Dc|\nclass X {}');
  assert.ok(imp.labels.includes('com.qualcomm.robotcore.hardware.DcMotorEx'));
  assert.equal(imp.result.from, 'package a;\nimport '.length);
});

test('a module word used as a name (Pose2 to, int with) does not break completion, and ranges are in the document', () => {
  // @lezer/java reads to, with, uses... as module keywords; completion parses the masked text (same length).
  const route = (body) => opMode(body, `private Pose2 last;
    double moveSeconds(Pose2 from, Pose2 to) { return from.distanceTo(to); }
    int with = 1;
    private Pose2 goal;
    double lookahead() { return 0; }`) + `
class Pose2 {
    public double x;
    public double distanceTo(Pose2 other) { return 0; }
}
`;
  // Members declared after the module word are still found, with their names as written.
  const all = complete(route('lo|'), { explicit: true });
  for (const m of ['lookahead', 'goal', 'with', 'moveSeconds', 'last']) assert.ok(all.labels.includes(m), m);
  assert.ok(!all.labels.some((l) => /\$/.test(l)), 'no masked spelling is offered');
  assert.equal(all.result.from, all.pos - 2, 'the range starts at the word, in the document as written');
  assert.ok(complete(route('goal.|')).labels.includes('distanceTo'), 'a field declared after `Pose2 to`');
  assert.ok(complete(route('with|'), { explicit: true }).labels.includes('with'));
  // `to` itself, a parameter: its members, and the word as written in the range.
  const inParam = route('').replace('return from.distanceTo(to);', 'return to.| 0;');
  const p = complete(inParam);
  assert.ok(p.labels.includes('distanceTo'), 'members of the parameter named to');
  assert.equal(p.state.sliceDoc(p.pos - 3, p.pos), 'to.');
  assert.equal(resolveReceiverType(p.state, p.pos - 1, null, PATH), 'Pose2');
  // Before the editor finished parsing, and still quiet inside a comment that says "to".
  assert.ok(complete(route('goal.|'), { parse: false }).labels.includes('distanceTo'));
  assert.equal(complete(route('// go to goal.|'), { explicit: true }).result, null);
  // A file whose module words are only in comments and strings keeps the editor's own parse (the fast path).
  assert.ok(complete(opMode('// drive to the wall\n        String s = "with"; leftFront.|')).labels.includes('setVelocity'));
});

test('importEdits after a static import of a member named with', () => {
  const text = 'package a;\n\nimport static a.b.C.with;\n\nclass X { int to = with(1); }\n';
  const edits = importEdits(text, ['com.qualcomm.robotcore.hardware.DcMotorEx']);
  assert.deepEqual(edits, [{ from: text.indexOf('import static'), insert: 'import com.qualcomm.robotcore.hardware.DcMotorEx;\n' }]);
});

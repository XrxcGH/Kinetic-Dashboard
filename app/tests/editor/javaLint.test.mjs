// Code Editor live Java lint: syntax errors and the FTC checks.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitMs } from '../helpers/limits.mjs';
import { lintJava } from '../../src/pages/editor/lang/javaLint.ts';
import { maskModuleWords, maskTextBlockEscapes, moduleWordMask, unmaskModuleWords } from '../../src/pages/editor/lang/javaGenerics.ts';

/** Findings as { line, text, message, source, severity } for readable assertions. */
function lint(src) {
  return lintJava(src).map((f) => ({
    line: src.slice(0, f.from).split('\n').length,
    text: src.slice(f.from, f.to),
    message: f.message,
    source: f.source,
    severity: f.severity,
  }));
}
const bySource = (src, source) => lint(src).filter((f) => f.source === source);

const CLEAN_TELEOP = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.util.ElapsedTime;
import com.qualcomm.robotcore.util.Range;

/** Field-centric drive with a claw. */
@TeleOp(name = "Drive", group = "Competition")
public class DriveTeleOp extends LinearOpMode {
    private final ElapsedTime runtime = new ElapsedTime();
    private DcMotor left;
    private DcMotor right;
    private String mode = "fast";

    @Override
    public void runOpMode() throws InterruptedException {
        left = hardwareMap.get(DcMotor.class, "left");
        right = hardwareMap.dcMotor.get("right");
        right.setDirection(DcMotorSimple.Direction.REVERSE);
        telemetry.addData("Status", "Initialized");
        telemetry.update();

        waitForStart();
        runtime.reset();

        while (opModeIsActive()) {
            double drive = -gamepad1.left_stick_y;
            double turn = gamepad1.right_stick_x;
            if (gamepad1.a) mode = "slow";
            double scale = mode.equals("slow") ? 0.4 : 1.0;
            left.setPower(Range.clip((drive + turn) * scale, -1, 1));
            right.setPower(Range.clip((drive - turn) * scale, -1, 1));
            for (int i = 0; i < 2; i++) {
                telemetry.addData("Motor " + i, i == 0 ? left.getPower() : right.getPower());
            }
            telemetry.addData("Run time", runtime.toString());
            telemetry.update();
        }
        try {
            Thread.sleep(10);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
`;

const CLEAN_ITERATIVE = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.util.ElapsedTime;

@Autonomous(name = "Park")
public class Park extends OpMode {
    private DcMotor arm;
    private final ElapsedTime timer = new ElapsedTime();

    @Override public void init() { arm = hardwareMap.get(DcMotor.class, "arm"); }
    @Override public void start() { timer.reset(); }
    @Override public void loop() {
        arm.setPower(timer.seconds() < 2 ? 0.5 : 0);
        telemetry.addData("t", timer.seconds());
    }
}
`;

test('a clean, realistic TeleOp and an iterative Autonomous have no findings', () => {
  assert.deepEqual(lint(CLEAN_TELEOP), []);
  assert.deepEqual(lint(CLEAN_ITERATIVE), []);
});

test('empty text has no findings', () => {
  assert.deepEqual(lintJava(''), []);
});

// ---------------- syntax ----------------

test('a missing semicolon points at the end of the right line', () => {
  const src = 'class A {\n  void f() {\n    int a = 1;\n    foo()\n    int b = 2;\n  }\n}\n';
  const f = bySource(src, 'kinetic: syntax');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'error');
  assert.equal(f[0].message, "Syntax error: expected ';'");
  assert.equal(f[0].line, 4);
  assert.equal(f[0].text, ')');
});

test('missing semicolons on fields, locals, returns, and imports', () => {
  const src = 'import a.b.C\nclass A {\n  int q = 1\n  C c;\n  int f() {\n    String s = "a"\n    return 5\n  }\n}\n';
  const f = bySource(src, 'kinetic: syntax');
  assert.deepEqual(f.map((x) => [x.line, x.text, x.message]), [
    [1, 'C', "Syntax error: expected ';'"],
    [3, '1', "Syntax error: expected ';'"],
    [6, '"a"', "Syntax error: expected ';'"],
    [7, '5', "Syntax error: expected ';'"],
  ]);
});

test('unbalanced braces report a missing brace at the end of the file', () => {
  const src = 'class A {\n  void f() {\n    if (true) {\n      g();\n  }\n}\n';
  const f = bySource(src, 'kinetic: syntax');
  assert.equal(f.length, 1);
  assert.equal(f[0].message, "Syntax error: missing '}'");
  assert.equal(f[0].line, 6);
});

test('other syntax errors are generic, and adjacent error nodes merge into one finding', () => {
  const src = 'class A {\n  int z = 3 @ 4;\n  void f() {\n    x = = 3;\n  }\n}\n';
  const f = bySource(src, 'kinetic: syntax');
  assert.deepEqual(f.map((x) => [x.line, x.message]), [[2, 'Syntax error'], [4, 'Syntax error']]);
  for (const x of f) assert.ok(x.text.length > 0 && !x.text.includes('\n'));
});

test('valid code has no syntax findings', () => {
  assert.deepEqual(bySource('class A { void f() { int x = 1; x++; } }', 'kinetic: syntax'), []);
});

test('nested generics that close with >> or >>> are not syntax errors (lezer reads them as a shift)', () => {
  const members = [
    'private final Map<String, List<DcMotor>> groups = new HashMap<>();',
    'void param(Map<String, List<Integer>> m) {}',
    'Map<String, List<Integer>> ret() { return null; }',
    'void make() { Object o = new ArrayList<List<Integer>>(); }',
    'void cast(Object x) { Object o = (Map<String, List<Integer>>) x; }',
    'void local() { final Map<String, List<Integer>> a = null; }',
    'void each(Map<String, List<Integer>> x) { for (Map.Entry<String, List<Integer>> e : x.entrySet()) { } }',
    'List<? extends Map<String, ?>> wild;',
    'static <T extends Comparable<? super T>> T max(List<T> l) { return null; }',
    'List<Map<Integer, Set<String>>> triple;',
    // Real shifts and comparisons still read as operators.
    'int shift(int a) { return a >> 2; }',
    'int ushift(int a) { return a >>> 2; }',
    'boolean both(int a, int b, int c) { return a < b && c >> 1 > 0; }',
    'int half(int i, int n) { return i < n >> 1 ? 1 : 0; }',
  ];
  for (const m of members) {
    const src = `import java.util.*;\nclass A extends B<List<String>> {\n  ${m}\n}\n`;
    assert.deepEqual(bySource(src, 'kinetic: syntax'), [], m);
  }
});

test('comments and annotation arguments in generics, comparisons before a shift, and escaped """ are not syntax errors', () => {
  const members = [
    'void a() { Map<String /* key */, List<Integer>> m = null; }',
    'void b() { Map<String, List<@SuppressWarnings("x") String>> m = null; }',
    'void c(int a, int b, int c, int d, int e) { g(a < b, c < d, e >> 2); }',
    'void d() { String s = """\n      a \\"""\n      """; }',
  ];
  for (const m of members) {
    const src = `import java.util.*;\nclass A {\n  ${m}\n}\n`;
    assert.deepEqual(bySource(src, 'kinetic: syntax'), [], m);
  }
  // A real error after the text block is still found.
  const bad = 'class A {\n  void d() {\n    String s = """\n      a \\"""\n      """\n    int x = 1;\n  }\n}\n';
  assert.equal(bySource(bad, 'kinetic: syntax').length, 1);
});

test('comparisons and a shift of a name are not split; non-ASCII names, annotation array values, and a text block ending in \\" are handled', () => {
  const members = [
    // Two comparisons and a shift whose operand is a name: valid as written, so never split.
    'int r(int a, int b, int c, int d, int e, int f) { return g(a < b, c < d, e >> f) ? 1 : 0; }',
    'void s(int a, int b, int c, int d, int e, int f) { g(a < b, c < d, e >> (f)); }',
    'void t(int a, int b, int c, int d, int e) { boolean[] x = {a < b, c < d >> e}; }',
    'int u(int a, int b, int c, int d, int e, int f) { return a < b ? c < d >> e : f; }',
    // Type names in any language's letters.
    'Map<String, List<Señal>> m;',
    'Map<String, List<Poziție>> p;',
    // A type annotation whose argument is an array value.
    'List<@Foo({1, 2}) List<Integer>> z;',
    'Map<String, @Foo(x = {1, 2}) List<Integer>> n;',
    // A text block whose content ends with an escaped quote right before the closing delimiter.
    'String q = """\n      say \\"hi\\"""";',
  ];
  for (const m of members) {
    const src = `import java.util.*;\nclass A {\n  ${m}\n}\n`;
    assert.deepEqual(bySource(src, 'kinetic: syntax'), [], m);
  }
  // In one file with a real nested generic (which needs the split), the comparisons are still left as written.
  const mixed = `import java.util.*;\nclass A {\n  private Map<String, List<Integer>> m;\n  ${members[0]}\n  ${members[1]}\n}\n`;
  assert.deepEqual(bySource(mixed, 'kinetic: syntax'), []);
  // A real syntax error in the same file is still found.
  assert.ok(bySource(mixed.replace('  int r(', '  int r(;'), 'kinetic: syntax').length > 0);
  // The text block masking keeps every position and never touches the closing delimiter: only the escaped quotes change.
  const block = 'String q = """\n  say \\"hi\\"""";\n';
  assert.equal(maskTextBlockEscapes(block), 'String q = """\n  say \\\'hi\\\'""";\n');
});

test('a syntax error after a nested generic still points at the right text', () => {
  const src = 'class A {\n  Map<String, List<Map<String, Integer>>> m;\n  void f() {\n    foo()\n    int b = 2;\n  }\n}\n';
  const f = bySource(src, 'kinetic: syntax');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 4);
  assert.equal(f[0].text, ')');
});

// ---------------- OpMode annotations ----------------

test('an OpMode without @TeleOp, @Autonomous, or @Disabled is flagged on its name', () => {
  const linear = 'public class Foo extends LinearOpMode { public void runOpMode() {} }';
  const iterative = 'public class Bar extends OpMode { public void init() {} public void loop() {} }';
  for (const [src, name] of [[linear, 'Foo'], [iterative, 'Bar']]) {
    const f = bySource(src, 'kinetic: opmode');
    assert.equal(f.length, 1);
    assert.equal(f[0].text, name);
    assert.equal(f[0].message, 'This OpMode will not show on the Driver Station: add @TeleOp or @Autonomous.');
  }
});

test('annotated, disabled, abstract, and non-OpMode classes are not flagged for annotations', () => {
  for (const src of [
    '@TeleOp public class A extends LinearOpMode { public void runOpMode() {} }',
    '@Autonomous(name = "x") public class A extends OpMode { public void init() {} public void loop() {} }',
    '@Disabled public class A extends LinearOpMode { public void runOpMode() {} }',
    'public abstract class Base extends LinearOpMode { }',
    'public class Helper extends Object { }',
    'public class Helper extends MyLinearOpMode { }',
  ]) assert.deepEqual(bySource(src, 'kinetic: opmode'), [], src);
});

test('two OpModes with the same name are flagged once, on the second name', () => {
  const src = [
    '@TeleOp(name = "Drive") class A extends LinearOpMode { public void runOpMode() {} }',
    '@Autonomous(name = "Drive") class B extends LinearOpMode { public void runOpMode() {} }',
  ].join('\n');
  const f = bySource(src, 'kinetic: opmode');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 2);
  assert.equal(f[0].text, '"Drive"');
  assert.match(f[0].message, /"Drive"/);
});

test('distinct OpMode names, or a disabled duplicate, are fine', () => {
  const distinct = '@TeleOp(name = "A") class A extends LinearOpMode {}\n@TeleOp(name = "B") class B extends LinearOpMode {}';
  const disabled = '@TeleOp(name = "A") class A extends LinearOpMode {}\n@Disabled @TeleOp(name = "A") class B extends LinearOpMode {}';
  assert.deepEqual(bySource(distinct, 'kinetic: opmode'), []);
  assert.deepEqual(bySource(disabled, 'kinetic: opmode'), []);
});

// ---------------- hardware lookups and sleeps in loops ----------------

test('hardwareMap lookups in loop() of an iterative OpMode are flagged', () => {
  const src = `@TeleOp class A extends OpMode {
  public void init() { m = hardwareMap.get(DcMotor.class, "m"); }
  public void loop() {
    hardwareMap.get(DcMotor.class, "m").setPower(1);
    hardwareMap.dcMotor.get("n").setPower(1);
  }
}`;
  const f = bySource(src, 'kinetic: hardware lookup');
  assert.deepEqual(f.map((x) => [x.line, x.text]), [[4, 'hardwareMap.get'], [5, 'hardwareMap.dcMotor.get']]);
  assert.equal(f[0].message, 'Look up hardware once in init, not every loop.');
});

test('hardwareMap lookups inside a while loop in runOpMode are flagged, but not in init or for loops', () => {
  const src = `@TeleOp class A extends LinearOpMode {
  public void runOpMode() {
    m = hardwareMap.get(DcMotor.class, "m");
    for (String n : names) motors.add(hardwareMap.get(DcMotor.class, n));
    waitForStart();
    while (opModeIsActive()) {
      hardwareMap.get(Servo.class, "s").setPosition(1);
    }
  }
}`;
  const f = bySource(src, 'kinetic: hardware lookup');
  assert.deepEqual(f.map((x) => x.line), [7]);
});

test('sleeping in loop() or init_loop() of an iterative OpMode is flagged', () => {
  const src = `@TeleOp class A extends OpMode {
  public void init() { sleep(5); }
  public void init_loop() { Thread.sleep(100); }
  public void loop() { sleep(50); }
}`;
  const f = bySource(src, 'kinetic: sleep in loop');
  assert.deepEqual(f.map((x) => [x.line, x.text]), [[3, 'Thread.sleep'], [4, 'sleep']]);
  assert.equal(f[0].message, 'Sleeping in loop() freezes the robot: use a timer (ElapsedTime) instead.');
});

test('sleep in a LinearOpMode is fine', () => {
  const src = '@TeleOp class A extends LinearOpMode { public void runOpMode() { waitForStart(); while (opModeIsActive()) { sleep(20); } } }';
  assert.deepEqual(bySource(src, 'kinetic: sleep in loop'), []);
});

// ---------------- strings and catch ----------------

test('string comparison with == or != against a literal is flagged on the operator', () => {
  const src = 'class A { void f() { if (s == "red") {} if ("blue" != t) {} } }';
  const f = bySource(src, 'kinetic: string compare');
  assert.deepEqual(f.map((x) => x.text), ['==', '!=']);
  assert.equal(f[0].message, 'Compare strings with .equals(), not ==.');
});

test('== on non-strings and .equals() are fine', () => {
  const src = 'class A { void f() { if (a == b || x != null || s.equals("red") || n == 3) {} } }';
  assert.deepEqual(bySource(src, 'kinetic: string compare'), []);
});

test('an empty catch block is flagged on the catch keyword', () => {
  const src = 'class A { void f() { try { g(); } catch (Exception e) {} } }';
  const f = bySource(src, 'kinetic: empty catch');
  assert.equal(f.length, 1);
  assert.equal(f[0].text, 'catch');
  assert.equal(f[0].message, 'Empty catch: the error is hidden. At least report it with telemetry.');
});

test('a catch with a statement or an explaining comment is fine', () => {
  const a = 'class A { void f() { try { g(); } catch (Exception e) { telemetry.addLine("oops"); } } }';
  const b = 'class A { void f() { try { g(); } catch (Exception e) { /* expected when unplugged */ } } }';
  assert.deepEqual(bySource(a, 'kinetic: empty catch'), []);
  assert.deepEqual(bySource(b, 'kinetic: empty catch'), []);
});

// ---------------- stop button ----------------

test('a while loop after waitForStart() that never checks opModeIsActive() is flagged', () => {
  const src = `@TeleOp class A extends LinearOpMode {
  public void runOpMode() {
    waitForStart();
    while (true) { drive(); }
    while (x < 5) { x++; }
  }
}`;
  const f = bySource(src, 'kinetic: stop button');
  assert.deepEqual(f.map((x) => [x.line, x.text]), [[4, 'while'], [5, 'while']]);
  assert.equal(f[0].message, 'The stop button cannot end this loop: add opModeIsActive() to its condition.');
});

test('loops that check opModeIsActive() or isStopRequested(), or run before waitForStart(), are fine', () => {
  const src = `@TeleOp class A extends LinearOpMode {
  public void runOpMode() {
    while (!isStarted()) { idle(); }
    waitForStart();
    while (opModeIsActive()) { drive(); }
    while (!isStopRequested() && x < 5) { x++; }
    while (true) { if (!opModeIsActive()) break; }
  }
}`;
  assert.deepEqual(bySource(src, 'kinetic: stop button'), []);
});

test('the stop-button check only applies to LinearOpMode runOpMode()', () => {
  const src = 'class A { void f() { waitForStart(); while (true) {} } }';
  assert.deepEqual(bySource(src, 'kinetic: stop button'), []);
});

// ---------------- telemetry ----------------

test('telemetry added in a LinearOpMode loop with no telemetry.update() is flagged once per loop', () => {
  const src = `@TeleOp class A extends LinearOpMode {
  public void runOpMode() {
    waitForStart();
    while (opModeIsActive()) {
      telemetry.addData("x", 1);
      telemetry.addLine("y");
    }
  }
}`;
  const f = bySource(src, 'kinetic: telemetry');
  assert.equal(f.length, 1);
  assert.equal(f[0].line, 5);
  assert.equal(f[0].text, 'telemetry.addData');
  assert.equal(f[0].message, 'Telemetry is added but never shown: call telemetry.update() in this loop.');
});

test('telemetry in an inner loop shown by the outer loop, outside loops, or in an iterative OpMode is fine', () => {
  const linear = `@TeleOp class A extends LinearOpMode {
  public void runOpMode() {
    telemetry.addData("ready", true);
    telemetry.update();
    waitForStart();
    while (opModeIsActive()) {
      for (DcMotor m : motors) telemetry.addData("p", m.getPower());
      telemetry.update();
    }
  }
}`;
  const iterative = '@TeleOp class B extends OpMode { public void init() {} public void loop() { for (int i = 0; i < 2; i++) telemetry.addData("i", i); } }';
  const listing = '@TeleOp class C extends LinearOpMode { void show() { for (DcMotor m : motors) { telemetry.addData("p", m.getPower()); } telemetry.update(); } public void runOpMode() {} }';
  assert.deepEqual(bySource(linear, 'kinetic: telemetry'), []);
  assert.deepEqual(bySource(iterative, 'kinetic: telemetry'), []);
  assert.deepEqual(bySource(listing, 'kinetic: telemetry'), []);
});

test('an update after a while loop does not count as showing the loop\'s telemetry', () => {
  const src = '@TeleOp class A extends LinearOpMode { public void runOpMode() { waitForStart(); while (opModeIsActive()) { telemetry.addData("x", 1); } telemetry.update(); } }';
  assert.equal(bySource(src, 'kinetic: telemetry').length, 1);
});

test('telemetry listed in a for loop of a helper method is shown by its caller (the SDK AprilTag samples)', () => {
  const src = `@TeleOp class ConceptAprilTag extends LinearOpMode {
  public void runOpMode() {
    waitForStart();
    while (opModeIsActive()) {
      telemetryAprilTag();
      telemetry.update();
      sleep(20);
    }
  }
  private void telemetryAprilTag() {
    List<AprilTagDetection> currentDetections = aprilTag.getDetections();
    telemetry.addData("# AprilTags Detected", currentDetections.size());
    for (AprilTagDetection detection : currentDetections) {
      telemetry.addLine(String.format("\n==== (ID %d) %s", detection.id, detection.metadata.name));
    }
  }
}`;
  assert.deepEqual(bySource(src, 'kinetic: telemetry'), []);
  // A while loop in a helper still needs its own update.
  const helperWhile = '@TeleOp class A extends LinearOpMode { void spin() { while (opModeIsActive()) { telemetry.addData("x", 1); } } public void runOpMode() {} }';
  assert.equal(bySource(helperWhile, 'kinetic: telemetry').length, 1);
});

test('updateTelemetry(telemetry) and update(telemetry) count as showing the telemetry', () => {
  for (const call of ['updateTelemetry(telemetry);', 'telemetryM.update(telemetry);', 'this.updateTelemetry(this.telemetry);']) {
    const src = `@TeleOp class A extends LinearOpMode { public void runOpMode() { waitForStart(); while (opModeIsActive()) { telemetry.addData("x", 1); ${call} } } }`;
    assert.deepEqual(bySource(src, 'kinetic: telemetry'), [], call);
  }
  // Another object's updateTelemetry, or an update of something else, does not.
  for (const call of ['logger.updateTelemetry(telemetry);', 'pose.update(other);']) {
    const src = `@TeleOp class A extends LinearOpMode { public void runOpMode() { waitForStart(); while (opModeIsActive()) { telemetry.addData("x", 1); ${call} } } }`;
    assert.equal(bySource(src, 'kinetic: telemetry').length, 1, call);
  }
});

// ---------------- unused imports ----------------

test('an unused single-type import is info, on the imported name', () => {
  const src = 'import com.qualcomm.robotcore.hardware.Servo;\nimport com.qualcomm.robotcore.hardware.DcMotor;\nclass A { DcMotor m; }\n';
  const f = bySource(src, 'kinetic: unused import');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'info');
  assert.equal(f[0].message, 'Unused import.');
  assert.equal(f[0].text, 'com.qualcomm.robotcore.hardware.Servo');
});

test('wildcard, static, annotation, generic, static-call, and Javadoc uses are not flagged', () => {
  const src = `import a.b.*;
import static a.b.C.max;
import a.b.TeleOp;
import a.b.Pose;
import a.b.Range;
import a.b.Linked;
/** See {@link Linked}. */
@TeleOp
class A { java.util.List<Pose> p; double v = Range.clip(1, 0, 1); }
`;
  assert.deepEqual(bySource(src, 'kinetic: unused import'), []);
});

// ---------------- robustness and speed ----------------

test('never throws on garbage input, and every range is small, non-empty, and in bounds', () => {
  const inputs = [
    '}}}}{{{{', '@@@@', 'class', 'class A extends', '"unterminated', '/* never closed', '\u0000￿\ud800',
    'import ;', 'while (true)', '@TeleOp(name = ) class A extends LinearOpMode { while }',
    'class A { void f() { try { } catch ( } }', '\n\n\n', ';;;', 'a'.repeat(5000), '{'.repeat(2000),
  ];
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const chars = 'class{}();=+"@ \nwhile if opModeIsActive hardwareMap.get catch import a.b.C;';
  for (let n = 0; n < 50; n++) {
    let s = '';
    for (let i = 0; i < 400; i++) s += chars[Math.floor(rand() * chars.length)];
    inputs.push(s);
  }
  for (const src of inputs) {
    let out;
    assert.doesNotThrow(() => { out = lintJava(src); });
    assert.ok(Array.isArray(out));
    for (const f of out) {
      assert.ok(f.from >= 0 && f.to <= src.length && f.to > f.from, `range ${f.from}-${f.to} in ${src.length}`);
      assert.ok(['error', 'warning', 'info'].includes(f.severity));
    }
  }
  assert.deepEqual(lintJava(undefined), []);
  assert.deepEqual(lintJava(null), []);
});

test('a 2000-line file lints in under 200 ms', () => {
  const parts = ['package org.firstinspires.ftc.teamcode;', 'import com.qualcomm.robotcore.hardware.DcMotor;', ''];
  parts.push('@TeleOp(name = "Big")', 'public class Big extends LinearOpMode {', '  private DcMotor m;');
  let i = 0;
  while (parts.length < 2000) {
    parts.push(
      `  void step${i}(double x) {`,
      `    double y = x * ${i} + 1;`,
      '    if (y > 3 && name.equals("red")) {',
      '      m.setPower(y);',
      '    }',
      `    for (int k = 0; k < ${i % 7}; k++) { telemetry.addData("k", k); }`,
      '    telemetry.update();',
      '  }',
    );
    i++;
  }
  parts.push('  public void runOpMode() {', '    m = hardwareMap.get(DcMotor.class, "m");', '    waitForStart();');
  parts.push('    while (opModeIsActive()) { step0(1); }', '  }', '}');
  const src = parts.join('\n');
  assert.ok(src.split('\n').length >= 2000);
  lintJava(CLEAN_TELEOP); // warm the parser up, as the editor will have
  const t0 = performance.now();
  const out = lintJava(src);
  const ms = performance.now() - t0;
  assert.deepEqual(out, []);
  assert.ok(ms < limitMs(200), `took ${ms.toFixed(1)} ms`);
});

test('module words used as names (to, with, uses, requires...) are not syntax errors, and module-info is left alone', () => {
  for (const w of ['to', 'with', 'uses', 'requires', 'exports', 'opens', 'provides', 'transitive'])
    assert.deepEqual(lint(`class A { void f(int ${w}) { int x = ${w} + 1; String s = "${w}"; } }`), [], w);
  const pose = `class TimingModel {
  double moveSeconds(Pose2 from, Pose2 to) { return from.distanceTo(to) / 2; }
  java.util.List<String> copy(java.util.List<String> with) { return new java.util.ArrayList<String>(with); }
}`;
  assert.deepEqual(lint(pose), []);
  const mod = 'module org.team.robot {\n  requires transitive java.logging;\n  exports org.team.robot to org.team.app;\n}\n';
  assert.equal(maskModuleWords(mod), mod, 'a module declaration keeps its keywords');
  // Same length, so every position stays; literals and comments are not touched.
  const src = 'int to = 1; // to\nString s = "to"; char c = \'t\'; toX = with$;';
  const masked = maskModuleWords(src);
  assert.equal(masked.length, src.length);
  assert.equal(masked, 'int t$ = 1; // to\nString s = "to"; char c = \'t\'; toX = with$;');
  assert.equal(unmaskModuleWords('Pose2 t$, wit$, use$'), 'Pose2 to, with, uses');
});

test('an OpMode registered with @Utility (FTC SDK 12) is not told to add @TeleOp or @Autonomous', () => {
  const src = `import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.Utility;
@Utility(name = "Test Gamepad", group = "Utilities")
public class UtilityTestGamepad extends OpMode {
  @Override public void init() {}
  @Override public void loop() {}
}`;
  assert.deepEqual(bySource(src, 'kinetic: opmode'), []);
});

test('many comparison-and-shift calls next to a real nested generic stay clean', () => {
  for (const n of [1, 8, 9, 12, 20]) {
    const calls = Array.from({ length: n }, (_, i) => `  boolean m${i}(boolean a, boolean b, int c, int d, int e, int f) {\n    return g(a < b, c < d, e >> f);\n  }`).join('\n');
    const src = `import java.util.*; class A { private Map<String, List<Integer>> m;\n  static boolean g(boolean a, boolean b, int c) { return a; }\n${calls}\n}\n`;
    assert.deepEqual(lint(src).filter((f) => f.source === 'kinetic: syntax'), [], `N=${n}`);
  }
});

test('telemetry shown by the class\'s own helper method called in the loop is fine', () => {
  const src = `import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
@TeleOp
public class A extends LinearOpMode {
  public void runOpMode() {
    waitForStart();
    while (opModeIsActive()) { telemetry.addData("x", 1); showTelemetry(); }
    while (opModeIsActive()) { telemetry.addData("y", 2); status(); }
  }
  private void showTelemetry() { telemetry.update(); }
  private void status() { showTelemetry(); }
}`;
  assert.deepEqual(bySource(src, 'kinetic: telemetry'), []);
  // A helper that does not show it still leaves the warning.
  const quiet = src.replace('private void showTelemetry() { telemetry.update(); }', 'private void showTelemetry() { }');
  assert.equal(bySource(quiet, 'kinetic: telemetry').length, 2);
});

test('an import named with (or to, uses...) referenced only in Javadoc is not unused', () => {
  // The import's name is read from the masked text (wit$); Javadoc is not masked, so the names are compared unmasked.
  const src = `import org.team.util.with;
import org.team.util.to;
import org.team.util.uses;
import static a.b.C.requires;

/** Builds a route: see {@link with} and {@link to#go(int)}. */
class Route {
  int n = 1;
}
`;
  const unused = bySource(src, 'kinetic: unused import');
  assert.deepEqual(unused.map((f) => f.text), ['org.team.util.uses'], 'only the one no comment names (static imports are not checked)');
  assert.deepEqual(bySource(src, 'kinetic: syntax'), []);
  // @see counts as well, and a use in code (masked on both sides) still counts.
  assert.deepEqual(bySource('import org.team.util.with;\n/** @see with */\nclass R {}\n', 'kinetic: unused import'), []);
  assert.deepEqual(bySource('import org.team.util.with;\nclass R { with w; }\n', 'kinetic: unused import'), []);
});

test('the module-word mask never writes a spelling the file already has (t$, wit$)', () => {
  const src = 'class A { int t$ = 1; int wit$ = 2; int f(int to, int with) { return to + with + t$ + wit$; } }';
  const mask = moduleWordMask(src);
  assert.equal(mask.text.length, src.length, 'same length, so positions stay');
  assert.deepEqual(mask.spellings, { t_: 'to', wit_: 'with' });
  assert.equal(mask.text, 'class A { int t$ = 1; int wit$ = 2; int f(int t_, int wit_) { return t_ + wit_ + t$ + wit$; } }');
  assert.equal(unmaskModuleWords('t$ t_ wit$ wit_', mask.spellings), 't$ to wit$ with', 'only the spellings this mask wrote');
  // A spelling found only in a comment or a string is passed over too.
  assert.deepEqual(moduleWordMask('class A { int to; String s = "t$"; /* t_ */ }').spellings, { t0: 'to' });
  // Every same-length spelling taken: the word is left as it is rather than collide.
  const crowded = `class A { int ${[...'$_0123456789'].map((c) => `t${c}`).concat(['$o', '_o']).join(', ')}; int to; }`;
  assert.equal(maskModuleWords(crowded), crowded);
  assert.deepEqual(lint(src), []);
  assert.deepEqual(lint('class A { int t$ = 1; void f(int to) { t$ = to; } }'), []);
});

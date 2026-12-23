// Unit tests for electron/lib/controlScan.ts (source.scanControls: gamepad uses in a team's TeamCode sources).
// Fixtures: tests/fixtures/controlscan/TeamCode/src/main/java and src/main/kotlin (neutral class names; com/kinetic must be\n// skipped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitMs } from './helpers/limits.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCAN_MAX_FILE_BYTES,
  SCAN_MAX_FILES,
  SCAN_MAX_HITS,
  controlFor,
  maskSource,
  scanProjectControls,
  scanSource,
  toWords,
} from '../electron/lib/controlScan.ts';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'controlscan');
const JAVA = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode';
const KOTLIN = 'TeamCode/src/main/kotlin/org/firstinspires/ftc/teamcode';

const fixtureScan = scanProjectControls(FIXTURE);
/** The one hit for a file name, control, and pad (throws when it is missing or not unique). */
async function hit(fileName, control, pad) {
  const { hits } = await fixtureScan;
  const found = hits.filter((h) => h.file.endsWith(`/${fileName}`) && h.control === control && h.pad === pad);
  assert.equal(found.length, 1, `${fileName} ${control} pad ${pad}: ${JSON.stringify(found)}`);
  return found[0];
}

test('limits match the spec (2,000 files, 1 MB each)', () => {
  assert.equal(SCAN_MAX_FILES, 2000);
  assert.equal(SCAN_MAX_FILE_BYTES, 1024 * 1024);
});

test('controlFor: SDK fields, camelCase, FTCLib constants, PlayStation names', () => {
  const cases = {
    a: 'a',
    x: 'x',
    left_bumper: 'left_bumper',
    LEFT_BUMPER: 'left_bumper',
    leftBumper: 'left_bumper',
    dpadUp: 'dpad_up',
    DPAD_LEFT: 'dpad_left',
    LEFT_STICK_BUTTON: 'left_stick_button',
    leftStickX: 'left_stick_x',
    leftStick: 'left_stick',
    right_trigger: 'right_trigger',
    cross: 'a',
    circle: 'b',
    square: 'x',
    triangle: 'y',
    share: 'back',
    options: 'start',
    ps: 'guide',
    touchpad: 'touchpad',
  };
  for (const [name, id] of Object.entries(cases)) assert.equal(controlFor(name), id, name);
  for (const name of ['rumble', 'type', 'id', 'copy', 'setLedColor', 'touchpad_finger_1']) assert.equal(controlFor(name), null, name);
});

test('toWords: identifiers become sentence-case words', () => {
  assert.equal(toWords('intake.reverse'), 'Intake reverse');
  assert.equal(toWords('this.liftUp'), 'Lift up');
  assert.equal(toWords('mClawServo'), 'Claw servo');
  assert.equal(toWords('INTAKE_POWER'), 'Intake power');
  assert.equal(toWords('robot.IMUReset'), 'Robot imu reset');
  assert.ok(toWords('a'.repeat(200)).length <= 60);
});

test('maskSource keeps offsets and line breaks, blanks comments and string contents', () => {
  const src = 'a = 1; // gamepad1.a\r\nb = "gamepad1.b"; /* gamepad1.x\n */ c = \'y\';\nd = """\ngamepad1.y\n""";';
  const m = maskSource(src);
  assert.equal(m.length, src.length);
  assert.deepEqual([...m].map((c, i) => (c === '\n' ? i : -1)).filter((i) => i >= 0), [...src].map((c, i) => (c === '\n' ? i : -1)).filter((i) => i >= 0));
  assert.ok(!m.includes('gamepad1'));
  assert.ok(m.includes('a = 1;') && m.includes('b = "') && m.includes('c = \''));
});

test('fixture project: every hit, and nothing from com/kinetic, comments, or strings', async () => {
  const r = await fixtureScan;
  assert.equal(r.truncated, false);
  assert.deepEqual(r.skipped, []);
  assert.equal(r.files, 6);
  assert.ok(r.hits.every((h) => h.file.startsWith(`${JAVA}/`) || h.file.startsWith(`${KOTLIN}/`)), 'project-relative paths with /');
  assert.ok(!r.hits.some((h) => h.file.includes('com/kinetic')));
  assert.ok(!r.hits.some((h) => h.file.endsWith('MainTeleOp.java') && (h.control === 'b' || h.control === 'y')), 'comment and string ignored');
  assert.equal(r.hits.length, 21);
  for (const h of r.hits) {
    assert.ok(h.snippet.length <= 160 && !h.snippet.includes('\n'));
    assert.ok(['press', 'hold', 'toggle', 'axis', 'other'].includes(h.mode));
    assert.ok(h.line >= 1);
  }
});

test('SDK fields: axes, hold, edge methods, combos, thresholds, PlayStation alias, toggle', async () => {
  const drive = await hit('MainTeleOp.java', 'left_stick_y', 1);
  assert.deepEqual(
    { opMode: drive.opMode, line: drive.line, mode: drive.mode, action: drive.action, snippet: drive.snippet },
    { opMode: 'Main TeleOp', line: 18, mode: 'axis', action: 'Drive', snippet: 'double drive = -gamepad1.left_stick_y;' },
  );
  assert.equal((await hit('MainTeleOp.java', 'right_stick_x', 1)).action, 'Turn');
  const rb = await hit('MainTeleOp.java', 'right_bumper', 1);
  assert.equal(rb.mode, 'hold');
  assert.equal(rb.action, 'Intake run');
  const shoot = await hit('MainTeleOp.java', 'a', 2);
  assert.equal(shoot.mode, 'press');
  assert.equal(shoot.action, 'Shooter fire');
  const lift = await hit('MainTeleOp.java', 'left_trigger', 2);
  assert.equal(lift.mode, 'press', 'a trigger compared with a number');
  assert.equal(lift.action, 'Lift raise');
  const intake = await hit('MainTeleOp.java', 'right_trigger', 2);
  assert.equal(intake.mode, 'axis');
  assert.equal(intake.action, 'Intake set power');
  const slow = await hit('MainTeleOp.java', 'dpad_up', 1);
  assert.equal(slow.mode, 'toggle');
  assert.equal(slow.action, 'Toggle slow mode');

  const { hits } = await fixtureScan;
  const aPad1 = hits.filter((h) => h.file.endsWith('MainTeleOp.java') && h.control === 'a' && h.pad === 1);
  const combo = aPad1.find((h) => h.with);
  assert.deepEqual(combo.with, ['left_bumper']);
  assert.equal(combo.action, 'Imu reset yaw');
  assert.equal(combo.line, 26);
  assert.ok(!hits.some((h) => h.file.endsWith('MainTeleOp.java') && h.control === 'left_bumper'), 'the modifier is not a separate hit');
  const cross = aPad1.find((h) => !h.with);
  assert.equal(cross.line, 32);
  assert.equal(cross.action, 'Claw open');
});

test('FTCLib GamepadEx: pad from new GamepadEx(gamepadN), modes from the binding method', async () => {
  const claw = await hit('CommandTeleOp.java', 'a', 1);
  assert.deepEqual([claw.opMode, claw.mode, claw.action], ['Command TeleOp', 'press', 'Claw open']);
  const liftUp = await hit('CommandTeleOp.java', 'dpad_up', 2);
  assert.deepEqual([liftUp.mode, liftUp.action], ['hold', 'Lift up command']);
  const spin = await hit('CommandTeleOp.java', 'x', null);
  assert.deepEqual([spin.mode, spin.action], ['toggle', 'Spin command'], 'pad unknown without a GamepadEx assignment');
  const slow = await hit('CommandTeleOp.java', 'left_bumper', 1);
  assert.deepEqual([slow.mode, slow.action], ['press', 'Slow mode']);
  const power = await hit('CommandTeleOp.java', 'right_trigger', 1);
  assert.deepEqual([power.mode, power.action], ['axis', 'Power']);
});

test('NextFTC-style calls in Kotlin', async () => {
  const a = await hit('NextTeleOp.kt', 'a', 1);
  assert.deepEqual([a.opMode, a.mode, a.action], ['Next TeleOp', 'press', 'Lift to high']);
  const rb = await hit('NextTeleOp.kt', 'right_bumper', 2);
  assert.deepEqual([rb.mode, rb.action], ['press', 'Intake reverse']);
  const strafe = await hit('NextTeleOp.kt', 'left_stick_x', 1);
  assert.deepEqual([strafe.mode, strafe.action], ['axis', 'Strafe']);
});

test('Kotlin in the Gradle Kotlin source set (src/main/kotlin)', async () => {
  const y = await hit('KotlinTeleOp.kt', 'y', 1);
  assert.deepEqual([y.file, y.opMode, y.action], [`${KOTLIN}/KotlinTeleOp.kt`, 'Kotlin TeleOp', 'Claw close']);
});

test('@TeleOp without a name uses the class name; a local Gamepad alias keeps its pad; helper classes', async () => {
  const raise = await hit('UnnamedTeleOp.java', 'x', 2);
  assert.deepEqual([raise.opMode, raise.mode, raise.action], ['UnnamedTeleOp', 'hold', 'Arm raise']);
  assert.equal((await hit('UnnamedTeleOp.java', 'b', 1)).action, 'Arm stow');
  const y = await hit('DriverControls.java', 'y', null);
  assert.deepEqual([y.opMode, y.mode, y.action], ['DriverControls', 'press', '']);
});

test('scanSource: @Autonomous name, negated and || conditions are not combos, pads stay apart', () => {
  const src = [
    '@Autonomous(name = "Auto \\"Select\\"")',
    'public class Picker extends LinearOpMode {',
    '  public void runOpMode() {',
    '    if (gamepad1.left_bumper && !gamepad1.a) { slow(); }',
    '    if (gamepad1.x || gamepad1.y) { fast(); }',
    '    if (gamepad1.back && gamepad2.start) { reset(); }',
    '    boolean held = gamepad2.b ? true : false;',
    '    gamepad1.rumble(200);',
    '  }',
    '}',
  ].join('\n');
  const hits = scanSource(src, 'Picker.java');
  assert.ok(hits.every((h) => h.opMode === 'Auto "Select"'));
  assert.ok(hits.every((h) => !h.with), JSON.stringify(hits));
  assert.deepEqual(
    hits.map((h) => `${h.line}:${h.pad}:${h.control}:${h.mode}`),
    ['4:1:left_bumper:hold', '4:1:a:hold', '5:1:x:hold', '5:1:y:hold', '6:1:back:hold', '6:2:start:hold', '7:2:b:hold'],
  );
  assert.equal(hits[0].action, 'Slow');
});

test('scanSource: long lines give a 160-character snippet; a file without a class uses its name', () => {
  const long = `double drive = -gamepad1.left_stick_y + ${'0 + '.repeat(80)}0;`;
  const [h] = scanSource(long, 'Loose.java');
  assert.equal(h.snippet.length, 160);
  assert.ok(h.snippet.endsWith('…'));
  assert.equal(h.opMode, 'Loose');
});

test('project limits: file count, file size, hits, build folders, com/kinetic, missing TeamCode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-scan-'));
  try {
    assert.deepEqual(await scanProjectControls(dir), { hits: [], files: 0, skipped: [], truncated: false });
    const java = path.join(dir, 'TeamCode', 'src', 'main', 'java');
    const put = (rel, text) => {
      const f = path.join(java, ...rel.split('/'));
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, text);
    };
    const body = (n) => `class T${n} { void loop() { if (gamepad1.a) { run${n}(); } } }`;
    put('a/One.java', body(1));
    put('a/Two.java', body(2));
    put('b/Three.kt', body(3));
    put('b/notes.txt', body(4));
    put('build/Gen.java', body(5));
    put('com/kinetic/Lib.java', body(6));
    put('com/other/Four.java', body(7));
    put('big/Big.java', `${body(8)}\n// ${'x'.repeat(2000)}`);

    const all = await scanProjectControls(dir);
    assert.deepEqual(all.hits.map((h) => h.action), ['Run1', 'Run2', 'Run3', 'Run8', 'Run7']);
    assert.equal(all.files, 5);
    assert.equal(all.truncated, false);

    const small = await scanProjectControls(dir, { maxFileBytes: 500 });
    assert.deepEqual(small.skipped, ['TeamCode/src/main/java/big/Big.java']);
    assert.equal(small.files, 4);

    const few = await scanProjectControls(dir, { maxFiles: 2 });
    assert.equal(few.files, 2);
    assert.equal(few.truncated, true);

    const capped = await scanProjectControls(dir, { maxHits: 2 });
    assert.equal(capped.hits.length, 2);
    assert.equal(capped.truncated, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scanSource: one huge statement stays fast, and one file gives at most SCAN_MAX_HITS hits', { timeout: 30000 }, () => {
  // 30,000 gamepad reads in one Kotlin expression: each hit's statement and block reads are bounded, so this takes
  // well under a second instead of minutes (the scan runs in the Electron main process).
  const list = `class Table { val t = listOf(${Array.from({ length: 30000 }, () => 'gamepad1.a').join(', ')}) }`;
  const started = Date.now();
  const hits = scanSource(list, 'Table.kt');
  assert.equal(hits.length, 1, 'one line, one control, one mode');
  assert.ok(Date.now() - started < limitMs(15000), `took ${Date.now() - started} ms`);

  const lines = ['class Many { void loop() {'];
  for (let i = 0; i < 2500; i++) lines.push(`  if (gamepad1.a) { run${i}(); }`);
  lines.push('} }');
  const many = scanSource(lines.join('\n'), 'Many.java');
  assert.equal(many.length, SCAN_MAX_HITS);
  assert.equal(many[0].action, 'Run0');
  assert.equal(many.at(-1).action, `Run${SCAN_MAX_HITS - 1}`);
});

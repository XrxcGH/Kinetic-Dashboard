// Kotlin-aware Write to code (INTEROP-SPEC §6.8 and §9 "writeCodeKotlin.test"):
// electron/lib/kotlinSource.ts (`@JvmField var`, `var` in an object, `const val` refused as a compile-time constant), the
// Kotlin mode of the shared pattern module (electron/lib/javaPatterns.ts), and source.writeTunables on a .kt file in a
// temporary project (file lookup in src/main/java and src/main/kotlin, backup, re-check, never outside the project),
// and source.writeTargets on .kt files (preview, then write, with the same limits as Java).
// Synthetic fixtures only (tests/fixtures/kotlin, neutral names); every write goes to a copy in an OS temp folder.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  applyKotlinTunables,
  findKotlinChain,
  inferKotlinType,
  kotlinString,
  kotlinTypeToJava,
  listKotlinProps,
  tokenizeKotlin,
} from '../electron/lib/kotlinSource.ts';
import { checkTargetEdits } from '../electron/lib/javaPatternShapes.ts';
import { applyTargetEdits } from '../electron/lib/javaPatterns.ts';
import { applyTunablesToSource } from '../electron/lib/javaSource.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'kotlin');
const read = (rel) => fs.readFileSync(path.join(FIX, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
const PKG = 'org.firstinspires.ftc.teamcode';
const SHOOTER = read('kotlin/ShooterConstants.kt');
const DRIVE = read('java/DriveConfig.kt');
const TUNING = read('kotlin/Tuning.kt');

const change = (field, type, value, cls = `${PKG}.ShooterConstants`) => ({ className: cls, field, type, value });
const tune = (src, changes, file = 'ShooterConstants.kt') => applyKotlinTunables(src, file, changes);
const one = (src, c, file) => {
  const r = tune(src, [c], file);
  return { text: r.text, edit: r.edits[0] };
};

/** The new text must be the old text with exactly `from` replaced by `to` (once): only the value tokens changed. */
function onlyChanged(before, after, from, to) {
  assert.equal(before.split(from).length - 1, 1, `"${from}" occurs once in the fixture`);
  assert.equal(after, before.replace(from, to));
}

// ------------------------------------------------------------------------------------------------ the three forms

test('@JvmField var in an object: only the literal changes, the trailing comment stays', () => {
  const { text, edit } = one(SHOOTER, change('FLYWHEEL_KP', 'double', 0.015));
  assert.equal(edit.ok, true);
  assert.equal(edit.error, undefined);
  assert.equal(edit.before, '    @JvmField var FLYWHEEL_KP = 0.012 // tuned on the bench');
  assert.equal(edit.after, '    @JvmField var FLYWHEEL_KP = 0.015 // tuned on the bench');
  assert.equal(edit.line, 10);
  onlyChanged(SHOOTER, text, 'FLYWHEEL_KP = 0.012', 'FLYWHEEL_KP = 0.015');
});

test('@JvmField on its own line and a declared type: the preview shows both lines', () => {
  const { text, edit } = one(SHOOTER, change('FLYWHEEL_KV', 'double', 0.0005));
  assert.equal(edit.ok, true);
  assert.equal(edit.before, '    @JvmField\n    var FLYWHEEL_KV: Double = 0.00042');
  assert.equal(edit.after, '    @JvmField\n    var FLYWHEEL_KV: Double = 0.0005');
  onlyChanged(SHOOTER, text, 'Double = 0.00042', 'Double = 0.0005');
});

test('var in an object without @JvmField is written too', () => {
  const { text, edit } = one(SHOOTER, change('TARGET_RPM', 'int', 3400));
  assert.equal(edit.ok, true);
  onlyChanged(SHOOTER, text, 'TARGET_RPM = 3200', 'TARGET_RPM = 3400');
});

test('const val is refused with a message that it is a compile-time constant; nothing changes', () => {
  const { text, edit } = one(SHOOTER, change('MAX_RPM', 'int', 5000));
  assert.equal(edit.ok, false);
  assert.match(edit.error, /MAX_RPM is a const val, a compile-time constant/);
  assert.match(edit.error, /@JvmField var/);
  assert.equal(text, SHOOTER);
});

test('val (read-only), lateinit var (no value), and a class instance property are refused with the reason', () => {
  const r = tune(SHOOTER, [change('WHEEL_DIAMETER_IN', 'double', 3.8), change('name', 'string', 'x')]);
  assert.match(r.edits[0].error, /WHEEL_DIAMETER_IN is a val \(read-only\)/);
  assert.match(r.edits[1].error, /name has no initializer/);
  assert.equal(r.text, SHOOTER);
  const d = one(DRIVE, change('instanceSpeed', 'double', 0.6, `${PKG}.DriveConfig`), 'DriveConfig.kt');
  assert.equal(d.edit.ok, false);
  assert.match(d.edit.error, /instance property of class DriveConfig/);
  const missing = one(SHOOTER, change('NOPE', 'double', 1));
  assert.match(missing.edit.error, /property NOPE not found in ShooterConstants/);
  const noClass = one(SHOOTER, change('X', 'double', 1, `${PKG}.Nope`));
  assert.match(noClass.edit.error, /object or class Nope not found/);
});

// ------------------------------------------------------------------------------------------------ types and literals

test('Kotlin literals keep their kind: Float f, Long L, Boolean, enum qualifier, and strings escape $', () => {
  const r = tune(SHOOTER, [
    change('HOOD_ANGLE', 'double', 0.4),
    change('SPIN_UP_MS', 'int', 1200),
    change('USE_VOLTAGE_COMP', 'boolean', false),
    change('MODE', 'enum', 'CONTINUOUS'),
    change('LABEL', 'string', 'far $side'),
  ]);
  assert.ok(r.edits.every((e) => e.ok), JSON.stringify(r.edits.map((e) => e.error)));
  assert.ok(r.text.includes('@JvmField var HOOD_ANGLE = 0.4f'));
  assert.ok(r.text.includes('@JvmField var SPIN_UP_MS = 1200L'));
  assert.ok(r.text.includes('@JvmField var USE_VOLTAGE_COMP = false'));
  assert.ok(r.text.includes('@JvmField var MODE: FeedMode = FeedMode.CONTINUOUS'));
  assert.ok(r.text.includes('@JvmField var LABEL = "far \\$side"'), 'a dollar sign is escaped, so it is never a template');
});

test('an Int property refuses a fraction in Kotlin words; an expression is replaced with a warning (same as Java)', () => {
  const bad = one(SHOOTER, change('TARGET_RPM', 'int', 3200.5));
  assert.equal(bad.edit.ok, false);
  assert.match(bad.edit.error, /not a whole number \(the property is an Int\)/);
  const expr = one(SHOOTER, change('COMPUTED', 'double', 0.03));
  assert.equal(expr.edit.ok, true);
  assert.match(expr.edit.warning, /48\.0 \/ 2000/);
  onlyChanged(SHOOTER, expr.text, 'COMPUTED = 48.0 / 2000', 'COMPUTED = 0.03');
});

test('a string template is code, not a plain value: replaced with a warning here, manual in the pattern module', () => {
  const src = 'object T {\n    @JvmField var BASE = "far"\n    @JvmField var LABEL = "mode $BASE"\n}\n';
  const { text, edit } = one(src, change('LABEL', 'string', 'mode near', 'T'), 'T.kt');
  assert.equal(edit.ok, true);
  assert.match(edit.warning, /the expression "\"mode \$BASE\"" was replaced by a literal/);
  assert.equal(text, src.replace('"mode $BASE"', '"mode near"'));
  const t = applyTargetEdits(src, 'T.kt', [{ file: 'T.kt', classChain: ['T'], member: 'LABEL', shape: { kind: 'staticField' }, value: 'x' }], { language: 'kotlin' });
  assert.equal(t.results[0].status, 'manual');
  assert.equal(t.text, src);
  const plain = one(src, change('BASE', 'string', 'near', 'T'), 'T.kt');
  assert.equal(plain.edit.warning, undefined, 'a plain string has no template');
});

test('no declared type and no literal: an enum is never written as .NAME, and an unknown kind is refused', () => {
  const src = 'object T {\n    @JvmField var M = pick()\n    @JvmField var Q = Mode.A\n}\n';
  const r = tune(src, [change('M', 'enum', 'B', 'T'), change('Q', 'enum', 'B', 'T')], 'T.kt');
  assert.match(r.edits[0].error, /Kinetic cannot tell the type of M\. Give it a type/);
  assert.equal(r.edits[1].ok, true);
  assert.equal(r.text, src.replace('Mode.A', 'Mode.B'));
  const odd = one(src, change('M', 'mystery', 1, 'T'), 'T.kt');
  assert.equal(odd.edit.ok, false);
  assert.equal(odd.text, src);
});

test('doubleArrayOf: changed items in place; a new length on one line is rebuilt', () => {
  const same = one(SHOOTER, change('GAINS', 'double[]', [0.2, 0, 0.002]));
  assert.equal(same.edit.ok, true);
  onlyChanged(SHOOTER, same.text, 'doubleArrayOf(0.1, 0.0, 0.002)', 'doubleArrayOf(0.2, 0.0, 0.002)');
  const longer = one(SHOOTER, change('GAINS', 'double[]', [0.2, 0, 0.002, 0.5]));
  onlyChanged(SHOOTER, longer.text, 'doubleArrayOf(0.1, 0.0, 0.002)', 'doubleArrayOf(0.2, 0.0, 0.002, 0.5)');
});

test('a second run changes nothing (unchanged), and the edits of one file all land', () => {
  const changes = [change('FLYWHEEL_KP', 'double', 0.015), change('TARGET_RPM', 'int', 3400), change('MIN', 'double', 0.2, `${PKG}.ShooterConstants$Hood`)];
  const first = tune(SHOOTER, changes);
  assert.ok(first.edits.every((e) => e.ok && !e.unchanged));
  assert.ok(first.text.includes('        @JvmField var MIN = 0.2'), 'a nested object (Outer$Inner)');
  const again = tune(first.text, changes);
  assert.equal(again.text, first.text);
  assert.ok(again.edits.every((e) => e.ok && e.unchanged));
});

test('companion object: @JvmField var is a static field of the class; a nested class is its own chain', () => {
  const r = tune(DRIVE, [change('TRACK_WIDTH_IN', 'double', 14, `${PKG}.DriveConfig`), change('STRAFE_MULT', 'double', 1.2, `${PKG}.DriveConfig`)], 'DriveConfig.kt');
  assert.ok(r.edits.every((e) => e.ok));
  assert.ok(r.text.includes('@JvmField var TRACK_WIDTH_IN = 14.0'));
  assert.ok(r.text.includes('var STRAFE_MULT: Double = 1.2'));
  const viaCompanion = one(DRIVE, change('TRACK_WIDTH_IN', 'double', 14, `${PKG}.DriveConfig$Companion`), 'DriveConfig.kt');
  assert.equal(viaCompanion.edit.ok, true);
});

test('top-level properties: the class <File>Kt, and two declarations on one line separated by ;', () => {
  const cls = `${PKG}.tuning.TuningKt`;
  const r = tune(TUNING, [change('ARM_KG', 'double', 0.2, cls), change('ARM_LIMIT', 'int', 260, cls)], 'C:/project/Tuning.kt');
  assert.ok(r.edits.every((e) => e.ok), JSON.stringify(r.edits.map((e) => e.error)));
  assert.equal(r.text, TUNING.replace('ARM_KG = 0.18', 'ARM_KG = 0.2').replace('ARM_LIMIT = 270', 'ARM_LIMIT = 260'));
  const jvm = '@file:JvmName("ArmTuning")\n' + TUNING;
  assert.equal(one(jvm, change('ARM_KG', 'double', 0.2, `${PKG}.tuning.ArmTuning`), 'Tuning.kt').edit.ok, true);
});

test('CRLF line endings and tab indents are kept', () => {
  const src = 'package a\r\n\r\nobject W {\r\n\t@JvmField var POWER = 0.8 // note\r\n}\r\n';
  const { text, edit } = one(src, change('POWER', 'double', 0.9, 'a.W'), 'W.kt');
  assert.equal(edit.ok, true);
  assert.equal(text, src.replace('0.8', '0.9'));
});

// ------------------------------------------------------------------------------------------------ tokenizer and lookup

test('nested comments, string templates, and raw strings never look like declarations', () => {
  const src = [
    'object T {',
    '    /* outer /* inner var FAKE = 1 */ still a comment var FAKE2 = 2 */',
    '    @JvmField var A = 1.5',
    '    @JvmField var S = "x ${ if (true) "}" else "var FAKE3 = 3" } y"',
    '    @JvmField var R = """raw var FAKE4 = 4 ${A}"""',
    '    fun f() { var local = 2 }',
    '    init { var other = 3 }',
    '    @JvmField var B = (A +',
    '        2.0)',
    '    @JvmField var C = A',
    '        .plus(1.0)',
    '}',
  ].join('\n');
  const toks = tokenizeKotlin(src);
  const body = findKotlinChain(toks, ['T']);
  assert.equal(body.kind, 'object');
  const props = listKotlinProps(src, toks, body);
  assert.deepEqual(props.map((p) => p.name), ['A', 'S', 'R', 'B', 'C']);
  const b = props.find((p) => p.name === 'B');
  assert.equal(src.slice(toks[b.initStart].s, toks[b.initEnd - 1].e), '(A +\n        2.0)', 'an expression continues inside brackets');
  const c = props.find((p) => p.name === 'C');
  assert.match(src.slice(toks[c.initStart].s, toks[c.initEnd - 1].e), /\.plus\(1\.0\)$/, 'a line starting with . continues');
  const r = tune(src, [change('A', 'double', 2.5, 'T')], 'T.kt');
  assert.equal(r.text, src.replace('var A = 1.5', 'var A = 2.5'));
});

test('type helpers: Kotlin type names and literal inference', () => {
  assert.equal(kotlinTypeToJava('Double'), 'double');
  assert.equal(kotlinTypeToJava('Int?'), 'int');
  assert.equal(kotlinTypeToJava('DoubleArray'), 'double[]');
  assert.equal(kotlinTypeToJava('Array<out Double>'), 'double[]');
  assert.equal(kotlinTypeToJava('FeedMode'), 'FeedMode');
  assert.equal(inferKotlinType('0.5'), 'double');
  assert.equal(inferKotlinType('-3'), 'int');
  assert.equal(inferKotlinType('1_000L'), 'long');
  assert.equal(inferKotlinType('0.5f'), 'float');
  assert.equal(inferKotlinType('1e-3'), 'double');
  assert.equal(inferKotlinType('0x1F'), 'int');
  assert.equal(inferKotlinType('"a"'), 'String');
  assert.equal(inferKotlinType('intArrayOf(1, 2)'), 'int[]');
  assert.equal(inferKotlinType('arrayOf(1.0, 2.0)'), 'double[]');
  assert.equal(inferKotlinType('OTHER * 2'), '');
  assert.equal(kotlinString('a$b"c\\'), '"a\\$b\\"c\\\\"');
});

// ------------------------------------------------------------------------------------------------ pattern module, Kotlin mode

test('pattern module, Kotlin mode: staticField and instanceField with a replaceable default; const val is manual', () => {
  const edits = [
    { file: 'DriveConfig.kt', classChain: ['DriveConfig'], member: 'TRACK_WIDTH_IN', shape: { kind: 'staticField' }, value: 14.25 },
    { file: 'DriveConfig.kt', classChain: ['DriveConfig', 'Params'], member: 'inPerTick', shape: { kind: 'instanceField' }, value: 0.0021, comment: 'from the forward ramp' },
    { file: 'DriveConfig.kt', classChain: ['DriveConfig', 'Params'], member: 'lateralInPerTick', shape: { kind: 'instanceField' }, value: 0.0019, replaceableDefaults: ['inPerTick'] },
    { file: 'DriveConfig.kt', classChain: ['DriveConfig'], member: 'instanceSpeed', shape: { kind: 'staticField' }, value: 1 },
  ];
  const r = applyTargetEdits(DRIVE, 'DriveConfig.kt', checkTargetEdits(edits), { language: 'kotlin' });
  assert.deepEqual(r.results.map((x) => x.status), ['ok', 'ok', 'ok', 'missing']);
  assert.match(r.results[3].error, /instance property of class DriveConfig/);
  assert.ok(r.text.includes('@JvmField var TRACK_WIDTH_IN = 14.25'));
  assert.ok(r.text.includes('        // Kinetic: from the forward ramp\n        var inPerTick = 0.0021'), 'the // Kinetic: line works in Kotlin');
  assert.ok(r.text.includes('var lateralInPerTick = 0.0019'));
  assert.equal(r.results[2].warning, 'replaced the default inPerTick with a number');
  const again = applyTargetEdits(r.text, 'DriveConfig.kt', checkTargetEdits(edits.slice(0, 3)), { language: 'kotlin' });
  assert.deepEqual(again.results.map((x) => x.status), ['unchanged', 'unchanged', 'unchanged']);
  assert.equal(again.text, r.text);

  const c = applyTargetEdits(SHOOTER, 'ShooterConstants.kt', [{ file: 'S.kt', classChain: ['ShooterConstants'], member: 'MAX_RPM', shape: { kind: 'staticField' }, value: 5000 }], { language: 'kotlin' });
  assert.equal(c.results[0].status, 'manual');
  assert.match(c.results[0].error, /compile-time constant/);
  assert.equal(c.text, SHOOTER);
  const s = applyTargetEdits(SHOOTER, 'S.kt', [{ file: 'S.kt', classChain: ['ShooterConstants'], member: 'LABEL', shape: { kind: 'staticField' }, value: 'a$b' }], { language: 'kotlin' });
  assert.ok(s.text.includes('var LABEL = "a\\$b"'));
  const expr = applyTargetEdits(SHOOTER, 'S.kt', [{ file: 'S.kt', classChain: ['ShooterConstants'], member: 'COMPUTED', shape: { kind: 'staticField' }, value: 0.03 }], { language: 'kotlin' });
  assert.equal(expr.results[0].status, 'manual', 'a target never replaces an expression that is not a replaceable default');
});

test('pattern module, Kotlin mode: shapes it does not write yet are manual; Java mode is the default', () => {
  const edits = [{ file: 'D.kt', classChain: ['DriveConfig'], member: 'leftFront', shape: { kind: 'setDirection' }, value: 'REVERSE' }];
  const r = applyTargetEdits(DRIVE, 'D.kt', edits, { language: 'kotlin' });
  assert.equal(r.results[0].status, 'manual');
  assert.match(r.results[0].error, /in Kotlin files yet/);
  assert.equal(r.text, DRIVE);
});

test('Java files are unchanged by the Kotlin support: the same Java edit gives the same bytes', () => {
  const java = 'public class K {\n    public static double A = 1.0; // c\n}\n';
  const a = applyTunablesToSource(java, 'K.java', [{ className: 'K', field: 'A', type: 'double', value: 2 }]);
  assert.equal(a.text, 'public class K {\n    public static double A = 2.0; // c\n}\n');
  const t = applyTargetEdits(java, 'K.java', [{ file: 'K.java', classChain: ['K'], member: 'A', shape: { kind: 'staticField' }, value: 2 }]);
  assert.equal(t.text, a.text);
});

// ------------------------------------------------------------------------------------------------ source.writeTunables on .kt

let tmp;
let M;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-kotlin-write-'));
  const userData = path.join(tmp, 'userData');
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: `export { writeTunables, writeTargets, resolveKotlinClassFile } from ${JSON.stringify(path.join(APP, 'electron/ipc/source.ts').replace(/\\/g, '/'))};`,
      resolveDir: APP,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        // Electron stand-in: app.getPath('userData') is a temp folder; every other export is an empty object.
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `const app = { getPath: () => ${JSON.stringify(userData)}, isPackaged: false, getVersion: () => '0.0.0' };
module.exports = new Proxy({ app }, { get: (t, k) => (k in t ? t[k] : k === '__esModule' ? false : { getAllWindows: () => [] }) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  M = createRequire(import.meta.url)(bundle);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A temporary FTC project: ShooterConstants.kt under src/main/kotlin in another folder than its package, DriveConfig.kt in src/main/java. */
function project(name) {
  const dir = path.join(tmp, name);
  const kt = path.join(dir, 'TeamCode', 'src', 'main', 'kotlin', 'org', 'firstinspires', 'ftc', 'teamcode', 'subsystems');
  const java = path.join(dir, 'TeamCode', 'src', 'main', 'java', 'org', 'firstinspires', 'ftc', 'teamcode');
  fs.mkdirSync(kt, { recursive: true });
  fs.mkdirSync(java, { recursive: true });
  fs.writeFileSync(path.join(kt, 'Shooter.kt'), SHOOTER);
  fs.writeFileSync(path.join(java, 'DriveConfig.kt'), DRIVE);
  return { dir, shooter: path.join(kt, 'Shooter.kt'), drive: path.join(java, 'DriveConfig.kt') };
}

test('writeTunables: finds the .kt file by package and declaration, previews, backs up, writes, and re-checks', async () => {
  const p = project('write');
  const orig = fs.readFileSync(p.shooter, 'utf8');
  const changes = [change('FLYWHEEL_KP', 'double', 0.015), change('MAX_RPM', 'int', 5000), change('TRACK_WIDTH_IN', 'double', 14, `${PKG}.DriveConfig`)];
  const preview = await M.writeTunables(p.dir, changes, true);
  assert.equal(preview.length, 3);
  assert.equal(preview[0].file, p.shooter);
  assert.equal(preview[0].ok, true);
  assert.equal(preview[0].after, '    @JvmField var FLYWHEEL_KP = 0.015 // tuned on the bench');
  assert.equal(preview[1].ok, false);
  assert.match(preview[1].error, /compile-time constant/);
  assert.equal(preview[2].file, p.drive, 'a Kotlin file kept in src/main/java');
  assert.equal(fs.readFileSync(p.shooter, 'utf8'), orig, 'a dry run writes nothing');

  const done = await M.writeTunables(p.dir, changes.filter((c) => c.field !== 'MAX_RPM'), false, { baseHashes: { [p.shooter]: preview[0].baseHash } });
  assert.ok(done.every((e) => e.ok));
  assert.equal(done[0].backup, p.shooter + '.kinetic-bak');
  assert.equal(fs.readFileSync(done[0].backup, 'utf8'), orig);
  assert.equal(fs.readFileSync(p.shooter, 'utf8'), orig.replace('FLYWHEEL_KP = 0.012', 'FLYWHEEL_KP = 0.015'));
  assert.ok(fs.readFileSync(p.drive, 'utf8').includes('TRACK_WIDTH_IN = 14.0'));

  const stale = await M.writeTunables(p.dir, [change('FLYWHEEL_KP', 'double', 0.02)], false, { baseHashes: { [p.shooter]: preview[0].baseHash } });
  assert.equal(stale[0].stale, true);
  assert.ok(fs.readFileSync(p.shooter, 'utf8').includes('FLYWHEEL_KP = 0.015'), 'a stale file is not written');
});

test('writeTunables: a .java file wins over a .kt file of the same class; an unknown class names .java and .kt', async () => {
  const p = project('both');
  const javaFile = path.join(path.dirname(p.drive), 'ShooterConstants.java');
  fs.writeFileSync(javaFile, `package ${PKG};\n\npublic class ShooterConstants {\n    public static double FLYWHEEL_KP = 0.012;\n}\n`);
  const res = await M.writeTunables(p.dir, [change('FLYWHEEL_KP', 'double', 0.015)], true);
  assert.equal(res[0].file, javaFile);
  const bad = await M.writeTunables(p.dir, [change('X', 'double', 1, `${PKG}.Nope`)], true);
  assert.equal(
    bad[0].error,
    `No .java or .kt file for ${PKG}.Nope under ${path.join(p.dir, 'TeamCode', 'src', 'main', 'java')} or ${path.join(p.dir, 'TeamCode', 'src', 'main', 'kotlin')}`,
  );
});

test('resolveKotlinClassFile: the package must match, and <File>Kt finds the top-level file', async () => {
  const p = project('resolve');
  const other = path.join(p.dir, 'TeamCode', 'src', 'main', 'kotlin', 'Elsewhere.kt');
  fs.writeFileSync(other, 'package com.example.other\n\nobject DriveConfig { @JvmField var X = 1.0 }\n');
  const tuning = path.join(p.dir, 'TeamCode', 'src', 'main', 'kotlin', 'Tuning.kt');
  fs.writeFileSync(tuning, TUNING);
  const cache = new Map();
  assert.equal(await M.resolveKotlinClassFile(p.dir, `${PKG}.DriveConfig`, cache), p.drive);
  assert.equal(await M.resolveKotlinClassFile(p.dir, 'com.example.other.DriveConfig', cache), other);
  assert.equal(await M.resolveKotlinClassFile(p.dir, `${PKG}.tuning.TuningKt`, cache), tuning);
  assert.equal(await M.resolveKotlinClassFile(p.dir, `${PKG}.Missing`, cache), null);
  // Shooter.kt nests `object Hood` inside ShooterConstants, and a comment names it: neither is the top-level class Hood.
  fs.appendFileSync(p.shooter, '\n// object Hood is nested above\n');
  assert.equal(await M.resolveKotlinClassFile(p.dir, `${PKG}.Hood`, new Map()), null);
  const hood = path.join(p.dir, 'TeamCode', 'src', 'main', 'kotlin', 'HoodTuning.kt');
  fs.writeFileSync(hood, `package ${PKG}\n\nobject Hood {\n    @JvmField var MIN = 0.1\n}\n`);
  assert.equal(await M.resolveKotlinClassFile(p.dir, `${PKG}.Hood`, new Map()), hood);
  const res = await M.writeTunables(p.dir, [change('ARM_KG', 'double', 0.25, `${PKG}.tuning.TuningKt`)], false);
  assert.equal(res[0].ok, true);
  assert.ok(fs.readFileSync(tuning, 'utf8').includes('ARM_KG = 0.25'));
});

// ------------------------------------------------------------------------------------------------ source.writeTargets on .kt

test('writeTargets: a Kotlin round trip (preview, then write with the preview hashes, backup, second run unchanged)', async () => {
  const p = project('targets');
  const driveRel = path.relative(p.dir, p.drive);
  const edits = [
    { id: 'track', file: driveRel, classChain: ['DriveConfig'], member: 'TRACK_WIDTH_IN', shape: { kind: 'staticField' }, value: 14.25 },
    { id: 'ipt', file: driveRel, classChain: ['DriveConfig', 'Params'], member: 'inPerTick', shape: { kind: 'instanceField' }, value: 0.0021 },
    { id: 'kp', file: p.shooter, classChain: ['ShooterConstants'], member: 'FLYWHEEL_KP', shape: { kind: 'staticField' }, value: 0.015 },
    { id: 'max', file: p.shooter, classChain: ['ShooterConstants'], member: 'MAX_RPM', shape: { kind: 'staticField' }, value: 5000 },
    { id: 'dir', file: p.shooter, classChain: ['ShooterConstants'], member: 'leftFront', shape: { kind: 'setDirection' }, value: 'REVERSE' },
  ];
  const drive0 = fs.readFileSync(p.drive, 'utf8');
  const shooter0 = fs.readFileSync(p.shooter, 'utf8');

  const preview = await M.writeTargets(p.dir, edits, true);
  assert.deepEqual(preview.map((r) => r.id), ['track', 'ipt', 'kp', 'max', 'dir'], 'one result per edit, in request order');
  assert.deepEqual(preview.map((r) => r.status), ['ok', 'ok', 'ok', 'manual', 'manual']);
  assert.equal(preview[0].file, p.drive);
  assert.equal(preview[0].after, '        @JvmField var TRACK_WIDTH_IN = 14.25');
  assert.equal(preview[2].after, '    @JvmField var FLYWHEEL_KP = 0.015 // tuned on the bench');
  assert.match(preview[3].error, /compile-time constant/);
  assert.match(preview[4].error, /in Kotlin files yet/);
  assert.ok(preview.every((r) => r.backup === undefined), 'a preview backs nothing up');
  assert.equal(fs.readFileSync(p.drive, 'utf8'), drive0, 'a dry run writes nothing');
  assert.equal(fs.readFileSync(p.shooter, 'utf8'), shooter0);

  const baseHashes = { [preview[0].file]: preview[0].baseHash, [preview[2].file]: preview[2].baseHash };
  const done = await M.writeTargets(p.dir, edits, false, { baseHashes });
  assert.deepEqual(done.map((r) => r.status), ['ok', 'ok', 'ok', 'manual', 'manual']);
  assert.deepEqual(done.map((r) => r.after), preview.map((r) => r.after), 'the write is what the preview showed');
  const drive1 = drive0.replace('TRACK_WIDTH_IN = 13.5', 'TRACK_WIDTH_IN = 14.25').replace('var inPerTick = 1.0', 'var inPerTick = 0.0021');
  assert.equal(fs.readFileSync(p.drive, 'utf8'), drive1, 'only the value tokens changed');
  assert.equal(fs.readFileSync(p.shooter, 'utf8'), shooter0.replace('FLYWHEEL_KP = 0.012', 'FLYWHEEL_KP = 0.015'));
  assert.equal(done[0].backup, p.drive + '.kinetic-bak');
  assert.equal(fs.readFileSync(done[0].backup, 'utf8'), drive0);
  assert.equal(fs.readFileSync(done[2].backup, 'utf8'), shooter0);
  assert.equal(done[3].backup, undefined, 'a manual target has no backup of its own');

  const again = await M.writeTargets(p.dir, edits.slice(0, 3), true);
  assert.deepEqual(again.map((r) => r.status), ['unchanged', 'unchanged', 'unchanged'], 'a second run changes nothing');

  // stale: the file changed since the preview, so nothing is written to it
  const stale = await M.writeTargets(p.dir, [{ ...edits[0], value: 15 }], false, { baseHashes });
  assert.equal(stale[0].status, 'stale');
  assert.equal(stale[0].stale, true);
  assert.equal(fs.readFileSync(p.drive, 'utf8'), drive1);
});

test('writeTargets: a .java target gives the same bytes as the Java pattern module (Java behavior unchanged)', async () => {
  const p = project('targets-java');
  const javaFile = path.join(path.dirname(p.drive), 'K.java');
  const java = 'public class K {\r\n\tpublic static double A = 1.0; // c\r\n}\r\n';
  fs.writeFileSync(javaFile, java);
  const edit = { file: path.relative(p.dir, javaFile), classChain: ['K'], member: 'A', shape: { kind: 'staticField' }, value: 2 };
  const res = await M.writeTargets(p.dir, [edit], false);
  assert.equal(res[0].status, 'ok');
  assert.equal(fs.readFileSync(javaFile, 'utf8'), applyTargetEdits(java, javaFile, checkTargetEdits([edit])).text);
  assert.equal(fs.readFileSync(javaFile, 'utf8'), 'public class K {\r\n\tpublic static double A = 2.0; // c\r\n}\r\n');
});

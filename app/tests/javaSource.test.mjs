// Unit tests for electron/lib/javaSource.ts (write tuned values back into Java source, read field docs).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTunablesToSource,
  fieldDocsInSource,
  formatDouble,
  formatFloat,
  formatInteger,
  javaString,
  parseJavaNumber,
  tokenize,
  findClassChain,
  listFields,
} from '../electron/lib/javaSource.ts';

const PKG = 'org.firstinspires.ftc.teamcode';
const C = (inner) => `${PKG}.BioBuzzConstants${inner ? '$' + inner : ''}`;

// Realistic snippet copied from the team's BioBuzzConstants.java (CRLF line endings like the real file).
const SRC = `package org.firstinspires.ftc.teamcode;

import org.firstinspires.ftc.teamcode.autoshoot.core.HubFacing;

/**
 * ONE CONSTANTS FILE: retune here, not in the logic classes (except pedro/Constants.java). RED frame; BLUE = RED turned 180 degrees.
 * Markers: FIXED (manual/CAD), ADD (measure), VERIFY (check), TUNE (adjust).
 */
public final class BioBuzzConstants {
    private BioBuzzConstants() {
    }

    /** "Group.NAME" of each constant still marked ADD; the TeleOp lists them at INIT. */
    public static final String[] PLACEHOLDERS = {
            "Robot.INTAKE_REACH_IN",
            "Shooter.SHOT_TABLE",
            "Auto.SETTLE_SEC"};

    public static final class Hardware {
        private Hardware() {
        }

        // Mecanum drive motors (pedro/Constants.java uses the same names).
        public static final String FRONT_LEFT_MOTOR = "frontLeft";
        public static final String BACK_LEFT_MOTOR = "backLeft";

        /** VERIFY (field-centric drive): the way the Control Hub's logo faces, seen from behind. If wrong, the heading is wrong. */
        public static final HubFacing HUB_LOGO_FACING = HubFacing.LEFT;
        /** The Limelight 3A (a USB device named in the robot configuration). */
        public static final String LIMELIGHT = Vision.DEVICE_NAME;
    }

    // =========================================================================================
    // SHOOTER (single fixed-angle flywheel + a feeder servo that pushes POLLEN into it)
    // =========================================================================================
    public static final class Shooter {
        private Shooter() {
        }

        /** How the number of POLLEN fired is decided. */
        public enum ShotCountMode {
            /** Feed for a fixed time per ball, capped at {@link #MAX_SHOTS_PER_VOLLEY}. Never faults. */
            TIMED,
            /** Count the speed dip each ball causes. */
            DIP,
            HYBRID
        }

        /** TUNE: flywheel speed for the manual launch button and the existing autonomous routines (ticks/s). */
        public static final int MANUAL_TARGET_TPS = 1200;

        /**
         * ADD: flywheel speed (ticks/s) by distance (in), BALL EXIT to aim point: {distance_in, velocity_tps}, sorted. Other rows: guesses.
         * 39.0 = anchor (front on the wall), computed: re-measure the distance from the ball exit to the cell opening center with a tape.
         */
        public static final double[][] SHOT_TABLE = {
                {30.0, 1150.0},
                // Anchor shot: front on the audience wall, in line with the HIVE. The ball went slightly high: less speed may be better.
                {39.0, 1200.0},
                {44.0, 1250.0}};

        /** TUNE: Shooter Tuner speed steps (ticks/s): normal, then big (left bumper held). */
        public static final double TUNER_SPEED_STEP_TPS = 10.0;
        public static final double TUNER_SPEED_BIG_STEP_TPS = 50.0;

        /** VERIFY: apply the PIDF values below at init (goBILDA StarterBot values for a 6000 rpm motor, max about 2800 ticks/s). */
        public static final boolean FLYWHEEL_APPLY_PIDF = true;
        public static final double FLYWHEEL_PIDF_P = 40.0;
        public static final double FLYWHEEL_PIDF_I = 0.0;
        public static final double FLYWHEEL_PIDF_D = 0.0;
        public static final double FLYWHEEL_PIDF_F = 12.5;
        /** TUNE: the flywheel counts as "at speed" this far BELOW its target (fraction of target). */
        public static double AT_SPEED_BELOW_FRAC = 0.06;
        public static float FEEDER_GAIN = 0.5f;
        public static long FEED_TIMEOUT_MS = 1200L;
        public static char MODE_KEY = 'a';

        public static ShotCountMode SHOT_COUNT_MODE = ShotCountMode.HYBRID;

        public static double[] WEIGHTS = {1.0, 2.0, 3.5};

        private static double helper(double x) {
            double AT_SPEED_BELOW_FRAC = 5; // a local with the same name: must never be edited
            return x * AT_SPEED_BELOW_FRAC;
        }
    }

    public static final class Vision {
        public static final String DEVICE_NAME = "limelight";
        /** TUNE: comment with a "string" and a { brace } inside. */
        public static String PIPELINE_NAME = "april \\"tags\\"";
    }
}
`.replace(/\n/g, '\r\n');

function apply(changes) {
  return applyTunablesToSource(SRC, 'BioBuzzConstants.java', changes);
}
function one(className, field, type, value) {
  const r = apply([{ className, field, type, value }]);
  assert.equal(r.edits.length, 1);
  return { ...r, edit: r.edits[0] };
}
/** Asserts the only difference between SRC and out is `from` -> `to` (once). */
function assertOnlyChange(out, from, to) {
  const i = SRC.indexOf(from);
  assert.ok(i >= 0, `snippet not in SRC: ${from}`);
  assert.equal(out, SRC.slice(0, i) + to + SRC.slice(i + from.length));
}

test('number formatting', () => {
  assert.equal(formatDouble(1200), '1200.0');
  assert.equal(formatDouble(0.06), '0.06');
  assert.equal(formatDouble(-0.5), '-0.5');
  assert.equal(formatDouble(1e-7), '1.0E-7');
  assert.equal(formatDouble(1.5e21), '1.5E21');
  assert.equal(formatDouble(-0), '-0.0');
  assert.equal(formatDouble(NaN), 'Double.NaN');
  assert.equal(formatDouble(5, '3d'), '5.0d');
  assert.equal(formatFloat(0.5), '0.5f');
  assert.equal(formatFloat(0.1), '0.1f');
  assert.equal(formatFloat(Math.fround(0.1)), '0.1f');
  assert.equal(formatFloat(3, '2F'), '3.0F');
  assert.equal(formatInteger(1200, 'int'), '1200');
  assert.equal(formatInteger(1200, 'long'), '1200L');
  assert.equal(formatInteger(255, 'int', '0x10'), '0xFF');
  assert.throws(() => formatInteger(1.5, 'int'), /whole number/);
  assert.throws(() => formatInteger(3e9, 'int'), /does not fit/);
  assert.equal(javaString('a "b"\n\\'), '"a \\"b\\"\\n\\\\"');
  assert.equal(parseJavaNumber('1_000'), 1000);
  assert.equal(parseJavaNumber('- 0.5'), -0.5);
  assert.equal(parseJavaNumber('0x1F'), 31);
  assert.equal(parseJavaNumber('1200L'), 1200);
  assert.ok(Number.isNaN(parseJavaNumber('Vision.DEVICE_NAME')));
});

test('tokenizer skips comments, strings and chars when matching braces', () => {
  const toks = tokenize(SRC);
  const body = findClassChain(toks, ['BioBuzzConstants', 'Vision']);
  assert.ok(body);
  const names = listFields(toks, body).map((f) => f.name);
  assert.deepEqual(names, ['DEVICE_NAME', 'PIPELINE_NAME']);
  const shooter = findClassChain(toks, ['BioBuzzConstants', 'Shooter']);
  const fields = listFields(toks, shooter);
  // locals inside helper() and enum constants are not fields
  assert.equal(fields.filter((f) => f.name === 'AT_SPEED_BELOW_FRAC').length, 1);
  assert.ok(!fields.some((f) => f.name === 'TIMED'));
  assert.equal(fields.find((f) => f.name === 'SHOT_TABLE').type, 'double[][]');
});

test('double: public static final, keeps a decimal point', () => {
  const { text, edit } = one(C('Shooter'), 'FLYWHEEL_PIDF_P', 'double', 42);
  assert.ok(edit.ok, edit.error);
  assertOnlyChange(text, 'FLYWHEEL_PIDF_P = 40.0;', 'FLYWHEEL_PIDF_P = 42.0;');
  assert.equal(edit.line, SRC.slice(0, SRC.indexOf('FLYWHEEL_PIDF_P')).split('\n').length);
  assert.equal(edit.before.trim(), 'public static final double FLYWHEEL_PIDF_P = 40.0;');
  assert.equal(edit.after.trim(), 'public static final double FLYWHEEL_PIDF_P = 42.0;');
});

test('double: public static (non-final), fraction value', () => {
  const { text, edit } = one(C('Shooter'), 'AT_SPEED_BELOW_FRAC', 'double', 0.075);
  assert.ok(edit.ok);
  assertOnlyChange(text, 'AT_SPEED_BELOW_FRAC = 0.06;', 'AT_SPEED_BELOW_FRAC = 0.075;');
  // the local variable in helper() is untouched
  assert.ok(text.includes('double AT_SPEED_BELOW_FRAC = 5; // a local'));
});

test('unchanged value keeps the original spelling and writes nothing', () => {
  const { text, edit } = one(C('Shooter'), 'FLYWHEEL_PIDF_F', 'double', 12.5);
  assert.ok(edit.ok);
  assert.equal(edit.unchanged, true);
  assert.equal(text, SRC);
});

test('int, long, float, boolean, char', () => {
  let r = one(C('Shooter'), 'MANUAL_TARGET_TPS', 'int', 1250);
  assertOnlyChange(r.text, 'MANUAL_TARGET_TPS = 1200;', 'MANUAL_TARGET_TPS = 1250;');
  r = one(C('Shooter'), 'FEED_TIMEOUT_MS', 'long', 900);
  assertOnlyChange(r.text, 'FEED_TIMEOUT_MS = 1200L;', 'FEED_TIMEOUT_MS = 900L;');
  r = one(C('Shooter'), 'FEEDER_GAIN', 'float', 0.35);
  assertOnlyChange(r.text, 'FEEDER_GAIN = 0.5f;', 'FEEDER_GAIN = 0.35f;');
  r = one(C('Shooter'), 'FLYWHEEL_APPLY_PIDF', 'boolean', false);
  assertOnlyChange(r.text, 'FLYWHEEL_APPLY_PIDF = true;', 'FLYWHEEL_APPLY_PIDF = false;');
  r = one(C('Shooter'), 'MODE_KEY', 'char', "'");
  assertOnlyChange(r.text, "MODE_KEY = 'a';", "MODE_KEY = '\\'';");
  r = one(C('Shooter'), 'MANUAL_TARGET_TPS', 'int', 12.5);
  assert.equal(r.edit.ok, false);
  assert.match(r.edit.error, /whole number/);
  assert.equal(r.text, SRC);
});

test('String with escapes, in a class whose comments contain braces and quotes', () => {
  const r = one(C('Vision'), 'PIPELINE_NAME', 'string', 'say "hi"\\now');
  assert.ok(r.edit.ok, r.edit.error);
  assertOnlyChange(r.text, 'PIPELINE_NAME = "april \\"tags\\"";', 'PIPELINE_NAME = "say \\"hi\\"\\\\now";');
});

test('enum keeps the qualifier used in the original', () => {
  let r = one(C('Shooter'), 'SHOT_COUNT_MODE', 'enum', 'TIMED');
  assertOnlyChange(r.text, 'SHOT_COUNT_MODE = ShotCountMode.HYBRID;', 'SHOT_COUNT_MODE = ShotCountMode.TIMED;');
  r = one(C('Hardware'), 'HUB_LOGO_FACING', 'enum', 'RIGHT');
  assertOnlyChange(r.text, 'HUB_LOGO_FACING = HubFacing.LEFT;', 'HUB_LOGO_FACING = HubFacing.RIGHT;');
});

test('an expression replaced by a literal is reported as a warning', () => {
  const r = one(C('Hardware'), 'LIMELIGHT', 'string', 'll');
  assert.ok(r.edit.ok);
  assert.match(r.edit.warning, /replaced by a literal/);
  assertOnlyChange(r.text, 'LIMELIGHT = Vision.DEVICE_NAME;', 'LIMELIGHT = "ll";');
});

test('1-D array, same length: elements replaced in place', () => {
  const r = one(C('Shooter'), 'WEIGHTS', 'double[]', [1, 2.25, 3.5]);
  assertOnlyChange(r.text, 'WEIGHTS = {1.0, 2.0, 3.5};', 'WEIGHTS = {1.0, 2.25, 3.5};');
});

test('1-D array, new length: rebuilt on one line', () => {
  const r = one(C('Shooter'), 'WEIGHTS', 'double[]', [1, 2]);
  assertOnlyChange(r.text, 'WEIGHTS = {1.0, 2.0, 3.5};', 'WEIGHTS = {1.0, 2.0};');
});

test('multi-line String[] with a new element stays one element per line', () => {
  const r = one(C(''), 'PLACEHOLDERS', 'string[]', ['Robot.INTAKE_REACH_IN', 'Auto.SETTLE_SEC']);
  assert.ok(r.edit.ok, r.edit.error);
  assertOnlyChange(
    r.text,
    '{\r\n            "Robot.INTAKE_REACH_IN",\r\n            "Shooter.SHOT_TABLE",\r\n            "Auto.SETTLE_SEC"};',
    '{\r\n            "Robot.INTAKE_REACH_IN",\r\n            "Auto.SETTLE_SEC"};',
  );
});

test('2-D SHOT_TABLE, same rows: values replaced in place, comment and CRLF kept', () => {
  const r = one(C('Shooter'), 'SHOT_TABLE', 'double[][]', [
    [30, 1150],
    [39, 1185],
    [44, 1250],
  ]);
  assert.ok(r.edit.ok, r.edit.error);
  assert.equal(r.edit.warning, undefined);
  assertOnlyChange(r.text, '{39.0, 1200.0}', '{39.0, 1185.0}');
  assert.ok(r.edit.after.includes('// Anchor shot'));
  assert.ok(!/[^\r]\n/.test(r.text), 'all line endings are still CRLF');
});

test('2-D SHOT_TABLE, a row added: one row per line, comment travels with its row', () => {
  const r = one(C('Shooter'), 'SHOT_TABLE', 'double[][]', [
    [24, 1100],
    [30, 1150],
    [39, 1200],
    [44, 1250],
  ]);
  assert.ok(r.edit.ok, r.edit.error);
  assert.equal(r.edit.warning, undefined);
  const expected =
    '{\r\n' +
    '                {24.0, 1100.0},\r\n' +
    '                {30.0, 1150.0},\r\n' +
    '                // Anchor shot: front on the audience wall, in line with the HIVE. The ball went slightly high: less speed may be better.\r\n' +
    '                {39.0, 1200.0},\r\n' +
    '                {44.0, 1250.0}};';
  const from = SRC.slice(SRC.indexOf('SHOT_TABLE = ') + 'SHOT_TABLE = '.length, SRC.indexOf('1250.0}};') + '1250.0}};'.length);
  assertOnlyChange(r.text, from, expected);
});

test('2-D SHOT_TABLE, the commented row removed: warning about the dropped comment', () => {
  const r = one(C('Shooter'), 'SHOT_TABLE', 'double[][]', [
    [30, 1150],
    [44, 1250],
  ]);
  assert.ok(r.edit.ok);
  assert.match(r.edit.warning, /comment\(s\) between rows were dropped/);
  assert.ok(r.text.includes('{\r\n                {30.0, 1150.0},\r\n                {44.0, 1250.0}};'));
});

test('several changes in one file, dry-run style result', () => {
  const r = apply([
    { className: C('Shooter'), field: 'FLYWHEEL_PIDF_P', type: 'double', value: 41 },
    { className: C('Shooter'), field: 'FLYWHEEL_PIDF_F', type: 'double', value: 13 },
    { className: C('Shooter'), field: 'NOPE', type: 'double', value: 1 },
    { className: C('Missing'), field: 'X', type: 'double', value: 1 },
  ]);
  assert.equal(r.edits.length, 4);
  assert.deepEqual(r.edits.map((e) => e.ok), [true, true, false, false]);
  assert.match(r.edits[2].error, /field NOPE not found/);
  assert.match(r.edits[3].error, /class .*Missing not found/);
  assert.ok(r.text.includes('FLYWHEEL_PIDF_P = 41.0;') && r.text.includes('FLYWHEEL_PIDF_F = 13.0;'));
  assert.equal(r.text.length, SRC.length);
});

test('field docs: Javadoc, markers, grouped fields share one comment, line comments', () => {
  const docs = fieldDocsInSource(SRC, 'F.java', C('Shooter'));
  const by = Object.fromEntries(docs.map((d) => [d.field, d]));
  assert.equal(by.MANUAL_TARGET_TPS.marker, 'TUNE');
  assert.equal(by.SHOT_TABLE.marker, 'ADD');
  assert.ok(by.SHOT_TABLE.doc.includes('39.0 = anchor'));
  assert.equal(by.FLYWHEEL_APPLY_PIDF.marker, 'VERIFY');
  for (const f of ['FLYWHEEL_PIDF_P', 'FLYWHEEL_PIDF_I', 'FLYWHEEL_PIDF_D', 'FLYWHEEL_PIDF_F']) {
    assert.equal(by[f].marker, 'VERIFY', f);
    assert.equal(by[f].doc, by.FLYWHEEL_APPLY_PIDF.doc);
  }
  assert.equal(by.TUNER_SPEED_BIG_STEP_TPS.doc, by.TUNER_SPEED_STEP_TPS.doc);
  assert.equal(by.AT_SPEED_BELOW_FRAC.marker, 'TUNE');
  // declared on the line right after a documented field: same group, same comment
  assert.equal(by.FEEDER_GAIN.doc, by.AT_SPEED_BELOW_FRAC.doc);
  // a blank line ends a group
  assert.equal(by.SHOT_COUNT_MODE, undefined);
  const hw = Object.fromEntries(fieldDocsInSource(SRC, 'F.java', C('Hardware')).map((d) => [d.field, d]));
  assert.match(hw.FRONT_LEFT_MOTOR.doc, /Mecanum drive motors/);
  assert.equal(hw.BACK_LEFT_MOTOR.doc, hw.FRONT_LEFT_MOTOR.doc);
  assert.equal(hw.HUB_LOGO_FACING.marker, 'VERIFY');
  const enumDoc = fieldDocsInSource(SRC, 'F.java', C('Shooter$ShotCountMode'));
  assert.deepEqual(enumDoc, []);
});

test('LF files stay LF', () => {
  const lf = SRC.replace(/\r\n/g, '\n');
  const r = applyTunablesToSource(lf, 'x', [
    { className: C('Shooter'), field: 'SHOT_TABLE', type: 'double[][]', value: [[30, 1], [39, 2], [44, 3], [50, 4]] },
  ]);
  assert.ok(r.edits[0].ok);
  assert.ok(!r.text.includes('\r'));
});

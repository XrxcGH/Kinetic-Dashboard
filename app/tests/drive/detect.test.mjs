// Tests for src/tuning/drive/detect.ts (DRIVE-TUNING-SPEC §3.1 profile detection, anchors for the target maps).
// Synthetic projects only (generic package names; no team code).  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectProfile,
  parseGradleDeps,
  blankComments,
  GRADLE_FILES,
  GRADLE_LIB_PATTERNS,
} from '../../src/tuning/drive/detect.ts';

const J = 'TeamCode/src/main/java/org/example/robot';
const gradle = (text, path = 'build.dependencies.gradle') => ({ path, text });
const src = (name, text) => ({ path: `${J}/${name}.java`, text });

const RR_MECANUM = `package org.example.robot;
import com.acmerobotics.dashboard.config.Config;
@Config
public final class MecanumDrive {
    public static class Params {
        public double inPerTick = 1;
        public double lateralInPerTick = inPerTick;
    }
    public static Params PARAMS = new Params();
    public class DriveLocalizer {
        public DriveLocalizer() { /* class Fake {} in a comment */ }
    }
    public MecanumDrive() {
        // localizer = new TwoDeadWheelLocalizer(hardwareMap, PARAMS.inPerTick);
        localizer = new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose);
    }
}
`;

const PEDRO3_CONSTANTS = `package org.example.robot.pedro;
public class Constants {
    public static ForesightConfig foresight = new ForesightConfig(c -> {
        c.maxAchievableForwardVelocity.set(60.0);
    });
    public static PinpointConfig pinpoint = new PinpointConfig(c -> {
        c.xPodOffset.set(1.0);
    });
    void build() {
        MecanumConfig local = new MecanumConfig(c -> {});
    }
}
`;

test('GRADLE_FILES and the library patterns are the ones IntegrationsPage used', () => {
  assert.deepEqual(GRADLE_FILES, ['build.dependencies.gradle', 'build.gradle', 'TeamCode/build.gradle', 'TeamCode/build.gradle.kts', 'build.dependencies.gradle.kts']);
  assert.equal(String(GRADLE_LIB_PATTERNS.rr), String(/roadrunner/i));
  assert.equal(String(GRADLE_LIB_PATTERNS.pedro), String(/pedropathing/i));
  assert.equal(String(GRADLE_LIB_PATTERNS.panels), String(/bylazar/i));
  // Stateless (no g flag): repeated tests give the same answer.
  assert.ok(GRADLE_LIB_PATTERNS.rr.test('com.acmerobotics.roadrunner:ftc') && GRADLE_LIB_PATTERNS.rr.test('com.acmerobotics.roadrunner:ftc'));
});

test('blankComments keeps offsets, newlines, and (optionally) strings', () => {
  const t = 'a // x\n"//no" /* y\n */ b';
  const out = blankComments(t, true);
  assert.equal(out.length, t.length);
  assert.equal(out.split('\n').length, 3);
  assert.ok(out.includes('"//no"'));
  assert.ok(!out.includes('x') && !out.includes('y'));
  assert.ok(!blankComments(t).includes('no'), 'strings blanked by default');
});

test('parseGradleDeps reads string and map notation, resolves simple variables, and ignores comments', () => {
  const deps = parseGradleDeps([
    gradle(`def rrVersion = '0.1.25'
dependencies {
    implementation "com.acmerobotics.roadrunner:ftc:$rrVersion"
    implementation group: 'com.pedropathing', name: 'ftc', version: '2.1.1'
    // implementation 'com.example:old:1.0'
    implementation("dev.example:lib:3.2.0@aar")
    implementation 'org.example:noversion'
}`),
  ]);
  const by = (g, n) => deps.find((d) => d.group === g && d.name === n);
  assert.equal(by('com.acmerobotics.roadrunner', 'ftc').version, '0.1.25');
  assert.equal(by('com.pedropathing', 'ftc').version, '2.1.1');
  assert.equal(by('dev.example', 'lib').version, '3.2.0');
  assert.equal(by('org.example', 'noversion').version, null);
  assert.equal(by('com.example', 'old'), undefined);
});

test('empty project: Measure only with no evidence', () => {
  const r = detectProfile({ gradle: [], sources: [] });
  assert.equal(r.profile, 'measure');
  assert.equal(r.detected, 'measure');
  assert.deepEqual(r.evidence, []);
  assert.deepEqual(r.candidates, []);
  assert.deepEqual(r.libs, { rr: false, pedro: false, panels: false });
});

test('Pedro 3 from the revhub artifact and a ForesightConfig; anchors by config type', () => {
  const r = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:revhub:3.0.2'\nimplementation 'com.bylazar:panels:1.0.0'")],
    sources: [src('pedro/Constants', PEDRO3_CONSTANTS)],
  });
  assert.equal(r.profile, 'pedro3');
  assert.equal(r.pedroVersion, '3.0.2');
  assert.ok(r.evidence.some((e) => /com\.pedropathing:revhub:3\.0\.2 in build\.dependencies\.gradle/.test(e)));
  assert.ok(r.evidence.some((e) => /ForesightConfig/.test(e)));
  assert.equal(r.localizer, 'pinpoint');
  assert.deepEqual(r.libs, { rr: false, pedro: true, panels: true });
  assert.deepEqual(r.anchors.ForesightConfig, {
    file: `${J}/pedro/Constants.java`,
    classChain: ['Constants'],
    runtime: 'org.example.robot.pedro.Constants.foresight',
  });
  // A local config variable is writable in source but has no live path.
  assert.equal(r.anchors.MecanumConfig.runtime, '');
});

test('com.pedropathing.ivy (the command library) is never Pedro 3', () => {
  const r = detectProfile({ gradle: [gradle("implementation 'com.pedropathing.ivy:pedro:1.0.0'")], sources: [] });
  assert.equal(r.profile, 'measure');
  assert.ok(!r.candidates.some((c) => c.profile === 'pedro3'));
  assert.ok(r.notes.some((n) => /command library/.test(n)));
});

test('Pedro bridge needs the tuning artifact and an @Tuner class', () => {
  const g = gradle("implementation 'com.pedropathing:core:3.1.0'\nimplementation 'com.pedropathing:tuning:3.1.0'");
  assert.equal(detectProfile({ gradle: [g], sources: [] }).pedroBridge, false);
  const r = detectProfile({ gradle: [g], sources: [src('Tune', 'package p; class Tune { @Tuner void a() {} }')] });
  assert.equal(r.pedroBridge, true);
  assert.equal(r.profile, 'pedro3');
});

test('Road Runner 1.0: ftc 0.1.x plus a drive with Params; version recorded; localizer and anchors', () => {
  const r = detectProfile({
    gradle: [gradle("def rr = '0.1.25'\nimplementation \"com.acmerobotics.roadrunner:ftc:${rr}\"")],
    sources: [src('MecanumDrive', RR_MECANUM)],
  });
  assert.equal(r.profile, 'rr1');
  assert.equal(r.rrFtcVersion, '0.1.25');
  assert.equal(r.drive, 'mecanum');
  assert.equal(r.localizer, 'pinpoint', 'the commented localizer line is ignored');
  assert.deepEqual(r.anchors.MecanumDrive, { file: `${J}/MecanumDrive.java`, classChain: ['MecanumDrive'], runtime: 'org.example.robot.MecanumDrive' });
  assert.equal(r.anchors.DriveLocalizer.runtime, 'org.example.robot.MecanumDrive$DriveLocalizer', 'nested classes use the binary name');
  assert.ok(!('Fake' in r.anchors), 'a class in a comment is not a class');
});

test('Road Runner tank from TuningOpModes.DRIVE_CLASS', () => {
  const tank = RR_MECANUM.replace(/MecanumDrive/g, 'TankDrive');
  const r = detectProfile({
    gradle: [gradle("implementation 'com.acmerobotics.roadrunner:ftc:0.1.25'")],
    sources: [src('TankDrive', tank), src('MecanumDrive', RR_MECANUM), src('TuningOpModes', 'package org.example.robot; public final class TuningOpModes { public static final Class<?> DRIVE_CLASS = TankDrive.class; }')],
  });
  assert.equal(r.profile, 'rr1');
  assert.equal(r.drive, 'tank');
});

test('Road Runner ftc without a drive class with Params is not rr1', () => {
  const r = detectProfile({ gradle: [gradle("implementation 'com.acmerobotics.roadrunner:ftc:0.1.25'")], sources: [] });
  assert.equal(r.profile, 'measure');
  assert.ok(r.notes.some((n) => /no MecanumDrive or TankDrive/.test(n)));
});

test('Pedro 2.x is detected with its sub-mode and is tuned as Pedro 2.x', () => {
  const r = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:ftc:2.1.1'")],
    sources: [src('Constants', 'package p; class Constants { Object o = new PredictiveBrakingCoefficients(0.1, 0.2, 0.3); }')],
  });
  assert.equal(r.detected, 'pedro2');
  assert.equal(r.profile, 'pedro2');
  assert.equal(r.pedro2Mode, 'predictiveBraking');
  assert.equal(r.drive, 'mecanum');
  assert.ok(!r.notes.some((n) => /later version/.test(n)), 'no later-version note');
  const pidf = detectProfile({ gradle: [gradle("implementation 'com.pedropathing:ftc:2.0.4'")], sources: [] });
  assert.equal(pidf.pedro2Mode, 'pidf');
});

test('Pedro 1.x is Measure only with a note', () => {
  const r = detectProfile({ gradle: [gradle("implementation 'com.pedropathing:ftc:1.0.9'")], sources: [] });
  assert.equal(r.profile, 'measure');
  assert.equal(r.detected, 'measure');
  assert.ok(r.notes.some((n) => /1\.x/.test(n)));
});

test('Road Runner 0.5.x from DriveConstants.java', () => {
  const r = detectProfile({ gradle: [], sources: [src('drive/DriveConstants', 'package p; public class DriveConstants { public static double kV = 0.01; }')] });
  assert.equal(r.detected, 'rr05');
  assert.equal(r.profile, 'rr05');
});

const PROJECT = JSON.stringify({ version: 1, robot: { drivetrain: 'mecanum' }, controller: { translation: { kP: 1, kI: 0, kD: 0 } } });
const AUTO = src('Autos', 'package org.example.robot; public class Autos extends KineticAutoOpMode { }');

test('Kinetic follower: a project with a controller block and a KineticAutoOpMode subclass', () => {
  const r = detectProfile({ gradle: [], sources: [AUTO, src('Pose', 'package p; class Pose { void init() { pinpoint.setOffsets(1, 2, DistanceUnit.INCH); GoBildaPinpointDriver d; } void setOffsets(double a, double b) {} }')], projectJson: PROJECT });
  assert.equal(r.profile, 'kinetic');
  assert.equal(r.evidence.length, 2);
  assert.equal(r.localizer, 'pinpoint');
  assert.deepEqual(r.anchors['call:setOffsets'], { file: `${J}/Pose.java`, classChain: ['Pose'], runtime: '' });
  // No controller block or no subclass: not Kinetic.
  assert.equal(detectProfile({ gradle: [], sources: [AUTO], projectJson: '{"robot":{}}' }).profile, 'measure');
  assert.equal(detectProfile({ gradle: [], sources: [], projectJson: PROJECT }).profile, 'measure');
  assert.equal(detectProfile({ gradle: [], sources: [AUTO], projectJson: 'not json' }).profile, 'measure');
});

test('Kinetic follower is not chosen when another follower is present', () => {
  const r = detectProfile({ gradle: [gradle("implementation 'com.pedropathing:revhub:3.0.0'")], sources: [AUTO], projectJson: PROJECT });
  assert.equal(r.profile, 'pedro3');
  assert.ok(!r.candidates.some((c) => c.profile === 'kinetic'));
});

test('a declaration of setOffsets alone is not a call anchor', () => {
  const r = detectProfile({ gradle: [], sources: [src('Pose', 'package p; class Pose { public void setOffsets(double a, double b) {} }')] });
  assert.equal(r.anchors['call:setOffsets'], undefined);
});

test('the starter template is detected and tuned (item 9 S16), and the found line names its version', () => {
  const r = detectProfile({ gradle: [], sources: [AUTO], projectJson: PROJECT, templateJson: '[]' });
  assert.equal(r.detected, 'template');
  assert.equal(r.profile, 'template');
  assert.deepEqual(r.evidence, ['Found kinetic.template.json.']);
  assert.ok(!r.notes.some((n) => /later version/.test(n)));
  const named = detectProfile({ gradle: [], sources: [AUTO], projectJson: PROJECT, templateJson: '\uFEFF{"template": {"name": "Starter", "version": "2.1.0"}, "targets": []}' });
  assert.equal(named.profile, 'template');
  assert.deepEqual(named.evidence, ['Found kinetic.template.json (Starter 2.1.0).']);
  // A map Kinetic cannot read is named and not used: the Kinetic follower is used instead.
  const bad = detectProfile({ gradle: [], sources: [AUTO], projectJson: PROJECT, templateJson: '{"targets": 3}' });
  assert.equal(bad.profile, 'kinetic');
  assert.ok(!bad.candidates.some((c) => c.profile === 'template'));
  assert.ok(bad.notes.some((n) => /^Found kinetic\.template\.json, but Kinetic cannot read it: .+ Drive Tuning does not use the starter template's map\.$/.test(n)));
});

test('a NextFTC drive config is detected (a later phase) ahead of Pedro 3, and Pedro 3 is used meanwhile', () => {
  const cfg = src('pedro/Constants', `package org.example.robot.pedro;
public class Constants {
    public static ForesightConfig foresight = new ForesightConfig(c -> {});
    public static NextMecanumConfig drive() {
        NextMecanumConfig config = new NextMecanumConfig();
        config.getFrontLeftPort().set(0);
        return config;
    }
}
`);
  const r = detectProfile({ gradle: [gradle("implementation 'dev.nextftc.v2:pedro:0.4.0'", 'TeamCode/build.gradle')], sources: [cfg] });
  assert.equal(r.detected, 'nextftc');
  assert.equal(r.nextftc, true);
  assert.deepEqual(r.candidates.map((c) => [c.profile, c.phase]), [['nextftc', 3], ['pedro3', 1]]);
  assert.equal(r.profile, 'pedro3');
  assert.ok(r.notes.includes('Found a NextFTC drive config: its tuning comes in a later version, so Drive Tuning starts in Pedro Pathing 3.'));
  assert.deepEqual(r.anchors['nextftc:NextMecanumConfig'], { file: `${J}/pedro/Constants.java`, classChain: ['Constants'], runtime: '' });
});

test('more than one follower library: a note with the Oxford comma list', () => {
  const r = detectProfile({
    gradle: [gradle("implementation 'com.pedropathing:revhub:3.0.0'\nimplementation 'com.pedropathing:ftc:2.1.0'\nimplementation 'com.acmerobotics.roadrunner:ftc:0.1.25'")],
    sources: [src('MecanumDrive', RR_MECANUM)],
  });
  assert.equal(r.profile, 'pedro3');
  assert.ok(r.notes.some((n) => n === 'Found more than one follower library (Pedro Pathing 3, Pedro Pathing 2.x, and Road Runner 1.0): pick the one your drive code uses.'));
});

test('duplicate class names are reported and the first one is kept', () => {
  const a = src('a/Constants', 'package org.a; public class Constants {}');
  const b = src('b/Constants', 'package org.b; public class Constants {}');
  const r = detectProfile({ gradle: [], sources: [a, b] });
  assert.deepEqual(r.ambiguous, ['Constants']);
  assert.equal(r.anchors.Constants.runtime, 'org.a.Constants');
});

test('a commented-out coordinate does not count', () => {
  const r = detectProfile({ gradle: [gradle("// implementation 'com.pedropathing:revhub:3.0.0'")], sources: [] });
  assert.equal(r.profile, 'measure');
});

test('nested classes that repeat by design (Params, DriveLocalizer) are not reported; a top-level class wins its name', () => {
  const tank = RR_MECANUM.replace(/MecanumDrive/g, 'TankDrive');
  const nestedConstants = src('Holder', 'package org.example.robot; public class Holder { public static class Constants {} }');
  const topConstants = src('Constants', 'package org.example.robot; public class Constants {}');
  const r = detectProfile({
    gradle: [gradle("implementation 'com.acmerobotics.roadrunner:ftc:0.1.25'")],
    sources: [src('MecanumDrive', RR_MECANUM), src('TankDrive', tank), nestedConstants, topConstants],
  });
  assert.deepEqual(r.ambiguous, []);
  assert.equal(r.anchors.DriveLocalizer.runtime, 'org.example.robot.MecanumDrive$DriveLocalizer', 'the first nested one is kept');
  assert.equal(r.anchors.Constants.runtime, 'org.example.robot.Constants', 'a top-level class beats a nested one of the same name');
  assert.equal(r.usesImu, true, 'Road Runner always tunes the IMU orientation');
});

test('Pedro 3 three-wheel IMU config uses the IMU; a Pinpoint config does not', () => {
  const g = gradle("implementation 'com.pedropathing:revhub:3.0.2'");
  const three = src('Constants', 'package p; public class Constants { public static ThreeWheelIMUConfig loc = new ThreeWheelIMUConfig(c -> {}); }');
  const r = detectProfile({ gradle: [g], sources: [three] });
  assert.equal(r.localizer, 'deadWheels3');
  assert.equal(r.usesImu, true);
  assert.equal(detectProfile({ gradle: [g], sources: [src('pedro/Constants', PEDRO3_CONSTANTS)] }).usesImu, false);
});

test('Pedro 3 core with an unread version still counts; Pedro 1.x as com.pedropathing:pedro gets the note', () => {
  const r = detectProfile({ gradle: [gradle('implementation "com.pedropathing:core:$pedroVersion"')], sources: [] });
  assert.equal(r.profile, 'pedro3');
  assert.ok(r.evidence.some((e) => /version not read/.test(e)));
  const p1 = detectProfile({ gradle: [gradle("implementation 'com.pedropathing:pedro:1.0.8'")], sources: [] });
  assert.equal(p1.profile, 'measure');
  assert.equal(p1.pedroVersion, '1.0.8');
  assert.ok(p1.notes.some((n) => n === 'Found com.pedropathing:pedro:1.0.8: Pedro Pathing 1.x is tuned as Measure only.'));
});

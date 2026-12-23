// The Mechanisms Save step's hub velocity guard: the scanner (electron/lib/hubVelocityUse.ts findHubVelocityUse) on small
// synthetic Java fixtures (tests/fixtures/hubvelocity/*.java, one per pattern plus a negative case, no team's code), the
// robot's Run mode reading, the warning words, and the hub PIDF values file (src/mechanisms/hubGuard.ts).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHubVelocityUse } from '../../electron/lib/hubVelocityUse.ts';
import {
  hitPlace,
  hubConstantsClassName,
  hubGuardApplies,
  hubHitMessage,
  hubHitMotors,
  hubPidfSavedOf,
  isGuardSource,
  planHubConstants,
  robotModeHits,
  scanSourceForHub,
  sortHubHits,
  velocityGainUnits,
  withHubPidf,
} from '../../src/mechanisms/hubGuard.ts';
import { newMechanism } from '../../src/mechanisms/types.ts';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'hubvelocity');
const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
const brief = (uses) => uses.map((u) => `${u.motor}:${u.call}:${u.line}:${u.how}`);

test('setVelocity and setMode(RUN_USING_ENCODER) on a field assigned from hardwareMap.get', () => {
  const uses = findHubVelocityUse(read('SetVelocityField.java'), ['launcher']);
  assert.deepEqual(brief(uses), ['launcher:setMode:15:field', 'launcher:setVelocity:21:field']);
  assert.equal(uses[1].receiver, 'wheel');
  assert.equal(uses[1].text, 'wheel.setVelocity(ticksPerSecond)');
  // the indexer's own calls belong to the indexer
  assert.deepEqual(brief(findHubVelocityUse(read('SetVelocityField.java'), ['indexer'])), ['indexer:setVelocity:22:field']);
});

test('setVelocityPIDFCoefficients through a name constant, and a cast receiver named like the motor', () => {
  const uses = findHubVelocityUse(read('VelocityPidf.java'), ['launcher']);
  assert.deepEqual(brief(uses), ['launcher:setVelocityPIDFCoefficients:14:field', 'launcher:setVelocity:19:name']);
  assert.equal(uses[1].text, '((DcMotorEx) launcher).setVelocity(1800)');
});

test('setPIDFCoefficients counts only in RUN_USING_ENCODER; a call on the get(...) result counts', () => {
  const uses = findHubVelocityUse(read('PidfRunMode.java'), ['launcher']);
  assert.deepEqual(brief(uses), ['launcher:setPIDFCoefficients:13:field', 'launcher:setVelocity:15:name']);
  assert.equal(uses[1].receiver, null);
  assert.match(uses[1].text, /^hw\.get\(DcMotorEx\.class, "launcher"\)\.setVelocity\(1500\)$/);
});

test('an unresolved variable counts when the file names the motor, and not otherwise', () => {
  assert.deepEqual(brief(findHubVelocityUse(read('Unresolved.java'), ['launcher'])), ['launcher:setVelocity:15:file']);
  assert.deepEqual(findHubVelocityUse(read('Unresolved.java'), ['shooter']), []);
});

test('negative: RUN_WITHOUT_ENCODER, another motor, comments, and strings are not hits', () => {
  assert.deepEqual(findHubVelocityUse(read('Negative.java'), ['launcher']), []);
  // the intake does use it, so the scanner is reading the file
  assert.deepEqual(brief(findHubVelocityUse(read('Negative.java'), ['intake'])), ['intake:setMode:17:field', 'intake:setVelocity:24:field']);
  assert.deepEqual(findHubVelocityUse(read('SetVelocityField.java'), []), []);
});

test('Kotlin call syntax counts; the property form does not', () => {
  const kt = ['class Launcher(hardwareMap: HardwareMap) {', '    private val wheel = hardwareMap.get(DcMotorEx::class.java, "launcher")', '    fun spin(tps: Double) {', '        wheel.setVelocity(tps)', '        wheel.velocity = tps', '    }', '}'].join('\n');
  assert.deepEqual(brief(findHubVelocityUse(kt, ['launcher'])), ['launcher:setVelocity:4:field']);
});

test('CRLF files give the same lines', () => {
  assert.deepEqual(brief(findHubVelocityUse(crlf(read('SetVelocityField.java')), ['launcher'])), ['launcher:setMode:15:field', 'launcher:setVelocity:21:field']);
});

test('scanSourceForHub keeps the project-relative file; isGuardSource skips the library and build output', () => {
  const hits = scanSourceForHub('TeamCode\\src\\main\\java\\org\\x\\Shooter.java', read('SetVelocityField.java'), ['launcher']);
  assert.equal(hits.length, 2);
  assert.equal(hits[1].file, 'TeamCode/src/main/java/org/x/Shooter.java');
  assert.equal(hitPlace(hits[1]), 'Shooter.java:21');
  assert.deepEqual(scanSourceForHub('A.java', 'class A { void f() { launcher.setPower(1); } }', ['launcher']), []);
  assert.equal(isGuardSource('TeamCode/src/main/java/org/x/Shooter.java'), true);
  assert.equal(isGuardSource('TeamCode/src/main/kotlin/org/x/Shooter.kt'), true);
  assert.equal(isGuardSource('TeamCode/src/main/java/com/kinetic/ftc/FtcTuneIO.java'), false);
  assert.equal(isGuardSource('TeamCode/build/generated/X.java'), false);
  assert.equal(isGuardSource('TeamCode/src/main/res/x.xml'), false);
});

test('the robot Run mode reading: RUN_USING_ENCODER on a mechanism motor only', () => {
  const lines = [
    { id: 'direction' },
    { id: 'runMode', modes: { launcher: 'RUN_USING_ENCODER', launcher2: 'RUN_WITHOUT_ENCODER', other: 'RUN_USING_ENCODER', x: null } },
    { id: 'runMode', modes: { launcher: 'RUN_USING_ENCODER' } },
  ];
  assert.deepEqual(robotModeHits(lines, ['launcher', 'launcher2']), [{ kind: 'robot', motor: 'launcher', mode: 'RUN_USING_ENCODER' }]);
  assert.deepEqual(robotModeHits(null, ['launcher']), []);
});

test('warning words, order, and motors', () => {
  const code = scanSourceForHub('TeamCode/src/main/java/org/x/Shooter.java', read('SetVelocityField.java'), ['launcher']);
  const guess = scanSourceForHub('TeamCode/src/main/java/org/x/Unresolved.java', read('Unresolved.java'), ['launcher']);
  const robot = robotModeHits([{ id: 'runMode', modes: { launcher: 'RUN_USING_ENCODER' } }], ['launcher']);
  const sorted = sortHubHits([...guess, ...robot, ...code]);
  assert.deepEqual(sorted.map((h) => (h.kind === 'robot' ? 'robot' : h.how)), ['field', 'field', 'robot', 'file']);
  assert.equal(hubHitMessage(code[1], 'flywheel'), "launcher already uses the hub's velocity control in Shooter.java:21. A Kinetic flywheel class would fight it.");
  assert.equal(hubHitMessage(code[0], 'roller'), "launcher already uses the hub's velocity control in Shooter.java:15. A Kinetic roller class would fight it.");
  assert.match(hubHitMessage(guess[0], 'flywheel'), /^launcher may already use the hub's velocity control in Unresolved\.java:15 \(setVelocity on motor, in a file that names launcher\)\./);
  assert.match(hubHitMessage(robot[0], 'flywheel'), /^launcher was in RUN_USING_ENCODER when Check read its run mode/);
  assert.deepEqual(hubHitMotors(sorted), ['launcher']);
});

test('the guard is for flywheels and rollers only', () => {
  assert.equal(hubGuardApplies('flywheel'), true);
  assert.equal(hubGuardApplies('roller'), true);
  for (const t of ['lift', 'arm', 'turret', 'servo']) assert.equal(hubGuardApplies(t), false);
});

function flywheel() {
  const m = newMechanism('flywheel');
  m.motors = [{ name: 'launcher', direction: 'FORWARD', encoder: true }];
  m.gains = { ...m.gains, kS: 0.6, kV: 0.0042, kA: 0.0005, kP: 0.002, source: 'fit' };
  m.setpoints = [{ name: 'NEAR', value: 1500 }, { name: 'FAR', value: 2100 }];
  return m;
}

test('hub PIDF values file with a Max speed run: F, P, I, D in hub units, speeds, and the volts gains with units', () => {
  const maxSpeed = { power: 1, peakTps: 2500, steadyTps: 2480, reachedSteady: true, timeToSteadyS: 1.2, batteryVolts: 12.61, units: 'ticks/s' };
  const p = planHubConstants('launcher', flywheel(), null, { maxSpeed, motors: ['launcher'], date: '2026-12-08' });
  assert.equal(p.ok, true);
  assert.equal(p.className, 'LauncherHubPidf');
  assert.equal(p.file, 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/mechanisms/LauncherHubPidf.java');
  assert.equal(p.packageName, 'org.firstinspires.ftc.teamcode.mechanisms');
  const F = 32767 / 2480;
  assert.equal(p.values.HUB_F, Number(F.toPrecision(4)));
  assert.equal(p.values.HUB_P, Number((F / 10).toPrecision(4)));
  assert.equal(p.values.HUB_I, Number((F / 100).toPrecision(4)));
  assert.equal(p.values.HUB_D, 0);
  assert.equal(p.values.MAX_TICKS_PER_SECOND, 2480);
  assert.equal(p.values.SPEED_FAR, 2100);
  assert.equal(p.values.KV, 0.0042);
  assert.match(p.text, /^package org\.firstinspires\.ftc\.teamcode\.mechanisms;\n/);
  assert.match(p.text, /public final class LauncherHubPidf \{/);
  assert.match(p.text, /public static double HUB_P = 1\.321, HUB_I = 0\.1321, HUB_D = 0, HUB_F = 13\.21;/);
  assert.match(p.text, /Max speed run: at 100% power, steady, battery 12\.6 V/);
  assert.match(p.text, /launcher\.setVelocityPIDFCoefficients\(LauncherHubPidf\.HUB_P, LauncherHubPidf\.HUB_I, LauncherHubPidf\.HUB_D, LauncherHubPidf\.HUB_F\);/);
  assert.match(p.text, /\/\*\* kV, in V per \(tick\/s\)\. \*\/\n {4}public static double KV = 0\.0042;/);
  assert.match(p.text, /they are not in the hub's units, and Kinetic does not convert them/);
  assert.match(p.text, /Written by Kinetic Mechanism Setup on 2026-12-08 for launcher\./);
  // no team names, and balanced braces
  assert.equal((p.text.match(/\{/g) ?? []).length, (p.text.match(/\}/g) ?? []).length);
});

test('hub PIDF values file without a Max speed run: no hub values, a note, and speeds converted to ticks/s', () => {
  const m = flywheel();
  m.units = 'rev';
  m.ticksPerUnit = 28;
  m.setpoints = [{ name: 'FAR', value: 60 }];
  const p = planHubConstants('ShooterMechanism', m, 'TeamCode/src/main/java/org/x/', { date: '2026-12-08' });
  assert.equal(p.ok, true);
  assert.equal(p.className, 'ShooterHubPidf');
  assert.equal(p.hub, null);
  assert.equal(p.values.HUB_F, undefined);
  assert.equal(p.values.SPEED_FAR, 1680);
  assert.match(p.text, /No hub PIDF values yet: run Max speed/);
  assert.match(p.text, /V per \(rev\/s\)/);
  // ticks per unit unknown: the speeds are left out and said so
  m.ticksPerUnit = null;
  const q = planHubConstants('launcher', m, null, { date: '2026-12-08' });
  assert.equal(q.speedsLeftOut, true);
  assert.equal(q.values.SPEED_FAR, undefined);
});

test('hub PIDF values file refusals and units', () => {
  const lift = newMechanism('lift');
  assert.equal(planHubConstants('lift', lift, null).ok, false);
  assert.equal(planHubConstants('launcher', flywheel(), 'Somewhere/else/').ok, false);
  assert.equal(hubConstantsClassName('shooterMechanism'), 'ShooterHubPidf');
  assert.deepEqual(velocityGainUnits('deg').kA, 'V per (deg/s²)');
});

test('the saved hub PIDF file is kept in the output, and a path C output keeps its settings', () => {
  const saved = { file: 'TeamCode/src/main/java/org/x/ShooterHubPidf.java', values: { HUB_F: 13.21 } };
  const o = withHubPidf(null, saved);
  assert.equal(o.path, 'C');
  assert.equal(o.file, null);
  assert.deepEqual(hubPidfSavedOf(o), saved);
  const c = withHubPidf({ path: 'C', file: null, lastWritten: {}, pathC: { library: 'ftclib' } }, saved);
  assert.deepEqual(c.pathC, { library: 'ftclib' });
  const b = withHubPidf({ path: 'B', file: 'X.java', lastWritten: { KP: 1 } }, saved);
  assert.equal(b.path, 'C');
  assert.equal(hubPidfSavedOf({ path: 'B', file: 'X.java', lastWritten: {} }), null);
  assert.equal(hubPidfSavedOf({ path: 'C', file: null, lastWritten: {}, hubPidf: { file: '' } }), null);
});

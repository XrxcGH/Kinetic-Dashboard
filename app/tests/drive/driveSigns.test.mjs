// Drive Tuning signs and words checked against the libraries' own math (DRIVE-TUNING-SPEC §3.5; S2W9 drive lane):
//
//   - SPIN_OFFSETS on Pedro two-wheel: Pedro's TwoWheelLocalizer (3.0.1 revhub sources, TwoWheelLocalizer.update)
//     computes deltaX = forwardTicksToInches·forward − xPodOffset·Δθ and deltaY = strafeTicksToInches·strafe −
//     yPodOffset·Δθ, then integrates with its pose exponential. That is replayed here over the simulator's own pod ticks
//     and heading (tests/fixtures/drive SPIN_OFFSETS), with the offsets Kinetic writes: the robot center must stay where
//     the plant put it. Pinpoint keeps goBILDA's sign (left of center positive), so the two-wheel forward pod offset is the
//     opposite number. Pedro's own two-wheel tuner (Quickstart TwoWheelTuner, TwoWheelOffsets) returns (−y/2, −x/2), the
//     Pinpoint sign, so the card shows that check as Pedro shows it and says why Kinetic's forward value differs.
//   - RAMP_ANGULAR on Road Runner: the card says RR's own dead-wheel page shows twice Kinetic's track width on mecanum and
//     half on tank. RR's page (road-runner-ftc web/tuning/common.ts, loadDeadWheelAngularRampRegression) fits
//     (V − kS) / kV × (mecanum ? 2 : 1) against the z rate; RR core's MecanumKinematics turns a wheel at ω·trackWidth and
//     TankKinematics a side at ω·0.5·trackWidth, which is what Kinetic writes. Pinned on the simulator's fixtures.
//   - RAMP_ANGULAR labels: Pinpoint has pods, dead wheels are wheels, and the card uses the rr1 profile's own labels.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { fitThroughOrigin } from '../../src/tuning/characterize/fit.ts';
import { pedroForwardPodSign, pedroPodOffsets } from '../../src/tuning/drive/push.ts';
import { forwardRampFit, rrTrimRange } from '../../src/tuning/drive/rrFits.ts';
import { pedro3Map, rr1Map } from '../../src/tuning/drive/profiles/index.ts';
import { driveIndex, loadDriveFixture } from './driveFixtures.mjs';

const ofTest = (kind) => driveIndex().fixtures.filter((e) => e.test === kind).map((e) => loadDriveFixture(e.file));
const runOf = (f) => ({ test: f.test, ok: f.result?.ok ?? true, message: f.result?.message ?? null, values: f.result?.values ?? {}, columns: f.columns, rows: f.rows });

// ------------------------------------------------------------------------------------------------ Pedro two-wheel

/** Pedro's signed smallest heading difference (Angle.turnDirection × Angle.smallestDifference). */
function headingStep(prev, cur) {
  let d = cur - prev;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Pedro 3.0.1 TwoWheelLocalizer.update over a fixture: forward pod pod0, strafe pod pod1 (ticks, directions already
 * forward and left), the heading from column h. Returns the final pose (in, in, rad).
 */
function pedroTwoWheel(f, { xPodOffset, yPodOffset }) {
  const ipt = f.truth.podInPerTick;
  const fwd = f.col('pod0');
  const str = f.col('pod1');
  const h = f.col('h');
  let x = 0;
  let y = 0;
  let heading = h[0];
  for (let i = 1; i < f.rows.length; i++) {
    const d = headingStep(h[i - 1], h[i]);
    const dx = ipt * (fwd[i] - fwd[i - 1]) - xPodOffset * d;
    const dy = ipt * (str[i] - str[i - 1]) - yPodOffset * d;
    let a;
    let b;
    if (Math.abs(d) < 0.001) {
      a = 1 - (d * d) / 6;
      b = d / 2;
    } else {
      a = Math.sin(d) / d;
      b = (1 - Math.cos(d)) / d;
    }
    // transformation = [[a, −b], [b, a]] on (dx, dy), then the previous heading's rotation.
    const lx = a * dx - b * dy;
    const ly = b * dx + a * dy;
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    x += c * lx - s * ly;
    y += s * lx + c * ly;
    heading += d;
  }
  return { x, y, heading };
}

/**
 * Where the plant's robot center ended, from the fixture's own localizer pose: with zero offsets the Pinpoint tracks the
 * pods' point p = (strafePodX, forwardPodY), which sits at c + (R(h) − R(h0))·p when the center is at c.
 */
function trueCenterEnd(f) {
  const T = f.truth;
  const px = T.strafePodX;
  const py = T.forwardPodY;
  const last = f.rows.length - 1;
  const h0 = f.col('h')[0];
  const h1 = f.col('h')[last];
  const rot = (th) => [Math.cos(th) * px - Math.sin(th) * py, Math.sin(th) * px + Math.cos(th) * py];
  const [ax, ay] = rot(h0);
  const [bx, by] = rot(h1);
  return { x: f.col('x')[last] - (bx - ax), y: f.col('y')[last] - (by - ay) };
}

test("pedroPodOffsets: Pedro's two-wheel forward pod offset is minus the lateral position; Pinpoint and the rest keep it", () => {
  const o = { forwardPodLateral: 4.25, strafePodForward: -2.5 };
  assert.deepEqual(pedroPodOffsets(o, 'deadWheels2'), { xPodOffset: -4.25, yPodOffset: -2.5 });
  assert.equal(pedroForwardPodSign('deadWheels2'), -1);
  for (const loc of ['pinpoint', 'octoquad', 'deadWheels3', null, undefined]) {
    assert.deepEqual(pedroPodOffsets(o, loc), { xPodOffset: 4.25, yPodOffset: -2.5 }, String(loc));
    assert.equal(pedroForwardPodSign(loc), 1, String(loc));
  }
});

test("SPIN_OFFSETS on Pedro two-wheel: replaying Pedro's TwoWheelLocalizer with Kinetic's values keeps the center in place", () => {
  const fixtures = ofTest('SPIN_OFFSETS');
  assert.ok(fixtures.length >= 3);
  for (const f of fixtures) {
    assert.ok(f.has('pod0') && f.has('pod1') && f.has('h'), `${f.file}: pod ticks and heading`);
    // The plant's physics, independent of any localizer: a spin in place keeps the center at the start, and a forward
    // pod at lateral position y (left positive) reads −y·Δθ, the term Pedro's two-wheel update cancels.
    const last = f.rows.length - 1;
    const dh = f.col('h')[last] - f.col('h')[0];
    const fwdIn = (f.col('pod0')[last] - f.col('pod0')[0]) * f.truth.podInPerTick;
    assert.ok(Math.abs(fwdIn + f.truth.forwardPodY * dh) <= 0.02, `${f.file}: forward pod ${fwdIn.toFixed(3)} in vs −y·Δθ ${(-f.truth.forwardPodY * dh).toFixed(3)} in`);
    const a = analyzeRun(runOf(f), { profile: 'pedro3', drive: f.truth.drive, localizer: 'deadWheels2', params: f.params, known: {} });
    assert.ok(a.ok, `${f.file}: ${a.reason ?? ''}`);
    const x = a.values.find((v) => v.key === 'xPodOffset');
    const yv = a.values.find((v) => v.key === 'yPodOffset');
    // The plant's forward pod is left of center (forwardPodY > 0), so Pedro two-wheel gets a negative offset.
    assert.ok(f.truth.forwardPodY > 0);
    assert.ok(Math.abs(x.value + f.truth.forwardPodY) <= 0.01, `${f.file}: xPodOffset ${x.value} vs −${f.truth.forwardPodY}`);
    assert.ok(Math.abs(yv.value - f.truth.strafePodX) <= 0.01, `${f.file}: yPodOffset ${yv.value} vs ${f.truth.strafePodX}`);
    assert.equal(x.inches, 'positive = right of center');
    assert.ok(a.notes.some((n) => /Pedro's two-wheel localizer subtracts the forward pod offset/.test(n)), `${f.file}: the note`);
    assert.equal(a.canon.xPodOffset, -x.value, 'canon keeps the meaning (left of center positive)');

    const center = trueCenterEnd(f);
    assert.ok(Math.hypot(center.x - f.col('x')[0], center.y - f.col('y')[0]) <= 0.02, `${f.file}: the plant spun in place`);
    const pose = pedroTwoWheel(f, { xPodOffset: x.value, yPodOffset: yv.value });
    const off = Math.hypot(pose.x - center.x, pose.y - center.y);
    assert.ok(off <= 0.05, `${f.file}: Pedro two-wheel center (${pose.x.toFixed(3)}, ${pose.y.toFixed(3)}) vs plant (${center.x.toFixed(3)}, ${center.y.toFixed(3)})`);
    // Pinpoint's sign in the two-wheel localizer would carry the robot about 2 × 2 × 4.25 in across a half turn.
    const wrong = pedroTwoWheel(f, { xPodOffset: -x.value, yPodOffset: yv.value });
    assert.ok(Math.hypot(wrong.x - center.x, wrong.y - center.y) > 10, `${f.file}: the Pinpoint sign drifts`);
  }
});

test('SPIN_OFFSETS on Pedro Pinpoint and on the other profiles keeps left of center positive', () => {
  for (const f of ofTest('SPIN_OFFSETS')) {
    for (const [profile, localizer] of [['pedro3', 'pinpoint'], ['kinetic', 'deadWheels2'], ['measure', 'deadWheels2'], ['kinetic', 'pinpoint']]) {
      const a = analyzeRun(runOf(f), { profile, drive: f.truth.drive, localizer, params: f.params, known: {} });
      assert.ok(a.ok, `${f.file} ${profile} ${localizer}: ${a.reason ?? ''}`);
      const x = a.values.find((v) => v.key === 'xPodOffset');
      assert.ok(Math.abs(x.value - f.truth.forwardPodY) <= 0.01, `${f.file} ${profile} ${localizer}: ${x.value}`);
      assert.equal(x.inches, 'positive = left of center');
      assert.ok(!a.notes.some((n) => /Pedro's two-wheel localizer/.test(n)));
    }
  }
});

test("Pedro's half-turn check is shown as Pedro's own tuner shows it, with the reason on two-wheel", () => {
  const f = ofTest('SPIN_OFFSETS').find((x) => x.params.hand);
  assert.ok(f, 'a hand half turn');
  const two = analyzeRun(runOf(f), { profile: 'pedro3', drive: 'mecanum', localizer: 'deadWheels2', params: f.params, known: {} });
  const pin = analyzeRun(runOf(f), { profile: 'pedro3', drive: 'mecanum', localizer: 'pinpoint', params: f.params, known: {} });
  const check = (a) => a.notes.find((n) => /^Pedro's (two-wheel )?tuner, which assumes exactly 180°/.test(n));
  const shown = (a) => Number(/would show (-?[\d.]+) in/.exec(check(a))[1]);
  // Pedro's TwoWheelOffsets and PinpointTuner both return −y/2 of the displacement: the forward pod's lateral position.
  assert.ok(Math.abs(shown(two) - f.truth.forwardPodY) < 0.01, `two-wheel ${shown(two)}`);
  assert.ok(Math.abs(shown(pin) - f.truth.forwardPodY) < 0.01, `pinpoint ${shown(pin)}`);
  const written = two.values.find((v) => v.key === 'xPodOffset').value;
  assert.ok(Math.abs(written + shown(two)) < 0.02, `two-wheel writes the opposite of Pedro's tuner: ${written}`);
  assert.match(check(two), /Pinpoint's sign for the forward pod, which Pedro's two-wheel localizer reads the other way/);
  assert.doesNotMatch(check(pin), /two-wheel/);
});

test("Pedro 3 profile notes: the two-wheel forward pod offset is positive right of center, Pinpoint's left", () => {
  const note = (type) => pedro3Map.targets.find((t) => t.id === `${type}.xPodOffset` || (t.configType === type && t.member === 'xPodOffset'))?.note;
  assert.match(note('TwoWheelConfig') ?? '', /right of center/);
  assert.match(note('PinpointConfig') ?? '', /left of center/);
});

// ------------------------------------------------------------------------------------------------ RR page track width

/** RR's dead-wheel page: applied volts = the largest motor power × battery; y = (V − kS) / kV × (mecanum ? 2 : 1). */
function rrPageTrackWidthIn(f, kS, kVPerIn) {
  const powers = f.indexed('p').map((c) => f.col(c));
  const vb = f.col('vbatt');
  const gz = f.col('gz');
  const factor = f.truth.drive === 'mecanum' ? 2 : 1;
  const n = f.rows.length;
  const x = [];
  const y = [];
  // The samples RR keeps (rrTrimRange: the first and the last two dropped).
  const [s, e] = rrTrimRange(n);
  for (let i = s; i < e; i++) {
    const V = Math.max(0, ...powers.map((p) => p[i])) * vb[i];
    x.push(gz[i]);
    y.push(((V - kS) / kVPerIn) * factor);
  }
  return fitThroughOrigin(x, y, { exclude: x.map((w) => !(w > 0.05)) }).slope;
}

test("RAMP_ANGULAR on Road Runner: RR's own page shows twice Kinetic's track width on mecanum and half on tank, as the card says", () => {
  const runs = ofTest('RAMP_ANGULAR').filter((f) => f.has('pod0'));
  assert.ok(runs.some((f) => f.truth.drive === 'mecanum') && runs.some((f) => f.truth.drive === 'tank'));
  for (const f of runs) {
    const fwd = loadDriveFixture(f.file.replace('ramp-angular', 'ramp-forward'));
    const ipt = fwd.truth.podInPerTick;
    const log = { t: fwd.col('t'), volts: fwd.col('vbatt') };
    const powers = fwd.indexed('p').map((c) => fwd.col(c));
    const enc = [{ pos: fwd.col('pod0'), vel: fwd.col('podv0'), lynx: false }];
    const probe = forwardRampFit(log, powers, enc);
    const ff = forwardRampFit(log, powers, enc, { exclude: probe.x.map((x) => !(x > 0)) });
    const kS = ff.kS;
    const kV = ff.kV / ipt;
    const a = analyzeRun(runOf(f), { profile: 'rr1', drive: f.truth.drive, localizer: 'pinpoint', known: { 'kS.V': kS, 'kV.Vin': kV, inPerTick: ipt } });
    assert.ok(a.ok, `${f.file}: ${a.reason ?? ''}`);
    const kinetic = a.canon.trackWidthIn;
    const page = rrPageTrackWidthIn(f, kS, kV);
    const tank = f.truth.drive === 'tank';
    const ratio = page / kinetic;
    assert.ok(Math.abs(ratio - (tank ? 0.5 : 2)) <= 0.02 * (tank ? 0.5 : 2), `${f.file}: page ${page.toFixed(3)} in / Kinetic ${kinetic.toFixed(3)} in = ${ratio.toFixed(4)}`);
    // Kinetic's value is the one RR's kinematics turn with: (track + wheelbase) / 2 mecanum, the track itself on tank.
    const rr = tank ? f.truth.trackWidthIn : (f.truth.trackWidthIn + f.truth.wheelbaseIn) / 2;
    assert.ok(Math.abs(kinetic - rr) / rr <= 0.02, `${f.file}: Kinetic ${kinetic.toFixed(3)} in vs RR kinematics ${rr} in`);
    const note = a.notes.find((n) => n.startsWith("Road Runner's own tuning page shows"));
    assert.ok(note, `${f.file}: the note`);
    assert.match(note, tank ? /shows half this track width/ : /shows twice this track width/, f.file);
  }
});

test("PUSH_FORWARD on Road Runner with a Pinpoint counts the pod's own ticks, the ticks parYTicks and RR's loggers use", () => {
  const runs = ofTest('PUSH_FORWARD').filter((f) => f.has('pod0'));
  assert.ok(runs.length > 0);
  for (const f of runs) {
    const ipt = (localizer) => analyzeRun(runOf(f), { profile: 'rr1', drive: f.truth.drive, localizer, params: f.params, known: {} }).values.find((v) => v.key === 'inPerTick')?.value;
    const pin = ipt('pinpoint');
    assert.ok(Math.abs(pin - f.truth.podInPerTick) / f.truth.podInPerTick < 0.03, `${f.file}: Pinpoint inPerTick ${pin} vs pod ${f.truth.podInPerTick}`);
    const enc = ipt('driveEncoders');
    assert.ok(Math.abs(enc - f.truth.wheelInPerTick) / f.truth.wheelInPerTick < 0.03, `${f.file}: drive encoders inPerTick ${enc} vs wheel ${f.truth.wheelInPerTick}`);
  }
});

// ------------------------------------------------------------------------------------------------ labels

test('RAMP_ANGULAR on Road Runner labels pods on Pinpoint and wheels on dead wheels, as the rr1 profile does', () => {
  const T = { 'kS.V': 1, 'kV.Vin': 0.2, inPerTick: 0.002 };
  const ramp = (pods) => {
    const columns = ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'gz', ...Array.from({ length: pods }, (_, i) => `podv${i}`)];
    const rows = [];
    for (let i = 0; i < 120; i++) {
      const p = 0.05 + 0.005 * i;
      const w = Math.max(0, (12 * p - 1) / 0.2) / 9;
      rows.push([i * 0.02, -p, p, -p, p, 12, w, ...Array.from({ length: pods }, (_, k) => (k === 0 ? -2000 : k === 1 && pods === 3 ? 1750 : -1250) * w)]);
    }
    return { test: 'RAMP_ANGULAR', ok: true, message: null, values: {}, columns, rows };
  };
  const owner = { pinpoint: 'PinpointLocalizer', deadWheels2: 'TwoDeadWheelLocalizer', deadWheels3: 'ThreeDeadWheelLocalizer' };
  for (const [localizer, pods] of [['pinpoint', 2], ['deadWheels2', 2], ['deadWheels3', 3]]) {
    const a = analyzeRun(ramp(pods), { profile: 'rr1', drive: 'mecanum', localizer, known: T });
    assert.ok(a.ok, `${localizer}: ${a.reason ?? ''}`);
    const written = a.values.filter((v) => /Ticks$/.test(v.key) && v.key !== 'trackWidthTicks');
    assert.equal(written.length, pods, localizer);
    for (const v of written) {
      const target = rr1Map.targets.find((t) => t.member === v.key && t.when?.localizer?.includes(localizer) && t.id.startsWith(owner[localizer]));
      assert.ok(target, `${localizer} ${v.key}: a target`);
      assert.equal(v.label, target.label, `${localizer} ${v.key}`);
      assert.match(v.label, localizer === 'pinpoint' ? / pod / : / wheel /, `${localizer} ${v.key}`);
      assert.match(v.label, /^[A-Z][a-z]+( [a-z0-9]+)*$/, `${v.label}: sentence case`);
    }
  }
});

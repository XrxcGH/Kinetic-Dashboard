// Road Runner 1.0 dead-wheel positions from RAMP_ANGULAR: the sign of every written value, pinned against hand-worked
// examples from the localizers' own formulas (road-runner-quickstart TwoDeadWheelLocalizer, ThreeDeadWheelLocalizer, and
// PinpointLocalizer, and goBILDA's GoBildaPinpointDriver.setOffsets convention), not against Kinetic's own output.
//
// The robot spins in place at ω (counter-clockwise positive). Physically a parallel pod at y (left positive) moves at
// −y·ω and a perpendicular pod at x (forward positive) at x·ω. A value is right when the localizer, fed those pod
// readings and the written value, reports no translation and the true heading change.
//
//   - TwoDeadWheelLocalizer: x = par − parYTicks·Δθ, y = perp − perpXTicks·Δθ (heading from the IMU).
//   - ThreeDeadWheelLocalizer: heading = (par0 − par1) / (par0YTicks − par1YTicks),
//     x = (par0YTicks·par1 − par1YTicks·par0) / (par0YTicks − par1YTicks),
//     y = perpXTicks / (par0YTicks − par1YTicks) · (par1 − par0) + perp.
//   - PinpointLocalizer: driver.setOffsets(mmPerTick·parYTicks, mmPerTick·perpXTicks); goBILDA documents the X pod
//     offset as how far left of the tracking point the X (forward) pod is, and the Y pod offset as how far forward the
//     Y (strafe) pod is. The device's center motion is then x = X + xOffset·Δθ, y = Y − yOffset·Δθ.
//
// Also: Pedro's untuned three-wheel defaults (leftPodY 1, rightPodY −1) give no pod separation (driveData knownFromCode).
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { analyzeRun } from '../../src/pages/drivetuning/analyze.ts';
import { rrWheelPositionFields } from '../../src/tuning/drive/rrFits.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ------------------------------------------------------------------------------------------------ RR's formulas

/** TwoDeadWheelLocalizer.update's twist (position part), in ticks and radians. */
function rrTwoDeadWheel(P, { par, perp, dTheta }) {
  return { x: par - P.parYTicks * dTheta, y: perp - P.perpXTicks * dTheta, heading: dTheta };
}

/** ThreeDeadWheelLocalizer.update's twist (position part), in ticks and radians. */
function rrThreeDeadWheel(P, { par0, par1, perp }) {
  const d = P.par0YTicks - P.par1YTicks;
  return {
    x: (P.par0YTicks * par1 - P.par1YTicks * par0) / d,
    y: (P.perpXTicks / d) * (par1 - par0) + perp,
    heading: (par0 - par1) / d,
  };
}

/** PinpointLocalizer: the offsets it hands the device (ticks here; RR scales both by mmPerTick), and the device's
 *  center motion under goBILDA's documented convention (X pod offset left positive, Y pod offset forward positive). */
function rrPinpoint(P, { podX, podY, dTheta }) {
  const xOffset = P.parYTicks;
  const yOffset = P.perpXTicks;
  return { x: podX + xOffset * dTheta, y: podY - yOffset * dTheta, heading: dTheta };
}

/** Pod readings for a pure spin by dTheta: a parallel pod at lateral y reads −y·dθ, a perpendicular pod at x reads x·dθ. */
const parReading = (yTicks, dTheta) => -yTicks * dTheta;
const perpReading = (xTicks, dTheta) => xTicks * dTheta;

// ------------------------------------------------------------------------------------------------ hand-worked examples

const IPT = 0.002; // inches per tick
const ticks = (inches) => inches / IPT;

test('hand-worked: the values RR\'s own formulas need for a robot spinning in place', () => {
  const dTheta = 0.3;
  // Two dead wheels: parallel pod 5 in left (2500 ticks), perpendicular pod 3 in behind (−1500 ticks).
  // x = par − parYTicks·dθ = −2500·dθ − parYTicks·dθ = 0 ⇒ parYTicks = −2500; y = −1500·dθ − perpXTicks·dθ = 0 ⇒ −1500.
  const two = { parYTicks: -2500, perpXTicks: -1500 };
  const t2 = rrTwoDeadWheel(two, { par: parReading(ticks(5), dTheta), perp: perpReading(ticks(-3), dTheta), dTheta });
  assert.ok(Math.abs(t2.x) < 1e-9 && Math.abs(t2.y) < 1e-9);
  // The physical positions (+2500, −1500) would report a translation of 2 × 2500 · dθ ticks.
  assert.ok(Math.abs(rrTwoDeadWheel({ parYTicks: 2500, perpXTicks: -1500 }, { par: -2500 * dTheta, perp: -1500 * dTheta, dTheta }).x) > 1000);

  // Three dead wheels: left pod 3.5 in (1750), right pod 4 in right (−2000), perpendicular pod 3 in behind (−1500).
  // heading = (−1750 − 2000)·dθ / (par0YTicks − par1YTicks) = dθ ⇒ par0YTicks − par1YTicks = −3750; x = 0 ⇒
  // par0YTicks·2000 + par1YTicks·1750 = 0 ⇒ par0YTicks = −1750, par1YTicks = 2000.
  const three = { par0YTicks: -1750, par1YTicks: 2000, perpXTicks: -1500 };
  const t3 = rrThreeDeadWheel(three, { par0: parReading(ticks(3.5), dTheta), par1: parReading(ticks(-4), dTheta), perp: perpReading(ticks(-3), dTheta) });
  assert.ok(Math.abs(t3.heading - dTheta) < 1e-12, `heading ${t3.heading}`);
  assert.ok(Math.abs(t3.x) < 1e-9 && Math.abs(t3.y) < 1e-9);
  // With the physical positions the heading comes out backward.
  const flipped = rrThreeDeadWheel({ par0YTicks: 1750, par1YTicks: -2000, perpXTicks: -1500 }, { par0: -1750 * dTheta, par1: 2000 * dTheta, perp: -1500 * dTheta });
  assert.ok(Math.abs(flipped.heading + dTheta) < 1e-12);

  // Pinpoint: forward pod 4.25 in left (2125), strafe pod 2.5 in behind (−1250). x = −2125·dθ + xOffset·dθ = 0 ⇒
  // xOffset = parYTicks = 2125 (the pod's lateral position); y = −1250·dθ − yOffset·dθ = 0 ⇒ perpXTicks = −1250.
  const pin = { parYTicks: 2125, perpXTicks: -1250 };
  const tp = rrPinpoint(pin, { podX: parReading(ticks(4.25), dTheta), podY: perpReading(ticks(-2.5), dTheta), dTheta });
  assert.ok(Math.abs(tp.x) < 1e-9 && Math.abs(tp.y) < 1e-9);
});

// ------------------------------------------------------------------------------------------------ Kinetic's written values

const KS = 1;
const KV = 0.2; // V per in/s

/** A synthetic RR RAMP_ANGULAR: a mecanum robot spinning in place at turn radius r, pods at the given positions (in). */
function spinRamp({ par = [], perp = [], r = 9 }) {
  const pods = [...par.map((y) => ({ y })), ...perp.map((x) => ({ x }))];
  const columns = ['t', 'p0', 'p1', 'p2', 'p3', 'vbatt', 'gz', ...pods.map((_, i) => `podv${i}`)];
  const rows = [];
  for (let i = 0; i < 120; i++) {
    const p = 0.05 + 0.005 * i;
    const w = Math.max(0, (12 * p - KS) / KV) / r;
    rows.push([i * 0.02, -p, p, -p, p, 12, w, ...pods.map((q) => ('y' in q ? parReading(ticks(q.y), w) : perpReading(ticks(q.x), w)))]);
  }
  return { test: 'RAMP_ANGULAR', ok: true, message: null, values: {}, columns, rows };
}

function written(localizer, run) {
  const a = analyzeRun(run, { profile: 'rr1', drive: 'mecanum', localizer, known: { 'kS.V': KS, 'kV.Vin': KV, inPerTick: IPT } });
  assert.ok(a.ok, `${localizer}: ${a.reason ?? ''}`);
  assert.ok(a.produces.includes('wheelPositions'), localizer);
  return Object.fromEntries(a.values.filter((v) => /Ticks$/.test(v.key) && v.key !== 'trackWidthTicks').map((v) => [v.key, v.value]));
}

const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${what}: ${a} vs ${b}`);

test('two dead wheels: Kinetic writes the values RR\'s TwoDeadWheelLocalizer needs (the slopes, as RR\'s page)', () => {
  const v = written('deadWheels2', spinRamp({ par: [5], perp: [-3] }));
  assert.deepEqual(Object.keys(v).sort(), ['parYTicks', 'perpXTicks']);
  near(v.parYTicks, -2500, 'parYTicks');
  near(v.perpXTicks, -1500, 'perpXTicks');
  const dTheta = 0.4;
  const t = rrTwoDeadWheel(v, { par: parReading(ticks(5), dTheta), perp: perpReading(ticks(-3), dTheta), dTheta });
  assert.ok(Math.abs(t.x) < 1e-6 && Math.abs(t.y) < 1e-6, `spin in place reads (${t.x}, ${t.y})`);
});

test('three dead wheels: Kinetic writes the values RR\'s ThreeDeadWheelLocalizer needs (the heading is not backward)', () => {
  const v = written('deadWheels3', spinRamp({ par: [3.5, -4], perp: [-3] }));
  assert.deepEqual(Object.keys(v).sort(), ['par0YTicks', 'par1YTicks', 'perpXTicks']);
  near(v.par0YTicks, -1750, 'par0YTicks');
  near(v.par1YTicks, 2000, 'par1YTicks');
  near(v.perpXTicks, -1500, 'perpXTicks');
  const dTheta = 0.4;
  const t = rrThreeDeadWheel(v, { par0: parReading(ticks(3.5), dTheta), par1: parReading(ticks(-4), dTheta), perp: perpReading(ticks(-3), dTheta) });
  assert.ok(Math.abs(t.heading - dTheta) < 1e-9, `heading ${t.heading} vs ${dTheta}`);
  assert.ok(Math.abs(t.x) < 1e-6 && Math.abs(t.y) < 1e-6, `spin in place reads (${t.x}, ${t.y})`);
  // A straight drive forward of 100 ticks: every parallel pod reads 100, so x = 100 and no turn.
  const s = rrThreeDeadWheel(v, { par0: 100, par1: 100, perp: 0 });
  assert.ok(Math.abs(s.x - 100) < 1e-9 && Math.abs(s.heading) < 1e-12);
});

test('Pinpoint: Kinetic writes goBILDA\'s offsets (parallel pod y left positive, the opposite of RR\'s page slope)', () => {
  const run = spinRamp({ par: [4.25], perp: [-2.5] });
  const v = written('pinpoint', run);
  assert.deepEqual(Object.keys(v).sort(), ['parYTicks', 'perpXTicks']);
  near(v.parYTicks, 2125, 'parYTicks');
  near(v.perpXTicks, -1250, 'perpXTicks');
  const dTheta = 0.4;
  const t = rrPinpoint(v, { podX: parReading(ticks(4.25), dTheta), podY: perpReading(ticks(-2.5), dTheta), dTheta });
  assert.ok(Math.abs(t.x) < 1e-6 && Math.abs(t.y) < 1e-6, `spin in place reads (${t.x}, ${t.y})`);
  const a = analyzeRun(run, { profile: 'rr1', drive: 'mecanum', localizer: 'pinpoint', known: { 'kS.V': KS, 'kV.Vin': KV, inPerTick: IPT } });
  assert.ok(a.notes.some((n) => n.startsWith('Pod positions (ticks):') && /opposite sign/.test(n)), 'the card says RR\'s page shows the other sign');
  const d = analyzeRun(spinRamp({ par: [5], perp: [-3] }), { profile: 'rr1', drive: 'mecanum', localizer: 'deadWheels2', known: { 'kS.V': KS, 'kV.Vin': KV, inPerTick: IPT } });
  assert.ok(d.notes.some((n) => n.startsWith('Wheel positions (ticks):') && /as Road Runner's own tuning page shows it/.test(n)));
  assert.ok(!d.notes.some((n) => /opposite sign/.test(n)), "dead wheels match RR's page");
});

test('rrWheelPositionFields maps the slopes the same way (Pinpoint parallel pod negated)', () => {
  const fit = (ticks) => ({ ticks });
  const res = { par: [fit(-1750), fit(2000)], perp: [fit(-1500)] };
  assert.deepEqual(rrWheelPositionFields('threeDeadWheel', res), { par0YTicks: -1750, par1YTicks: 2000, perpXTicks: -1500 });
  assert.deepEqual(rrWheelPositionFields('twoDeadWheel', { par: [fit(-2500)], perp: [fit(-1500)] }), { parYTicks: -2500, perpXTicks: -1500 });
  assert.deepEqual(rrWheelPositionFields('pinpoint', { par: [fit(-2125)], perp: [fit(-1250)] }), { parYTicks: 2125, perpXTicks: -1250 });
});

// ------------------------------------------------------------------------------------------------ Pedro pod defaults

let knownFromCode;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-rr-sign-'));
  const out = path.join(tmp, 'driveData.cjs');
  // driveData's browser-only imports (the native bridge, the stores, React) are stubbed; knownFromCode uses none of them.
  const stubs = {
    plugin: {
      name: 'stubs',
      setup(b) {
        b.onResolve({ filter: /(^react$)|(lib[\\/]ipc$)|(robot[\\/]store$)|(^\.\/pageStore$)/ }, (args) => ({ path: args.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export const useMemo = (f) => f(); export const isElectron = false; export const native = {}; export const useRobot = () => null; export const useDrivePage = () => null;',
          loader: 'js',
        }));
      },
    },
  };
  await build({
    entryPoints: [path.join(APP, 'src/pages/drivetuning/driveData.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    plugins: [stubs.plugin],
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  ({ knownFromCode } = createRequire(import.meta.url)(out));
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('Pedro: the untuned leftPodY 1 and rightPodY −1 give no pod separation; measured ones do', () => {
  const targets = [
    { id: 'ThreeWheelConfig.leftPodY', member: 'leftPodY' },
    { id: 'ThreeWheelConfig.rightPodY', member: 'rightPodY' },
  ];
  const code = (l, r) => ({ 'ThreeWheelConfig.leftPodY': l, 'ThreeWheelConfig.rightPodY': r });
  assert.equal(knownFromCode('pedro3', targets, code(1, -1), null).parSeparationIn, undefined);
  assert.equal(knownFromCode('pedro3', targets, code(6.5, -6.5), null).parSeparationIn, 13);
  assert.equal(knownFromCode('pedro3', targets, code(1, -1.5), null).parSeparationIn, 2.5);
  assert.equal(knownFromCode('pedro3', targets, code(-1, 1), null).parSeparationIn, 2, 'only the default pair is skipped');
  // Road Runner still skips its own defaults (0 and 1).
  const rr = [
    { id: 'MecanumDrive.inPerTick', member: 'inPerTick', libraryDefault: 1 },
    { id: 'ThreeDeadWheelLocalizer.par0YTicks', member: 'par0YTicks' },
    { id: 'ThreeDeadWheelLocalizer.par1YTicks', member: 'par1YTicks' },
  ];
  const rrCode = (p0, p1) => ({ 'MecanumDrive.inPerTick': 0.002, 'ThreeDeadWheelLocalizer.par0YTicks': p0, 'ThreeDeadWheelLocalizer.par1YTicks': p1 });
  assert.equal(knownFromCode('rr1', rr, rrCode(0, 1), null).parSeparationIn, undefined);
  assert.ok(Math.abs(knownFromCode('rr1', rr, rrCode(-1750, 2000), null).parSeparationIn - 7.5) < 1e-9);
});

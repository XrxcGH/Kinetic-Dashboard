// Unit tests for src/pages/drivetuning/importModel.ts (item 10 S42b; DRIVE-TUNING-SPEC §5.4): the Road Runner import
// panel's model.  Synthetic Road Runner ramp logs are built here from known plant numbers in the shape road-runner-ftc's
// loggers save (the same shape tests/drive/rrImport.test.mjs uses), then: the kind choice, a failed fetch falling back
// to Open a file (an echoed kind that is not an RrTuningKind is never trusted), kS and kV carried from the forward ramp
// (or from earlier results) into the lateral and dead-wheel fits, both angular groups and the choice between them, the
// analyses handed to Apply (pageStore.accept's input), the exclusions, and garbage files.  Generic numbers only.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  angularAnalysis,
  angularGroupFor,
  angularGroupsOf,
  angularPlots,
  carriedFeedforward,
  carriedText,
  fitAngular,
  fitForward,
  fitLateral,
  fitReason,
  forwardAnalysis,
  forwardPlot,
  IMPORT_FETCH_FALLBACK,
  IMPORT_INITIAL,
  IMPORT_KINDS,
  IMPORT_TEST,
  importExclude,
  importFetched,
  importFits,
  importOpened,
  importPickKind,
  importRemove,
  isImportKind,
  lateralAnalysis,
  lateralPlot,
  rrDeadWheelLocalizer,
} from '../../src/pages/drivetuning/importModel.ts';

const rel = (a, b, frac, msg) => assert.ok(Math.abs(a - b) <= Math.abs(b) * frac, `${msg ?? ''} expected ${b}, got ${a}`);

const KS = 0.9;
const KV = 0.00045;
const IN_PER_TICK = 0.002;
const LATERAL = 0.0016;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function ramp(seed, kS = KS, kV = KV) {
  const r = rng(seed);
  const t = [];
  const volts = [];
  const power = [];
  const speed = [];
  for (let x = 0; x <= 9; x += 0.008 + 0.017 * r()) {
    const p = Math.min(0.1 * x, 0.9);
    const vb = 12.6 - 0.4 * p;
    t.push(x);
    volts.push(vb);
    power.push(p);
    speed.push(Math.max(0, (p * vb - kS) / kV));
  }
  return { t, volts, power, speed };
}
function integrate(t, v) {
  const pos = [0];
  for (let i = 1; i < t.length; i++) pos.push(pos[i - 1] + ((v[i] + v[i - 1]) / 2) * (t[i] - t[i - 1]));
  return pos;
}
const sig = (t, values) => ({ times: t.slice(), values: values.slice() });
const neg = (a) => a.map((x) => -x);

function forwardText(seed = 1) {
  const { t, volts, power, speed } = ramp(seed);
  const pos = integrate(t, speed);
  return JSON.stringify({
    type: 'MECANUM',
    powers: [0, 1, 2, 3].map(() => sig(t, power)),
    voltages: sig(t, volts),
    forwardEncPositions: [sig(t, pos), sig(t, pos)],
    forwardEncVels: [sig(t, speed), sig(t, speed)],
    forwardEncFixVels: [false, false],
  });
}
function lateralText(seed = 5) {
  const { t, volts, power, speed } = ramp(seed);
  const perpVel = speed.map((s) => (s * LATERAL) / IN_PER_TICK);
  return JSON.stringify({
    type: 'MECANUM',
    frontLeftPower: sig(t, neg(power)),
    backLeftPower: sig(t, power),
    frontRightPower: sig(t, power),
    backRightPower: sig(t, neg(power)),
    voltages: sig(t, volts),
    perpEncPositions: [sig(t, integrate(t, perpVel))],
    perpEncVels: [sig(t, perpVel)],
    perpEncFixVels: [false],
  });
}
/** Both groups: drive encoders (kS 0.8, kV 0.0004, track 7000 ticks) and three dead wheels on the same spin. */
function angularText({ driveEncoders = true, deadWheels = true } = {}) {
  const { t, volts, power, speed } = ramp(12, 0.8, 0.0004);
  const omega = speed.map((s) => s / 7000);
  const wheel = (k) => sig(t, integrate(t, omega.map((w) => k * w)));
  const o = {
    type: 'MECANUM',
    leftPowers: [sig(t, neg(power)), sig(t, neg(power))],
    rightPowers: [sig(t, power), sig(t, power)],
    voltages: sig(t, volts),
    angVels: [sig(t, t.map(() => 0.001)), sig(t, t.map(() => -0.001)), sig(t, omega)],
  };
  if (driveEncoders) {
    o.leftEncPositions = [sig(t, integrate(t, neg(speed))), sig(t, integrate(t, neg(speed)))];
    o.rightEncPositions = [sig(t, integrate(t, speed)), sig(t, integrate(t, speed))];
  }
  if (deadWheels) {
    o.parEncPositions = [wheel(3200), wheel(-3100)];
    o.perpEncPositions = [wheel(-1500)];
  }
  return JSON.stringify(o);
}

/** The probe fit's points before the robot moved, left out (as a student's box exclusion would). */
const plateau = (res) => res.x.map((x, i) => !(Math.abs(x) > 1e-9) || !(Math.abs(res.y[i]) > 1e-9));

test('the three kinds, and picking one clears the last sentence', () => {
  assert.deepEqual(IMPORT_KINDS, ['forward-ramp', 'lateral-ramp', 'angular-ramp']);
  assert.deepEqual(IMPORT_TEST, { 'forward-ramp': 'RAMP_FORWARD', 'lateral-ramp': 'RAMP_LATERAL', 'angular-ramp': 'RAMP_ANGULAR' });
  assert.equal(isImportKind('angular-ramp'), true);
  assert.equal(isImportKind('angular'), false);
  const failed = { ...IMPORT_INITIAL, fetchFailed: 'x', error: 'y' };
  const s = importPickKind(failed, 'angular-ramp');
  assert.equal(s.kind, 'angular-ramp');
  assert.equal(s.fetchFailed, null);
  assert.equal(s.error, null);
  assert.equal(importPickKind(failed, 'bogus'), failed, 'an unknown kind changes nothing');
});

test('a failed fetch shows its sentence (or the fallback) and offers Open a file; the echoed kind is never trusted', () => {
  const s0 = { ...IMPORT_INITIAL, kind: 'forward-ramp' };
  // The call itself threw (no result).
  assert.equal(importFetched(s0, 'lateral-ramp', null).fetchFailed, IMPORT_FETCH_FALLBACK);
  // The main process refused: it echoes the asked kind as given, which may not be a kind at all.
  const refused = importFetched(s0, 'lateral-ramp', { ok: false, kind: 'not-a-kind', error: "Download the file from the robot's /tuning page and open it here." });
  assert.equal(refused.kind, 'lateral-ramp');
  assert.equal(refused.fetchFailed, IMPORT_FETCH_FALLBACK);
  assert.deepEqual(refused.files, {});
  // A malformed answer: no sentence, a non-string text, a multi-line error.
  assert.equal(importFetched(s0, 'forward-ramp', { ok: false }).fetchFailed, IMPORT_FETCH_FALLBACK);
  assert.equal(importFetched(s0, 'forward-ramp', { ok: true, text: 42 }).fetchFailed, IMPORT_FETCH_FALLBACK);
  assert.equal(importFetched(s0, 'forward-ramp', 'garbage').fetchFailed, IMPORT_FETCH_FALLBACK);
  assert.equal(importFetched(s0, 'forward-ramp', { ok: false, error: 'First line.\nSecond line.' }).fetchFailed, 'First line.');
  // An asked kind that is not a kind changes nothing.
  assert.equal(importFetched(s0, 'bogus', null), s0);
});

test('a fetched file reads as the asked kind; one that does not read keeps the file picker offered', () => {
  const ok = importFetched(IMPORT_INITIAL, 'forward-ramp', { ok: true, kind: 'lateral-ramp', text: forwardText(), fileName: 'forward_ramp_2026.json' });
  assert.equal(ok.error, null);
  assert.equal(ok.fetchFailed, null);
  assert.equal(ok.files['forward-ramp'].name, 'forward_ramp_2026.json');
  assert.equal(ok.files['forward-ramp'].source, 'robot');
  assert.equal(ok.files['lateral-ramp'], undefined, 'filed under the asked kind, not the echoed one');
  const noName = importFetched(IMPORT_INITIAL, 'forward-ramp', { ok: true, kind: 'forward-ramp', text: forwardText() });
  assert.equal(noName.files['forward-ramp'].name, 'forward-ramp/latest.json');
  const wrong = importFetched(IMPORT_INITIAL, 'lateral-ramp', { ok: true, kind: 'lateral-ramp', text: forwardText() });
  assert.equal(wrong.error, 'This file is a forward ramp log, not a lateral ramp log.');
  assert.equal(wrong.fetchFailed, IMPORT_FETCH_FALLBACK);
  assert.deepEqual(wrong.files, {});
});

test('garbage files give one plain sentence and leave the loaded files alone', () => {
  const loaded = importOpened(IMPORT_INITIAL, 'forward-ramp', 'C:/logs/forward.json', forwardText());
  assert.equal(loaded.files['forward-ramp'].name, 'forward.json');
  assert.equal(loaded.files['forward-ramp'].source, 'file');
  for (const text of ['not json at all', '[1, 2, 3]', '{}', '{"hello": "world"}', '', '{"voltages": {"times": [0], "values": [12]}, "forwardEncPositions": []}']) {
    const s = importOpened(loaded, 'forward-ramp', 'bad.json', text);
    assert.ok(s.error && !s.error.includes('\n') && /\.$/.test(s.error), `one sentence for ${JSON.stringify(text)}: ${s.error}`);
    assert.equal(s.files['forward-ramp'], loaded.files['forward-ramp']);
  }
  assert.equal(importOpened(loaded, 'angular-ramp', 'f.json', forwardText()).error, 'This file is a forward ramp log, not an angular ramp log.');
});

test('kS and kV from the forward ramp carry into the lateral fit, which gives the plant lateralInPerTick', () => {
  let s = importOpened(IMPORT_INITIAL, 'forward-ramp', 'f.json', forwardText());
  s = importOpened(s, 'lateral-ramp', 'l.json', lateralText());
  const fwdFile = s.files['forward-ramp'].file;
  const probe = fitForward(fwdFile);
  const forward = fitForward(fwdFile, plateau(probe));
  assert.ok(forward.ok, forward.reason ?? '');
  rel(forward.kV, KV, 0.01, 'kV');
  rel(forward.kS, KS, 0.03, 'kS');
  const ff = carriedFeedforward(forward, {});
  assert.deepEqual(ff, { kS: forward.kS, kV: forward.kV, from: 'forward' });
  assert.match(carriedText(ff), /from the forward ramp file\.$/);
  const latFile = s.files['lateral-ramp'].file;
  const latProbe = fitLateral(latFile, ff, IN_PER_TICK);
  const lateral = fitLateral(latFile, ff, IN_PER_TICK, latProbe.suggestExclude);
  assert.ok(lateral.ok, lateral.reason ?? '');
  rel(lateral.lateralInPerTick, LATERAL, 0.01, 'lateralInPerTick');
  // The analyses Apply takes: RR's units, the order results, and the canonical inch values.
  const fa = forwardAnalysis(forward, { localizer: 'deadWheels3', inPerTick: IN_PER_TICK });
  assert.equal(fa.test, 'RAMP_FORWARD');
  assert.deepEqual(fa.values.map((v) => [v.key, v.units]), [['kS', 'V'], ['kV', 'V per tick/s']]);
  assert.deepEqual(fa.produces, ['kS', 'kV']);
  assert.equal(fa.canon['kS.V'], forward.kS);
  assert.equal(fa.canon['kV.Vin'], forward.kV / IN_PER_TICK);
  const la = lateralAnalysis(lateral);
  assert.equal(la.test, 'RAMP_LATERAL');
  assert.deepEqual(la.produces, ['lateralInPerTick']);
  assert.equal(la.values[0].value, lateral.lateralInPerTick);
  // The plots come from the fits: forward kS and kV against encoder velocity, lateral through the origin.
  assert.equal(forwardPlot(probe).model, 'line');
  assert.equal(lateralPlot(latProbe).model, 'origin');
});

test('without a forward file, kS and kV carry from earlier results or the code; with neither, the fits say what is missing', () => {
  const s = importOpened(IMPORT_INITIAL, 'lateral-ramp', 'l.json', lateralText());
  const known = { 'kS.V': KS, 'kV.Vin': KV / IN_PER_TICK, inPerTick: IN_PER_TICK };
  const ff = carriedFeedforward(null, known);
  assert.equal(ff.from, 'earlier');
  rel(ff.kV, KV, 1e-12);
  assert.match(carriedText(ff), /from earlier results or your code\.$/);
  assert.equal(carriedFeedforward(null, { 'kS.V': KS, 'kV.Vin': 0.2 }), null, 'kV in inches needs inPerTick');
  assert.match(carriedText(null), /^No kS and kV yet/);
  const none = fitLateral(s.files['lateral-ramp'].file, null, IN_PER_TICK);
  assert.equal(none.ok, false);
  assert.match(fitReason('lateral-ramp', none), /forward ramp/);
  const noPush = fitLateral(s.files['lateral-ramp'].file, ff, null);
  assert.match(noPush.reason, /forward push/);
  assert.equal(lateralAnalysis(none), null);
});

test('an angular file with both groups offers the choice; each group gives its own values', () => {
  const s = importOpened(IMPORT_INITIAL, 'angular-ramp', 'a.json', angularText());
  const ang = s.files['angular-ramp'].file;
  assert.deepEqual(angularGroupsOf(ang), ['driveEncoders', 'deadWheels']);
  assert.equal(angularGroupFor(ang, null, 'driveEncoders'), 'driveEncoders');
  assert.equal(angularGroupFor(ang, null, 'deadWheels3'), 'deadWheels');
  assert.equal(angularGroupFor(ang, null, null), 'driveEncoders');
  assert.equal(angularGroupFor(ang, 'deadWheels', 'driveEncoders'), 'deadWheels', "the student's choice wins");
  // One group only: the choice falls back to what the file has.
  const only = importOpened(IMPORT_INITIAL, 'angular-ramp', 'a.json', angularText({ deadWheels: false })).files['angular-ramp'].file;
  assert.deepEqual(angularGroupsOf(only), ['driveEncoders']);
  assert.equal(angularGroupFor(only, 'deadWheels', 'deadWheels3'), 'driveEncoders');

  // Drive encoders: kS, kV, and the track width from the spin itself.
  const deProbe = fitAngular(ang, 'driveEncoders', null);
  const de = fitAngular(ang, 'driveEncoders', null, { ff: plateau(deProbe.driveEncoders.feedforward), track: plateau(deProbe.driveEncoders.trackWidth) });
  assert.ok(de.driveEncoders.ok, de.driveEncoders.reason ?? '');
  assert.ok(de.spin.ok);
  const da = angularAnalysis(de, { localizer: 'driveEncoders', inPerTick: IN_PER_TICK });
  assert.deepEqual(da.values.map((v) => v.key), ['kS', 'kV', 'trackWidthTicks']);
  assert.deepEqual(da.produces, ['kS', 'kV', 'trackWidth']);
  rel(da.values[1].value, 0.0004, 0.01, 'kV');
  rel(da.values[2].value, 7000, 0.01, 'track width');
  assert.deepEqual(angularPlots(deProbe, 'driveEncoders').map((p) => p.id), ['angular.ff', 'angular.track']);

  // Dead wheels: the wheel positions, and the track width with kS and kV carried from a forward file.
  const forward = (() => {
    const f = importOpened(IMPORT_INITIAL, 'forward-ramp', 'f.json', forwardText(3)).files['forward-ramp'].file;
    return fitForward(f, plateau(fitForward(f)));
  })();
  const ff = carriedFeedforward(forward, {});
  const dwProbe = fitAngular(ang, 'deadWheels', ff);
  const dw = fitAngular(ang, 'deadWheels', ff, { track: plateau(dwProbe.deadWheels.trackWidth) });
  const wa = angularAnalysis(dw, { localizer: 'deadWheels3', inPerTick: IN_PER_TICK });
  assert.deepEqual(wa.values.map((v) => v.key), ['trackWidthTicks', 'par0YTicks', 'par1YTicks', 'perpXTicks']);
  assert.deepEqual(wa.produces, ['trackWidth', 'wheelPositions']);
  rel(wa.values[1].value, 3200, 0.005, 'par0');
  rel(wa.values[2].value, -3100, 0.005, 'par1');
  rel(wa.values[3].value, -1500, 0.005, 'perp');
  assert.equal(wa.canon.trackWidthIn, wa.values[0].value * IN_PER_TICK);
  assert.deepEqual(angularPlots(dwProbe, 'deadWheels3').map((p) => p.id), ['angular.wheel.0', 'angular.wheel.1', 'angular.wheel.2', 'angular.track']);
  // A Pinpoint's parallel pod is goBILDA's X offset: minus the slope (rrWheelPositionFields).
  const pa = angularAnalysis(dw, { localizer: 'pinpoint', inPerTick: IN_PER_TICK });
  assert.equal(pa.values.find((v) => v.key === 'parYTicks').value, -dw.deadWheels.par[0].ticks);
  // The OTOS has no wheel positions; without kS and kV the track width says what it needs, and the wheels still fit.
  assert.equal(rrDeadWheelLocalizer('otos', 2), null);
  const unfed = fitAngular(ang, 'deadWheels', null);
  assert.match(fitReason('angular-ramp', unfed), /forward ramp/);
  const ua = angularAnalysis(unfed, { localizer: 'deadWheels3', inPerTick: IN_PER_TICK });
  assert.deepEqual(ua.values.map((v) => v.key), ['par0YTicks', 'par1YTicks', 'perpXTicks']);
});

test('exclusions: the same mask is no change, and a new file drops its kind’s masks only', () => {
  let s = importOpened(IMPORT_INITIAL, 'forward-ramp', 'f.json', forwardText());
  s = importOpened(s, 'angular-ramp', 'a.json', angularText());
  s = importExclude(s, 'forward', [true, false, false]);
  s = importExclude(s, 'angular.track', [false, true]);
  assert.equal(importExclude(s, 'forward', [true, false, false]), s);
  const replaced = importOpened({ ...s, accepted: true }, 'forward-ramp', 'f2.json', forwardText(2));
  assert.equal(replaced.exclude.forward, undefined);
  assert.deepEqual(replaced.exclude['angular.track'], [false, true]);
  assert.equal(replaced.accepted, false);
  const removed = importRemove(replaced, 'angular-ramp');
  assert.equal(removed.files['angular-ramp'], undefined);
  assert.equal(removed.exclude['angular.track'], undefined);
  // A stale mask of another length is ignored by the fit (not an error).
  const f = replaced.files['forward-ramp'].file;
  assert.equal(fitForward(f, [true, true]).kV, fitForward(f).kV);
});

test('importFits: every loaded file at once, in test order, ready for Apply', () => {
  let s = importOpened(IMPORT_INITIAL, 'forward-ramp', 'f.json', forwardText());
  s = importOpened(s, 'lateral-ramp', 'l.json', lateralText());
  s = importOpened(s, 'angular-ramp', 'a.json', angularText({ driveEncoders: false }));
  const r = importFits(s, { inPerTick: IN_PER_TICK }, 'deadWheels3');
  assert.equal(r.feedforward.from, 'forward');
  assert.equal(r.group, 'deadWheels');
  assert.deepEqual(r.analyses.map((a) => a.test), ['RAMP_FORWARD', 'RAMP_LATERAL', 'RAMP_ANGULAR']);
  for (const a of r.analyses) {
    assert.equal(a.ok, true);
    assert.ok(a.values.every((v) => Number.isFinite(v.value) && v.estimator && v.units));
  }
});

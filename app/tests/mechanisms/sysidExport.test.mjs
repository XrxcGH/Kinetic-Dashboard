// Export for SysId (plan item 10 S25; MECHANISM-TOOLS-SPEC §4.4.5): tuning/characterize/sysidExport.ts on the simulator's
// W7 S21 known-truth fixtures (tests/fixtures/characterize/; synthetic).  Both name sets (AdvantageKit's, which ships, and
// WPILib's, UNVERIFIED and behind the developer flag) round trip through lib/wpilog.ts's readWpilog: entry names and
// types, the SI conversion, microsecond timestamps, sample counts, and the test-state strings.  Then the units refusals,
// the developer flag, and text checks of the panel's button and of files.ts's binary save.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWpilog, parseWpilogMetadata } from '../../src/lib/wpilog.ts';
import { preprocess, recordingFromTestSamples } from '../../src/tuning/characterize/preprocess.ts';
import {
  GAP_S,
  SYSID_STATES,
  SYSID_WPILIB_NAMES_FLAG,
  sysidEntryNames,
  sysidFileName,
  sysidNameSets,
  sysidScale,
  sysidState,
  sysidWpilibNamesOn,
  sysidWpilog,
} from '../../src/tuning/characterize/sysidExport.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIX = path.join(APP, 'tests', 'fixtures', 'characterize');
const fixture = (file) => JSON.parse(fs.readFileSync(path.join(FIX, file), 'utf8'));
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** The panel's prepared recordings for a Measure automatically session (ramp, step forward, step reverse). */
function session(mech, paramsPatch = {}) {
  const files = [`${mech}-measure-ramp-dt20.json`, `${mech}-measure-step-forward-dt20.json`, `${mech}-measure-step-reverse-dt20.json`];
  const cards = ['charQs', 'charDynF', 'charDynR'];
  const recs = files.map((file, i) => {
    const f = fixture(file);
    const p = { ...f.params, ...paramsPatch };
    return recordingFromTestSamples(cards[i], f.test, { columns: f.columns, rows: f.rows }, {
      type: p.type,
      units: p.units,
      ticksPerUnit: p.ticksPerUnit,
      calibration: p.calibration ?? null,
      limits: p.limits ?? null,
    });
  });
  const params = { ...fixture(files[0]).params, ...paramsPatch };
  return { params, prepared: preprocess(recs, { positionStep: 1 / params.ticksPerUnit }) };
}

/** A single-run flywheel (ramp then step), in the fixture's units or patched. */
function flywheel(paramsPatch = {}) {
  const recs = [
    ['charQs', fixture('flywheel-ramp-dt20.json')],
    ['charDynF', fixture('flywheel-step-dt20.json')],
  ].map(([id, f]) => {
    const p = { ...f.params, ...paramsPatch };
    return recordingFromTestSamples(id, f.test, { columns: f.columns, rows: f.rows }, { type: p.type, units: p.units, ticksPerUnit: p.ticksPerUnit, calibration: null, limits: null });
  });
  return preprocess(recs, {});
}

const byName = (file) => new Map(file.entries.map((e) => [e.name, e]));
const close = (a, b, tol = 1e-9, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg ?? ''} ${a} vs ${b}`);

/** Checks one export against its prepared samples: names, types, counts, states, SI values, and timestamps. */
function checkRoundTrip(prepared, out, { siPerUnit, positionUnits, velocityUnits, angle = false }) {
  const file = readWpilog(out.bytes);
  const entries = byName(file);
  assert.equal(file.entries.length, 4, 'four entries: the state and three doubles');
  const st = entries.get(out.names.state);
  const volts = entries.get(out.names.voltage);
  const posE = entries.get(out.names.position);
  const velE = entries.get(out.names.velocity);
  assert.ok(st && volts && posE && velE, 'every name is in the file');
  assert.equal(st.type, 'string');
  for (const e of [volts, posE, velE]) assert.equal(e.type, 'double');
  assert.equal(parseWpilogMetadata(volts.metadata).units, 'V');
  assert.equal(parseWpilogMetadata(posE.metadata).units, positionUnits);
  assert.equal(parseWpilogMetadata(velE.metadata).units, velocityUnits);
  assert.equal(parseWpilogMetadata(st.metadata).source, 'kinetic');

  // every sample, no decimation
  const all = prepared.flatMap((p) => p.samples);
  assert.equal(out.samples, all.length);
  assert.equal(out.skippedSamples, 0);
  assert.deepEqual(out.missing, { voltage: 0, position: 0, velocity: 0 }, 'the fixtures have every reading');
  assert.equal(st.records.length, all.length + out.closingNone);
  assert.equal(volts.records.length, all.length);
  assert.equal(posE.records.length, all.length);
  assert.equal(velE.records.length, all.length);

  // the state strings: only SysId's five, each sample's part by name, coasts and gaps as none
  for (const r of st.records) assert.ok(SYSID_STATES.includes(r.value), `state ${r.value}`);
  const sampleStates = all.map((s) => sysidState(s.part));
  // the closing none records sit at a time with no data record
  const dataTimes = new Set(volts.records.map((r) => r.us));
  const onSamples = st.records.filter((r) => dataTimes.has(r.us)).map((r) => r.value);
  assert.deepEqual(onSamples, sampleStates);
  for (const r of st.records.filter((x) => !dataTimes.has(x.us))) assert.equal(r.value, 'none', 'a closing record is none');
  for (const s of ['quasistatic-forward', 'quasistatic-reverse', 'dynamic-forward', 'dynamic-reverse', 'none']) {
    assert.ok(out.states[s] > 0, `${s} has samples`);
    assert.equal(onSamples.filter((x) => x === s).length, out.states[s]);
  }

  // SI values, sample by sample, at microsecond times; each recording after the first starts GAP_S after the last
  let k = 0;
  let prevEnd = -Infinity;
  for (const p of prepared) {
    const first = volts.records[k].us;
    if (k === 0) assert.equal(first, Math.round(p.samples[0].t * 1e6), 'the first recording keeps its own times');
    else assert.ok(first >= prevEnd + GAP_S * 1e6, 'later recordings start a gap after the one before');
    const shift = first - Math.round(p.samples[0].t * 1e6);
    for (const s of p.samples) {
      const us = volts.records[k].us;
      assert.ok(Number.isInteger(us), 'whole microseconds');
      assert.equal(us, Math.round(s.t * 1e6) + shift, 'time in microseconds');
      assert.equal(posE.records[k].us, us);
      assert.equal(velE.records[k].us, us);
      close(volts.records[k].value, s.appliedVolts, 1e-12, 'volts');
      close(posE.records[k].value, angle ? s.angleRad : s.position * siPerUnit, 1e-9, 'position');
      close(velE.records[k].value, s.windowVelocity * siPerUnit, 1e-9, 'velocity');
      k++;
    }
    prevEnd = volts.records[k - 1].us;
  }
  for (const e of [st, volts]) for (let i = 1; i < e.records.length; i++) assert.ok(e.records[i].us >= e.records[i - 1].us, 'in time order');
  assert.equal(out.firstUs, volts.records[0].us);
  assert.equal(out.lastUs, st.records.at(-1).us);
  return file;
}

// ------------------------------------------------------------------------------------------------ round trips

test('lift session, AdvantageKit names: SysIdTestState, inches to meters, every sample, microsecond times', () => {
  const { params, prepared } = session('lift');
  const scale = sysidScale({ type: 'lift', units: params.units, ticksPerUnit: params.ticksPerUnit });
  assert.ok(scale.ok);
  assert.equal(scale.scale.siPerUnit, 0.0254);
  const out = sysidWpilog(prepared, { nameSet: 'advantagekit', mechanism: 'Lift', motor: 'liftLeft', scale: scale.scale, type: 'lift' });
  assert.deepEqual(out.names, {
    state: '/RealOutputs/SysIdTestState',
    voltage: '/RealOutputs/Lift/Voltage',
    position: '/RealOutputs/Lift/Position',
    velocity: '/RealOutputs/Lift/Velocity',
  });
  const file = checkRoundTrip(prepared, out, { siPerUnit: 0.0254, positionUnits: 'm', velocityUnits: 'm/s' });
  assert.match(file.extraHeader, /advantagekit/);
  // a 30 in lift stays within about 0.8 m in SI
  const pos = byName(file).get(out.names.position).records.map((r) => r.value);
  assert.ok(Math.max(...pos) < 0.8 && Math.max(...pos) > 0.2, `lift travel in meters: ${Math.max(...pos)}`);
});

test('lift session, WPILib names (UNVERIFIED, developer flag): sysid-test-state-<mech> and <kind>-<motor>-<mech>', () => {
  const { params, prepared } = session('lift');
  const scale = sysidScale({ type: 'lift', units: params.units, ticksPerUnit: params.ticksPerUnit });
  const out = sysidWpilog(prepared, { nameSet: 'wpilib', mechanism: 'Lift', motor: 'liftLeft', scale: scale.scale, type: 'lift' });
  assert.deepEqual(out.names, {
    state: 'sysid-test-state-Lift',
    voltage: 'voltage-liftLeft-Lift',
    position: 'position-liftLeft-Lift',
    velocity: 'velocity-liftLeft-Lift',
  });
  const file = checkRoundTrip(prepared, out, { siPerUnit: 0.0254, positionUnits: 'm', velocityUnits: 'm/s' });
  assert.match(file.extraHeader, /wpilib/);
});

test('arm session: degrees to radians, and the position is the angle from horizontal (both name sets)', () => {
  const { params, prepared } = session('arm');
  const scale = sysidScale({ type: 'arm', units: params.units, ticksPerUnit: params.ticksPerUnit });
  assert.ok(scale.ok);
  close(scale.scale.siPerUnit, Math.PI / 180);
  assert.ok(prepared.every((p) => p.samples.every((s) => Number.isFinite(s.angleRad))), 'the arm fixtures have the Horizontal mark');
  for (const nameSet of ['advantagekit', 'wpilib']) {
    const out = sysidWpilog(prepared, { nameSet, mechanism: 'Arm', motor: 'arm', scale: scale.scale, type: 'arm' });
    const file = checkRoundTrip(prepared, out, { siPerUnit: Math.PI / 180, positionUnits: 'rad', velocityUnits: 'rad/s', angle: true });
    // the angle is the zeroed position less the Horizontal mark (356.275 ticks, 45° above zero)
    const first = byName(file).get(out.names.position).records[0].value;
    close(first, prepared[0].samples[0].position * (Math.PI / 180) - (356.275 / params.ticksPerUnit) * (Math.PI / 180), 1e-9, 'angle from horizontal');
  }
});

test('arm in ticks: the angle from horizontal and the velocity match the same arm in degrees', () => {
  const deg = session('arm');
  const tpd = deg.params.ticksPerUnit;
  const ticks = session('arm', { units: 'ticks', ticksPerUnit: 1 });
  const sDeg = sysidScale({ type: 'arm', units: 'deg', ticksPerUnit: tpd });
  const sTicks = sysidScale({ type: 'arm', units: 'ticks', ticksPerUnit: 1, ticksPerTurn: tpd * 360 });
  assert.ok(sDeg.ok && sTicks.ok);
  close(sDeg.scale.fromAngleRad, 1);
  const a = sysidWpilog(deg.prepared, { nameSet: 'advantagekit', mechanism: 'Arm', motor: 'arm', scale: sDeg.scale, type: 'arm' });
  const b = sysidWpilog(ticks.prepared, { nameSet: 'advantagekit', mechanism: 'Arm', motor: 'arm', scale: sTicks.scale, type: 'arm' });
  const fa = byName(readWpilog(a.bytes));
  const fb = byName(readWpilog(b.bytes));
  for (const key of ['position', 'velocity']) {
    const ra = fa.get(a.names[key]).records;
    const rb = fb.get(b.names[key]).records;
    assert.equal(rb.length, ra.length);
    for (let i = 0; i < ra.length; i++) close(rb[i].value, ra[i].value, 1e-9, `${key} ${i}`);
  }
});

test('flywheel: revolutions to radians, and ticks with the ticks per turn give the same file values', () => {
  const rev = flywheel();
  const ticks = flywheel({ units: 'ticks', ticksPerUnit: 1 });
  const sRev = sysidScale({ type: 'flywheel', units: 'rev', ticksPerUnit: 28 });
  const sTicks = sysidScale({ type: 'flywheel', units: 'ticks', ticksPerUnit: 1, ticksPerTurn: 28 });
  assert.ok(sRev.ok && sTicks.ok);
  close(sRev.scale.siPerUnit, 2 * Math.PI);
  close(sTicks.scale.siPerUnit, (2 * Math.PI) / 28);
  const a = sysidWpilog(rev, { nameSet: 'advantagekit', mechanism: 'Launcher', motor: 'launcher', scale: sRev.scale, type: 'flywheel' });
  const b = sysidWpilog(ticks, { nameSet: 'advantagekit', mechanism: 'Launcher', motor: 'launcher', scale: sTicks.scale, type: 'flywheel' });
  // a single ramp and step (no reverse step): checkRoundTrip needs all five states, so check the essentials here
  const fa = byName(readWpilog(a.bytes));
  const fb = byName(readWpilog(b.bytes));
  for (const key of ['position', 'velocity', 'voltage']) {
    const ra = fa.get(a.names[key]).records;
    const rb = fb.get(b.names[key]).records;
    assert.equal(ra.length, rev.flatMap((p) => p.samples).length);
    assert.equal(rb.length, ra.length);
    for (let i = 0; i < ra.length; i++) {
      assert.equal(rb[i].us, ra[i].us);
      close(rb[i].value, ra[i].value, 1e-9, key);
    }
  }
  assert.equal(parseWpilogMetadata(fa.get(a.names.velocity).metadata).units, 'rad/s');
  // the ramp's coast after the reverse ramp is none, and the step ends in its coast
  const states = fa.get(a.names.state).records.map((r) => r.value);
  assert.ok(states.includes('quasistatic-forward') && states.includes('quasistatic-reverse') && states.includes('dynamic-forward'));
  assert.ok(!states.includes('dynamic-reverse'));
});

test('a missing reading skips that one record and is counted; a recording that ends in a test gets a closing none', () => {
  const { params, prepared } = session('lift');
  const scale = sysidScale({ type: 'lift', units: params.units, ticksPerUnit: params.ticksPerUnit });
  // keep only the quasistatic forward samples of the ramp, and blank one position and one velocity
  const qf = prepared[0].samples.filter((s) => s.part === 'quasistatic-forward').map((s) => ({ ...s }));
  qf[5].position = NaN;
  qf[7].windowVelocity = NaN;
  qf[7].hubVelocity = NaN;
  qf[9].windowVelocity = NaN; // the hub's velocity stands in
  const cut = [{ ...prepared[0], samples: qf }];
  const out = sysidWpilog(cut, { nameSet: 'advantagekit', mechanism: 'Lift', motor: 'liftLeft', scale: scale.scale, type: 'lift' });
  assert.deepEqual(out.missing, { voltage: 0, position: 1, velocity: 1 });
  assert.equal(out.closingNone, 1);
  const f = byName(readWpilog(out.bytes));
  const st = f.get(out.names.state).records;
  assert.equal(st.length, qf.length + 1);
  assert.equal(st.at(-1).value, 'none');
  assert.equal(st.at(-1).us, st.at(-2).us + 1, 'the closing none is 1 µs after the last sample');
  assert.equal(f.get(out.names.position).records.length, qf.length - 1);
  const vel = f.get(out.names.velocity).records;
  assert.equal(vel.length, qf.length - 1);
  const at9 = vel.find((r) => r.us === Math.round(qf[9].t * 1e6));
  close(at9.value, qf[9].hubVelocity * 0.0254, 1e-9, 'the hub velocity stands in');
});

// ------------------------------------------------------------------------------------------------ units, names, flag

test('units: refusals in plain words, and lifts in ticks through the spool', () => {
  assert.equal(sysidScale({ type: 'arm', units: 'in', ticksPerUnit: 10 }).ok, false);
  const noTurn = sysidScale({ type: 'flywheel', units: 'ticks', ticksPerUnit: 1 });
  assert.equal(noTurn.ok, false);
  assert.match(noTurn.reason, /ticks per turn/);
  assert.match(noTurn.reason, /Devices step/);
  const noSpool = sysidScale({ type: 'lift', units: 'ticks', ticksPerUnit: 1, ticksPerTurn: 537.7 });
  assert.equal(noSpool.ok, false);
  assert.match(noSpool.reason, /spool diameter/);
  const spool = sysidScale({ type: 'lift', units: 'ticks', ticksPerUnit: 1, ticksPerTurn: 537.7, spoolDiameterIn: 1.5 });
  assert.ok(spool.ok);
  assert.equal(spool.scale.quantity, 'linear');
  close(spool.scale.siPerUnit, (Math.PI * 1.5 * 0.0254) / 537.7);
  const turret = sysidScale({ type: 'turret', units: 'deg', ticksPerUnit: 5 });
  assert.ok(turret.ok && turret.scale.positionUnits === 'rad');
});

test('names, states, file names, and the developer flag (off by default, on only for "1")', () => {
  assert.equal(sysidState('coast-forward'), 'none');
  assert.equal(sysidState(null), 'none');
  assert.equal(sysidState('dynamic-reverse'), 'dynamic-reverse');
  assert.deepEqual([...SYSID_STATES], ['quasistatic-forward', 'quasistatic-reverse', 'dynamic-forward', 'dynamic-reverse', 'none']);
  assert.equal(sysidEntryNames('advantagekit', 'Shooter', 'm').state, '/RealOutputs/SysIdTestState');
  assert.equal(sysidFileName('My Lift', 'advantagekit', '2026-12-05_10-00-00'), 'kinetic-My_Lift-sysid-2026-12-05_10-00-00.wpilog');
  assert.equal(sysidFileName('Lift', 'wpilib', 's'), 'kinetic-Lift-sysid-wpilib-s.wpilog');
  assert.equal(SYSID_WPILIB_NAMES_FLAG, 'kinetic.dev.sysidWpilibNames');
  const store = (v) => ({ getItem: (k) => (k === SYSID_WPILIB_NAMES_FLAG ? v : null) });
  assert.equal(sysidWpilibNamesOn(undefined), false);
  assert.equal(sysidWpilibNamesOn(store(null)), false);
  assert.equal(sysidWpilibNamesOn(store('true')), false);
  assert.equal(sysidWpilibNamesOn(store('1')), true);
  assert.equal(sysidWpilibNamesOn({ getItem: () => { throw new Error('denied'); } }), false);
  assert.deepEqual(sysidNameSets(false), ['advantagekit']);
  assert.deepEqual(sysidNameSets(true), ['advantagekit', 'wpilib']);
});

// ------------------------------------------------------------------------------------------------ text checks

test('the panel: Export for SysId sits next to Export CSV, saves a .wpilog, and never shows the developer flag', () => {
  const src = read('src/pages/mechanisms/CharacterizePanel.tsx');
  const csv = src.indexOf('/> Export CSV');
  const sysid = src.indexOf('/> Export for SysId');
  assert.ok(csv > 0 && sysid > csv && sysid - csv < 400, 'the button follows Export CSV in the same actions row');
  assert.match(src, /data-mech-char-sysid/);
  assert.match(src, /saveBinaryFile\(file, out\.bytes, \[\{ name: 'WPILOG', extensions: \['wpilog'\] \}\]\)/);
  assert.match(src, /sysidNameSets\(sysidWpilibNamesOn\(globalThis\.localStorage\)\)/);
  assert.doesNotMatch(src, /kinetic\.dev\.sysidWpilibNames/, 'the flag name is not in the UI');
  const code = src
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('//'))
    .join(' ');
  assert.doesNotMatch(code, /WPILib|'wpilib'/, 'no visible mention of the unverified set (comments aside)');
});

test('files.ts carries the binary save of item/interop2 (browserDownloadBytes, saveBinaryFile, openBinaryFile) after openTextFile', () => {
  const src = read('src/lib/files.ts');
  const order = ['export async function openTextFile', 'export function browserDownloadBytes', 'export async function saveBinaryFile', 'export async function openBinaryFile', 'export function fileStamp'];
  let at = -1;
  for (const s of order) {
    const i = src.indexOf(s);
    assert.ok(i > at, `${s} in order`);
    at = i;
  }
  assert.match(src, /native\.fs\.writeBinary\(path, bytes\)/);
});

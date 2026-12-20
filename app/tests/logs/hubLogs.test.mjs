// Hub data logs (datalog-lite, src/pages/logs/hubLogs.ts): the find output read, the kind a WPILOG header names (JSON or
// key=value; auto, teleop, pit, tuning) and kind pairing (the last TELEOP before the next AUTO, within 900 s; pit and
// tuning never pair), the AUTO and TELEOP phase from a file name for files with no kind, no-kind match pairing (same
// folder, AUTO just before TELEOP, within the season's TELEOP plus the transition window),
// newest-first rows, the 32 MB cap, one recording per match (AUTO, gap, TELEOP on one timeline, one topics list, OpMode
// runs so the replay bar has its AUTO, TELEOP, and ENDGAME bands), and the wiring in UsbLogs.tsx and RobotLog.tsx.
// Run through the memory guard (tools/lanes/memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seasonTiming } from '../../shared/season.ts';
import { phaseBands } from '../../src/robot/events.ts';
import { phaseJumps, recordingPhaseMarks } from '../../src/field/3d/phaseSource.ts';
import { WpilogWriter } from '../../src/lib/wpilog.ts';
import { wpilogToRecording } from '../../src/pages/logs/recording.ts';
import {
  DATA_LOG_FIND_CMD, DATA_LOG_HEADER_BYTES, DATA_LOG_MAX_BYTES, KIND_PAIR_LIMIT_S, MAX_TRANSITION_S, dataLogBase, dataLogKind,
  dataLogKindFromHex, dataLogPhase, dataLogRows, filePhase, kindStartGapMs, matchName, mergeMatch, pairWindowMs, parseDataLogFind,
  rowTime, tooLargeToOpen, transitionGapMs, wpilogExtraHeader, withLogKinds, withOpModeRun,
} from '../../src/pages/logs/hubLogs.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const TIMING = seasonTiming(JSON.parse(read('shared/seasons/ftc-2026-biobuzz.season.json')));

const DIR = '/sdcard/FIRST/logs/';
const file = (name, modifiedS, size = 1000, dir = DIR) => ({ path: `${dir}${name}`, name, size, modified: modifiedS * 1000 });
const summary = (rows) => rows.map((r) => (r.kind === 'match' ? `${r.auto.name}+${r.teleop.name}` : r.file.name));
/** A listed data log whose header names `logKind`. */
const kfile = (name, modifiedS, logKind, dir = DIR) => ({ ...file(name, modifiedS, 1000, dir), logKind });
/** The hex DATA_LOG_FIND_CMD prints for a data log whose WPILOG extra header is `extra`. */
const headerHex = (extra) => Buffer.from(new WpilogWriter(extra).toBytes().subarray(0, DATA_LOG_HEADER_BYTES)).toString('hex');

test('a file name gives its phase: auto or teleop, any case and spelling; both or neither is none', () => {
  for (const n of ['Auto_1.wpilog', 'RedLeftAUTO.wpilog', 'autonomous-2026.WPILOG', '/sdcard/x/auto.wpilog']) assert.equal(dataLogPhase(n), 'auto', n);
  for (const n of ['TeleOp_1.wpilog', 'MainTELEOP.wpilog', 'tele-op.wpilog', 'Tele_Op 3.wpilog']) assert.equal(dataLogPhase(n), 'teleop', n);
  for (const n of ['log_0001.wpilog', 'AutoThenTeleOp.wpilog', 'telemetry.wpilog']) assert.equal(dataLogPhase(n), null, n);
  assert.equal(dataLogBase('C:\\logs\\Auto_1.wpilog'), 'Auto_1');
  assert.equal(matchName('/a/Auto_1.wpilog', 'TeleOp_1.WPILOG'), 'Auto_1 + TeleOp_1');
});

test('the find output: stat lines are timed to the second, "?" lines give folders to list, other lines are skipped', () => {
  const text = [
    '1765800000 2048 /sdcard/FIRST/team/logs/Auto 1.wpilog\r',
    '1765800150 4096 /sdcard/FIRST/team/logs/TeleOp_1.wpilog',
    '? ? /sdcard/FIRST/old/run.wpilog',
    '? ? /sdcard/FIRST/old/run2.wpilog',
    '1765800000 10 /sdcard/FIRST/team/logs/Auto 1.wpilog', // the same path again
    '1765800000 10 /data/local/tmp/x.wpilog', // outside /sdcard/
    '1765800000 10 /sdcard/FIRST/../x.wpilog', // never pulled
    '1765800000 10 /sdcard/FIRST/notes.txt',
    'find: /sdcard/Android/data: Permission denied',
    '',
  ].join('\n');
  const r = parseDataLogFind(text);
  assert.deepEqual(r.files, [
    { path: '/sdcard/FIRST/team/logs/Auto 1.wpilog', name: 'Auto 1.wpilog', size: 2048, modified: 1765800000000 },
    { path: '/sdcard/FIRST/team/logs/TeleOp_1.wpilog', name: 'TeleOp_1.wpilog', size: 4096, modified: 1765800150000 },
  ]);
  assert.deepEqual(r.dirs, ['/sdcard/FIRST/old/']);
  // a doubled slash after the start folder (some toybox builds) is the same path
  assert.deepEqual(parseDataLogFind('1765800000 10 /sdcard//FIRST/a/Auto.wpilog').files.map((f) => f.path), ['/sdcard/FIRST/a/Auto.wpilog']);
  // the command is a constant, read-only, and looks under /sdcard/ only
  assert.match(DATA_LOG_FIND_CMD, /^find \/sdcard\/ -maxdepth \d+ -type f -iname '\*\.wpilog'/);
  assert.ok(DATA_LOG_FIND_CMD.includes(`od -A n -t x1 -v -N ${DATA_LOG_HEADER_BYTES} "$f"`), 'only the header is read on the device');
  assert.doesNotMatch(DATA_LOG_FIND_CMD, /\brm\b|\bmv\b|>\s*\/sdcard/);
});

test('pairing: AUTO then TELEOP in one folder within TELEOP plus the transition window; newest first; each file once', () => {
  assert.equal(pairWindowMs(120), (120 + 60 + 60) * 1000);
  assert.equal(pairWindowMs(Number.NaN), pairWindowMs(120));
  const files = [
    file('Auto_1.wpilog', 1000),
    file('TeleOp_1.wpilog', 1000 + 140), // a match: 140 s apart
    file('Auto_2.wpilog', 5000),
    file('TeleOp_2.wpilog', 5000 + 400), // too far apart: two rows
    file('Auto_3.wpilog', 9000),
    file('Practice.wpilog', 9010), // another data log between them: no pair
    file('TeleOp_3.wpilog', 9100),
    file('TeleOp_4.wpilog', 12000),
    file('Auto_4.wpilog', 12050), // TELEOP before AUTO: no pair
    file('Auto_5.wpilog', 15000),
    file('TeleOp_5.wpilog', 15100, 1000, '/sdcard/FIRST/other/'), // another folder: no pair
  ];
  const rows = dataLogRows([...files, files[0]], TIMING.teleopS);
  assert.deepEqual(summary(rows), [
    'TeleOp_5.wpilog',
    'Auto_5.wpilog',
    'Auto_4.wpilog',
    'TeleOp_4.wpilog',
    'TeleOp_3.wpilog',
    'Practice.wpilog',
    'Auto_3.wpilog',
    'TeleOp_2.wpilog',
    'Auto_2.wpilog',
    'Auto_1.wpilog+TeleOp_1.wpilog',
  ]);
  for (let i = 1; i < rows.length; i++) assert.ok(rowTime(rows[i - 1]) >= rowTime(rows[i]), 'newest first');
  assert.equal(rows.at(-1).kind, 'match');
  assert.equal(rows.find((r) => r.kind === 'single' && r.file.name === 'Auto_2.wpilog').phase, 'auto');
  // two AUTO files then one TELEOP: the second AUTO (just before it) pairs
  const two = dataLogRows([file('Auto_a.wpilog', 100), file('Auto_b.wpilog', 150), file('TeleOp_c.wpilog', 290)], 120);
  assert.deepEqual(summary(two), ['Auto_b.wpilog+TeleOp_c.wpilog', 'Auto_a.wpilog']);
  // only .wpilog files are rows
  assert.deepEqual(dataLogRows([file('robotControllerLog.txt', 1)], 120), []);
});

test('a header names its kind: JSON "kind" or a kind=value pair, any case; anything else is no kind', () => {
  assert.equal(dataLogKind('{"kind":"AUTO","robot":"x"}'), 'auto');
  assert.equal(dataLogKind('{"Kind":" TeleOp "}'), 'teleop');
  assert.equal(dataLogKind('kind=pit'), 'pit');
  assert.equal(dataLogKind('robot=x; Kind = Tuning'), 'tuning');
  assert.equal(dataLogKind('robot=x kind="teleop" season=2026'), 'teleop');
  assert.equal(dataLogKind('a=1,kind=auto&b=2'), 'auto');
  for (const h of ['', '   ', 'kind=match', 'mykind=auto', 'kind:auto', '{"kind":"auto"', '["kind=auto"]', '{"kind":1}', '{"type":"auto"}', '"kind=auto"']) {
    assert.equal(dataLogKind(h), null, JSON.stringify(h));
  }
});

test('the header is read from the first bytes only; a malformed header names no kind', () => {
  assert.equal(wpilogExtraHeader(new WpilogWriter('kind=auto').toBytes()), 'kind=auto');
  assert.equal(dataLogKindFromHex(headerHex('{"kind":"teleop"}')), 'teleop');
  assert.equal(dataLogKindFromHex(headerHex('')), null, 'no extra header');
  assert.equal(dataLogKindFromHex(headerHex(`kind=auto ${'x'.repeat(DATA_LOG_HEADER_BYTES)}`)), null, 'longer than the bytes read');
  const good = headerHex('kind=auto');
  assert.equal(dataLogKindFromHex(Buffer.from('NOTLOG\x00\x01\x09\x00\x00\x00kind=auto').toString('hex')), null, 'not WPILOG');
  assert.equal(dataLogKindFromHex(`${good.slice(0, 12)}0002${good.slice(16)}`), null, 'another version');
  assert.equal(dataLogKindFromHex(good.slice(0, 30)), null, 'cut off inside the header');
  assert.equal(dataLogKindFromHex(good.slice(1)), null, 'odd hex');
  assert.equal(dataLogKindFromHex(`${good.slice(0, -2)}zz`), null, 'not hex');
  assert.equal(dataLogKindFromHex(`${good.slice(0, 24)}ff${good.slice(26)}`), null, 'not UTF-8');
  const text = [
    '1765800000 2048 /sdcard/FIRST/logs/log_0001.wpilog',
    `h ${headerHex('kind=auto')} /sdcard/FIRST/logs/log_0001.wpilog`,
    '1765800150 4096 /sdcard/FIRST/logs/log_0002.wpilog\r',
    `h ${headerHex('{"kind":"TELEOP"}')} /sdcard/FIRST/logs/log_0002.wpilog\r`,
    '1765800300 10 /sdcard/FIRST/logs/log_0003.wpilog',
    'h  /sdcard/FIRST/logs/log_0003.wpilog', // od could not read it
    '? ? /sdcard/FIRST/old/run.wpilog',
    `h ${headerHex('kind=pit')} /sdcard/FIRST/old/run.wpilog`,
    `h ${headerHex('kind=auto')} /sdcard/FIRST/../x.wpilog`, // never pulled
  ].join('\n');
  const r = parseDataLogFind(text);
  assert.deepEqual(r.files.map((f) => f.name), ['log_0001.wpilog', 'log_0002.wpilog', 'log_0003.wpilog']);
  assert.deepEqual(r.dirs, ['/sdcard/FIRST/old/']);
  assert.deepEqual([...r.kinds], [
    ['/sdcard/FIRST/logs/log_0001.wpilog', 'auto'],
    ['/sdcard/FIRST/logs/log_0002.wpilog', 'teleop'],
    ['/sdcard/FIRST/old/run.wpilog', 'pit'],
  ]);
  const listed = withLogKinds([...r.files, file('run.wpilog', 1765800400, 10, '/sdcard/FIRST/old/')], r.kinds);
  assert.deepEqual(listed.map((f) => f.logKind), ['auto', 'teleop', null, 'pit']);
  assert.deepEqual(summary(dataLogRows(listed, 120, 30)), ['run.wpilog', 'log_0003.wpilog', 'log_0001.wpilog+log_0002.wpilog']);
});

test('kind pairing: AUTO with the TELEOP after it, never by file name; the phase comes from the kind', () => {
  // the names say nothing (or the opposite); the header kinds decide
  const rows = dataLogRows([kfile('log_a.wpilog', 1000, 'auto'), kfile('Auto_b.wpilog', 1150, 'teleop')], 120, 30);
  assert.deepEqual(summary(rows), ['log_a.wpilog+Auto_b.wpilog']);
  assert.equal(filePhase(kfile('Auto_b.wpilog', 0, 'teleop')), 'teleop');
  assert.equal(filePhase(kfile('TeleOp_c.wpilog', 0, 'auto')), 'auto');
  assert.equal(filePhase({ ...file('Auto_d.wpilog', 0), logKind: null }), 'auto', 'no kind: the name rule');
  // TELEOP before AUTO, or another folder: no pair
  const apart = dataLogRows([
    kfile('log_1.wpilog', 1000, 'teleop'),
    kfile('log_2.wpilog', 1100, 'auto'),
    kfile('log_3.wpilog', 1200, 'teleop', '/sdcard/FIRST/other/'),
  ], 120, 30);
  assert.ok(apart.every((r) => r.kind === 'single'));
  assert.deepEqual(apart.map((r) => r.phase), ['teleop', 'auto', 'teleop']);
});

test('kind pairing: of several TELEOP files before the next AUTO, the last one pairs', () => {
  const rows = dataLogRows([
    kfile('log_1.wpilog', 1000, 'auto'),
    kfile('log_2.wpilog', 1150, 'teleop'),
    kfile('log_3.wpilog', 1300, 'teleop'),
    kfile('log_4.wpilog', 1450, 'teleop'),
    kfile('log_5.wpilog', 2000, 'auto'),
    kfile('log_6.wpilog', 2150, 'teleop'), // after the next AUTO: that AUTO's
  ], 120, 30);
  assert.deepEqual(summary(rows), ['log_5.wpilog+log_6.wpilog', 'log_1.wpilog+log_4.wpilog', 'log_3.wpilog', 'log_2.wpilog']);
  // two AUTO files then one TELEOP: the TELEOP starts after the next AUTO, so only the second AUTO pairs
  const two = dataLogRows([kfile('a.wpilog', 100, 'auto'), kfile('b.wpilog', 150, 'auto'), kfile('c.wpilog', 290, 'teleop')], 120, 30);
  assert.deepEqual(summary(two), ['b.wpilog+c.wpilog', 'a.wpilog']);
});

test('kind pairing: the TELEOP file starts at most 900 s after the AUTO file starts', () => {
  assert.equal(KIND_PAIR_LIMIT_S, 900);
  // starts: last write minus the season's length (AUTO 30 s, TELEOP 120 s), so 990 s between last writes is 900 s
  assert.equal(kindStartGapMs(file('a', 1000), file('t', 1990), 120, 30), 900_000);
  assert.equal(kindStartGapMs(file('a', 1000), file('t', 1990), Number.NaN, Number.NaN), 900_000);
  const at = (s) => dataLogRows([kfile('log_a.wpilog', 1000, 'auto'), kfile('log_t.wpilog', 1000 + s, 'teleop')], 120, 30);
  assert.equal(at(990)[0].kind, 'match');
  assert.deepEqual(summary(at(991)), ['log_t.wpilog', 'log_a.wpilog']);
  // a TELEOP past the limit leaves the last one within it to pair
  const rows = dataLogRows([kfile('log_a.wpilog', 1000, 'auto'), kfile('log_t1.wpilog', 1200, 'teleop'), kfile('log_t2.wpilog', 2500, 'teleop')], 120, 30);
  assert.deepEqual(summary(rows), ['log_t2.wpilog', 'log_a.wpilog+log_t1.wpilog']);
  // a longer season TELEOP moves the TELEOP start earlier
  assert.equal(dataLogRows([kfile('log_a.wpilog', 1000, 'auto'), kfile('log_t.wpilog', 2050, 'teleop')], 180, 30)[0].kind, 'match');
});

test('pit and tuning files are listed but never pair, and do not stop a pair around them', () => {
  const rows = dataLogRows([
    kfile('log_1.wpilog', 1000, 'auto'),
    kfile('Auto_pit.wpilog', 1050, 'pit'),
    kfile('TeleOp_tune.wpilog', 1100, 'tuning'),
    kfile('log_2.wpilog', 1200, 'teleop'),
    kfile('log_3.wpilog', 3000, 'auto'),
    kfile('log_4.wpilog', 3100, 'pit'),
    kfile('log_5.wpilog', 3200, 'tuning'),
  ], 120, 30);
  assert.deepEqual(summary(rows), ['log_5.wpilog', 'log_4.wpilog', 'log_3.wpilog', 'log_1.wpilog+log_2.wpilog', 'TeleOp_tune.wpilog', 'Auto_pit.wpilog']);
  const phase = (n) => rows.find((r) => r.kind === 'single' && r.file.name === n).phase;
  assert.equal(phase('Auto_pit.wpilog'), null, 'a pit file gets no phase, whatever its name');
  assert.equal(phase('TeleOp_tune.wpilog'), null);
  assert.equal(phase('log_3.wpilog'), 'auto');
});

test('mixed: files with a kind pair by kind, files without one by name and time, never one with the other', () => {
  const rows = dataLogRows([
    file('Auto_1.wpilog', 1000),
    file('TeleOp_1.wpilog', 1140), // no kind on either: the timing rule
    kfile('log_k1.wpilog', 2000, 'auto'),
    file('TeleOp_2.wpilog', 2140), // no kind: never a kind AUTO's
    file('Auto_3.wpilog', 4000),
    kfile('log_k2.wpilog', 4140, 'teleop'), // a kind TELEOP: never a name AUTO's
    file('Auto_5.wpilog', 6000),
    kfile('log_k3.wpilog', 6010, 'pit'), // a data log between them: no pair
    file('TeleOp_5.wpilog', 6100),
    { ...file('Auto_6.wpilog', 8000), logKind: null }, // null is no kind too
    { ...file('TeleOp_6.wpilog', 8100), logKind: null },
  ], 120, 30);
  assert.deepEqual(summary(rows), [
    'Auto_6.wpilog+TeleOp_6.wpilog',
    'TeleOp_5.wpilog',
    'log_k3.wpilog',
    'Auto_5.wpilog',
    'log_k2.wpilog',
    'Auto_3.wpilog',
    'TeleOp_2.wpilog',
    'log_k1.wpilog',
    'Auto_1.wpilog+TeleOp_1.wpilog',
  ]);
});

test('a malformed header falls back to the timing rule', () => {
  const text = [
    '1000 10 /sdcard/FIRST/logs/Auto_1.wpilog',
    `h ${headerHex('{"kind":"auto"')} /sdcard/FIRST/logs/Auto_1.wpilog`, // JSON cut off
    '1140 10 /sdcard/FIRST/logs/TeleOp_1.wpilog',
    'h 4e4f544c4f47 /sdcard/FIRST/logs/TeleOp_1.wpilog', // not WPILOG
  ].join('\n');
  const r = parseDataLogFind(text);
  assert.equal(r.kinds.size, 0);
  assert.deepEqual(summary(dataLogRows(withLogKinds(r.files, r.kinds), 120, 30)), ['Auto_1.wpilog+TeleOp_1.wpilog']);
});

test('the 32 MB cap: a larger file is too large to open', () => {
  assert.equal(DATA_LOG_MAX_BYTES, 32 * 1024 * 1024);
  assert.equal(tooLargeToOpen({ size: DATA_LOG_MAX_BYTES }), false);
  assert.equal(tooLargeToOpen({ size: DATA_LOG_MAX_BYTES + 1 }), true);
});

test('the transition gap: TELEOP start minus AUTO end, held to 0 to MAX_TRANSITION_S', () => {
  assert.equal(transitionGapMs(100_000, 240_000, 130_000), 10_000);
  assert.equal(transitionGapMs(100_000, 200_000, 130_000), 0);
  assert.equal(transitionGapMs(100_000, 900_000, 10_000), MAX_TRANSITION_S * 1000);
  assert.equal(transitionGapMs(Number.NaN, 1, 1), 0);
});

/** A data log as WPILOG bytes: Pose and Score doubles every 0.5 s for `lengthS`, plus `only` written once at the start. */
function wpilog(lengthS, only, extra = {}) {
  const w = new WpilogWriter('test');
  const pose = w.start('Field/Robot', 'double[]');
  const score = w.start('Score', 'double');
  const own = w.start(only, 'double');
  w.append(own, 1, 0);
  for (let us = 0; us <= lengthS * 1e6; us += 500_000) {
    w.append(pose, [us / 1e6, 0, 0], us);
    w.append(score, us / 1e6, us);
  }
  for (const [name, values] of Object.entries(extra)) {
    const id = w.start(name, 'string');
    for (const [s, v] of values) w.append(id, v, s * 1e6);
  }
  return w.toBytes();
}

test('a match opens as one recording: AUTO, the gap, TELEOP; one topics list; AUTO, TELEOP, and ENDGAME bands and jumps', () => {
  const auto = wpilogToRecording('Auto_1.wpilog', wpilog(30, 'AutoOnly'));
  const teleop = wpilogToRecording('TeleOp_1.wpilog', wpilog(120, 'TeleOnly'));
  // AUTO last written at 1000 s; TELEOP (120 s long) last written 8 s of gap + 120 s later
  const rec = mergeMatch(auto, teleop, { autoModified: 1_000_000, teleopModified: 1_128_000 });
  assert.equal(rec.name, 'Auto_1 + TeleOp_1');
  const topicMsgs = rec.entries.filter((e) => e.m.t === 'topics');
  assert.equal(topicMsgs.length, 1, 'one topics message, so TELEOP never hides an AUTO topic');
  assert.deepEqual(topicMsgs[0].m.topics.map((t) => t.name).sort(), ['AutoOnly', 'Field/Robot', 'Score', 'TeleOnly']);
  const opmodes = rec.entries.filter((e) => e.m.t === 'opmodes');
  assert.equal(opmodes.length, 1);
  assert.deepEqual(opmodes[0].m.list.map((o) => `${o.name}:${o.flavor}`), ['Auto_1:AUTONOMOUS', 'TeleOp_1:TELEOP']);
  for (let i = 1; i < rec.entries.length; i++) assert.ok(rec.entries[i].lt >= rec.entries[i - 1].lt, 'time order');
  const t0 = rec.entries[0].lt;
  const runs = rec.entries.filter((e) => e.m.t === 'opmodeState').map((e) => `${e.m.name ?? '-'}:${e.m.state}@${(e.lt - t0) / 1000}`);
  assert.deepEqual(runs, ['Auto_1:RUNNING@0', '-:STOPPED@30', 'TeleOp_1:RUNNING@38', '-:STOPPED@158']);
  assert.equal(rec.durationMs, 158_000);
  // a TELEOP value moved with its message time
  const last = rec.entries.at(-2);
  assert.equal(last.m.t, 'values');
  assert.equal(last.m.ts, last.lt);
  const phases = recordingPhaseMarks(rec, TIMING);
  assert.equal(phases.source, 'opmode');
  const bands = phaseBands(phases.marks, rec.durationMs / 1000);
  assert.deepEqual(bands.map((b) => `${b.label}:${b.start}-${b.end}`), ['AUTO:0-30', 'TELEOP:38-138', 'ENDGAME:138-158']);
  const jumps = phaseJumps(bands, TIMING);
  assert.deepEqual(jumps, { auto: [0], teleop: [38], endgame: [138] });
  assert.deepEqual(rec.wpilog.kept.sort(), ['AutoOnly', 'Field/Robot', 'Score', 'TeleOnly']);
});

test('a Match/Phase entry in the files still wins; marks move with TELEOP', () => {
  const auto = wpilogToRecording('Auto_1.wpilog', wpilog(30, 'A', { 'Match/Phase': [[0, 'auto']] }));
  const tele = wpilogToRecording('TeleOp_1.wpilog', wpilog(120, 'B', { 'Match/Phase': [[0, 'teleop'], [100, 'endgame']] }));
  tele.marks.push({ kind: 'note', label: 'here', lt: tele.entries[0].lt + 5000, t: 5 });
  const rec = mergeMatch(auto, tele, { autoModified: 0, teleopModified: 0 }); // clocks that disagree: no gap
  const phases = recordingPhaseMarks(rec, TIMING);
  assert.equal(phases.source, 'matchPhase');
  assert.deepEqual(phases.marks.map((m) => `${m.label}@${m.t}`), ['AUTO@0', 'TELEOP@30', 'ENDGAME@130']);
  assert.deepEqual(rec.marks.map((m) => `${m.label}@${m.t}`), ['here@35']);
});

test('a single file gets its OpMode run from its name; a file with runs, or without a phase, is unchanged', () => {
  const tele = wpilogToRecording('TeleOp_9.wpilog', wpilog(10, 'X'));
  const one = withOpModeRun(tele, dataLogPhase(tele.name));
  assert.equal(one.entries[0].m.t, 'topics');
  assert.deepEqual(one.entries[1].m, { t: 'opmodes', list: [{ name: 'TeleOp_9', group: '', flavor: 'TELEOP' }] });
  assert.equal(one.entries[2].m.t, 'opmodeState');
  assert.equal(one.entries.at(-1).m.state, 'STOPPED');
  assert.equal(one.durationMs, tele.durationMs);
  assert.equal(recordingPhaseMarks(one, TIMING).source, 'opmode');
  assert.equal(withOpModeRun(tele, null) === tele, true);
  assert.equal(withOpModeRun(one, 'teleop') === one, true);
});

test('UsbLogs lists data logs first through the find command and opens them through the WPILOG import', () => {
  const usb = read('src/pages/logs/UsbLogs.tsx');
  // The list itself is the robot files service's USB robot-log list (robot/files usbLogs; plan item 12 P1).
  const files = read('src/robot/files/kinetic.ts');
  assert.match(files, /native\.adb\.shell\(DATA_LOG_FIND_CMD, serial\)/);
  assert.match(usb, /await robotFiles\(\)\.usbLogs\(s\)/);
  assert.match(usb, /setFiles\(\[\.\.\.rows, \.\.\.rest\.map/, 'data logs head the list');
  assert.match(usb, /dataLogRows\(data, timing\.teleopS, timing\.autoS\)/);
  assert.match(files, /return withLogKinds\(out, found\.kinds\);/, 'each listed data log carries its header kind');
  assert.match(usb, /withOpModeRun\(await readDataLog\(f\), f\.phase \?\? null\)/, 'a single file gets its phase from its row');
  assert.doesNotMatch(usb, /dataLogPhase\(/);
  assert.match(usb, /wpilogToRecording\(f\.name, await native\.fs\.readBinary\(local\)\)/, 'a data log is never opened as text');
  assert.match(usb, /mergeMatch\(await readDataLog\(a\), await readDataLog\(t\)/);
  assert.match(usb, /await beginReplay\(rec, replayPage\)/, 'from the 3D page it replays there');
  assert.match(usb, /const big = tooLargePart\(f\);\s*if \(big\) \{\s*notify\(tooLargeText\(big\), 'warn'/, 'too large is said before any pull');
  assert.match(usb, /data: 'Data log', pair: 'AUTO \+ TELEOP'/);
  const robot = read('src/pages/logs/RobotLog.tsx');
  assert.match(robot, /if \(navParams\.source !== 'usb' \|\| consumedUsbNav === navParams\) return;/);
  assert.match(robot, /replayOn=\{replayOn\}/);
});

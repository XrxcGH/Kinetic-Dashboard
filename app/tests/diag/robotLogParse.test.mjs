// pages/logs/robotLogParse.ts and savedSearches.ts: line levels in every logcat form Kinetic reads, times across
// midnight and New Year, OpMode runs (Kinetic's [opmode] lines, the simulator's I/opmode lines, names with a colon),
// search hits, the severity, run, and time filters, the jump to a robot time, and the saved-search list.
// Fixture: tests/fixtures/logs/rc-synthetic.txt (made-up lines, no real robot log).  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_SEVERITIES,
  filterLines,
  findHits,
  formatStamp,
  lineLevel,
  nearestLineAt,
  parsePrefix,
  parseRobotLog,
  parseStampInput,
  resolveTimeWindow,
  robotWallAt,
  runKey,
  runLabel,
  runMarker,
  scopeLines,
  severityCounts,
  splitRuns,
  stepHit,
  viewWindow,
} from '../../src/pages/logs/robotLogParse.ts';
import {
  addSavedSearch,
  DEFAULT_SAVED_SEARCHES,
  isDefaultList,
  isSavedSearch,
  MAX_SAVED_SEARCHES,
  normalizeSavedSearches,
  removeSavedSearch,
} from '../../src/pages/logs/savedSearches.ts';

const FIXTURE = readFileSync(new URL('../fixtures/logs/rc-synthetic.txt', import.meta.url), 'utf8');
const lines = parseRobotLog(FIXTURE);
const sev = (...s) => new Set(s);

// The simulator's own log form (KineticSim's LogSink, and the synthetic match log of SimFiles).
const SIM_LOG = [
  '11-30 23:59:58.000 I/opmode: Driver TeleOp: INIT',
  '11-30 23:59:58.350 I/telemetry: Simulated match log: made up by the Kinetic simulator, not from a robot',
  '12-01 00:00:00.100 I/opmode: Driver TeleOp: RUNNING',
  '12-01 00:00:45.800 W/notify: Low battery: 12.38 V (simulated)',
  '12-01 00:02:00.100 I/opmode: Driver TeleOp: STOPPED',
  '12-01 00:02:00.100 I/opmode: $Stop$Robot$: STOPPED',
  '12-01 00:02:05.000 I/opmode: Odd: Name: INIT',
].join('\n');

// ------------------------------------------------------------------------------------------------ levels

test('lineLevel reads threadtime, time, simulator, and brief forms', () => {
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 E RobotCore: boom'), 'e');
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 F RobotCore: boom'), 'e');
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 W Kinetic : warn'), 'w');
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 I Kinetic : info'), '');
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 D Kinetic : debug'), 'd');
  assert.equal(lineLevel('11-30 05:42:01.123  1234  1256 V Kinetic : verbose'), 'v');
  assert.equal(lineLevel('2024-11-30 05:42:01.123  1234  1256 W Kinetic : with a year'), 'w');
  assert.equal(lineLevel('11-30 05:42:01.123 u0_a123  1234  1256 W Kinetic : with a uid'), 'w');
  assert.equal(lineLevel('11-30 05:42:01.123 E/RobotCore( 1234): time form'), 'e');
  assert.equal(lineLevel('11-30 05:42:01.123 W/notify: simulator form'), 'w');
  assert.equal(lineLevel('E/RobotCore( 1234): brief form'), 'e');
  assert.equal(lineLevel('D/Kinetic: brief, no pid'), 'd');
  assert.equal(lineLevel('    at org.example.Synthetic.loop(Synthetic.java:42)'), '');
  assert.equal(lineLevel('I/O error: not a log prefix'), '');
  assert.equal(lineLevel(''), '');
});

test('parsePrefix splits the tag (padded or not) from the message, up to the first colon', () => {
  const p = parsePrefix('11-30 05:42:01.123  1234  1256 I Kinetic : [opmode] A: B: INIT');
  assert.equal(p.tag, 'Kinetic');
  assert.equal(p.msg, '[opmode] A: B: INIT');
  assert.deepEqual(p.stamp, { year: null, month: 11, day: 30, timeMs: ((5 * 60 + 42) * 60 + 1) * 1000 + 123 });
  const s = parsePrefix('11-30 05:42:01.123 I/opmode: TeleOp: INIT');
  assert.equal(s.tag, 'opmode');
  assert.equal(s.msg, 'TeleOp: INIT');
  const b = parsePrefix('I/Kinetic( 99): [opmode] TeleOp: RUNNING');
  assert.equal(b.tag, 'Kinetic');
  assert.equal(b.stamp, null);
  assert.equal(parsePrefix('just text'), null);
});

test('a line without a prefix continues the line above: its level and time', () => {
  assert.equal(lines.length, 21);
  assert.equal(lines[0].ms, null, 'nothing stamped before the first line');
  assert.equal(lines[0].severity, 'info');
  assert.equal(lines[6].severity, 'error');
  for (const i of [7, 8]) {
    assert.equal(lines[i].stamped, false);
    assert.equal(lines[i].severity, 'error', 'a stack trace stays with its error');
    assert.equal(lines[i].lvl, 'e');
    assert.equal(lines[i].ms, lines[6].ms);
    assert.equal(lines[i].tag, null);
  }
  assert.equal(lines[17].severity, 'error', 'F is an error');
  assert.equal(lines[11].severity, 'debug', 'V is grouped with debug');
  assert.equal(lines[2].no, 3);
});

test('times keep increasing across midnight and New Year', () => {
  const stamped = lines.filter((l) => l.stamped);
  for (let i = 1; i < stamped.length; i++) assert.ok(stamped[i].ms >= stamped[i - 1].ms, `line ${stamped[i].no}`);
  assert.equal(lines[9].ms - lines[6].ms, 5001, '23:59:59.999 to 00:00:05.000 the next day');
  assert.equal(formatStamp(lines[9].ms), '01-01 00:00:05.000');
  const sim = parseRobotLog(SIM_LOG);
  assert.equal(sim[2].ms - sim[0].ms, 2100, '11-30 23:59:58.000 to 12-01 00:00:00.100');
  const crlf = parseRobotLog(SIM_LOG.replace(/\n/g, '\r\n') + '\r\n');
  assert.equal(crlf.length, 7, 'CRLF and a final newline');
  assert.equal(crlf[0].msg, 'Driver TeleOp: INIT');
});

// ------------------------------------------------------------------------------------------------ runs

test('runs split on Kinetic [opmode] lines under the Kinetic tag; names with a colon parse', () => {
  const runs = splitRuns(lines);
  assert.deepEqual(
    runs.map((r) => [r.name, r.start, r.end, r.init, r.running, r.stopped, r.form]),
    [
      ['Auto: Blue: Left', 2, 9, 2, 4, 9, 'kinetic'],
      ['TeleOp', 13, 18, 13, 14, 18, 'kinetic'],
      ['TeleOp', 19, 20, 19, null, null, 'kinetic'],
    ],
  );
  assert.equal(runLabel(runs[0]), 'Auto: Blue: Left · 23:59:00 · 1:05');
  assert.equal(runLabel(runs[2]), 'TeleOp · 00:02:20 · not stopped');
  assert.notEqual(runKey(runs[1]), runKey(runs[2]));
});

test("runs split on the simulator's I/opmode lines; the idle OpMode is not a run", () => {
  const sim = parseRobotLog(SIM_LOG);
  const runs = splitRuns(sim);
  assert.deepEqual(
    runs.map((r) => [r.name, r.start, r.end, r.stopped, r.form]),
    [
      ['Driver TeleOp', 0, 4, 4, 'sim'],
      ['Odd: Name', 6, 6, null, 'sim'],
    ],
  );
});

test('a RUNNING without INIT starts a run; a STOPPED of another OpMode is ignored', () => {
  const l = parseRobotLog(
    [
      '01-02 10:00:00.000  1  2 I Kinetic : [opmode] A: RUNNING',
      '01-02 10:00:01.000  1  2 I Kinetic : [opmode] B: STOPPED',
      '01-02 10:00:02.000  1  2 I Kinetic : [opmode] A: STOPPED',
      'I/Kinetic( 3): [opmode] C: INIT',
    ].join('\n'),
  );
  const runs = splitRuns(l);
  assert.deepEqual(
    runs.map((r) => [r.name, r.start, r.end, r.init, r.running, r.stopped]),
    [
      ['A', 0, 2, null, 0, 2],
      ['C', 3, 3, 3, null, null],
    ],
  );
});

test('the SDK fallback is used only when the log has no Kinetic or simulator run lines', () => {
  const sdk = parseRobotLog(
    [
      '01-02 10:00:00.000  1  2 I RobotCore: ******************** START - OPMODE /My TeleOp/ ********************',
      '01-02 10:01:00.000  1  2 I RobotCore: ******************** STOP - OPMODE /My TeleOp/ ********************',
    ].join('\n'),
  );
  assert.deepEqual(
    splitRuns(sdk).map((r) => [r.name, r.start, r.end, r.form]),
    [['My TeleOp', 0, 1, 'sdk']],
  );
  assert.equal(runMarker(sdk[0]), null, 'not without the fallback');
  assert.ok(splitRuns(lines).every((r) => r.form === 'kinetic'));
});

// ------------------------------------------------------------------------------------------------ search and filters

test('the [opmode] saved search finds every OpMode line', () => {
  const hits = findHits(lines, '[opmode]');
  assert.deepEqual(hits, [2, 4, 9, 10, 12, 13, 14, 18, 19]);
  assert.deepEqual(findHits(lines, '  SDA_STUCK '), [16], 'trimmed, any case');
  assert.deepEqual(findHits(lines, ''), []);
  for (const s of DEFAULT_SAVED_SEARCHES) assert.ok(findHits(lines, s).length > 0, `the fixture has a line for "${s}"`);
});

test('stepHit wraps both ways; viewWindow follows the focus', () => {
  assert.equal(stepHit(0, -1, 1), -1);
  assert.equal(stepHit(3, -1, 1), 0);
  assert.equal(stepHit(3, -1, -1), 2);
  assert.equal(stepHit(3, 2, 1), 0);
  assert.equal(stepHit(3, 0, -1), 2);
  assert.deepEqual(viewWindow(10, null, 20), [0, 10]);
  assert.deepEqual(viewWindow(100, null, 20), [80, 100]);
  assert.deepEqual(viewWindow(100, 50, 20), [40, 60]);
  assert.deepEqual(viewWindow(100, 3, 20), [0, 20]);
  assert.deepEqual(viewWindow(100, 99, 20), [80, 100]);
});

test('the severity filter hides debug and verbose by default', () => {
  const shown = filterLines(lines, { severities: new Set(DEFAULT_SEVERITIES) });
  assert.ok(!shown.some((l) => l.letter === 'D' || l.letter === 'V'));
  assert.equal(shown.length, 19);
  assert.deepEqual(severityCounts(lines), { error: 4, warn: 2, info: 13, debug: 2 });
  assert.deepEqual(
    filterLines(lines, { severities: sev('error') }).map((l) => l.no),
    [7, 8, 9, 18],
  );
});

test('the run filter keeps one run', () => {
  const [, teleop] = splitRuns(lines);
  const shown = filterLines(lines, { severities: sev('error', 'warn', 'info', 'debug'), run: teleop });
  assert.deepEqual(
    shown.map((l) => l.no),
    [14, 15, 16, 17, 18, 19],
  );
});

test('time inputs: HH:MM, HH:MM:SS, MM-DD HH:MM:SS.mmm; anything else is invalid', () => {
  assert.equal(parseStampInput('  '), null);
  assert.deepEqual(parseStampInput('23:59'), { month: null, day: null, timeMs: (23 * 60 + 59) * 60000, spanMs: 60000 });
  assert.deepEqual(parseStampInput('00:00:05'), { month: null, day: null, timeMs: 5000, spanMs: 1000 });
  assert.deepEqual(parseStampInput('01-01 00:00:05.5'), { month: 1, day: 1, timeMs: 5500, spanMs: 100 });
  for (const bad of ['24:00', '12:60', 'noon', '13-01 10:00', '1-1', '10:00:00.1234']) assert.equal(parseStampInput(bad), 'invalid', bad);
});

test('the time window crosses midnight and includes the whole last minute or second', () => {
  const at = (from, to) => {
    const w = resolveTimeWindow(lines, from, to);
    return scopeLines(lines, w).map((l) => l.no);
  };
  assert.deepEqual(at('23:59:59', '00:00:05'), [7, 8, 9, 10, 11], 'To 00:00:05 is the next day, up to 00:00:05.999');
  assert.deepEqual(at('01-01 00:02', ''), [19, 20, 21]);
  assert.deepEqual(at('', '12-31 23:59:00'), [2, 3], 'the unstamped first line is hidden while a bound is set');
  assert.deepEqual(at('', ''), lines.map((l) => l.no));
  assert.deepEqual(resolveTimeWindow(lines, 'x', '').invalid, ['from']);
});

test('nearestLineAt finds the line nearest a robot wall time (laptop time zone)', () => {
  const wall = new Date(2025, 0, 1, 0, 0, 30, 400).getTime(); // 01-01 00:00:30.400 local
  const near = nearestLineAt(lines, wall);
  assert.equal(lines[near.index].no, 16);
  assert.equal(near.deltaMs, -400);
  const before = nearestLineAt(lines, new Date(2025, 11, 31, 23, 0, 0).getTime());
  assert.equal(before.index, 1, 'before the log: its first stamped line');
  assert.ok(before.deltaMs > 0);
  assert.equal(nearestLineAt(parseRobotLog('no times here'), wall), null);
});

test('robotWallAt maps a recording time to the robot clock through the hello', () => {
  const entries = [
    { lt: 1000, m: { t: 'hello', robot: { name: 'r', wallMs: 50_000 } } },
    { lt: 1500, m: { t: 'values', v: {} } },
    { lt: 9000, m: { t: 'hello', robot: { name: 'r', wallMs: 70_000 } } },
  ];
  assert.equal(robotWallAt(entries, 1500), 50_500);
  assert.equal(robotWallAt(entries, 9500), 70_500, 'the newest hello at or before the time');
  assert.equal(robotWallAt(entries, 500), 49_500, 'before every hello: the first one');
  assert.equal(robotWallAt([{ lt: 0, m: { t: 'hello', robot: { name: 'old' } } }], 10), null, 'no wallMs: hidden');
  assert.equal(robotWallAt([], 10), null);
});

test('robotWallAt follows a robot clock that was set during the connection', () => {
  const entries = [
    { lt: 1000, m: { t: 'hello', robot: { name: 'r', wallMs: 50_000 } } },
    { lt: 5000, m: { t: 'clock', ts: 4000, wallMs: 85_000 } }, // set forward 31 s
    { lt: 8000, m: { t: 'clock', ts: 7000, wallMs: 26_000 } }, // and back
  ];
  assert.equal(robotWallAt(entries, 4000), 53_000, 'before the change');
  assert.equal(robotWallAt(entries, 6000), 86_000);
  assert.equal(robotWallAt(entries, 9000), 27_000);
});

// ------------------------------------------------------------------------------------------------ saved searches

test('saved searches: the starting list, add, remove, and a damaged stored value', () => {
  assert.deepEqual([...DEFAULT_SAVED_SEARCHES], ['lynx', 'not responding', 'battery', 'voltage', 'i2c', 'sda_stuck', 'Exception', '[opmode]']);
  assert.ok(isDefaultList(normalizeSavedSearches(undefined)));
  assert.ok(isDefaultList(normalizeSavedSearches('oops')));
  assert.deepEqual(normalizeSavedSearches([' a ', 'A', '', 3, null, 'b']), ['a', 'b']);
  assert.deepEqual(normalizeSavedSearches([]), [], 'an emptied list stays empty');
  let list = addSavedSearch(DEFAULT_SAVED_SEARCHES, '  hub reset ');
  assert.equal(list.at(-1), 'hub reset');
  assert.ok(!isDefaultList(list));
  assert.deepEqual(addSavedSearch(list, 'LYNX'), list, 'no duplicates, any case');
  assert.deepEqual(addSavedSearch(list, '   '), list);
  assert.ok(isSavedSearch(list, 'Hub Reset'));
  list = removeSavedSearch(list, 'EXCEPTION');
  assert.ok(!isSavedSearch(list, 'exception'));
  const full = Array.from({ length: MAX_SAVED_SEARCHES }, (_, i) => `s${i}`);
  assert.equal(addSavedSearch(full, 'one more').length, MAX_SAVED_SEARCHES);
  assert.equal(normalizeSavedSearches([...full, 'x']).length, MAX_SAVED_SEARCHES);
});

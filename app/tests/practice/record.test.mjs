// Practice log record tests (7b S8, PRACTICE-MATCH-SPEC §4.8): the kinetic.practice/1 record round trip, Markdown and
// CSV columns from the pack (BIOBUZZ and the DECODE fixture, so nothing is tied to one season), the session view's
// averages in tiebreak order, best, worst, and RP hit rates, the Test Day summary, and the browser fallback (last 50,
// wrapped reads).  Every expected number is worked out from the pack in the comment next to it.
// BIOBUZZ timing: AUTO 0-30 s, transition 30-38 s, TELEOP 38-158 s.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSeason } from '../../shared/season.ts';
import { applyChange, emptyDoc } from '../../src/practice/match.ts';
import {
  PRACTICE_ESTIMATE, PRACTICE_FORMAT, PRACTICE_LOCAL_KEY, PRACTICE_LOCAL_MAX, buildPracticeMatch, csvCell, csvColumns, deleteLocalPractice,
  mdCell, metricLabel, parsePracticeMatch, practiceCsv, practiceDay, practiceJson, practiceMarkdown, practiceSummaryText, rateText,
  readLocalPractice, sessionMarkdown, sessionSummary, startFromId, writeLocalPractice,
} from '../../src/practice/record.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (rel) => {
  const v = validateSeason(JSON.parse(fs.readFileSync(path.join(APP, rel), 'utf8')));
  assert.deepEqual(v.errors, []);
  return v.pack;
};
const BIOBUZZ = load('shared/seasons/ftc-2026-biobuzz.season.json');
const DECODE = load('tests/fixtures/seasons/ftc-2025-decode.season.json');

function play(pack, steps) {
  let doc = emptyDoc();
  for (const [change, matchS] of steps) doc = applyChange(doc, change, { pack, matchS, mode: 'solo' });
  return doc.sheet;
}

const tip = { kind: 'counter', achievement: 'hiveTip', delta: 1 };
/** LEAVE 3 + AUTO PARK 5 + one AUTO tip 20 = 28 AUTO; three TELEOP tips 60; one MINOR (G402) given away = 5. */
const sheetA = () =>
  play(BIOBUZZ, [
    [{ kind: 'toggle', achievement: 'leave', period: 'auto', robot: 0, on: true }, 31],
    [{ kind: 'toggle', achievement: 'park', period: 'auto', robot: 0, on: true }, 31],
    [tip, 10],
    [tip, 50],
    [tip, 60],
    [tip, 70],
    [{ kind: 'foul', side: 'committed', foul: 'minor', delta: 1, rule: 'G402' }, 80],
  ]);

const base = (o = {}) => ({
  pack: BIOBUZZ,
  sheet: sheetA(),
  id: 'practice-20261203-090500',
  startedAt: new Date(2026, 11, 3, 9, 5, 0).toISOString(),
  savedAt: '2026-12-03T17:10:00.000Z',
  mode: 'solo',
  alliance: 'red',
  eventTier: 'default',
  matchSetup: {},
  params: { firstTipLaunches: 8 },
  notes: 'Shooter jammed | once\nthen fine',
  opModes: ['Auto Left', null, 'TeleOp', 'TeleOp'],
  recording: 'practice-20261203-090500.jsonl',
  shots: ['1764752700000'],
  ...o,
});

test('a record carries the pack, setup, inputs, events with periods, result, notes, OpModes, recording, and shots', () => {
  const rec = buildPracticeMatch(base());
  assert.equal(rec.format, PRACTICE_FORMAT);
  assert.deepEqual(rec.pack, { id: 'ftc-2026-biobuzz', name: BIOBUZZ.name, years: BIOBUZZ.years, version: BIOBUZZ.source.version, document: BIOBUZZ.source.document, checkedOn: BIOBUZZ.source.checkedOn });
  assert.equal(rec.result.auto, 28);
  assert.equal(rec.result.teleop, 60);
  assert.equal(rec.result.foulsCommitted, 5);
  assert.equal(rec.result.total, 88);
  // POLLINATOR 1 (4 tips) met, POLLINATOR 2 (7) and SWARM (LEAVE + PARK 8 of 16) not: 1 RP.
  assert.equal(rec.result.rankingScore, 1);
  assert.deepEqual(
    rec.events.map((e) => [e.matchS, e.period, e.achievement, e.delta, e.source]),
    [[10, 'AUTO', 'hiveTip', 1, 'you'], [50, 'TELEOP', 'hiveTip', 1, 'you'], [60, 'TELEOP', 'hiveTip', 1, 'you'], [70, 'TELEOP', 'hiveTip', 1, 'you']],
  );
  assert.equal(rec.log.length, 7);
  assert.deepEqual(rec.opModes, ['Auto Left', 'TeleOp'], 'no empty or repeated OpModes');
  assert.equal(rec.inputs.reserveEntered, 0);
  assert.deepEqual(rec.params, { firstTipLaunches: 8 });
});

test('the record round-trips through JSON and keeps unknown keys', () => {
  const rec = buildPracticeMatch(base());
  const text = practiceJson(rec);
  assert.ok(text.endsWith('\n'));
  const back = parsePracticeMatch(text);
  assert.ok(back.ok);
  assert.deepEqual(back.match, rec);
  const extra = parsePracticeMatch({ ...rec, format: 'kinetic.practice/1.2', futureKey: { a: 1 } });
  assert.ok(extra.ok);
  assert.deepEqual(extra.match.futureKey, { a: 1 });
});

test('reading rejects other formats and broken records, and fills what older files miss', () => {
  const rec = buildPracticeMatch(base());
  assert.equal(parsePracticeMatch('{nope').ok, false);
  assert.equal(parsePracticeMatch([]).ok, false);
  assert.equal(parsePracticeMatch({ ...rec, format: 'kinetic.practice/2' }).ok, false);
  assert.equal(parsePracticeMatch({ ...rec, format: 'kinetic.season/1' }).ok, false);
  assert.equal(parsePracticeMatch({ ...rec, id: '../evil' }).ok, false);
  assert.equal(parsePracticeMatch({ ...rec, startedAt: 'yesterday' }).ok, false);
  assert.equal(parsePracticeMatch({ ...rec, result: null }).ok, false);
  const thin = parsePracticeMatch({ format: PRACTICE_FORMAT, id: 'practice-x', startedAt: rec.startedAt, result: { total: 12 } });
  assert.ok(thin.ok);
  assert.equal(thin.match.result.total, 12);
  assert.deepEqual(thin.match.result.rp, []);
  assert.deepEqual([thin.match.mode, thin.match.alliance, thin.match.eventTier, thin.match.notes], ['solo', 'red', 'default', '']);
  assert.deepEqual(thin.match.opModes, []);
  assert.equal('recording' in thin.match, false);
});

test('Markdown: pack and manual version, achievements by period, totals, RP, fouls with rule ids, notes, robot, events', () => {
  const md = practiceMarkdown(buildPracticeMatch(base()), BIOBUZZ);
  assert.match(md, /^# Practice match practice-20261203-090500\n/);
  assert.ok(md.includes(`Rules: ${BIOBUZZ.name} ${BIOBUZZ.years}, ${BIOBUZZ.source.document} ${BIOBUZZ.source.version} (checked ${BIOBUZZ.source.checkedOn})`));
  assert.ok(md.includes(`*${PRACTICE_ESTIMATE}*`));
  assert.match(md, /\| AUTO \| TELEOP \| Fouls credited to us \| Total \| Fouls we gave away \|\n\|---:\|---:\|---:\|---:\|---:\|\n\| 28 \| 60 \| 0 \| 88 \| 5 \|/);
  // The achievement table uses the pack's period labels and lists every achievement in pack order.
  assert.match(md, /\| Achievement \| AUTO count \| AUTO points \| TELEOP count \| TELEOP points \| Points \|/);
  const rows = md.split('\n').filter((l) => /^\| (LEAVE|PARK|HIVE TIP|CELL leftovers|GARDEN|FLOWER)/.test(l)).map((l) => l.split(' | ')[0].slice(2));
  assert.deepEqual(rows, BIOBUZZ.achievements.map((a) => a.label));
  assert.match(md, /\| HIVE TIP \| 1 \| 20 \| 3 \| 60 \| 80 \|/);
  assert.match(md, /\| POLLINATOR 1 \| 1 \| 4 \| 4 \| ✓ met \|/);
  assert.match(md, /\| SWARM \| 1 \| 8 \| 16 \| ✕ not met \|/);
  assert.match(md, /Solo match: the partner robot is not counted\./);
  assert.match(md, /- We committed: 1 MINOR, 0 MAJOR \(5 points to the opponent\)\./);
  assert.match(md, /- Rules: G402\./);
  assert.match(md, /## Notes\n\nShooter jammed \| once\nthen fine/);
  assert.match(md, /- OpModes: `Auto Left`, `TeleOp`/);
  assert.match(md, /- Recording: `practice-20261203-090500\.jsonl`/);
  assert.match(md, /- Shot log: 1 shot linked to this match/);
  assert.match(md, /\| 0:10 \| AUTO \| HIVE TIP \| \+1 \(AUTO\) \| You \|/);
});

test('Markdown works without the pack (labels from the result) and for another season', () => {
  const md = practiceMarkdown(buildPracticeMatch(base()), null);
  assert.match(md, /\| HIVE TIP \| 1 \| 20 \| 3 \| 60 \| 80 \|/);
  const decode = buildPracticeMatch({ ...base(), pack: DECODE, sheet: emptyDoc().sheet, id: 'practice-20261203-100000', notes: '', opModes: [], recording: null, shots: [] });
  const dm = practiceMarkdown(decode, DECODE);
  for (const a of DECODE.achievements) assert.ok(dm.includes(`| ${a.label} |`), a.label);
  assert.match(dm, /- OpModes: none \(manual clock\)/);
  assert.match(dm, /- Recording: none/);
  assert.match(dm, /No changes were logged\./);
});

test('CSV: fixed columns, then one column per achievement and period from the pack', () => {
  const recA = buildPracticeMatch(base());
  const { fixed, achievements } = csvColumns(BIOBUZZ, [recA]);
  assert.deepEqual(achievements.map((c) => c.header), BIOBUZZ.achievements.flatMap((a) => [`${a.id} auto points`, `${a.id} teleop points`]));
  const csv = practiceCsv(BIOBUZZ, [recA]);
  const [head, row, end] = csv.split('\r\n');
  assert.equal(end, '');
  const cols = head.split(',');
  assert.deepEqual(cols.slice(0, fixed.length), fixed);
  assert.equal(cols.length, fixed.length + BIOBUZZ.achievements.length * 2);
  const vals = parseRow(row);
  assert.equal(vals.length, cols.length);
  const cell = (name) => vals[cols.indexOf(name)];
  assert.equal(cell('total'), '88');
  assert.equal(cell('auto'), '28');
  assert.equal(cell('hiveTip auto points'), '20');
  assert.equal(cell('hiveTip teleop points'), '60');
  assert.equal(cell('leave auto points'), '3');
  assert.equal(cell('leave teleop points'), '0');
  assert.equal(cell('rp met'), 'pollinator1');
  assert.equal(cell('minor committed'), '1');
  assert.equal(cell('notes'), 'Shooter jammed | once then fine');
  assert.equal(cell('opmodes'), 'Auto Left | TeleOp');
  const decodeCols = csvColumns(DECODE).achievements.map((c) => c.id);
  assert.deepEqual([...new Set(decodeCols)], DECODE.achievements.map((a) => a.id));
});

/** Splits one CSV row (RFC 4180 quotes). */
function parseRow(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

test('CSV and Markdown cells are safe', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('-5'), '-5');
  assert.equal(csvCell(null), '');
  assert.equal(mdCell('a|b\nc'), 'a\\|b c');
});

test('session: averages in tiebreak order, best, worst, and RP hit rates', () => {
  const at = (h) => new Date(2026, 11, 3, h, 0, 0).toISOString();
  const a = buildPracticeMatch(base({ id: 'practice-a', startedAt: at(9) })); // 88 points, 1 RP, 4 tips, AUTO 28
  // B: seven tips in TELEOP = 140, LEAVE 3 + PARK 5 AUTO + TELEOP PARK 5: SWARM 13 of 16 not met; P1 and P2 met: 2 RP.
  const sheetB = play(BIOBUZZ, [
    [{ kind: 'toggle', achievement: 'leave', period: 'auto', robot: 0, on: true }, 31],
    [{ kind: 'toggle', achievement: 'park', period: 'auto', robot: 0, on: true }, 31],
    [{ kind: 'toggle', achievement: 'park', period: 'teleop', robot: 0, on: true }, 158],
    ...Array.from({ length: 7 }, (_, i) => [tip, 40 + i * 10]),
  ]);
  const b = buildPracticeMatch(base({ id: 'practice-b', startedAt: at(10), sheet: sheetB, notes: '' }));
  const c = buildPracticeMatch(base({ id: 'practice-c', startedAt: at(11), sheet: emptyDoc().sheet, notes: '' })); // 0 points
  assert.equal(b.result.total, 153);
  const s = sessionSummary(BIOBUZZ, [c, a, b]);
  assert.equal(s.count, 3);
  assert.deepEqual(
    s.averages.map((x) => [x.metric, x.label, x.value]),
    [
      ['rankingScore', 'Ranking score (average RP per match)', 1], // (1 + 2 + 0) / 3
      ['avg:points:noFouls', 'Average points without fouls', (88 + 153 + 0) / 3],
      ['avg:count:hiveTip', 'Average HIVE TIP count', (4 + 7 + 0) / 3],
      ['avg:points:auto', 'Average AUTO points', (28 + 8 + 0) / 3],
    ],
  );
  assert.equal(s.best.id, 'practice-b');
  assert.equal(s.worst.id, 'practice-c');
  const rate = Object.fromEntries(s.rpRates.map((r) => [r.id, rateText(r)]));
  assert.deepEqual(Object.keys(rate), ['swarm', 'pollinator1', 'pollinator2', 'win', 'tie'], 'pack order');
  assert.equal(rate.swarm, '0 of 3 (0%)');
  assert.equal(rate.pollinator1, '2 of 3 (67%)');
  assert.equal(rate.pollinator2, '1 of 3 (33%)');
  assert.equal(rate.win, 'not decided');
  const md = sessionMarkdown(BIOBUZZ, [b, a, c], '2026-12-03');
  assert.match(md, /^# Practice session 2026-12-03\n/);
  assert.match(md, /3 matches\./);
  const times = md.split('\n').filter((l) => /^\| \d\d:\d\d \|/.test(l)).map((l) => l.slice(2, 7));
  assert.deepEqual(times, ['09:00', '10:00', '11:00'], 'oldest first');
  assert.match(md, /\| Average HIVE TIP count \| 3\.7 \|/);
  assert.match(md, /- Best: 153 points \(10:00, practice-b\)/);
  assert.match(md, /\| POLLINATOR 1 \| 2 of 3 \(67%\) \|/);
  assert.equal(practiceCsv(BIOBUZZ, [b, a, c]).trim().split('\r\n').length, 4);
});

test('metric words and days', () => {
  assert.equal(metricLabel(BIOBUZZ, 'avg:points:noFouls'), 'Average points without fouls');
  assert.equal(metricLabel(BIOBUZZ, 'count:hiveTip@auto'), 'HIVE TIP (AUTO) count');
  assert.equal(metricLabel(BIOBUZZ, 'points:leave+park'), 'LEAVE and PARK points');
  assert.equal(metricLabel(null, 'nonsense:'), 'nonsense:');
  assert.equal(practiceDay(new Date(2026, 0, 5, 23, 59).toISOString()), '2026-01-05');
  assert.equal(startFromId('practice-20261203-140322'), new Date(2026, 11, 3, 14, 3, 22).toISOString());
  assert.equal(startFromId('practice-x'), null);
});

test('the Test Day summary names the match, points, RP, rules, recording, and the estimate', () => {
  const text = practiceSummaryText(buildPracticeMatch(base()));
  const lines = text.split('\n');
  assert.equal(lines[0], 'Practice match practice-20261203-090500 (Solo: our robot, Red alliance)');
  assert.equal(lines[1], 'Total 88 points: AUTO 28, TELEOP 60, fouls credited to us 0. Fouls we gave away: 5.');
  assert.match(lines[2], /^Ranking points: 1 \(met: POLLINATOR 1; 2 not met, 2 not decided\)\.$/);
  assert.ok(text.includes('Recording: practice-20261203-090500.jsonl'));
  assert.ok(text.includes('Notes: Shooter jammed | once then fine'));
  assert.equal(lines[lines.length - 1], PRACTICE_ESTIMATE);
});

/** A Map-backed storage; `broken` makes every call throw (blocked storage). */
function memory(broken = false) {
  const m = new Map();
  return {
    m,
    getItem: (k) => {
      if (broken) throw new Error('blocked');
      return m.has(k) ? m.get(k) : null;
    },
    setItem: (k, v) => {
      if (broken) throw new Error('blocked');
      m.set(k, String(v));
    },
  };
}

test('browser fallback: replace by id, keep the newest 50, and read anything broken as empty', () => {
  const s = memory();
  const rec = (i) => buildPracticeMatch(base({ id: `practice-${String(i).padStart(3, '0')}`, startedAt: new Date(2026, 11, 3, 8, i, 0).toISOString() }));
  for (let i = 0; i < PRACTICE_LOCAL_MAX + 5; i++) assert.equal(writeLocalPractice(rec(i), s), true);
  let list = readLocalPractice(s);
  assert.equal(list.length, PRACTICE_LOCAL_MAX);
  assert.equal(list[0].id, 'practice-005', 'the oldest five went first');
  assert.equal(list[list.length - 1].id, 'practice-054');
  writeLocalPractice({ ...rec(54), notes: 'edited' }, s);
  list = readLocalPractice(s);
  assert.equal(list.length, PRACTICE_LOCAL_MAX);
  assert.equal(list.filter((m) => m.id === 'practice-054').length, 1);
  assert.equal(list[list.length - 1].notes, 'edited');
  assert.equal(deleteLocalPractice('practice-054', s), true);
  assert.equal(readLocalPractice(s).some((m) => m.id === 'practice-054'), false);
  // Wrapped reads: bad JSON, a non-list, and bad entries never throw.
  s.m.set(PRACTICE_LOCAL_KEY, '{not json');
  assert.deepEqual(readLocalPractice(s), []);
  s.m.set(PRACTICE_LOCAL_KEY, JSON.stringify({ a: 1 }));
  assert.deepEqual(readLocalPractice(s), []);
  s.m.set(PRACTICE_LOCAL_KEY, JSON.stringify([null, 3, { format: 'x' }, rec(1)]));
  assert.deepEqual(readLocalPractice(s).map((m) => m.id), ['practice-001']);
  const blocked = memory(true);
  assert.deepEqual(readLocalPractice(blocked), []);
  assert.equal(writeLocalPractice(rec(1), blocked), false);
});

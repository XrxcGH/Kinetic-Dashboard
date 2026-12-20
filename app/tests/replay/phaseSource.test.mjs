// G47 phase sources and jumps (field/3d/phaseSource.ts): practice phase marks first (with ENDGAME at the pack's
// endgame cue), then a Match/Phase string entry (any prefix, or the matchPhase role), then the OpMode runs with the
// season timing; the jump targets, the next-jump rule, the A/T/E keys, and the wiring in Recordings.tsx and ReplayBar.
// Run through the memory guard (tools/lanes/memguard.ps1), never the whole suite at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seasonTiming } from '../../shared/season.ts';
import { phaseBands } from '../../src/robot/events.ts';
import {
  ENDGAME_LABEL, matchPhaseTopic, nextJump, phaseJumps, phaseKeyOf, recordingPhaseMarks,
} from '../../src/field/3d/phaseSource.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const PACK = JSON.parse(read('shared/seasons/ftc-2026-biobuzz.season.json'));
const TIMING = seasonTiming(PACK);
const T0 = 1000; // the first message's local time (ms)

const at = (s) => T0 + s * 1000;
const topics = (list) => ({ lt: T0, m: { t: 'topics', topics: list } });
const values = (s, v) => ({ lt: at(s), m: { t: 'values', ts: at(s), v } });
const practice = (s, phase, label) => ({ kind: 'practice', label, data: { phase }, lt: at(s), t: s });
const summary = (r, endS) => phaseBands(r.marks, endS).map((b) => `${b.phase}:${b.label}:${b.start}-${b.end}`);

test('practice marks win, and ENDGAME splits TELEOP at the endgame cue (the cue mark when the clock wrote one)', () => {
  const marks = [
    practice(0, 'auto', 'AUTO'),
    practice(30, 'transition', 'Transition'),
    practice(38, 'teleop', 'TELEOP'),
    { kind: 'cue', label: 'Final 20 seconds (0:20 left)', data: { cue: 'final20', phase: 'teleop', remainingS: 20 }, lt: at(138.2), t: 138.2 },
    practice(158, 'ended', 'Match ended'),
  ];
  // a Match/Phase entry in the same recording is not used: practice marks come first
  const entries = [topics([{ name: 'Match/Phase', type: 'string', writable: false }]), values(0, { 'Match/Phase': 'teleop' }), values(170, {})];
  const r = recordingPhaseMarks({ entries, marks }, TIMING);
  assert.equal(r.source, 'practice');
  assert.deepEqual(summary(r, 170), ['auto:AUTO:0-30', 'transition:Transition:30-38', 'teleop:TELEOP:38-138.2', `endgame:${ENDGAME_LABEL}:138.2-158`]);
  // no cue mark: the pack's cue time inside the TELEOP band (38 + 120 - 20)
  const noCue = recordingPhaseMarks({ entries, marks: marks.filter((m) => m.kind !== 'cue') }, TIMING);
  assert.deepEqual(summary(noCue, 170).at(-1), `endgame:${ENDGAME_LABEL}:138-158`);
  // a TELEOP cut short before the cue gets no ENDGAME
  const short = recordingPhaseMarks({ entries, marks: [practice(0, 'teleop', 'TELEOP'), practice(50, 'ended', 'Match ended')] }, TIMING);
  assert.deepEqual(summary(short, 60), ['teleop:TELEOP:0-50']);
});

test('a Match/Phase entry under any prefix, or with the matchPhase role, gives the bands and ENDGAME', () => {
  const run = (topicList, key) => [
    topics(topicList),
    values(0, { [key]: 'auto' }),
    values(1, { [key]: 'auto', Other: 1 }),
    values(30, { [key]: 'transition' }),
    values(38, { [key]: 'TELEOP' }),
    values(138, { [key]: 'endgame' }),
    values(158, { [key]: 'ended' }),
    values(160, {}),
  ];
  const prefixed = recordingPhaseMarks({ entries: run([{ name: 'AScope/Match/Phase', type: 'string', writable: false }], 'AScope/Match/Phase'), marks: [] }, TIMING);
  assert.equal(prefixed.source, 'matchPhase');
  assert.deepEqual(summary(prefixed, 160), ['auto:AUTO:0-30', 'transition:Transition:30-38', 'teleop:TELEOP:38-138', `endgame:${ENDGAME_LABEL}:138-158`]);
  const byRole = recordingPhaseMarks({ entries: run([{ name: 'Sim/Phase', type: 'string', writable: false, meta: { role: 'matchPhase' } }], 'Sim/Phase'), marks: [] }, TIMING);
  assert.equal(byRole.source, 'matchPhase');
  assert.equal(phaseBands(byRole.marks, 160).length, 4);
  // the role wins over a name; among names, the shortest
  assert.equal(
    matchPhaseTopic([
      { name: 'A/Match/Phase', type: 'string' },
      { name: 'Match/Phase', type: 'string' },
      { name: 'Phase', type: 'string', meta: { role: 'matchPhase' } },
    ]),
    'Phase',
  );
  assert.equal(matchPhaseTopic([{ name: 'A/B/Match/Phase', type: 'string' }, { name: 'B/Match/Phase', type: 'string' }]), 'B/Match/Phase');
  assert.equal(matchPhaseTopic([{ name: 'Match/Phase', type: 'double' }]), null, 'a string entry only');
  // an unknown value ends the band it is in
  const odd = recordingPhaseMarks({ entries: [topics([{ name: 'Match/Phase', type: 'string' }]), values(0, { 'Match/Phase': 'auto' }), values(10, { 'Match/Phase': 'disabled' }), values(20, {})], marks: [] }, TIMING);
  assert.deepEqual(summary(odd, 20), ['auto:AUTO:0-10']);
});

test('without marks or Match/Phase: the OpMode runs with the season timing (AUTO 30 s, TELEOP 120 s, ENDGAME at 0:20)', () => {
  const entries = [
    { lt: T0, m: { t: 'opmodes', list: [{ name: 'Auto Left', group: '', flavor: 'AUTONOMOUS' }, { name: 'Drive', group: '', flavor: 'TELEOP' }, { name: 'Test', group: '', flavor: 'SYSTEM' }] } },
    { lt: at(2), m: { t: 'opmodeState', name: 'Auto Left', state: 'INIT', ts: 0 } },
    { lt: at(5), m: { t: 'opmodeState', name: 'Auto Left', state: 'RUNNING', ts: 0 } },
    { lt: at(6), m: { t: 'opmodeState', name: 'Auto Left', state: 'RUNNING', ts: 0 } }, // sent again on a reconnect
    { lt: at(35), m: { t: 'opmodeState', name: '$Stop$Robot$', state: 'STOPPED', ts: 0 } },
    { lt: at(45), m: { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 0 } },
    { lt: at(200), m: { t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 0 } },
    { lt: at(210), m: { t: 'opmodeState', name: 'Test', state: 'RUNNING', ts: 0 } },
    values(220, {}),
  ];
  const r = recordingPhaseMarks({ entries, marks: [] }, TIMING);
  assert.equal(r.source, 'opmode');
  assert.deepEqual(summary(r, 220), ['auto:AUTO:5-35', 'teleop:TELEOP:45-145', `endgame:${ENDGAME_LABEL}:145-165`]);
  // a TeleOp stopped early: no ENDGAME, the band ends at the stop
  const early = recordingPhaseMarks({ entries: [entries[0], { lt: at(0), m: { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 0 } }, { lt: at(40), m: { t: 'opmodeState', name: 'Drive', state: 'STOPPED', ts: 0 } }, values(50, {})], marks: [] }, TIMING);
  assert.deepEqual(summary(early, 50), ['teleop:TELEOP:0-40']);
  // no flavors (no opmodes list): no phases
  const none = recordingPhaseMarks({ entries: entries.slice(1), marks: [] }, TIMING);
  assert.deepEqual(none, { source: null, marks: [] });
  // no season ("None"): AUTO 30 s and TELEOP 120 s, no ENDGAME
  assert.deepEqual(summary(recordingPhaseMarks({ entries, marks: [] }, null), 220), ['auto:AUTO:5-35', 'teleop:TELEOP:45-165']);
});

test('jumps: band starts per phase, the next one after the playhead, else the first; keys A, T, and E', () => {
  const bands = phaseBands(
    [practice(0, 'auto', 'AUTO'), practice(30, 'transition', 'Transition'), practice(38, 'teleop', 'TELEOP'), practice(138, 'endgame', 'ENDGAME'), practice(158, 'ended', 'x'),
      practice(300, 'auto', 'AUTO'), practice(330, 'ended', 'x')],
    400,
  );
  const j = phaseJumps(bands, TIMING);
  assert.deepEqual(j, { auto: [0, 300], teleop: [38], endgame: [138] });
  assert.equal(nextJump(j.auto, 10), 300, 'the next AUTO after the playhead');
  assert.equal(nextJump(j.auto, 350), 0, 'after the last: back to the first');
  assert.equal(nextJump(j.teleop, 38), 38, 'at the start already: stays (nothing later)');
  assert.equal(nextJump([], 5), null);
  assert.equal(phaseKeyOf({ code: 'KeyA' }), 'auto');
  assert.equal(phaseKeyOf({ code: 'KeyT' }), 'teleop');
  assert.equal(phaseKeyOf({ code: 'KeyE' }), 'endgame');
  assert.equal(phaseKeyOf({ code: '', key: 't' }), 'teleop');
  for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing', 'repeat']) assert.equal(phaseKeyOf({ code: 'KeyT', [mod]: true }), null, mod);
  assert.equal(phaseKeyOf({ code: 'KeyW' }), null);
});

test('wiring: every replay sets its phase marks; the bar draws them, jumps, and keeps its pins', () => {
  const rec = read('src/pages/logs/Recordings.tsx');
  assert.ok(rec.indexOf('setReplayMarks(rec.marks)') < rec.indexOf('setReplayPhaseMarks(recordingPhaseMarks(rec, getSeasonTiming()).marks)'));
  assert.ok(rec.indexOf('setReplayPhaseMarks(') < rec.indexOf('.startReplay('), 'phase marks before startReplay');
  assert.match(rec, /export async function beginReplay\(rec: ParsedRecording, page = 'dashboard'\)/, 'Logs keeps going to the dashboard');
  const bar = read('src/shell/ReplayBar.tsx');
  assert.match(bar, /const marks = useReplayPhaseMarks\(\);/);
  assert.match(bar, /phaseBands\(marks, durationS\)/);
  assert.match(bar, /aria-label="Jump to a match phase"/);
  assert.match(bar, /PHASE_KEY_PAGES: ReadonlySet<string> = new Set\(\['field3d'\]\)/, 'A, T, and E act on the 3D Field page only');
  assert.match(bar, /\/\^\(INPUT\|TEXTAREA\|SELECT\)\$\//, 'not while typing');
  const events = read('src/robot/events.ts');
  assert.match(events, /replayPhaseMarks = null;\n  replayChanged\(\);/, 'clearReplayMarks clears the phase marks too');
});

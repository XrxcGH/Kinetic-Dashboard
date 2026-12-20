// Copy lint word lists keyed by program (FRC plan P11), the 1.9.4 capital-first label rule, and the program-noun rule
// with its ledger (FRC plan P24): FTC output is unchanged, FRC text gets the capital-first rule, shared UI text may not
// gain a hard-coded program noun, and routed text (vocab(key), read as X) is never flagged.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROGRAMS, PROGRAM_NOUNS, checkText } from '../../scripts/copy-lint/rules.mjs';
import {
  PROGRAM_NOUN_LEDGER,
  REPO,
  VOCABULARY_FILES,
  applyProgramNounLedger,
  loadProgramNounLedger,
  programNounOf,
  programOf,
  properNouns,
  sourceFiles,
} from '../../scripts/copy-lint/lint.mjs';
import { extractFile } from '../../scripts/copy-lint/extract.mjs';
import { VOCAB_KEYS, vocabulary } from '../../src/lib/vocab.ts';

const terms = JSON.parse(readFileSync(new URL('../../scripts/copy-lint/terms.json', import.meta.url), 'utf8'));
const rulesOf = (text, ctx) => checkText(text, ctx).map((f) => f.rule);

test('terms.json keys word lists by program: ftc and frc, each with terms, proper nouns, and program nouns', () => {
  assert.deepEqual([...PROGRAMS], ['ftc', 'frc']);
  for (const p of PROGRAMS) {
    const l = terms.programs[p];
    for (const k of ['terms', 'properNouns', 'programNouns']) assert.ok(Array.isArray(l[k]), `${p}.${k}`);
  }
  assert.deepEqual([...PROGRAM_NOUNS], ['FTC', 'OpMode', 'Control Hub', 'Driver Hub']);
});

test('programOf: frc and ftc folders, the FTC library, and shared code and guides', () => {
  assert.equal(programOf('app/src/robot/frc/nt4.ts'), 'frc');
  assert.equal(programOf('docs/frc/event-mode.md'), 'frc');
  assert.equal(programOf('robot/src/com/kinetic/ftc/KineticDeviceTester.java'), 'ftc');
  assert.equal(programOf('robot/src/com/kinetic/core/KineticCore.java'), 'ftc');
  assert.equal(programOf('robot/sim/src/com/kinetic/sim/Main.java'), 'ftc');
  assert.equal(programOf('app/src/pages/DriverPage.tsx'), 'shared');
  assert.equal(programOf('docs/getting-started.md'), 'shared');
  assert.equal(programOf('README.md'), 'shared');
});

test('FTC output is unchanged: every string of the repo gets the same findings with its program as with none', () => {
  const nouns = properNouns();
  let items = 0;
  for (const file of sourceFiles()) {
    const program = programOf(file);
    if (program === 'frc') continue;
    for (const it of extractFile(file, readFileSync(join(REPO, file), 'utf8'))) {
      items++;
      const base = { kind: it.kind, file, line: it.line, properNouns: nouns };
      const before = checkText(it.text, base);
      const after = checkText(it.text, { ...base, program }).filter((f) => f.rule !== 'program-noun');
      assert.deepEqual(after, before, `${file}:${it.line} ${JSON.stringify(it.text).slice(0, 80)}`);
    }
  }
  assert.ok(items > 10000, `read ${items} strings`);
});

test('capital-first (the 1.9.4 rule) flags a lowercase label in FRC text only', () => {
  const frc = (text, kind = 'label') => checkText(text, { kind, program: 'frc' }).filter((f) => f.rule === 'capital-first');
  const [f] = frc('not on robot');
  assert.deepEqual([f.text, f.suggestion, f.col], ['not on robot', 'Not on robot', 1]);
  assert.equal(frc('(automatic)')[0].suggestion, '(Automatic)');
  assert.equal(frc('✓ ready')[0].suggestion, '✓ Ready');
  for (const ok of ['Not on robot', '(Automatic)', 'kP', 'kV gain', 'goBILDA motors', 'macOS', 'in/s', 'ms', '3 motors', 'v2 file', '`motor` name', '"limelight" camera', 'X of X', 'Then TeleOp:']) {
    assert.deepEqual(frc(ok), [], ok);
  }
  assert.deepEqual(frc('not on robot', 'sentence'), [], 'labels only');
  for (const program of [undefined, 'ftc', 'shared']) assert.ok(!rulesOf('not on robot', { kind: 'label', program }).includes('capital-first'), String(program));
});

test('program-noun flags hard-coded program nouns in shared UI text only, and never routed text', () => {
  const shared = (text, kind = 'sentence') => checkText(text, { kind, program: 'shared' }).filter((f) => f.rule === 'program-noun');
  assert.deepEqual(shared('Connect to the Control Hub Wi-Fi, then pick an OpMode.').map((f) => [f.text, f.col]), [['Control Hub', 16], ['OpMode', 48]]);
  assert.deepEqual(shared('Choose an FTC project', 'label').map((f) => f.text), ['FTC']);
  assert.deepEqual(shared('All OpModes and both Driver Hubs').map((f) => programNounOf(f.text)), ['OpMode', 'Driver Hub']);
  assert.match(shared('Pick an OpMode')[0].suggestion, /vocab\(\.\.\.\) for "OpMode"/);
  // routed: vocab() is a computed part, which the extractor reads as X; quotes, code, and identifiers are skipped
  for (const ok of ['Connect to the X Wi-Fi, then pick an X.', 'Open "FTC Dashboard" settings', 'Run `OpMode` here', 'opModeName and OpModeRunner', 'FTCScout data', 'FTC-style']) {
    assert.deepEqual(shared(ok).map((f) => f.text), ok === 'FTC-style' ? ['FTC'] : [], ok);
  }
  // not in FTC or FRC files, not with no program, and not in prose, headings, or Javadoc
  for (const program of [undefined, 'ftc', 'frc']) assert.ok(!rulesOf('Pick an OpMode', { kind: 'sentence', program }).includes('program-noun'), String(program));
  for (const kind of ['prose', 'heading', 'javadoc']) assert.ok(!rulesOf('Pick an OpMode', { kind, program: 'shared' }).includes('program-noun'), kind);
});

test('the program-noun ledger excuses counted nouns, fails a new one, and reports a stale count', () => {
  const f = (file, match, line) => ({ area: 'ui-pa', file, line, col: 1, level: 'error', rule: 'program-noun', match, suggestion: 'vocab', text: match, kind: 'sentence' });
  const other = { area: 'ui-pa', file: 'app/src/a.tsx', line: 9, col: 1, level: 'error', rule: 'terms', match: 'opmode', suggestion: 'OpMode', text: 'opmode', kind: 'sentence' };
  const ledger = { 'app/src/a.tsx': { OpMode: 2, FTC: 1 }, 'app/src/gone.tsx': { 'Control Hub': 1 } };
  const findings = [f('app/src/a.tsx', 'OpMode', 1), f('app/src/a.tsx', 'OpModes', 2), f('app/src/b.tsx', 'Driver Hub', 3), other];
  const r = applyProgramNounLedger(findings, ledger, { files: ['app/src/a.tsx', 'app/src/b.tsx'] });
  assert.equal(r.ledgered, 2, 'OpMode and OpModes count together within the 2 allowed');
  assert.deepEqual(r.fresh.map((x) => `${x.file}:${x.rule}:${x.match}`), ['app/src/a.tsx:terms:opmode', 'app/src/b.tsx:program-noun:Driver Hub']);
  assert.match(r.fresh[1].suggestion, /allows 0 "Driver Hub" in this file, found 1/);
  assert.deepEqual(r.staleLedger, [
    { file: 'app/src/a.tsx', noun: 'FTC', ledger: 1, found: 0 },
    { file: 'app/src/gone.tsx', noun: 'Control Hub', ledger: 1, found: 0 },
  ]);
  // one more OpMode than counted fails every OpMode of the file (the lint cannot tell which one is new)
  const over = applyProgramNounLedger([...findings, f('app/src/a.tsx', 'OpMode', 7)], ledger);
  assert.equal(over.fresh.filter((x) => x.rule === 'program-noun' && x.file === 'app/src/a.tsx').length, 3);
  assert.deepEqual(over.staleLedger, [], 'no stale report without the whole file list (one area)');
});

test('the checked-in ledger names files the lint reads, program nouns, and positive whole counts; the vocabulary table is exempt', () => {
  const ledger = loadProgramNounLedger(PROGRAM_NOUN_LEDGER);
  const files = new Set(sourceFiles());
  assert.ok(Object.keys(ledger).length > 0);
  for (const [file, counts] of Object.entries(ledger)) {
    assert.ok(files.has(file), file);
    assert.equal(programOf(file), 'shared', file);
    for (const [noun, n] of Object.entries(counts)) {
      assert.ok(PROGRAM_NOUNS.includes(noun), `${file}: ${noun}`);
      assert.ok(Number.isInteger(n) && n > 0, `${file}: ${noun} ${n}`);
    }
  }
  assert.ok(VOCABULARY_FILES.has('app/src/lib/vocab.ts'));
  assert.ok(!('app/src/lib/vocab.ts' in ledger));
});

test('every FTC program noun is a word of the FTC vocabulary, so each one has a vocab key to route to', () => {
  const words = Object.values(vocabulary('ftc', 'ftc-rc'));
  for (const n of terms.programs.ftc.programNouns) assert.ok(words.includes(n), n);
  assert.equal(VOCAB_KEYS.length, new Set(VOCAB_KEYS).size);
});

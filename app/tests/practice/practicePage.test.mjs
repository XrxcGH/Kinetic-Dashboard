// Practice Match page wiring, as text checks (no TSX imports): the nav entry right after Test Day in Robot, its
// stopwatch icon, the UI audit's visitPractice (Ready, AUTO, transition, TELEOP, Review, Full window) and its call, the
// audit-only clock hook (with Setup), the footer words, the shot log's scorer link, the sounds switch and the Setup and
// Ready buttons that create the audio only from a click, and the STOP-only robot path.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** The page entries in order, parsed the way the UI audit's readPages() does. */
function pageEntries() {
  const src = read('src/pages/index.ts');
  const start = src.indexOf('export const pages');
  const body = src.slice(start, src.indexOf('];', start));
  const hits = [...body.matchAll(/\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g)].map((m) => ({ id: m[1], label: m[2], at: m.index }));
  return hits.map((h, i) => {
    const chunk = body.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : body.length);
    return { ...h, section: /section:\s*'([^']+)'/.exec(chunk)?.[1], hint: /hint:\s*'([^']+)'/.exec(chunk)?.[1], optional: /optional:\s*true/.test(chunk) };
  });
}

test('pages/index.ts lists Practice Match right after Controllers, in Drive, always listed, with a hint', () => {
  const pages = pageEntries();
  const at = pages.findIndex((p) => p.id === 'controllers');
  const p = pages[at + 1];
  assert.equal(p?.id, 'practice');
  assert.equal(p.label, 'Practice Match');
  assert.equal(p.section, 'Drive');
  assert.equal(p.optional, false);
  assert.ok(p.hint && p.hint.length > 20, 'a nav hint');
  assert.equal(pages.filter((x) => x.id === 'practice').length, 1);
  assert.match(read('src/pages/index.ts'), /import PracticePage from '\.\/PracticePage';/);
});

test('shell/NavIcons.tsx draws a practice (stopwatch) icon', () => {
  const src = read('src/shell/NavIcons.tsx');
  assert.match(src, /\/\/ Practice Match: a stopwatch\.\n\s*practice: \(/);
});

test('the UI audit visits the practice states through the audit-only clock hook', () => {
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/practice.mjs');
  assert.match(audit, /async function visitPractice\(page, combo, p\)/);
  assert.match(visits, /if \(p\.id === 'practice'\) await visitPractice\(page, combo, p\);/);
  for (const state of ["'AUTO'", "'Transition'", "'TELEOP'", "'Review'", "'Full window'"]) assert.ok(audit.includes(state), `captures ${state}`);
  assert.match(audit, /window\.__kineticPractice\.reset\(\)|__kineticPractice\?\.reset\(\)/, 'resets the clock afterwards');
  const page = read('src/pages/PracticePage.tsx');
  assert.match(page, /if \(canvasAuditOn\(\)\) \{\s*\(globalThis[^]*__kineticPractice = \{/, 'the hook exists only while the audit runs');
  assert.match(page, /jump: \(periodId, remainingS\) => jumpPracticeClock\(periodId, remainingS\)/);
  assert.match(page, /data-practice-full/);
  assert.match(read('src/practice/Scorer.tsx'), /data-practice-review=/);
});

test('the page says it is an estimate and names the rules it used', () => {
  const page = read('src/pages/PracticePage.tsx');
  assert.ok(page.includes("'Practice estimate. Official scores come from the referees.'"));
  assert.match(page, /sourceLine\(pack\)/);
  // the rule numbers come from the season rules
  assert.match(page, /Competition mode is on\{ruleIds\.length \? ` \(\$\{listText\(ruleIds\)\}\)` : ''\}:/);
  assert.doesNotMatch(page.replace(/^\s*(\/\/|\*).*$/gm, ''), /R\d{3}/);
});

test('the shot log reaches the scorer, and the sounds switch, Set up match, and Ready prepare audio from the click', () => {
  assert.match(read('src/pages/ShooterPage.tsx'), /import \{ connectMatchScorer \} from '\.\.\/practice\/matchStore';\n[^]*\nconnectMatchScorer\(\);/);
  const clock = read('src/practice/ClockPanel.tsx');
  assert.match(clock, /const toggleSounds = \(on: boolean\) => \{\s*if \(on\) prepareSounds\(true\);\s*void setSoundSettings\(\{ on \}\);/);
  assert.match(clock, /const setUp = \(\) => \{[^]*prepareSounds\(\);\s*setupPracticeMatch\(\);/);
  assert.match(clock, /const ready = \(\) => \{\s*prepareSounds\(\);\s*readyPracticeMatch\(\);/);
  assert.match(clock, /onClick=\{ready\} autoFocus/, 'Ready takes the focus, so the keyboard reaches it at once');
  // Everything that shows the practice clock loads the run-time watch (sounds from a gesture, STOPs, and marks).
  assert.match(clock, /^import '\.\/matchRuntime';$/m);
  assert.match(read('src/widgets/basic/robot.tsx'), /^import '\.\.\/\.\.\/practice\/matchRuntime';$/m);
});

test('the STOPs go through the connection bar STOP path; Kinetic never sends INIT or START', () => {
  const runtime = read('src/practice/matchRuntime.ts');
  assert.match(runtime, /import \{ sendStop \} from '\.\.\/robot\/stopOpMode';/);
  assert.match(read('src/shell/ConnectionBar.tsx'), /<StopButton className="connbar-stop" off=\{<StopOff lost=\{!hasRobot\} \/>\} \/>/);
  assert.match(read('src/robot/StopButton.tsx'), /await sendStop\(\);/);
  for (const f of ['src/practice/matchRuntime.ts', 'src/practice/clockStore.ts', 'src/practice/enforcement.ts', 'src/practice/ClockPanel.tsx']) {
    assert.doesNotMatch(read(f), /opMode\(\s*'(init|start)'/, `${f} never sends INIT or START`);
  }
});

test('the audit captures Setup through the audit-only hook', () => {
  assert.ok(read('scripts/ui-audit/visits/practice.mjs').includes("step(combo, p, 'Setup'"));
  assert.match(read('src/pages/PracticePage.tsx'), /setup: \(on\) => \{/);
});

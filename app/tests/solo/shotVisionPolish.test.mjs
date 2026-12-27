// Shooter and Vision polish (OPEN-QUESTIONS 2026-12-14, decided items 13, 15, 16, and 17): the Shot session's Result menu
// shows each word's symbol, the next shot to rate is a highlighted row, the guide starts closed for new users only, Made
// and Missed are large buttons, and Dip, Battery, and Pose hide at 1024 px and narrower; the Vision accuracy test's
// "Record in 5 s" waits for a fresh vision pose and says so; the OpMode runner's stop note shows for faults and for stops
// nobody pressed; and each Vision tool's hint is one short line under its button.
// The pages are React, so their pure helpers are bundled with esbuild (tests/fix19/bundle.mjs) into an OS temp folder;
// the wiring is checked in the source.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { STOP_REASON_BLUR, STOP_REASON_CLICK, STOP_REASON_HIDDEN, STOP_REASON_KEY, STOP_REASON_LEFT } from '../../src/tuning/runModel.ts';
import { GENERIC_RESULTS } from '../../shared/season.ts';
import { bundle, read } from '../fix19/bundle.mjs';

let ACC;
let SHOT;
let cleanup;

before(async () => {
  const b = await bundle('shot-vision-polish', [
    `export * as acc from './src/pages/vision/AccuracyTest.tsx';`,
    `export * as shot from './src/pages/shooter/ShotSession.tsx';`,
    `export * as table from './src/pages/shooter/ShotLogTable.tsx';`,
    `export * as rating from './src/pages/shooter/shotRating.ts';`,
  ]);
  ACC = b.mod.acc;
  SHOT = { ...b.mod.shot, ...b.mod.table, ...b.mod.rating };
  cleanup = b.cleanup;
});

after(() => cleanup?.());

// ------------------------------------------------------------------------------------------------ item 13: Shot session

test('the Result menu shows each word with its symbol; the option keeps the word alone as its name', () => {
  const byId = Object.fromEntries(GENERIC_RESULTS.map((r) => [r.id, SHOT.resultOptionText(r)]));
  assert.equal(byId.score, '✓ Score');
  assert.equal(byId.miss, '✕ Miss');
  assert.equal(SHOT.resultOptionText({ symbol: '', label: 'In' }), 'In', 'a word with no symbol stays plain');
  const src = read('src/pages/shooter/ShotLogTable.tsx');
  assert.match(src, /aria-label=\{r\.label\}/, 'the accessible name is the word, as before');
  assert.match(src, /\{resultOptionText\(r\)\}/);
  assert.match(src, /<option value="">No result<\/option>/, 'the menu stays a menu');
});

test('the next shot to rate is a highlighted row, with its place said to screen readers', () => {
  const src = read('src/pages/shooter/ShotLogTable.tsx');
  assert.match(src, /className=\{s\.id === target\?\.id \? 'ss-row-next' : s\.id === lastId \? 'sp-row-flash' : ''\}/);
  assert.match(src, /\{s\.id === target\?\.id && <span className="sp-sr-only">, next to rate<\/span>\}/);
  const css = read('src/pages/shooter/shotSession.css');
  assert.match(css, /\.ss-row-next td \{[^}]*background: var\(--accent-soft/);
  assert.match(css, /\.ss-row-next td:first-child \{[^}]*box-shadow: inset 3px 0 0 var\(--accent/);
  assert.match(read('src/pages/shooter/ShotSession.tsx'), /import '\.\/shotSession\.css';/);
});

test('the guide starts closed for new users only: the same key, so a stored choice is kept', () => {
  assert.equal(SHOT.SHOT_GUIDE_KEY, 'kinetic.shotSession.guide');
  assert.equal(SHOT.SHOT_GUIDE_DEFAULT_OPEN, false);
  const src = read('src/pages/shooter/ShotSession.tsx');
  assert.match(src, /usePersistentState<boolean>\(SHOT_GUIDE_KEY, SHOT_GUIDE_DEFAULT_OPEN\)/);
  assert.doesNotMatch(src, /'kinetic\.shotSession\.guide', true\)/);
});

test('Made and Missed are large buttons (M and N still work); they stay in place while every shot has a result', () => {
  const page = read('src/pages/shooter/ShotSession.tsx');
  const src = read('src/pages/shooter/ShotRateButtons.tsx');
  assert.equal((src.match(/className="btn ss-rate-btn"/g) ?? []).length, 2);
  assert.match(src, /aria-keyshortcuts="M"/);
  assert.match(src, /aria-keyshortcuts="N"/);
  assert.match(src, /Made \(M\)/);
  assert.match(src, /Missed \(N\)/);
  assert.equal((src.match(/aria-disabled=\{!target \|\| undefined\}/g) ?? []).length, 3, 'off, not removed, so the table does not jump');
  assert.doesNotMatch(src, /\sdisabled=\{!target\}/, 'aria-disabled, so a focused button keeps the focus after the last rating');
  assert.match(page, /if \(!target \|\| !word\) return false;/, 'with nothing to rate, a press does nothing');
  const offCss = read('src/pages/shooter/shotSession.css');
  assert.match(offCss, /\.btn\.ss-rate-btn\[aria-disabled='true'\] \{[^}]*opacity: 0\.5;/);
  for (const s of [page, src, read('src/pages/shooter/ShotDistanceStrip.tsx')]) assert.doesNotMatch(s, /className="btn small" onClick=\{\(\) => rate\(/, 'no small rate buttons left in the strip');
  assert.match(page, /shotKeyAction\(e, isTextTarget\(e\.target\)\)/);
  const css = read('src/pages/shooter/shotSession.css');
  const big = /\.btn\.ss-rate-btn \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.ok(Number(/min-height: (\d+)px/.exec(big)?.[1]) >= 48, 'at least 48 px tall');
  assert.ok(Number(/font-size: (\d+)px/.exec(big)?.[1]) >= 18, 'large words');
});

test('the next shot to rate scrolls into view in the table box only, by the nearest rule', () => {
  const view = { top: 100, bottom: 400 };
  assert.equal(SHOT.nearestScrollTop(50, view, { top: 150, bottom: 190 }), 50, 'in view: no scroll');
  assert.equal(SHOT.nearestScrollTop(50, view, { top: 420, bottom: 460 }), 110, 'below: its bottom meets the view bottom');
  assert.equal(SHOT.nearestScrollTop(50, view, { top: 80, bottom: 120 }), 30, 'above (under the header): its top meets the view top');
  assert.equal(SHOT.nearestScrollTop(0, view, { top: 450, bottom: 850 }), 350, 'taller than the view: its top shows');
  const src = read('src/pages/shooter/ShotLogTable.tsx');
  assert.match(src, /<div className="table-box" ref=\{boxRef\}/);
  const fx = src.slice(src.indexOf('const boxRef = '), src.indexOf('}, [targetId]);'));
  assert.match(fx, /querySelector<HTMLElement>\('tr\.ss-row-next'\)/);
  assert.match(fx, /box\.scrollTo\(\{ top: next, behavior: scrollBehavior\(\) \}\)/, 'smooth unless motion is reduced');
  assert.doesNotMatch(fx, /scrollIntoView/, 'never scrolls the page');
});

test('at 1024 px and narrower, Dip, Battery, Pose, and Predicted hide so the table never scrolls sideways', () => {
  const src = read('src/pages/shooter/ShotLogTable.tsx');
  assert.match(src, /<table className="table sp-dense-table ss-table"/);
  const heads = [...src.matchAll(/<th className="ss-col-wide"[^>]*>\s*(\w+)\s*<\/th>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ['Dip', 'Battery', 'Pose', 'Predicted']);
  assert.equal((src.match(/<td[^>]*className="mono ss-col-wide"/g) ?? []).length, 3, 'one cell per hidden column');
  const css = read('src/pages/shooter/shotSession.css');
  assert.match(css, /@media \(max-width: 1024px\) \{\s*\.ss-table \.ss-col-wide \{\s*display: none;/);
});

// ------------------------------------------------------------------------------------------------ item 15: Record in 5 s

test('"Record in 5 s" is off until a fresh vision pose arrives, with a short reason beside it', () => {
  assert.equal(ACC.poseReady('fresh'), true);
  for (const s of ['stale', 'none', 'noTopic']) assert.equal(ACC.poseReady(s), false, s);
  assert.equal(ACC.WAITING_POSE_TEXT, 'Waiting for a vision pose');
  const src = read('src/pages/vision/AccuracyTest.tsx');
  assert.match(src, /const waitingPose = connected && live\.state !== 'noTopic' && !poseReady\(live\.state\);/);
  assert.match(src, /const canRecord = connected && live\.state !== 'noTopic' && !waitingPose && !recording && !!sel;/);
  // the same rule a recorded frame uses
  assert.match(src, /classifyFrame\(r\.state === 'fresh', /);
  // the reason keeps its space on the selected row (hidden while the pose is current), so the table never jumps
  assert.match(src, /\{isSel && \(\s*<span id=\{`\$\{uid\}-wait`\} className="hint vp-acc-wait" aria-hidden=\{waitingPose && !recording \? undefined : true\}>\s*\{WAITING_POSE_TEXT\}/);
  const css = read('src/pages/vision/vision.css');
  assert.match(css, /\.vp-acc-wait\[aria-hidden='true'\] \{\s*visibility: hidden;/);
  // off by aria-disabled with a guarded press, so a focused Record keeps the focus when the pose goes stale
  assert.match(src, /aria-disabled=\{!canRecord \|\| undefined\}/);
  assert.match(src, /onClick=\{\(e\) => \{\s*if \(!canRecord\) return;/);
  assert.doesNotMatch(src, /\sdisabled=\{!canRecord\}/);
  assert.match(src, /aria-describedby=\{waitingPose && isSel && !recording \? `\$\{uid\}-wait` : undefined\}/);
  // the countdown's gate does not need a pose: the person may cross the camera's view while stepping out
  const gate = src.slice(src.indexOf('function flowGate('), src.indexOf('function startFlow('));
  assert.doesNotMatch(gate, /poseReady|live\.state/);
});

// ------------------------------------------------------------------------------------------------ item 16: stop note

test('the stop note under the OpMode runner shows for faults and for stops nobody pressed, not for a pressed stop', () => {
  const src = read('src/components/OpModeRunner.tsx');
  const m = /const UNPRESSED_STOPS: readonly string\[\] = \[([^\]]*)\];/.exec(src);
  assert.ok(m, 'the list of stops nobody pressed');
  const names = m[1].split(',').map((s) => s.trim());
  assert.deepEqual(names, ['STOP_REASON_BLUR', 'STOP_REASON_HIDDEN', 'STOP_REASON_LEFT', 'OPMODE_STOP_CONNECTION', 'COUNTDOWN_PAUSED']);
  assert.ok(!names.includes('STOP_REASON_KEY') && !names.includes('STOP_REASON_CLICK'), 'a pressed stop leaves no note');
  assert.ok(STOP_REASON_BLUR && STOP_REASON_HIDDEN && STOP_REASON_LEFT && STOP_REASON_KEY && STOP_REASON_CLICK);
  assert.match(src, /setLastEnd\(reason && \(end === 'fault' \|\| UNPRESSED_STOPS\.includes\(reason\)\) \? \{ end, text: reason \} : null\);/);
});

// ------------------------------------------------------------------------------------------------ item 17: Tools card

test('each Vision tool hint is one short line under its button, not a tooltip', () => {
  const files = ['src/pages/vision/TagMapEditor.tsx', 'src/pages/vision/AccuracyTest.tsx', 'src/pages/vision/FrameLibrary.tsx', 'src/pages/vision/ColorTuner.tsx'];
  for (const f of files) {
    const hint = /_TOOL = \{[^}]*hint: (['"])(.*?)\1,/s.exec(read(f))?.[2];
    assert.ok(hint, f);
    assert.ok(hint.length <= 36, `${f}: "${hint}" fits one line of the narrowest tool column`);
    assert.match(hint, /^[A-Z][^.]*\.$/, `${f}: one sentence`);
  }
  const page = read('src/pages/VisionPage.tsx');
  assert.match(page, /<span className="hint">\{t\.hint\}<\/span>/);
  assert.doesNotMatch(page, /title=\{t\.hint\}/);
});

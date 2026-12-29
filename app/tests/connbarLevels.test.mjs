// The connection bar's fit levels (S2W8): with no OpMode running, the "No OpMode" badge gives way whole on its own
// level, before the tight level (where the robot group may shrink, so the bar can no longer measure what does not fit
// and the badge's words used to run over the battery chip).  On the tight level a named OpMode badge shortens its name
// and clips inside itself, never painting past its edge.  Checked in the source.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCss } from './helpers/css.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function levels(src) {
  return Object.fromEntries([...src.matchAll(/^const (LV_[A-Z_]+) = (\d+);/gm)].map((m) => [m[1], Number(m[2])]));
}

test('the idle OpMode badge gives way one level before the tight level; the theme switch, the battery, and the address go last', () => {
  const src = read('shell/ConnectionBar.tsx');
  const lv = levels(src);
  assert.deepEqual(lv, { LV_DETAILS: 1, LV_NO_LATENCY: 2, LV_SHORT_STATUS: 3, LV_COMPACT_ADDR: 4, LV_ICON_STATUS: 5, LV_ICON_ALLIANCE: 6, LV_NO_IDLE_OP: 7, LV_TIGHT: 8, LV_NO_THEME: 9, LV_NO_BATTERY: 10, LV_NO_ADDR: 11, LV_ICON_DISCONNECT: 12, LV_DOT_REC: 13, LV_NO_STATUS: 14, LV_NO_OP: 15, LV_NO_REC: 16 });
  assert.match(src, /useFitLevel\(barRef, LV_NO_REC, fitKey, detailsOpen \|\| stopHeld\)/, 'the fit runs up to the last level');
  assert.match(src, /const showOp = lv < \(opName \? LV_NO_OP : LV_NO_IDLE_OP\);/, 'the badge without a name leaves the bar long before one with a name');
  assert.match(src, /\{showOp && \(\s*<span\s+className=\{`badge \$\{opStateInfo/, 'the badge renders only while showOp');
  assert.match(src, /<span>\{opModeState \? 'No OpMode' : 'OpMode unknown'\}<\/span>/);
});

test('Red and Blue keep their words one level longer than the status, and the lock shows until the OpMode name shortens', () => {
  const src = read('shell/ConnectionBar.tsx');
  assert.match(src, /<AllianceChip iconOnly=\{robotGroup && lv >= LV_ICON_ALLIANCE\} showLock=\{!tight\} \/>/);
  assert.match(src, /\{locked && showLock && <Icon name="lock" size=\{12\} \/>\}/);
});

test('at last a recording shows its dot only, with its name in the label, so STOP is never cut', () => {
  const src = read('shell/ConnectionBar.tsx');
  assert.match(src, /<RecIndicator startedAt=\{recStarted\} dotOnly=\{lv >= LV_DOT_REC\} \/>/);
  assert.match(src, /const showRec = recording && !\(showDetails && lv >= LV_NO_REC\);/);
  assert.match(src, /recording && !showRec \? \[\{ k: 'Recording', v: 'On' \}\]/, 'the details say it when the dot is gone');
  assert.match(src, /robotGroup && lv >= LV_NO_STATUS \? null/, 'the status bar repeats the connection');
  assert.match(src, /aria-label=\{dotOnly \? 'Recording' : undefined\}/);
});

test('the details popover still names the OpMode when the badge is gone', () => {
  const src = read('shell/ConnectionBar.tsx');
  assert.match(src, /\{ k: 'OpMode', v: opName \? `\$\{opWord\}: \$\{opName\}` : opModeState \? 'None running' : 'Unknown' \}/);
});

test('on the tight level the OpMode badge clips inside itself instead of drawing over the battery', () => {
  const css = readCss('styles/theme.css');
  const rule = /\.connbar-tight \.connbar-op \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /flex: 0 1 auto;/);
  assert.match(rule, /min-width: 0;/);
  assert.match(rule, /overflow: hidden;/);
  assert.equal(read('shell/ConnectionBar.tsx').split("data-fit={tight ? '' : undefined}").length, 5, 'what the badge or its group would clip brings the next level, so STOP is never cut');
  assert.match(read('shell/useFitLevel.ts'), /querySelectorAll<HTMLElement>\('\[data-fit\]'\)/);
  assert.match(/\.connbar-battery \{([^}]*)\}/.exec(css)?.[1] ?? '', /flex: none;/, 'the battery chip never shrinks');
});

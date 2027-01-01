// The status bar's middle and what it no longer repeats (src/shell/StatusBar.tsx, 1.9.1 B8).  The connection bar is
// the one place for the robot name, OpMode, round trip, and battery (with STOP); the status bar keeps the connection
// in words (the app's announcer), the team label, messages (the fault chip, updates), and the version.  The middle
// shows only the team label, and its tooltip is the team line, which adds the team name when one is set.
// Reads the sources as text.  Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

test('the status bar does not repeat the robot name, OpMode, round trip, or battery', () => {
  const src = read('src/shell/StatusBar.tsx');
  for (const re of [/hello\.robot\.name/, /visibleOpModeName/, /opModeState/, /latencyMs/, /useBatteryVolts/, /formatVolts/, /statusbar-latency/, /No OpMode/]) {
    assert.doesNotMatch(src, re, `StatusBar.tsx still shows ${re}`);
  }
});

test('the status bar keeps the connection in words, the team label, messages, and the version', () => {
  const src = read('src/shell/StatusBar.tsx');
  assert.match(src, /className=\{`statusbar-cell statusbar-conn \$\{conn\.tone\}`\} role="status" aria-live="polite"/, 'the connection announcer stays');
  assert.match(src, /<span className="statusbar-team">\{teamText\}<\/span>/);
  assert.match(src, /<UpdateChip \/>/);
  assert.match(src, /className="statusbar-item statusbar-fault"/);
  assert.match(src, /<span className="mono">v\{version\}<\/span>/);
});

test('the middle shows the team label, and its tooltip is the team line', () => {
  const src = read('src/shell/StatusBar.tsx');
  assert.match(src, /const fullTeam = teamLine\(team\);/);
  assert.match(src, /<div className="statusbar-cell statusbar-center" title=\{fullTeam \|\| undefined\}>/);
  // the label gives way at a narrow level, and screen readers still get it
  assert.match(src, /\{teamText && level >= LV_NO_TEAM && <span className="sr-only">\{teamText\}<\/span>\}/);
});

test('the connection bar still shows the robot name, round trip, OpMode with STOP, and battery', () => {
  const src = read('src/shell/ConnectionBar.tsx');
  assert.match(src, /\{robotName\} · <span className="connbar-latency">\{latencyText\}<\/span>/);
  assert.match(src, /className=\{`badge \$\{opStateInfo\(opModeState\?\.state\)\.tone\} connbar-op`\}/);
  assert.match(src, /<StopButton className="connbar-stop" off=\{<StopOff lost=\{!hasRobot\} \/>\} \/>/);
  assert.match(read('src/robot/StopButton.tsx'), /<span aria-hidden>■<\/span> STOP/);
  assert.match(src, /connbar-battery/);
});

test('the STOP button names its key, and the battery says "under load" while an OpMode runs (1.9.13)', () => {
  const src = read('src/shell/ConnectionBar.tsx');
  assert.match(read('src/robot/StopButton.tsx'), /title="Stop the OpMode now \(Esc\)"/);
  // The words give way on a narrow bar; the tooltip, the details, and screen readers keep them.
  assert.match(src, /\{underLoad && lv < LV_COMPACT_ADDR \? ' under load' : <span className="sr-only">, \{batteryWord\}<\/span>\}/);
  assert.match(src, /title=\{`Battery \$\{formatVolts\(battery\)\} \(\$\{batteryWord\}\)`\}/);
  assert.match(src, /^    underLoad,$/m, 'the fit measures again when the words come or go');
});

test('the build time reads in local time, with the raw time in the tooltips (1.9.13, audit L8 and L42)', () => {
  const src = read('src/shell/ConnectionBar.tsx');
  assert.equal((src.match(/built \$\{formatWhen\(buildTime\)\}/g) ?? []).length, 2);
  assert.match(src, /Build time: \$\{buildTime\}/);
  assert.match(src, /title: buildTime \}/);
  assert.match(src, /<dd title=\{r\.title\}>/);
});

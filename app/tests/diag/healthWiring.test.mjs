// The Robot health wiring (DIAGNOSTICS T6), checked in the source: the watcher is imported once by the always-mounted
// status bar, the Hardware page renders Robot health first, the Hub health widget is registered, Settings deep links
// reach the Robot health card and Season rules, and the help text is Kinetic's own (no team names, the Oxford comma).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

test('the status bar imports the health watcher once, for its side effect', () => {
  const src = read('shell/StatusBar.tsx');
  assert.equal((src.match(/import '\.\.\/robot\/diagWatch';/g) ?? []).length, 1);
  assert.ok(!/from '\.\.\/robot\/diagWatch'/.test(src));
});

test('the watcher never sends anything to the robot and ignores replays', () => {
  const src = read('robot/diagWatch.ts');
  assert.ok(!/\.(send|request)\(/.test(src));
  assert.match(src, /s\.source !== 'live'/);
});

test('the Hardware page renders Robot health before its other cards', () => {
  const src = read('pages/HardwarePage.tsx');
  const health = src.indexOf('<HealthSection />');
  assert.ok(health > 0);
  assert.ok(health < src.indexOf('<ExpectedNames'));
  assert.ok(health < src.indexOf('<DeviceTester'));
});

test('the Hubs card keeps the R503 slot and reads the focus param', () => {
  const src = read('pages/hardware/HealthSection.tsx');
  assert.match(src, /data-slot="r503"/);
  assert.match(src, /params\.focus !== 'hubs'/);
});

test('the Hub health widget is registered (appended) with a 4 x 3 default', () => {
  const index = read('widgets/special/index.ts');
  assert.match(index, /import \{ hubHealthWidget \} from '\.\/HubHealthWidget';/);
  assert.match(index, /hubHealthWidget,\n/);
  const widget = read('widgets/special/HubHealthWidget.tsx');
  assert.match(widget, /type: 'hubHealth'/);
  assert.match(widget, /defaultSize: \{ w: 4, h: 3 \}/);
  assert.match(widget, /export function HubTable/);
  assert.match(widget, /export function MotorCurrentTable/);
});

test('the Link and power widget is registered after Hub health, 4 x 3, and the Hardware page shows its card second', () => {
  const index = read('widgets/special/index.ts');
  assert.match(index, /import \{ linkPowerWidget \} from '\.\/LinkPowerWidget';/);
  assert.match(index, /hubHealthWidget,\n {2}linkPowerWidget,\n\];/);
  const widget = read('widgets/special/LinkPowerWidget.tsx');
  assert.match(widget, /type: 'linkPower'/);
  assert.match(widget, /defaultSize: \{ w: 4, h: 3 \}/);
  assert.match(widget, /export function LinkChart/);
  assert.ok(widget.includes("Laptop link (Kinetic's own connection), not the Driver Station link"));
  assert.ok(!/\.(send|request)\(|useHubSampling|useHwMonitor/.test(widget), 'no robot request (competition mode, R704)');
  const health = read('pages/hardware/HealthSection.tsx');
  const hubs = health.indexOf('<HubsCard />');
  const link = health.indexOf('<LinkPowerCard />');
  const loop = health.indexOf('<LoopCard />');
  assert.ok(hubs > 0 && hubs < link && link < loop, 'Hubs, Link and power, then Loop');
  assert.match(read('pages/hardware/LoopCard.tsx'), /Robot app memory: /);
});

test('Settings deep links: robothealth opens Network, season opens Project', () => {
  const src = read('pages/SettingsPage.tsx');
  assert.match(src, /robothealth: 'network'/);
  assert.match(src, /season: 'project'/);
  assert.match(read('pages/settings/NetworkTab.tsx'), /<Card id="robothealth"/);
});

test('health sampling is never requested in competition mode or during a replay', () => {
  const src = read('components/diag/useHubSampling.ts');
  assert.match(src, /competitionLocal/);
  assert.match(src, /source === 'replay'/);
  assert.match(src, /scope: 'hubs'/);
});

test('the help and card text is generic: no team numbers or names', () => {
  for (const rel of ['components/diag/HubLedHelp.tsx', 'pages/hardware/HealthSection.tsx', 'pages/hardware/LoopCard.tsx', 'widgets/special/HubHealthWidget.tsx']) {
    const src = read(rel);
    assert.ok(!/\b38063\b/.test(src), rel);
  }
});

test('accessible names: the Hubs wrapper is a named group, row LED buttons name their hub, no aria-label on a bare span', () => {
  assert.match(read('pages/hardware/HealthSection.tsx'), /id="hardware-hubs"[^>]*role="group" aria-label="Hubs card"/);
  const widget = read('widgets/special/HubHealthWidget.tsx');
  assert.equal((widget.match(/ariaLabel=\{`LED codes: \$\{r\.name\} is not responding`\}/g) ?? []).length, 2);
  assert.ok(!/<span[^>]*aria-label=/.test(widget));
  assert.match(read('components/diag/HubLedHelp.tsx'), /aria-label=\{ariaLabel\}/);
});

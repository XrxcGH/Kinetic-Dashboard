// The Battery card (src/widgets/basic/BatteryWidget.tsx, 1.9.1 audit B9): one battery look.  The volts with a Good, Getting
// low, or Low: charge it word (Under load while an OpMode runs; 1.9.13 Q2) over a bar with a round-volt scale on 11 to
// 13.5 V, and the last 5 minutes as a trend once the card is tall enough (BATTERY_TREND_MIN_H).  Older battery cards
// (topic and roles only, or the old 4 to 13 V range) read the same defaults, and the Voltage view stays in the gallery.  The files are bundled with esbuild into a fresh OS temp folder and rendered with react-dom/server;
// nothing is written inside the repository.  Fixtures are generic; no team's names.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const slash = (p) => p.replace(/\\/g, '/');
let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-battery-card-'));
  const out = path.join(tmp, 'battery.cjs');
  await build({
    stdin: {
      contents: [
        ...['graphs.ts', 'BatteryWidget.tsx', 'NumberBarWidget.tsx', 'GaugeDial.tsx', 'GyroWidget.tsx', 'batteryLayout.ts', 'batteryRange.ts'].map((f) => `export * from ${JSON.stringify(slash(path.join(APP, 'src/widgets/basic', f)))};`),
        `export { BATTERY_WARN, BATTERY_LOW } from ${JSON.stringify(slash(path.join(APP, 'src/robot/powerLimits.ts')))};`,
        `export { useRobot } from ${JSON.stringify(slash(path.join(APP, 'src/robot/store.ts')))};`,
        `export { pushSample, clearHistory } from ${JSON.stringify(slash(path.join(APP, 'src/robot/history.ts')))};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'battery.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty' },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    nodePaths: [path.join(APP, 'node_modules')],
    logLevel: 'error',
    absWorkingDir: APP,
  });
  // Just enough of a page for the stores to set themselves up.
  globalThis.window ??= globalThis;
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.document ??= { documentElement: { dataset: {}, style: { setProperty() {} } }, addEventListener() {}, removeEventListener() {} };
  const error = console.error;
  console.error = (...a) => {
    if (!/useLayoutEffect does nothing on the server/.test(String(a[0]))) error(...a);
  };
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const TOPICS = { 'Robot/Battery': { name: 'Robot/Battery', type: 'double', writable: false, meta: { role: 'batteryVolts' } } };

/**
 * Renders the Battery card with `volts` on Robot/Battery, connected (server rendering reads the store's initial state).
 * `opModeState` puts an OpMode in INIT or RUNNING.
 */
function render(config, volts, size, opModeState = null, card = M.battery) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, { status: 'connected', source: 'live', topicsListed: true, topics: TOPICS, values: { 'Robot/Battery': volts }, opModeState });
  M.useRobot.setState(init, true);
  try {
    const props = { id: 'w1', config, setConfig() {}, width: size.width, height: size.height, editing: false, updatePeriodMs: 100 };
    return M.renderToStaticMarkup(M.createElement(card.component, props));
  } finally {
    for (const k of Object.keys(init)) if (!(k in saved)) delete init[k];
    Object.assign(init, saved);
    M.useRobot.setState(init, true);
  }
}

// Card content sizes on the 64 px grid (12 px padding, 36 px title bar, 10 px gap).
const SIZE_3x2 = { width: 158, height: 58 };
const SIZE_3x3 = { width: 158, height: 122 };
const SIZE_3x4 = { width: 158, height: 186 };
const OLD = { topic: '' }; // a battery card saved before 1.9.1: topic (empty: found by role) only

test('the heading card rounds before it wraps: never 360.0, -180.0, or -0.0', () => {
  const at = (deg, ccwPositive, more = {}) => {
    const html = render({ topic: 'Robot/Battery', units: 'deg', ccwPositive, ...more }, deg, { width: 200, height: 200 }, null, M.gyro);
    assert.doesNotMatch(html, /NaN|Infinity/);
    return html.match(/>(-?[\d.]+°)</)?.[1];
  };
  for (const [deg, up, cw] of [[359.97, '0.0°', '0.0°'], [-0.03, '0.0°', '0.0°'], [-0, '0.0°', '0.0°'], [-179.98, '180.0°', '180.0°'], [180.04, '180.0°', '180.0°'], [719.96, '0.0°', '0.0°'], [-90, '-90.0°', '270.0°'], [359.9, '-0.1°', '359.9°'], [45.25, '45.3°', '45.3°']])
    assert.deepEqual([at(deg, true), at(deg, false)], [up, cw], String(deg));
  // a number whose degrees overflow is no heading, and the next one shows again
  assert.equal(at(1e308, true, { units: 'rad' }), undefined);
});

test('the gallery keeps both cards: Battery and the Voltage view', () => {
  const types = M.graphWidgets.map((d) => d.type);
  assert.ok(types.includes('battery') && types.includes('voltage'));
  assert.deepEqual(M.battery.minSize, { w: 2, h: 2 });
  assert.deepEqual(M.battery.defaultConfig(undefined), { topic: '', roles: [{ key: 'topic', bind: 'battery' }] });
  assert.doesNotMatch(M.battery.description, /colour|behaviour|centre/);
});

test('batteryLayout: the trend from BATTERY_TREND_MIN_H, and every part fits the height', () => {
  assert.equal(M.BATTERY_TREND_MIN_H, 110);
  assert.equal(M.batteryLayout(158, 58).trendH, 0);
  assert.equal(M.batteryLayout(158, 109).trendH, 0);
  assert.ok(M.batteryLayout(158, 110).trendH >= 32);
  assert.ok(M.batteryLayout(158, 122).trendH > 0);
  // A 2-row card keeps the scale's labels and the word badge.
  const short = M.batteryLayout(158, 58);
  assert.equal(short.labels, true);
  assert.equal(short.mark, 'badge');
  // A longer word shows as a badge only where the volts and the badge both fit the width; else the glyph.
  assert.equal(M.batteryLayout(158, 58, 'Getting low').mark, 'glyph');
  assert.equal(M.batteryLayout(158, 58, 'Low: charge it').mark, 'glyph');
  assert.equal(M.batteryLayout(260, 58, 'Low: charge it').mark, 'badge');
  assert.equal(M.batteryLayout(320, 186, 'Possible brownout').mark, 'badge');
  // Narrow: the glyph in its circle.  Very short: the glyph moves in front of the volts.
  assert.equal(M.batteryLayout(100, 58).mark, 'glyph');
  assert.equal(M.batteryLayout(158, 26).mark, 'inline');
  const SCALE = { labels: 20 + 3, ticks: 6 + 3 };
  for (let h = 26; h <= 600; h++) {
    for (const w of [60, 94, 158, 222, 480, 1200]) {
      const L = M.batteryLayout(w, h);
      const scale = L.labels ? SCALE.labels : L.ticks ? SCALE.ticks : 0;
      const used = L.headH + L.gap + L.barH + scale + (L.trendH ? L.gap + L.trendH : 0);
      assert.ok(used <= h, `${w}x${h}: ${used} px of parts`);
      assert.ok(L.font >= 12 && L.headH >= Math.floor(L.font * 1.15), `${w}x${h}: the volts fit their row`);
    }
  }
});

test('render at 3x2: the volts, the word, and the bar with its scale; no trend', () => {
  const html = render(OLD, 12.8, SIZE_3x2);
  assert.match(html, /class="bw-battery ok"/);
  assert.match(html, /aria-label="Battery 12\.80 volts, Good"/);
  assert.match(html, /<span class="badge ok">✓ Good<\/span>/);
  assert.match(html, /class="bw-battery-bar" aria-hidden="true"><div class="bw-bar-track"/);
  assert.match(html, /class="bw-ticks"/);
  assert.doesNotMatch(html, /<canvas/);
  // The limit notches at 12.6 V and 12 V on the default 11 to 13.5 V bar.
  assert.match(html, /bw-bar-mark warn" style="left:[\d.]+%"/);
  assert.match(html, /bw-bar-mark err" style="left:[\d.]+%"/);
});

test('render at 3x3 and 3x4: the trend joins the bar once it has a sample', () => {
  M.clearHistory();
  // No history yet: no trend (an empty chart would show only the low band, a solid red block).
  for (const size of [SIZE_3x3, SIZE_3x4]) assert.doesNotMatch(render(OLD, 12.8, size), /<canvas/);
  // A steady battery sends one sample, and its line is held from there.
  M.pushSample('Robot/Battery', 1, 12.9);
  for (const size of [SIZE_3x3, SIZE_3x4]) {
    const html = render(OLD, 12.8, size);
    assert.match(html, /class="bw-battery-bar"/);
    assert.match(html, /<canvas[^>]*aria-label="Battery voltage over the last 5 minutes"/);
  }
  M.clearHistory();
});

test('the trend draws the low band only near Replace; otherwise a dashed line marks the Replace level', () => {
  const src = fs.readFileSync(path.join(APP, 'src/widgets/basic/BatteryWidget.tsx'), 'utf8');
  assert.match(src, /const nearLow = trendLow <= errBelow \+ 1;/);
  assert.match(src, /bands=\{nearLow \? \[\{ from: trendMin, to: errBelow, color: 'var\(--stop-soft\)' \}\] : undefined\}/);
  assert.match(src, /guides=\{nearLow \? undefined : \[\{ value: errBelow, color: 'var\(--stop\)' \}\]\}/);
  assert.match(src, /\{L\.trendH > 0 && trendSamples > 0 && \(/);
});

test('Getting low and Low come from BATTERY_WARN and BATTERY_LOW, or the card limits; never color alone', () => {
  assert.equal(M.BATTERY_WARN, 12.6);
  assert.equal(M.BATTERY_LOW, 12);
  const WIDE = { width: 300, height: 58 };
  const low = render(OLD, 12.3, WIDE);
  assert.match(low, /class="bw-battery warn"/);
  assert.match(low, /<span class="badge warn">! Getting low<\/span>/);
  const replace = render(OLD, 11.8, WIDE);
  assert.match(replace, /class="bw-battery err"/);
  assert.match(replace, /<span class="badge err">✕ Low: charge it<\/span>/);
  // On a 3x2 card the longer words show as the glyph, with the word in its tooltip and the card's label.
  const narrow = render(OLD, 11.8, SIZE_3x2);
  assert.match(narrow, /<span class="bw-battery-mark err" title="Low: charge it" aria-hidden="true">✕<\/span>/);
  assert.match(narrow, /aria-label="Battery 11\.80 volts, Low: charge it"/);
  // A card's own limits (the default tabs carry them) win.
  assert.match(render({ topic: '', warnBelow: 13, errBelow: 12.5 }, 12.8, WIDE), /class="badge warn">! Getting low</);
  // Replace and the amber Low are retired (one wording, 1.9.13 Q2d).
  for (const html of [low, replace, narrow]) assert.doesNotMatch(html, /Replace|>! Low</);
  // The literals the card used before (12 and 12.6) are gone from its code.
  for (const f of ['BatteryWidget.tsx', 'NumberBarWidget.tsx', 'batteryLayout.ts', 'batteryRange.ts', 'GaugeDial.tsx', 'GaugeWidget.tsx', 'rangeSettings.tsx']) {
    assert.doesNotMatch(fs.readFileSync(path.join(APP, 'src/widgets/basic', f), 'utf8'), /n < 12 \?|n < 12\.6/, f);
  }
});

test('the default tabs config renders the same card (range, limits, decimals)', () => {
  const cfg = { topic: '', min: 4, max: 13, units: 'V', precision: 2, warnBelow: 12.6, errBelow: 12 };
  const html = render(cfg, 13.6, SIZE_3x2);
  assert.match(html, /aria-label="Battery 13\.60 volts, Good"/);
  // Above the range, the fill is full (clipped at 0 % from the right).
  assert.match(html, /clip-path:inset\(0 0% 0 0 round 999px\)/);
});

test('the bar runs 11 to 13.5 V by default, and a saved 4 to 13 V range (the old default) reads as unset', () => {
  assert.equal(M.BATTERY_MIN_V, 11);
  assert.equal(M.BATTERY_MAX_V, 13.5);
  assert.deepEqual(M.withBatteryRange({ min: 4, max: 13 }), { min: 11, max: 13.5 });
  assert.deepEqual(M.withBatteryRange({ min: 4, max: 14 }), { min: 4, max: 14 }, 'a team range is kept');
  const fill = (html) => Number(/clip-path:inset\(0 ([\d.]+)% 0 0/.exec(html)[1]);
  // 12.25 V is half of 11 to 13.5 V: the fill stops halfway, with the old range saved or with none.
  for (const cfg of [OLD, { topic: '', min: 4, max: 13 }]) assert.ok(Math.abs(fill(render(cfg, 12.25, SIZE_3x2)) - 50) < 0.01);
  assert.ok(Math.abs(fill(render({ topic: '', min: 10, max: 14 }, 12, SIZE_3x2)) - 50) < 0.01, 'a set range is used');
  // The voltage view's new cards carry the new range, and its description says so.
  assert.equal(M.voltage.defaultConfig(undefined).min, 11);
  assert.equal(M.voltage.defaultConfig(undefined).max, 13.5);
  assert.match(M.voltage.description, /11 to 13\.5 V by default/);
});

test('while an OpMode runs: a neutral Under load badge when it was good at rest, red at a brownout (9 V)', () => {
  const WIDE = { width: 300, height: 58 };
  const running = { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 0 };
  render(OLD, 12.9, WIDE);
  const load = render(OLD, 11.6, WIDE, running);
  assert.match(load, /class="bw-battery off"/);
  assert.match(load, /<span class="badge off">• Under load<\/span>/);
  assert.match(load, /aria-label="Battery 11\.60 volts, Under load"/);
  assert.match(render(OLD, 11.6, WIDE, { ...running, state: 'INIT' }), /Under load/, 'INIT counts as running, like the hub verdicts');
  const brown = render(OLD, 9, WIDE, running);
  assert.match(brown, /class="bw-battery err"/);
  assert.match(brown, /<span class="badge err">✕ Possible brownout<\/span>/);
  // Low at rest: INIT and a run do not take the warning away.
  render(OLD, 11.4, WIDE);
  for (const st of ['INIT', 'RUNNING']) assert.match(render(OLD, 11.3, WIDE, { ...running, state: st }), /✕ Low: charge it/, st);
  // Stopped: the resting words again.
  assert.match(render(OLD, 12.8, WIDE, { ...running, state: 'STOPPED' }), /✓ Good/);
});

test('a card with its own limits keeps its own last level (hysteresis), apart from the shared one', () => {
  const CUSTOM = { topic: '', warnBelow: 13, errBelow: 12.5 };
  // The same card component is rendered fresh each time on the server, so the per-card level is checked in the
  // source, and the shared level through the default limits.
  const src = fs.readFileSync(path.join(APP, 'src/widgets/basic/BatteryWidget.tsx'), 'utf8');
  assert.match(src, /const ownLevel = useRef<BatteryLevel \| null>\(null\);/);
  assert.match(src, /if \(topic === autoTopic && isDefaultBatteryLimits\(limits\)\) level = sharedBatteryLevel\(n, atRest\);/);
  assert.match(src, /else level = ownLevel\.current = batteryLevel\(n, ownLevel\.current, limits\);/);
  assert.match(render(CUSTOM, 12.95, { width: 300, height: 58 }), /Getting low/);
  // The shared level: 12.58 V (Getting low), then 12.61 V stays Getting low, and 12.65 V is Good again.
  const WIDE = { width: 300, height: 58 };
  assert.match(render(OLD, 12.58, WIDE), /Getting low/);
  assert.match(render(OLD, 12.61, WIDE), /Getting low/);
  assert.match(render(OLD, 12.65, WIDE), /✓ Good/);
  assert.match(render(OLD, 12.61, WIDE), /✓ Good/, 'Good stays until the reading drops below 12.6 V');
});

test('the voltage view agrees with the Battery card: the shared level, and Under load while an OpMode runs', () => {
  const V = { topic: 'Robot/Battery', min: 4, max: 13, units: 'V', precision: 2, warnBelow: 12.6, errBelow: 12 };
  const SIZE = { width: 300, height: 90 };
  const running = { t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 0 };
  const volt = (cfg, volts, op = null) => render(cfg, volts, SIZE, op, M.voltage);
  assert.match(volt(V, 12.7), /aria-valuemin="11" aria-valuemax="13\.5"[^>]*aria-valuetext="12\.70 V, Good"/);
  assert.match(volt(V, 12.58), /class="bw-bar warn"/);
  assert.match(volt(V, 12.61), /! 12\.61 V/, 'stays Getting low inside the hysteresis');
  assert.match(render(OLD, 12.61, SIZE), /Getting low/, 'and the Battery card says the same');
  assert.match(volt(V, 12.7), /class="bw-bar ok"/);
  assert.match(volt(V, 11.6, running), /class="bw-bar off"[^>]*aria-valuetext="11\.60 V, Under load"/);
  assert.match(volt(V, 9, running), /class="bw-bar err"[^>]*aria-valuetext="9\.00 V, Possible brownout"/);
  // A bar with its own limits keeps them while an OpMode runs; one with no limits is never low.
  assert.match(volt({ ...V, warnBelow: 11, errBelow: 10 }, 10.5, running), /class="bw-bar warn"/);
  assert.match(volt({ ...V, warnBelow: undefined, errBelow: undefined }, 5), /class="bw-bar ok"/);
});

test('a gauge needle ends before the labels of its scale, at rest and at every value', () => {
  const gauge = (value, size, min = 0, max = 100) =>
    M.renderToStaticMarkup(M.createElement(M.GaugeDial, { value, min, max, units: 'ms', precision: 1, options: { scale: 'nice' }, ...size }));
  for (const size of [{ width: 286, height: 184 }, { width: 414, height: 248 }, { width: 414, height: 312 }]) {
    const html = gauge(0, size);
    const [, hubX, hubY] = /class="bw-dial-hub" cx="([\d.]+)" cy="([\d.]+)"/.exec(html).map(Number);
    const tip = Number(/class="bw-needle[^>]*><line x1="[\d.]+" y1="[\d.]+" x2="([\d.]+)"/.exec(html)[1]) - hubX;
    const labels = [...html.matchAll(/<text class="bw-dial-label[^"]*" x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
    assert.ok(labels.length >= 3);
    for (const [x, y, font] of labels) assert.ok(tip < Math.hypot(x - hubX, y - hubY) - font / 2, `${size.width}x${size.height}: the needle (${tip.toFixed(0)} px) stops before the label at ${x.toFixed(0)}, ${y.toFixed(0)}`);
    assert.ok(tip > 30, 'still a needle');
    assert.ok(html.indexOf('bw-needle') < html.indexOf('bw-dial-label'), 'a label is never under the needle');
  }
});
test('the heading dial reads in the range of its own labels', () => {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  const dial = (deg, ccwPositive) => {
    Object.assign(init, { status: 'connected', topicsListed: true, topics: { 'Drive/Heading': { name: 'Drive/Heading', type: 'double', writable: false } }, values: { 'Drive/Heading': deg } });
    return /aria-label="Heading ([^ ]+) degrees"/.exec(M.renderToStaticMarkup(M.createElement(M.gyro.component, { config: { topic: 'Drive/Heading', units: 'deg', ccwPositive }, width: 200, height: 200 })))[1];
  };
  try {
    assert.deepEqual([186, -90, 180, 725].map((d) => Number(dial(d, true).replace('−', '-'))), [-174, -90, 180, 5]);
    assert.deepEqual([186, -90, 370].map((d) => Number(dial(d, false))), [186, 270, 10]);
  } finally {
    Object.assign(init, saved);
  }
});
// The Battery card (src/widgets/basic/graphs.tsx, 1.9.1 audit B9): one battery look.  The volts with a Good, Low, or
// Replace word over a bar with a round-volt scale, and the last 5 minutes as a trend once the card is tall enough
// (BATTERY_TREND_MIN_H).  Older battery cards (topic and roles only) read the same defaults, and the Voltage view stays
// in the gallery.  graphs.tsx is bundled with esbuild into a fresh OS temp folder and rendered with react-dom/server;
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
        `export * from ${JSON.stringify(slash(path.join(APP, 'src/widgets/basic/graphs.tsx')))};`,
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

/** Renders the Battery card with `volts` on Robot/Battery, connected (server rendering reads the store's initial state). */
function render(config, volts, size) {
  const init = M.useRobot.getInitialState();
  const saved = { ...init };
  Object.assign(init, { status: 'connected', source: 'live', topicsListed: true, topics: TOPICS, values: { 'Robot/Battery': volts } });
  M.useRobot.setState(init, true);
  try {
    const props = { id: 'w1', config, setConfig() {}, width: size.width, height: size.height, editing: false, updatePeriodMs: 100 };
    return M.renderToStaticMarkup(M.createElement(M.battery.component, props));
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
  // The limit notches at 12.6 V and 12 V on the default 4 to 13 V bar.
  assert.match(html, /bw-bar-mark warn" style="left:[\d.]+%"/);
  assert.match(html, /bw-bar-mark err" style="left:[\d.]+%"/);
});

test('render at 3x3 and 3x4: the trend joins the bar once it has a history (two samples)', () => {
  M.clearHistory();
  // No history yet: no trend (an empty chart would show only the low band, a solid red block).
  for (const size of [SIZE_3x3, SIZE_3x4]) assert.doesNotMatch(render(OLD, 12.8, size), /<canvas/);
  M.pushSample('Robot/Battery', 1, 12.9);
  assert.doesNotMatch(render(OLD, 12.8, SIZE_3x3), /<canvas/, 'one sample is not a trend');
  M.pushSample('Robot/Battery', 2, 12.8);
  for (const size of [SIZE_3x3, SIZE_3x4]) {
    const html = render(OLD, 12.8, size);
    assert.match(html, /class="bw-battery-bar"/);
    assert.match(html, /<canvas[^>]*aria-label="Battery voltage over the last 5 minutes"/);
  }
  M.clearHistory();
});

test('the trend draws the low band only near Replace; otherwise a dashed line marks the Replace level', () => {
  const src = fs.readFileSync(path.join(APP, 'src/widgets/basic/graphs.tsx'), 'utf8');
  assert.match(src, /const nearLow = trendLow <= errBelow \+ 1;/);
  assert.match(src, /bands=\{nearLow \? \[\{ from: trendMin, to: errBelow, color: 'var\(--stop-soft\)' \}\] : undefined\}/);
  assert.match(src, /guides=\{nearLow \? undefined : \[\{ value: errBelow, color: 'var\(--stop\)' \}\]\}/);
  assert.match(src, /\{L\.trendH > 0 && trendSamples >= 2 && \(/);
});

test('Low and Replace come from BATTERY_WARN and BATTERY_LOW, or the card limits; never color alone', () => {
  assert.equal(M.BATTERY_WARN, 12.6);
  assert.equal(M.BATTERY_LOW, 12);
  const low = render(OLD, 12.3, SIZE_3x2);
  assert.match(low, /class="bw-battery warn"/);
  assert.match(low, /<span class="badge warn">! Low<\/span>/);
  const replace = render(OLD, 11.8, SIZE_3x2);
  assert.match(replace, /class="bw-battery err"/);
  assert.match(replace, /<span class="badge err">✕ Replace<\/span>/);
  // A card's own limits (the default tabs carry them) win.
  assert.match(render({ topic: '', warnBelow: 13, errBelow: 12.5 }, 12.8, SIZE_3x2), /class="badge warn">! Low</);
  // The literals the card used before (12 and 12.6) are gone from its code.
  const src = fs.readFileSync(path.join(APP, 'src/widgets/basic/graphs.tsx'), 'utf8');
  assert.doesNotMatch(src, /n < 12 \?|n < 12\.6/);
});

test('the default tabs config renders the same card (range, limits, decimals)', () => {
  const cfg = { topic: '', min: 4, max: 13, units: 'V', precision: 2, warnBelow: 12.6, errBelow: 12 };
  const html = render(cfg, 13.1, SIZE_3x2);
  assert.match(html, /aria-label="Battery 13\.10 volts, Good"/);
  // Above the range, the fill is full (clipped at 0 % from the right).
  assert.match(html, /clip-path:inset\(0 0% 0 0 round 999px\)/);
});

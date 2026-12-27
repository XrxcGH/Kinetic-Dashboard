// Shot table widget and "promote this bin":
// widgets/special/ShotTableWidget.tsx, ShotBinsTable.tsx, shotBins.ts, and shotTableMeta.ts bundled with esbuild into a fresh OS temp folder and run in node.  The widget's
// own helpers (the shot log read, the distance bins and their statuses against the hit-rate threshold, the setup and
// row extras, and promoting a bin into the rows), then the editor and the bins table rendered with react-dom/server
// (the Shots column, the stale tag as icon plus words, the fit switch, the battery-spread warning, the Hardware button,
// and the Promote button with its keyboard name), and text checks of the Shooter & Vision mount and the UI audit's
// visit.  Every shot and setup here is synthetic.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const TABLE_ID = 'Shooter.SHOT_TABLE';
const NOW = Date.UTC(2026, 11, 5, 18, 0, 0);
const MIN = 60000;
const SETUP = { compression: '0.5 in', wheel: 'gray 72A', hood: '35°' };

/** Shots at about distance d (spread ±0.5 in), `hits` scored then `misses` missed, `ago` minutes before NOW. */
function group(d, v, hits, misses, ago, volts = 12.6) {
  const out = [];
  for (let i = 0; i < hits + misses; i++) {
    const time = NOW - ago * MIN + i * 1000;
    out.push({ id: time, time, rangeIn: d + (i % 3) * 0.5 - 0.5, targetTps: v, tapedIn: null, result: i < hits ? 'score' : 'miss', note: '', batteryV: volts });
  }
  return out;
}

const ROWS = [
  { d: 24, v: 1000 },
  { d: 36, v: 1150 },
  { d: 48, v: 1300 },
];

/** The audit's seeded log: ready, in the table, more shots needed, too low, and stale (only before the setup). */
const SEEDED = [
  ...group(36.5, 1140, 9, 1, 30, 12.6),
  ...group(24.5, 1000, 9, 1, 40, 12.8),
  ...group(45.0, 1265, 3, 2, 20, 12.4),
  ...group(50.0, 1350, 5, 5, 10, 12.2),
  ...group(20.0, 950, 4, 2, 300, 13.1),
];
const SETUP_AT = NOW - 120 * MIN;
const META = {
  [TABLE_ID]: {
    setup: SETUP,
    setupAt: SETUP_AT,
    rows: {
      '24.0': { batteryV: 11.9, setup: { ...SETUP, wheel: 'green 60A' }, at: NOW - 400 * MIN },
      '36.0': { batteryV: 13.1, setup: SETUP, at: NOW - 60 * MIN },
    },
  },
};

function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.devicePixelRatio ??= 1;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(performance.now()), 0);
  globalThis.cancelAnimationFrame ??= (h) => clearTimeout(h);
  globalThis.WebSocket ??= class {
    static OPEN = 1;
    send() {}
    close() {}
  };
  const realInterval = setInterval;
  globalThis.setInterval = (...a) => {
    const t = realInterval(...a);
    t.unref?.();
    return t;
  };
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-shottableui-'));
  const out = path.join(tmp, 'bundle.cjs');
  // First in the bundle, before zustand's useSyncExternalStore shim keeps a reference to React's: on the server every
  // store renders its current (client) snapshot.  zustand would hand React a store's initial state (before the robot
  // and the drafts are seeded below), and lib/canvas.ts's theme-version store has no server snapshot at all.
  const patch = path.join(tmp, 'ssr-snapshot.js');
  fs.writeFileSync(
    patch,
    ["import React from 'react';", 'const use = React.useSyncExternalStore;', 'React.useSyncExternalStore = (subscribe, get) => use(subscribe, get, get);'].join('\n'),
  );
  await build({
    stdin: {
      contents: [
        `import ${JSON.stringify(patch.split(path.sep).join('/'))};`,
        // paths relative to resolveDir, so the bundle holds one copy of each store (the widget's and the test's)
        ...['ShotTableWidget.tsx', 'ShotBinsTable.tsx', 'shotBins.ts', 'shotTableMeta.ts'].map((f) => `export * from './src/widgets/special/${f}';`),
        `export { useRobot } from './src/robot/store';`,
        `export { useShotDrafts, velocityAt, recordRow, markStale, batterySpread } from './src/tuning/shotTable';`,
        `export { makeRates } from './src/practice/shotStats';`,
        `export { createElement, default as ReactModule } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'shottableui.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty', '.svg': 'text' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
    nodePaths: [path.join(APP, 'node_modules')],
  });
  installBrowserStandIns();
  // the shot log and the table's extras as this laptop stored them (the stores read them when the module loads)
  localStorage.setItem('kinetic.shotSession', JSON.stringify(SEEDED));
  localStorage.setItem('kinetic.shotTableMeta', JSON.stringify(META));
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const byLabel = (bins) => Object.fromEntries(bins.map((b) => [b.label, b]));

// ------------------------------------------------------------------------------------------------ the shot log

test('the shot log reads the shot session key, and anything that is not a shot is skipped', () => {
  assert.equal(M.SHOT_LOG_KEY, 'kinetic.shotSession');
  assert.match(read('src/pages/shooter/shotLog.ts'), /export const SHOT_SESSION_KEY = 'kinetic\.shotSession';/, 'the same key the shot session writes');
  const shots = M.logShots([
    { id: 5, time: 5, rangeIn: 40, targetTps: 1150, result: 'score', batteryV: 12.5, legal: true },
    { id: 7, rangeIn: null, targetTps: null, result: '' }, // an older shot with no time keeps its id as the time
    null,
    [1, 2],
    { note: 'no time' },
  ]);
  assert.equal(shots.length, 2);
  assert.deepEqual(shots[0], { time: 5, result: 'score', rangeIn: 40, tapedIn: null, targetTps: 1150, batteryV: 12.5, legal: true });
  assert.equal(shots[1].time, 7);
  assert.equal(shots[1].result, '');
  assert.deepEqual(M.logShots('not a list'), []);
});

// ------------------------------------------------------------------------------------------------ the threshold

test('the hit-rate threshold is 10 shots at 80%, and the binomial odds in its comment hold', () => {
  assert.equal(M.PROMOTE_MIN_SHOTS, 10);
  assert.equal(M.PROMOTE_MIN_RATE, 0.8);
  const choose = (n, k) => {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    return c;
  };
  const atLeast = (n, k, p) => {
    let s = 0;
    for (let x = k; x <= n; x++) s += choose(n, x) * p ** x * (1 - p) ** (n - x);
    return s;
  };
  assert.equal(choose(10, 8) + choose(10, 9) + choose(10, 10), 56, '"56 of 1024 outcomes"');
  assert.ok(Math.abs(atLeast(10, 8, 0.5) - 0.0547) < 0.001, 'a coin-flip distance passes about 5% of the time');
  assert.ok(Math.abs(atLeast(10, 8, 0.9) - 0.93) < 0.005, 'a 90% distance passes about 93% of the time');
  const src = read('src/widgets/special/shotBins.ts');
  assert.match(src, /reaches 8 of 10 only about 5% of the time \(56 of 1024 outcomes\)/);
  assert.match(src, /reaches it about 93% of the time/);
});

test('shots with a speed in another unit are left out, so an rpm speed never becomes a row in ticks/s', () => {
  const rpm = M.logShots(group(39, 2464, 12, 0, 30).map((s) => ({ ...s, speedUnit: 'rpm' })));
  assert.equal(rpm[0].speedUnit, 'rpm');
  assert.deepEqual(M.shotBins(rpm, [], { units: 'ticks/s' }), []);
  assert.equal(M.shotBins(rpm, [], { units: 'rpm' })[0].why, 'Adds a row: 39 in, 2464 rpm.');
  // The new shots alone count, and shots without a unit (older versions) stay.
  const [bin] = M.shotBins([...rpm, ...group(39, 1150, 10, 0, 30)], [], { units: 'ticks/s' });
  assert.deepEqual([bin.n, bin.v], [10, 1150]);
  assert.equal(M.shotsInUnit([...rpm, ...group(39, 1150, 10, 0, 30)], 'ticks/s').length, 10);
});

test('a bin is promoted only when it reaches the threshold: 8 of 10 is ready, 9 of 9 needs more, 7 of 10 is too low', () => {
  const rows = [{ d: 24, v: 1000 }];
  const shots = [...group(39, 1150, 8, 2, 30), ...group(45, 1300, 9, 0, 30), ...group(51, 1350, 7, 3, 30)];
  const bins = byLabel(M.shotBins(shots, rows));
  assert.equal(bins['36–42 in'].status, 'ready');
  assert.equal(bins['36–42 in'].why, 'Adds a row: 39 in, 1150 ticks/s.');
  assert.equal(bins['42–48 in'].status, 'few');
  assert.equal(bins['42–48 in'].why, 'Needs 10 shots since the setup changed; it has 9.');
  assert.equal(bins['48–54 in'].status, 'low');
  assert.equal(bins['48–54 in'].why, 'Scores 70%; a row needs 80% or better.');
});

// ------------------------------------------------------------------------------------------------ bins

test('the bins match the shot log (makeRates), and shots from before the setup change count apart as older', () => {
  const bins = M.shotBins(SEEDED, ROWS, { setupAt: SETUP_AT });
  const fresh = M.makeRates(SEEDED.filter((s) => s.time >= SETUP_AT)).byDistance;
  for (const f of fresh) {
    const b = bins.find((x) => x.label === f.label);
    assert.ok(b, f.label);
    assert.equal(b.n, f.n, `${f.label} shots`);
    assert.equal(b.hits, f.hits, `${f.label} hits`);
  }
  const all = M.makeRates(SEEDED).byDistance;
  assert.deepEqual(
    bins.map((b) => b.label),
    all.map((b) => b.label),
    'every bin of the shot log, in order',
  );
  const by = byLabel(bins);
  assert.deepEqual(
    bins.map((b) => [b.label, b.status]),
    [
      ['18–24 in', 'stale'],
      ['24–30 in', 'inTable'],
      ['36–42 in', 'ready'],
      ['42–48 in', 'few'],
      ['48–54 in', 'low'],
    ],
  );
  assert.equal(by['18–24 in'].n, 0);
  assert.equal(by['18–24 in'].older, 6);
  assert.equal(by['18–24 in'].why, 'All 6 shots here are from before the setup changed. Shoot this distance again.');
  assert.equal(by['24–30 in'].why, 'Row 1 already has 1000 ticks/s near 24.5 in.');
  // the promoted row: the median distance (to 0.5 in) and speed of the scoring shots, and their median volts
  const ready = by['36–42 in'];
  assert.equal(ready.d, 36.5);
  assert.equal(ready.v, 1140);
  assert.equal(ready.batteryV, 12.6);
  assert.equal(ready.row, 1, 'replaces row 2 (36 in is within the 1 in replace distance)');
  assert.equal(ready.why, 'Replaces row 2 (36 in, 1150 ticks/s) with 36.5 in, 1140 ticks/s.');
});

test('without a setup time every shot counts; a bin of misses only or without speeds never becomes a row', () => {
  const noSetup = byLabel(M.shotBins(SEEDED, ROWS));
  assert.equal(noSetup['18–24 in'].status, 'few', 'not stale without a setup time');
  assert.equal(noSetup['18–24 in'].older, 0);
  const noSpeed = group(40, 1150, 10, 0, 5).map((s) => ({ ...s, targetTps: null }));
  assert.equal(M.shotBins(noSpeed, ROWS)[0].status, 'noSpeed');
  assert.equal(M.shotBins(noSpeed, ROWS)[0].why, 'The scoring shots have no target speed recorded.');
  // unrated shots (no result chosen yet) are left out, as in the shot log
  const unrated = group(40, 1150, 10, 0, 5).map((s) => ({ ...s, result: '' }));
  assert.deepEqual(M.shotBins(unrated, ROWS), []);
});

test('promoting a ready bin writes its row the way Record row does, and the robot math stays the same', () => {
  const ready = M.shotBins(SEEDED, ROWS, { setupAt: SETUP_AT }).find((b) => b.status === 'ready');
  const res = M.recordRow(ROWS, ready.d, ready.v, 1.0);
  assert.equal(res.replaced, true);
  assert.equal(res.index, ready.row, 'the row the bin said it replaces');
  assert.deepEqual(res.rows, [ROWS[0], { d: 36.5, v: 1140 }, ROWS[2]]);
  const src = read('src/widgets/special/ShotBinsTable.tsx');
  assert.match(src, /const res = recordRow\(st\.sorted, b\.d, b\.v, st\.config\.replaceWithin, st\.scale\.digits\);\n\s*st\.setRows\(res\.rows, res\.index\);/);
  assert.match(src, /useShotMeta\.getState\(\)\.tagRows\(st\.id, \[\{ d: res\.rows\[res\.index\]\.d, batteryV: b\.batteryV \}\]\);/);
  assert.match(src, /if \(b\.status !== 'ready' \|\| b\.d === null \|\| b\.v === null\) return;/, 'only a ready bin is promoted');
  // the promoted table interpolates exactly like before: the clamped straight line through the rows
  const promoted = res.rows;
  assert.equal(M.velocityAt(promoted, 20), 1000);
  assert.equal(M.velocityAt(promoted, 36.5), 1140);
  assert.equal(M.velocityAt(promoted, 42.25), 1220);
  assert.equal(M.velocityAt(promoted, 60), 1300);
});

// ------------------------------------------------------------------------------------------------ setup and row extras

test('row extras: keys by distance, stale rows against the current setup, and the battery spread', () => {
  assert.equal(M.metaKey(30), '30.0');
  assert.equal(M.metaKey(38.55), '38.5');
  assert.equal(M.metaKey(NaN), '');
  const meta = M.normalizeMeta({ ...META, broken: 3, bad: { setup: { wheel: '  ' }, rows: { x: 'no' } } });
  assert.deepEqual(Object.keys(meta).sort(), [TABLE_ID, 'bad'].sort());
  assert.equal(meta.bad.setup, null, 'a setup of blanks is no setup');
  assert.deepEqual(meta.bad.rows, {});
  const rows = M.withMeta(ROWS, meta[TABLE_ID]);
  assert.deepEqual(rows[0], { d: 24, v: 1000, batteryV: 11.9, setup: { ...SETUP, wheel: 'green 60A' } });
  assert.deepEqual(rows[2], { d: 48, v: 1300 }, 'an untagged row has no extras');
  const status = M.markStale(rows, meta[TABLE_ID].setup).map((s) => s.status);
  assert.deepEqual(status, ['stale', 'current', 'untagged']);
  const spread = M.batterySpread(rows);
  assert.equal(spread.warn, true);
  assert.match(spread.text, /between 11\.9 V and 13\.1 V, a 1\.2 V spread \(Kinetic warns over 1\.0 V\)/);
  assert.equal(M.setupText(SETUP), 'compression 0.5 in, wheel gray 72A, and hood 35°');
  assert.equal(M.setupText({ wheel: 'gray 72A', hood: '2' }), 'wheel gray 72A and hood 2');
  assert.equal(M.setupText(null), '');
});

test('the setup store: a change restarts the clock (case and spacing ignored), and tagged rows take the current setup', () => {
  const id = 'Test.SHOT_TABLE';
  const s = M.useShotMeta.getState();
  s.setSetup(id, { wheel: 'gray 72A' }, 1000);
  assert.equal(M.useShotMeta.getState().tables[id].setupAt, null, 'naming the setup the first time keeps every shot counting');
  assert.deepEqual(M.useShotMeta.getState().tables[id].setup, { wheel: 'gray 72A' });
  s.setSetup(id, { wheel: '  Gray   72a ' }, 2000);
  assert.equal(M.useShotMeta.getState().tables[id].setupAt, null, 'the same setup written differently is no change');
  s.setSetup(id, { wheel: 'green 60A' }, 3000);
  assert.equal(M.useShotMeta.getState().tables[id].setupAt, 3000, 'a different wheel restarts the clock');
  // shots before the change no longer count toward promoting: the same log turns its bin stale
  const log = group(39, 1150, 10, 0, 0).map((x, i) => ({ ...x, time: 2000 + i }));
  assert.equal(M.shotBins(log, [], { setupAt: null })[0].status, 'ready');
  assert.equal(M.shotBins(log, [], { setupAt: M.useShotMeta.getState().tables[id].setupAt })[0].status, 'stale');
  s.tagRows(id, [{ d: 36, batteryV: 12.4 }], 4000);
  assert.deepEqual(M.useShotMeta.getState().tables[id].rows['36.0'], { batteryV: 12.4, setup: { wheel: 'green 60A' }, at: 4000 });
  s.tagRows(id, [{ d: 36 }], 5000);
  assert.equal(M.useShotMeta.getState().tables[id].rows['36.0'].batteryV, 12.4, 'retagging keeps the volts it had');
  const stored = JSON.parse(localStorage.getItem('kinetic.shotTableMeta'));
  assert.equal(stored[id].setupAt, 3000, 'saved on this laptop');
  assert.ok(stored[TABLE_ID], 'other tables are kept');
});

// ------------------------------------------------------------------------------------------------ rendered

function seedRobot() {
  const field = {
    id: TABLE_ID,
    group: 'Shooter',
    name: 'SHOT_TABLE',
    className: 'Shooter',
    type: 'double[][]',
    value: ROWS.map((r) => [r.d, r.v]),
    defaultValue: ROWS.map((r) => [r.d, r.v]),
    saved: false,
    modified: false,
  };
  M.useRobot.setState({ status: 'connected', tunableById: { [TABLE_ID]: field } });
  M.useShotDrafts.getState().reset(TABLE_ID, field.value);
}

test('the editor: the Shots column (icon-free counts with a spoken name), the stale tag as icon plus words, Hardware, the three verbs, the fit, and the battery warning', () => {
  seedRobot();
  // the store still holds the audit's extras for this table (the setup test wrote another table)
  M.useShotMeta.setState({ tables: { ...M.useShotMeta.getState().tables, ...M.normalizeMeta(META) } });
  const html = M.renderToStaticMarkup(M.createElement(M.ShotTableEditor, { config: { tunableId: null, fit: 'linear' }, setConfig: () => {} }));
  assert.match(html, /data-shot-table="Shooter\.SHOT_TABLE"/);
  assert.match(html, /<th[^>]*>Shots<\/th>/);
  assert.match(html, /<span aria-hidden="true">9\/10<\/span><span class="sp-sr-only">9 of 10 shots scored<\/span>/);
  assert.match(html, /<span class="badge warn"[^>]*data-shot-stale="true"><span aria-hidden="true">▲<\/span> Stale<\/span>/, 'icon plus words');
  assert.equal((html.match(/data-shot-stale/g) || []).length, 1, 'only the row from another wheel');
  assert.match(html, /title="[^"]*Captured with a different wheel\. Check this row again\."/, 'the stale reason in the tooltip');
  assert.match(html, /<span class="sp-sr-only">Captured with a different wheel\. Check this row again\.<\/span>/, 'and spoken');
  assert.match(html, /Battery 11\.9 V\./);
  assert.match(html, /> Hardware<\/button>/);
  assert.doesNotMatch(html, /> Setup<\/button>/);
  assert.ok(html.indexOf('> Try (live)</button>') < html.indexOf('> Keep on robot</button>') && html.indexOf('> Keep on robot</button>') < html.indexOf('> Write to code</button>'), 'the three verbs, left to right');
  assert.ok(html.indexOf('> Try (live)</button>') > 0);
  assert.match(html, /role="radiogroup" aria-label="Fit overlay"/);
  assert.match(html, /<button type="button" class="active"[^>]*>Line<\/button>/);
  assert.match(html, /<b>Guide only:<\/b> RMS error \d+ ticks\/s; leave-one-out needs one more row\./);
  assert.match(html, /aria-label="Shot table chart: 3 rows from 24 to 48 in, with the live range and speeds and a line fit \(a guide only\)\."/);
  assert.match(html, /Rows were captured between 11\.9 V and 13\.1 V/);
});

test('the editor without a setter keeps its own fit choice (off at first)', () => {
  seedRobot();
  const html = M.renderToStaticMarkup(M.createElement(M.ShotTableEditor, { config: { tunableId: null, fit: 'quadratic' } }));
  assert.match(html, /<button type="button" class="active"[^>]*>Off<\/button>/);
  assert.doesNotMatch(html, /Guide only:/);
});

test('the bins table: each status as icon plus words, the rule stated, and Promote only on the ready bin with a full keyboard name', () => {
  seedRobot();
  M.useShotMeta.setState({ tables: { ...M.useShotMeta.getState().tables, ...M.normalizeMeta(META) } });
  const html = M.renderToStaticMarkup(M.createElement(M.ShotBinsTable, { config: { tunableId: null } }));
  assert.match(html, /aria-label="Shot log by distance"/);
  assert.match(html, /A distance is ready at 10 or more shots that score 80% or better since the setup last changed\./);
  assert.match(html, /Current setup: compression 0\.5 in, wheel gray 72A, and hood 35°\./);
  for (const [status, icon, text] of [
    ['stale', '▲', 'Stale'],
    ['inTable', '✓', 'In the table'],
    ['ready', '✓', 'Ready'],
    ['few', '○', 'More shots needed'],
    ['low', '✕', 'Scores too low'],
  ]) {
    const row = html.slice(html.indexOf(`data-shot-bin="${status}"`), html.indexOf('</tr>', html.indexOf(`data-shot-bin="${status}"`)));
    assert.ok(row.length > 0, status);
    assert.ok(row.includes(`<span aria-hidden="true">${icon}</span> ${text}`), `${status}: icon plus words`);
    assert.match(row, /<span class="sp-sr-only">: [^<]+<\/span>/, `${status}: the reason is spoken`);
    assert.equal(row.includes('Promote'), status === 'ready', `${status}: Promote only when ready`);
  }
  assert.match(html, /aria-label="Promote 36–42 in to a table row: Replaces row 2 \(36 in, 1150 ticks\/s\) with 36\.5 in, 1140 ticks\/s\."/);
  assert.match(html, /> Replace row 2<\/button>/);
  assert.match(html, /None since the change<span class="muted"> · 6 older<\/span>/);
});

test('the bins table without a table to promote into says why instead of an empty panel', () => {
  M.useRobot.setState({ status: 'connected', tunableById: {} });
  let html = M.renderToStaticMarkup(M.createElement(M.ShotBinsTable, { config: { tunableId: null } }));
  assert.match(html, /data-shot-bins/);
  assert.match(html, /No shot table to promote into/);
  assert.doesNotMatch(html, /Promote /);
  M.useRobot.setState({ status: 'disconnected', tunableById: {} });
  html = M.renderToStaticMarkup(M.createElement(M.ShotBinsTable, { config: { tunableId: null } }));
  assert.match(html, /Connect to the robot to promote a distance to its shot table\./);
  seedRobot();
});

test('the bins table with no shots says how to get them', () => {
  seedRobot();
  const empty = M.shotBins([], ROWS);
  assert.deepEqual(empty, []);
  const src = read('src/widgets/special/ShotBinsTable.tsx');
  assert.match(src, /'No shots with a distance yet'\} hint=\{`Record shots in the shot session below, and choose each result\. \$\{rule\}\$\{leftText\}`\}/);
});

// ------------------------------------------------------------------------------------------------ page and audit

test('Shooter & Vision mounts the bins under the shot table and keeps the fit with its table settings', () => {
  const page = read('src/pages/ShooterPage.tsx');
  for (const name of ['ShotBinsTable', 'ShotTableSettings']) assert.ok(page.includes(`import { ${name} } from '../widgets/special/${name}';`), name);
  assert.ok(page.includes("import type { ShotTableWidgetConfig } from '../widgets/special/shotTableConfig';"));
  assert.ok(page.includes("import { ShotTableEditor } from '../widgets/special/ShotTableWidget';"));
  assert.match(page, /usePersistentConfig<ShotTableWidgetConfig>\('kinetic\.shooter\.shotTable', SHOT_TABLE_DEFAULTS\)/);
  assert.match(page, /<Panel icon="chart" title="Shot log by distance" sub="Promote a distance that scores to a table row" className="sp-span-all">\s*<ShotBinsTable config=\{table\} \/>/);
  const iTable = page.indexOf('<ShotTableEditor config={table}');
  const iBins = page.indexOf('<ShotBinsTable config={table} />');
  const iSession = page.indexOf('<ShotSession tableConfig={table}');
  assert.ok(iTable > 0 && iTable < iBins && iBins < iSession, 'table, then bins, then the session');
});

test('the UI audit seeds a shot log on Shooter & Vision and the Dashboard, captures the fits and the setup dialog, and puts storage back', () => {
  const visits = read('scripts/ui-audit/visit-page.mjs');
  const audit = read('scripts/ui-audit/visits/shot-table.mjs');
  assert.match(visits, /if \(p\.id === 'shooter' \|\| p\.id === 'dashboard'\) await visitShotTable\(page, combo, p\);/);
  const start = audit.indexOf('async function visitShotTable(');
  assert.ok(start > 0);
  const fn = audit.slice(start, audit.indexOf('\n}\n', start));
  assert.match(fn, /'Shot table: shot log seeded'/);
  assert.match(fn, /\['Line', 'Shot table: line fit'\]/);
  assert.match(fn, /\['Curve', 'Shot table: curve fit'\]/);
  assert.match(fn, /'Shot table: hardware setup'/);
  assert.match(fn, /waitForSelector\('\[data-shot-bin="ready"\]'/);
  assert.match(fn, /const KEYS = \['kinetic\.shotSession', 'kinetic\.shotTableMeta', 'kinetic\.shooter\.shotTable'\];/);
  assert.match(fn, /finally \{[^]*localStorage\.removeItem\(k\) : localStorage\.setItem\(k, vals\[i\]\)/);
});

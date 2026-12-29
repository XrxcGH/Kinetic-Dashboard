// No number from the robot, a recording, or a file may freeze the window: a loop that never ends takes STOP and Esc with
// it, and no crash guard can catch it.  Every size of number goes through every widget and every counted helper here,
// each under a time limit that also ends an endless loop.  (Malformed messages: badMessages.test.mjs.)
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { setupDom } from './solo/dom.mjs';

const VALUES = [1e8, 1e308, -1e308, Number.MAX_VALUE, NaN, Infinity, 5e-324, 1e17, 2 ** 53];
const PAIRS = VALUES.flatMap((a) => VALUES.map((b) => [a, b])).concat([[1e17, 1e17 + 16], [1e17, 1e17 + 64], [0, 1e308], [-5, 5e-324], [3, 3]]);
const LIMIT_MS = 700;
/** Runs fn; true when it was still running at the time limit (a frozen window).  Any other error is the caller's. */
function frozen(fn, ms = LIMIT_MS) {
  globalThis.__run = fn;
  try {
    vm.runInThisContext('globalThis.__run()', { timeout: ms });
    return false;
  } catch (e) {
    if (e?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return true;
    throw e;
  }
}
const name = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v));
/** Every input under the limit; stops at the third freeze, so a run on broken code ends soon. */
function none(what, inputs, fn) {
  const bad = [];
  for (const v of inputs) {
    if (frozen(() => fn(v))) bad.push(name(v));
    if (bad.length > 2) break;
  }
  assert.deepEqual(bad, [], `${what} never ends for`);
}

let D;
let M;
let sock;
let frames = new Map();
let frameId = 0;
let drawn = 0;
/** A canvas context that takes everything, and gives a width for a text. */
const ctx = new Proxy(
  {},
  {
    get: (t, k) =>
      k in t
        ? t[k]
        : k === 'measureText'
          ? (s) => ({ width: String(s).length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
          : /^(fill|stroke)/.test(String(k))
            ? () => void drawn++
            : k === 'canvas'
            ? { width: 600, height: 400 }
            : k === 'getLineDash'
              ? () => []
              : k === 'getTransform'
                ? () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
                : /Gradient|Pattern/.test(String(k))
                  ? () => ({ addColorStop() {} })
                  : () => {},
    set: (t, k, v) => ((t[k] = v), true),
  },
);
before(async () => {
  const microtask = globalThis.queueMicrotask;
  globalThis.devicePixelRatio ??= 1;
  D = await setupDom(
    'huge-values',
    [
      `export { allWidgets } from './src/dashboard/registry.ts';`,
      `export { onEscStop } from './src/robot/autoStop.ts';`,
      `export * as num from './src/lib/num.ts';`,
      `export { axisSplits } from './src/lib/plotAxis.ts';`,
      `export * as shot from './src/tuning/shotTable.ts';`,
      `export * as scale from './src/widgets/basic/chartScale.ts';`,
      `export { niceTicks, niceTickMarks } from './src/widgets/basic/ticks.ts';`,
      `export { dragValue } from './src/widgets/special/mechanismDrawing.ts';`,
      `export { dashPolyline } from './src/field/3d/shotArc.ts';`,
      `export { validateLayout } from './src/dashboard/layoutPersistence.ts';`,
      `export { reflowIntoCols } from './src/dashboard/layoutGeometry.ts';`,
      `export { samplePath } from './src/autobuilder/math/trajectory.ts';`,
      `export { collisionTimes } from './src/autobuilder/math/collision.ts';`,
      `export { defaultProject } from './src/autobuilder/model.ts';
export { normalizeProject } from './src/autobuilder/modelParse.ts';`,
      `export { poseSpeed } from './src/robot/poseTrail.ts';`,
      `export { LiveGraph } from './src/pages/drivetuning/LiveGraph.tsx';`,
      `export { default as MegaTagCard } from './src/pages/vision/MegaTagCard.tsx';`,
      `export { markerReadout, toDrawn } from './src/components/cameraOverlay.tsx';`,
      `export { heldReadout } from './src/practice/robotEvents.ts';`,
      `export { RecordingPlot, withoutTooLarge } from './src/pages/logs/RecordingPlot.tsx';`,
    ],
    {
      beforeLoad: (w) => {
        Object.assign(globalThis, { MutationObserver: w.MutationObserver, sessionStorage: w.sessionStorage, Path2D: class { moveTo() {} lineTo() {} rect() {} arc() {} closePath() {} addPath() {} } });
        w.HTMLCanvasElement.prototype.getContext = () => ctx;
        w.HTMLElement.prototype.scrollIntoView = () => {};
        w.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400 });
        for (const [k, n] of [['clientWidth', 600], ['clientHeight', 400], ['offsetWidth', 600], ['offsetHeight', 30]]) Object.defineProperty(w.HTMLElement.prototype, k, { configurable: true, get: () => n });
        // frames run when the test asks, so an endless one is cut off by the time limit
        const raf = (fn) => (frames.set(++frameId, fn), frameId);
        globalThis.requestAnimationFrame = w.requestAnimationFrame = raf;
        globalThis.ResizeObserver = class {
          constructor(fn) {
            this.fn = fn;
          }
          observe(target) {
            const contentRect = target.getBoundingClientRect();
            raf(() => this.fn([{ target, contentRect, contentBoxSize: [{ inlineSize: contentRect.width, blockSize: contentRect.height }] }], this));
          }
          unobserve() {}
          disconnect() {}
        };
        // uPlot draws in a microtask, which would run outside the time limit: it keeps this one from its load
        globalThis.queueMicrotask = raf;
        globalThis.cancelAnimationFrame = w.cancelAnimationFrame = (id) => frames.delete(id);
      },
    },
  );
  globalThis.queueMicrotask = microtask;
  M = D.M;
  D.win.addEventListener('keydown', M.onEscStop, true); // as App.tsx does
  await M.act(async () => (sock = D.connect()));
});
after(() => D?.cleanup());

let clock = 1000;
/** JSON has no Infinity, but 1e999 is one, and a text NaN is what the robot sends for it. */
const wire = (msg) => JSON.stringify(msg, (_k, v) => (v === Infinity ? '#inf' : v === -Infinity ? '#-inf' : Number.isNaN(v) ? 'NaN' : v)).replace(/"#(-?)inf"/g, '$11e999');
const send = (msg) => sock.onmessage({ data: wire(msg) });
const draw = (n = 3) => {
  for (let i = 0; i < n; i++) {
    const run = [...frames];
    clock += 40;
    for (const [id, fn] of run) if (frames.delete(id)) fn(clock);
  }
};

test('one number that no sensor measures does not flatten a recording plot, and the plot says so', async () => {
  const col = [12, 14, Number.MAX_VALUE, 13];
  assert.deepEqual(M.withoutTooLarge([col, [1, null, 2, 3]]), { drawn: [[12, 14, null, 13], [1, null, 2, 3]], left: 1, none: false });
  const alone = [[1.7e12, 1.8e12], [Number.MAX_VALUE, null]];
  assert.deepEqual(M.withoutTooLarge([alone[1]]), { drawn: [[null, null]], left: 1, none: true });
  assert.equal(M.withoutTooLarge([alone[0]]).left, 0, 'a timestamp is no such number');
  assert.equal(M.withoutTooLarge([[null, null]]).none, false);
  const p = await D.mount(M.createElement(M.RecordingPlot, { times: [0, 1, 2, 3], columns: [col], names: ['Range'] }));
  assert.match(p.host.textContent, /Not drawn: 1 value beyond ±1e\+30/);
  await p.unmount();
});

test('a topic with only such numbers says that there is no data, and draws no plot', async () => {
  const p = await D.mount(M.createElement(M.RecordingPlot, { times: [0, 1], columns: [[Number.MAX_VALUE, -Number.MAX_VALUE]], names: ['Range'] }));
  assert.match(p.host.textContent, /^No data to plot: .*beyond ±1e\+30/);
  assert.equal(p.host.querySelector('.rec-plot'), null);
  await p.unmount();
});

test('the helpers for ticks, steps, and wraps end for every number', () => {
  none('ticksFrom', PAIRS, ([a, b]) => VALUES.forEach((s) => assert.ok(M.num.ticksFrom(a, b, s).length <= M.num.TICKS_MAX)));
  none('axisSplits', PAIRS, ([a, b]) => [1, 5e-324, 1e-3, 1e32, NaN].forEach((s) => M.axisSplits(null, 0, a, b, s)));
  none('niceTicks', PAIRS, ([a, b]) => M.niceTicks(a, b));
  none('niceTickMarks', PAIRS, ([a, b]) => M.niceTickMarks(a, b));
  none('y labels', PAIRS, ([a, b]) => {
    const [lo, hi] = M.scale.fitRange(Math.min(a, b), Math.max(a, b), undefined, undefined);
    M.scale.yScaleLabels(ctx, ...M.scale.wholeRange(lo, hi, 300), 0, 300, true);
    M.scale.yScaleLabels(ctx, lo, hi, 0, 300);
  });
  const drag = (zero, a, b) => M.dragValue({ t: 'angle', cx: 0, cy: 0, zero, units: 'deg', range: { min: a, max: b }, span: [a, b], clamp: null }, 10, 10);
  none('dragValue', PAIRS, ([a, b]) => drag(a, a, b));
  assert.equal(Math.round(drag(0, 300, 500)), 315, 'the nearest turn, as before');
});

test('the tick helpers keep the values they had for ordinary numbers', () => {
  assert.deepEqual(M.num.ticksFrom(0, 48, 12), [0, 12, 24, 36, 48]);
  assert.deepEqual(M.axisSplits(null, 0, 0.13, 0.31, 0.05), [0.15, 0.2, 0.25, 0.3]);
  assert.deepEqual(M.axisSplits(null, 0, -20, 20, 10), [-20, -10, 0, 10, 20]);
  assert.deepEqual(M.scale.fitRange(5, 5, undefined, undefined), [4, 6]);
  const [lo, hi] = M.scale.fitRange(1e17, 1e17, undefined, undefined);
  assert.ok(hi > lo, 'a flat huge value still has a range to draw in');
});

test('a distance that cannot be one is no reading', () => {
  for (const v of [1e8, 1e308, -1e308, NaN, Infinity]) assert.equal(M.shot.goalDistance(v), undefined, name(v));
  assert.equal(M.shot.goalDistance(120), 120);
  assert.equal(M.shot.goalDistance(3000), 3000, 'a team that sends millimeters');
});

test('files: layouts, paths, projects, and dashes stay within their limits', () => {
  none('a layout', VALUES, (v) => {
    const w = { type: 'text', x: v, y: v, w: v, h: v, config: {} };
    const l = M.validateLayout({ tabs: [{ name: 'A', widgets: [w, w, { ...w, x: 0, w: 4 }] }] });
    M.reflowIntoCols(l.tabs[0].widgets, 12, true);
    M.reflowIntoCols(l.tabs[0].widgets, 12);
  });
  const at = (x, y) => ({ anchor: { x, y }, prevControl: null, nextControl: null });
  none('a path', VALUES, (v) => {
    try {
      M.samplePath({ waypoints: [at(0, 0), at(v, v)] });
    } catch (e) {
      assert.match(e.message, /invalid position|too long|too short/);
    }
  });
  none('collision times', VALUES, (v) => assert.ok(M.collisionTimes(v).length < 60000));
  none('dashes', PAIRS, ([a, b]) => assert.ok(M.dashPolyline([a, a, b, b], 2, 3, 2).length <= 501));
  assert.equal(M.dashPolyline([0, 0, 10, 0], 2, 3, 2).length, 2, 'an ordinary line is dashed as before');
  const project = M.defaultProject();
  assert.equal(M.normalizeProject(project).ok, true);
  for (const k of ['fieldSizeIn', 'fieldTiles']) for (const v of [1e8, 1e308]) assert.equal(M.normalizeProject({ ...project, [k]: v }).ok, false, `${k} ${v}`);
});

test('a sample chunk with a wild number asks for nothing and ends', () => {
  none('testSamples', [1e8, 1e15, 2 ** 53, 1e308], (seq) => {
    send({ t: 'testSamples', seq: 0, columns: ['t', 'v'], rows: [[0, 1]] });
    send({ t: 'testSamples', seq, rows: [[1, 1]] });
  });
  assert.ok(sock.of('testResend').length < 5);
});

/** Topics with the roles the cards look for: two mechanisms, a shooter, a camera, poses, and drive powers. */
const SCALARS = {
  'X/a': undefined,
  'Lift/Setpoint': { role: 'setpoint', group: 'Lift', units: 'in', mech: { type: 'linear', units: 'in', min: 0, max: 30 } },
  'Lift/Measured': { role: 'measured', group: 'Lift', units: 'in' },
  'Arm/Setpoint': { role: 'setpoint', group: 'Arm', units: 'deg', mech: { type: 'arm', units: 'deg' } },
  'Arm/Measured': { role: 'measured', group: 'Arm', units: 'deg' },
  'Shooter/TargetTps': { role: 'setpoint', group: 'Shooter', units: 'ticks/s', mech: { type: 'flywheel', units: 'ticks' } },
  'Shooter/VelocityTps': { role: 'measured', group: 'Shooter', units: 'ticks/s' },
  'Shooter/RangeIn': undefined,
  'Limelight/valid': undefined,
  'Limelight/tx': undefined,
  'Limelight/ty': undefined,
  'Limelight/ta': undefined,
  'Limelight/rangeIn': undefined,
  'Limelight/fps': undefined,
  'Limelight/latencyMs': undefined,
  'HW/frontLeft/power': undefined,
  'HW/frontRight/power': undefined,
  'HW/backLeft/power': undefined,
  'HW/backRight/power': undefined,
  'Robot/Battery': undefined,
  'Robot/LoopMs': undefined,
};
const POSES = ['Field/Robot', 'Field/Vision', 'Field/Limelight'];
/** A card's settings with every empty topic filled in. */
function bound(c) {
  const fill = (v, k) => {
    if (Array.isArray(v)) return k === 'series' ? [{ topic: 'X/a' }] : v.map((x) => fill(x, ''));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, k === 'binding' && kk === 'name' ? 'X/a' : fill(x, kk)]));
    return v === '' && /poseTopic$/i.test(k) ? POSES[0] : v === '' && /topic$|^position$|^speed$/i.test(k) ? 'X/a' : v;
  };
  return fill(c, '');
}

const GEOMETRY = /^(d|points|transform|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|stroke-dasharray|stroke-dashoffset)$/;
/** What a huge number does to a card: a text that prints it in full, or an SVG shape the browser cannot draw. */
function tooLong(host) {
  const out = new Set();
  for (const el of host.querySelectorAll('*')) {
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('');
    for (const t of [own, ...['title', 'aria-label', 'aria-valuetext'].map((a) => el.getAttribute(a) ?? '')]) if (/\d{17}/.test(t)) out.add(`text ${t.replace(/\d{12,}/g, '<digits>').slice(0, 90)}`);
    if (!el.namespaceURI?.endsWith('/svg')) continue;
    for (const { name: k, value } of el.attributes) if (GEOMETRY.test(k) && /Infinity|NaN|e\+\d|\d{9}/.test(value.replace(/\.\d+/g, ''))) out.add(`<${el.tagName}> ${k}=${value.slice(0, 60)}`);
  }
  return out;
}
test('every widget draws every number, and STOP by Esc still goes out after it', async () => {
  const defs = M.allWidgets.filter((d) => d.type !== 'field3d');
  await M.act(async () => {
    send({
      t: 'topics',
      topics: [
        ...Object.entries(SCALARS).map(([n, meta]) => ({ name: n, type: 'double', writable: false, ...(meta ? { meta } : {}) })),
        ...POSES.map((n) => ({ name: n, type: 'double[]', writable: false, meta: { kind: 'pose' } })),
      ],
    });
    send({ t: 'opmodeState', name: 'Drive', state: 'RUNNING', ts: 1000 });
  });
  const table = (rows) => send({ t: 'tunables', groups: [{ name: 'Shooter', className: 'Shooter', fields: [{ id: 'Shooter.SHOT_TABLE', group: 'Shooter', name: 'SHOT_TABLE', type: 'double[][]', value: rows, default: rows }] }] });
  let ts = 2000;
  const bad = [];
  const errors = [];
  const canvases = [];
  const long = new Set();
  for (const d of defs) {
    const cfg = bound(d.defaultConfig());
    drawn = 0;
    const host = D.win.document.body.appendChild(D.win.document.createElement('div'));
    const root = M.createRoot(host);
    let n = 0;
    // a new card for each pair: a card shows a new value of a fast topic only after its update period
    const el = () => M.createElement(d.component, { key: n++, id: 'w', config: cfg, setConfig() {}, width: 600, height: 400, editing: false });
    for (const pair of [[10, 10], ...VALUES.map((v) => [v, v]), [1e17, 1e17 + 16], [-1e308, 1e308]]) {
      const give = (v) => send({ t: 'values', ts: (ts += 100), v: Object.fromEntries([...Object.keys(SCALARS).map((k) => [k, k === 'Limelight/valid' ? true : v]), ...POSES.map((k) => [k, [v, v, v]])]) });
      const run = () => {
        M.act(() => (table([[24, 1000], pair, [36, pair[0]], [pair[1], 1200]]), give(pair[0]), root.render(el())));
        M.act(() => draw(2));
        M.act(() => (give(pair[1]), root.render(el())));
        M.act(() => draw(2));
        M.act(() => give(pair[0]));
        M.act(() => draw(2));
      };
      try {
        if (frozen(run, 1500)) {
          bad.push(`${d.type} ${name(pair)}`);
          break;
        }
        // a chooser holds a text, never a number
        if (d.type !== 'chooser') for (const p of tooLong(host)) long.add(`${d.type}: ${p}`);
      } catch (e) {
        errors.push(`${d.type} ${name(pair)}: ${e.message}`);
        break;
      }
    }
    frames.clear();
    try {
      M.act(() => root.unmount());
    } catch {
      /* a widget cut off in the middle of its draw */
    }
    host.remove();
    if (drawn) canvases.push(d.type);
    if (bad.length > 2) break;
  }
  assert.deepEqual(bad, [], 'these widgets freeze the window');
  assert.deepEqual(errors, [], 'these widgets fail');
  assert.deepEqual([...long], [], 'a number written in full, or an SVG drawn with one');
  for (const type of ['graph', 'sparkline', 'field', 'shotTable', 'trajectory', 'pidTuner', 'flywheelTuner']) assert.ok(canvases.includes(type), `${type} drew its canvas`);
  const before = sock.of('opmode').filter((m) => m.action === 'stop').length;
  D.key('Escape');
  assert.equal(sock.of('opmode').filter((m) => m.action === 'stop').length, before + 1);
});

test('the map of vision poses, the camera marker, and the held count stay drawable and short', async () => {
  const host = D.win.document.body.appendChild(D.win.document.createElement('div'));
  const root = M.createRoot(host);
  const seen = new Set();
  let ts = 1e6;
  for (const v of VALUES.filter(Number.isFinite)) {
    await M.act(async () => send({ t: 'values', ts: (ts += 1000), v: Object.fromEntries(POSES.map((k, i) => [k, i ? [-v, v, v] : [v, v, v]])) }));
    M.act(() => root.render(M.createElement(M.MegaTagCard, { key: v })));
    M.act(() => draw(3));
    assert.ok(host.querySelector('svg.mt-map g[transform]'), `${v}: a pose is drawn`);
    for (const p of tooLong(host)) seen.add(`${v}: ${p}`);
    const m = M.markerReadout(v, -v, 60, 45, 640, 480, 7.3);
    for (const k of ['x', 'y', 'lx', 'by']) assert.ok(Math.abs(m[k]) <= 1e5, `${v}: marker ${k} ${m[k]}`);
    assert.doesNotMatch(m.lines.join(), /\d{12}/);
    for (const p of M.toDrawn({ ox: 0, oy: 0, scale: 2 }, v, NaN)) assert.ok(Math.abs(p) <= 1e5);
    assert.ok(M.heldReadout(v, { rule: 'G407', max: 3 }).text.length < 45, `held ${v}`);
  }
  assert.deepEqual([...seen], []);
  assert.equal(M.heldReadout(4, { rule: 'G407', max: 3 }).text, 'Held 4 of 3 (G407), risk of G407');
  M.act(() => root.unmount());
  frames.clear();
  host.remove();
});

test('the plots with a tight range draw a value that stands still at any size', () => {
  const show = (type, props) => {
    const host = D.win.document.body.appendChild(D.win.document.createElement('div'));
    const root = M.createRoot(host);
    drawn = 0;
    M.act(() => root.render(M.createElement(type, props)));
    draw();
    assert.ok(drawn > 0, 'the plot is drawn');
    drawn = 0;
    M.act(() => root.unmount());
    frames.clear();
    host.remove();
  };
  const real = PAIRS.filter((p) => p.every(Number.isFinite)).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
  none('the live graph', real, ([a, b]) =>
    show(M.LiveGraph, { x: [a, b], series: [{ label: 'V', data: [a, b], axis: 'volts', color: 0 }, { label: 'S', data: [b, a], axis: 'left', color: 1 }], leftLabel: 'in/s', height: 200, label: 'G' }),
  );
  // Two values beyond 1e30 are not drawn at all, so those pairs are only times here.
  none('the recording plot', real, ([a, b]) => show(M.RecordingPlot, { times: [a, b], columns: [[a, b].every((v) => Math.abs(v) >= 1e30) ? [1, 2] : [a, b]], names: ['V'] }));
});

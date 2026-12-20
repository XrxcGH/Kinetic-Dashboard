// The 3D Field page's Render mode row and the renderer's data-stream playing (lane r3-perf; ROBOT3D-SPEC §3, §3b,
// K12-30 readout, HO §E): the render-mode preference and the views that follow it in place, the frame-time readout,
// the stream watch, and a renderer driven by a fake frame clock (live telemetry plays under the mode's cap and idles
// when it stops). The row and the toolbar mount are checked as source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BoxGeometry, Mesh, MeshStandardMaterial } from 'three';
import {
  FieldRenderer, StreamWatch, STREAM_IDLE_MS, STREAM_START_CHANGES, STREAM_START_WINDOW_MS, frameReadout, getRenderModePreference,
  preferredViewStats, setRenderModePreference, subscribeRenderModePreference,
} from '../../src/field/3d/renderer.ts';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

// ------------------------------------------------------------------------------------------------ pure parts

test('stream watch: one change or a few far apart stay on demand', () => {
  const w = new StreamWatch();
  assert.equal(w.note(0), false);
  assert.equal(w.streaming, false);
  // four changes, but over more than the start window
  const gap = STREAM_START_WINDOW_MS / (STREAM_START_CHANGES - 1) + 1;
  for (let i = 1; i < STREAM_START_CHANGES; i++) assert.equal(w.note(i * gap), false);
  assert.equal(w.streaming, false);
  assert.equal(w.check(10_000), false, 'nothing to end');
});

test('stream watch: changes in quick succession start a stream, and quiet ends it', () => {
  const w = new StreamWatch();
  let started = 0;
  for (let i = 0; i < STREAM_START_CHANGES; i++) if (w.note(i * 20)) started++;
  assert.equal(started, 1, 'the fourth change at 50 a second starts it');
  assert.equal(w.streaming, true);
  // more changes keep it going
  for (let t = 100; t <= 2000; t += 20) assert.equal(w.note(t), false);
  assert.equal(w.check(2000 + STREAM_IDLE_MS), false, 'not yet: quiet for exactly the idle time');
  assert.equal(w.check(2001 + STREAM_IDLE_MS), true, 'ends after the idle time');
  assert.equal(w.streaming, false);
  assert.equal(w.check(9000), false, 'ends once');
  w.note(9000);
  w.reset();
  assert.equal(w.streaming, false);
});

test('frame readout: rate and frame time while playing, Idle otherwise', () => {
  assert.equal(frameReadout({ playing: true, fps: 58, frameMs: 17.2 }), '58 fps · 17 ms');
  assert.equal(frameReadout({ playing: true, fps: 30, frameMs: 33.4 }), '30 fps · 33 ms');
  assert.equal(frameReadout({ playing: false, fps: 58, frameMs: 17.2 }), 'Idle');
  assert.equal(frameReadout({ playing: true, fps: 0, frameMs: 0 }), 'Idle', 'playing, not measured yet');
});

test('render-mode preference: Standard first, set and subscribe, invalid values ignored', () => {
  const start = getRenderModePreference();
  let calls = 0;
  const off = subscribeRenderModePreference(() => calls++);
  setRenderModePreference('cinematic');
  assert.equal(getRenderModePreference(), 'cinematic');
  setRenderModePreference('cinematic');
  setRenderModePreference('Low power');
  assert.equal(getRenderModePreference(), 'cinematic');
  assert.equal(calls, 1, 'only a real change notifies');
  off();
  setRenderModePreference('standard');
  assert.equal(calls, 1, 'unsubscribed');
  assert.equal(start, 'standard');
});

// ------------------------------------------------------------------------------------------------ a renderer on a fake clock

/** Globals a FieldRenderer needs in node, a fake three.js renderer, and a 60 Hz frame clock. Call `restore()` at the end. */
function harness() {
  const g = globalThis;
  const saved = {
    raf: g.requestAnimationFrame,
    caf: g.cancelAnimationFrame,
    document: Object.getOwnPropertyDescriptor(g, 'document'),
    window: Object.getOwnPropertyDescriptor(g, 'window'),
    performance: Object.getOwnPropertyDescriptor(g, 'performance'),
  };
  let now = 1000;
  let nextId = 1;
  const queue = new Map();
  g.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  g.cancelAnimationFrame = (id) => queue.delete(id);
  Object.defineProperty(g, 'document', { value: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, configurable: true, writable: true });
  Object.defineProperty(g, 'window', { value: { devicePixelRatio: 1 }, configurable: true, writable: true });
  Object.defineProperty(g, 'performance', { value: { now: () => now }, configurable: true, writable: true });
  const made = [];
  const h = {
    get now() {
      return now;
    },
    /** One display frame: the clock moves on and every queued frame callback runs. */
    vsync(ms = 1000 / 60) {
      now += ms;
      const cbs = [...queue.values()];
      queue.clear();
      for (const cb of cbs) cb(now);
    },
    pending: () => queue.size,
    make(mode) {
      const three = {
        shadowMap: { type: 0, enabled: false },
        toneMapping: 0,
        renders: 0,
        setPixelRatio() {},
        setSize() {},
        render() {
          this.renders++;
        },
        dispose() {},
        forceContextLoss() {},
      };
      const canvas = { addEventListener() {}, removeEventListener() {}, remove() {} };
      const container = { clientWidth: 800, clientHeight: 450 };
      const opts = mode === undefined ? { container } : { container, mode };
      const r = new FieldRenderer(three, canvas, false, opts, mode ?? getRenderModePreference());
      made.push(r);
      return { r, three };
    },
    restore() {
      for (const r of made) r.dispose();
      g.requestAnimationFrame = saved.raf;
      g.cancelAnimationFrame = saved.caf;
      for (const k of ['document', 'window', 'performance']) {
        if (saved[k]) Object.defineProperty(g, k, saved[k]);
        else delete g[k];
      }
    },
  };
  return h;
}

/** Runs `seconds` of 60 Hz display frames, with a store change every `everyMs` (0 = none). Returns the renders. */
function run(h, three, r, seconds, everyMs) {
  const before = three.renders;
  const end = h.now + seconds * 1000;
  let nextChange = h.now;
  while (h.now < end) {
    if (everyMs > 0) {
      while (nextChange <= h.now) {
        r.invalidate();
        nextChange += everyMs;
      }
    }
    h.vsync();
  }
  return three.renders - before;
}

test('a view made without a mode follows the preference in place; one with a mode keeps it', () => {
  const h = harness();
  try {
    setRenderModePreference('standard');
    const { r, three } = h.make();
    const fixed = h.make('standard');
    const mat = new MeshStandardMaterial();
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    r.scene.add(mesh);
    const scene = r.scene;
    const version = mat.version;
    assert.equal(r.mode, 'standard');
    assert.equal(three.shadowMap.enabled, true);

    setRenderModePreference('lowPower');
    assert.equal(r.mode, 'lowPower');
    assert.equal(r.effectiveMode, 'lowPower');
    assert.equal(r.profile.shadows, 'off');
    assert.equal(three.shadowMap.enabled, false);
    assert.equal(r.scene === scene, true, 'the same scene: nothing reloads');
    assert.equal(mesh.parent === scene, true, 'the scene keeps its objects');
    assert.ok(mat.version > version, 'the shaders rebuild for the shadow change');
    assert.equal(fixed.r.mode, 'standard', 'a view with its own mode (a dashboard widget) does not follow');

    const s = preferredViewStats();
    assert.equal(s?.mode, 'lowPower', 'the row reads the following view');
    assert.equal(s?.frameMs, 0, 'not measured while idle');

    r.dispose();
    assert.equal(preferredViewStats(), null, 'a disposed view leaves the row');
    setRenderModePreference('cinematic');
    assert.equal(r.mode, 'lowPower', 'a disposed view stops following');
  } finally {
    h.restore();
    setRenderModePreference('standard');
  }
});

test('live telemetry plays under the mode cap, with the frame rate and frame time measured, and idles when it stops', () => {
  const h = harness();
  try {
    setRenderModePreference('lowPower');
    const { r, three } = h.make();
    run(h, three, r, 0.2, 0); // the first frame
    assert.equal(r.stats().playing, false);
    assert.equal(h.pending(), 0, 'idle: no frame is queued');

    // the simulator's 50 messages a second (DT 0.02 s); the store flushes once per display frame at most
    const renders = run(h, three, r, 3, 20);
    assert.equal(r.stats().playing, true, 'the stream plays');
    assert.ok(renders >= 85 && renders <= 95, `Low power holds 30 a second: ${renders} in 3 s`);
    const s = r.stats();
    assert.ok(s.fps >= 29 && s.fps <= 31, `fps ${s.fps}`);
    assert.ok(Math.abs(s.frameMs - 1000 / 30) < 1.5, `frame time ${s.frameMs}`);
    assert.equal(frameReadout(s), `${s.fps} fps · ${Math.round(s.frameMs)} ms`);

    // the data stops: back to on-demand frames after the idle time, and nothing renders after that
    run(h, three, r, (STREAM_IDLE_MS + 100) / 1000, 0);
    assert.equal(r.stats().playing, false, 'idle again');
    assert.equal(frameReadout(r.stats()), 'Idle');
    assert.equal(run(h, three, r, 2, 0), 0, 'no frames while nothing changes');
    assert.equal(h.pending(), 0);

    // Standard on the same stream: every display frame (its 60 cap on a 60 Hz display)
    setRenderModePreference('standard');
    const std = run(h, three, r, 2, 20);
    assert.ok(std >= 110 && std <= 121, `Standard: ${std} in 2 s`);
  } finally {
    h.restore();
    setRenderModePreference('standard');
  }
});

test('a one-off change renders once and does not play; setPlaying keeps playing until it is turned off', () => {
  const h = harness();
  try {
    const { r, three } = h.make('standard');
    run(h, three, r, 0.2, 0);
    const n = three.renders;
    r.invalidate();
    assert.equal(run(h, three, r, 1, 0), 1, 'one frame for one change');
    assert.equal(r.stats().playing, false);
    assert.equal(three.renders, n + 1);

    r.setPlaying(true);
    assert.ok(run(h, three, r, 1, 0) >= 59, 'asked to play: every frame with no changes');
    assert.equal(r.stats().playing, true);
    r.setPlaying(false);
    assert.equal(r.stats().playing, false);
    assert.equal(run(h, three, r, 1, 0), 0);
  } finally {
    h.restore();
  }
});

test('the adaptive scale applies only while playing: a still picture draws at full resolution', () => {
  const h = harness();
  try {
    const { r, three } = h.make('standard');
    run(h, three, r, 0.2, 0);
    assert.equal(r.stats().pixelRatio, 1);
    r.setPlaying(true);
    run(h, three, r, 0.2, 0);
    // as if slow frames had dropped the scale while playing
    r.adaptive.scale = 0.5;
    r.applySize();
    assert.equal(r.stats().pixelRatio, 0.5, 'playing: the lowered scale');
    r.setPlaying(false);
    assert.equal(r.stats().pixelRatio, 1, 'still: full resolution');
    assert.equal(run(h, three, r, 0.5, 0), 1, 'one sharp frame for the still picture');
    assert.equal(r.stats().scale, 0.5, 'the learned scale is kept');
    r.setPlaying(true);
    assert.equal(r.stats().pixelRatio, 0.5, 'and comes back with the next play');
  } finally {
    h.restore();
  }
});

// ------------------------------------------------------------------------------------------------ wiring (source)

test('wiring: the toolbar mounts the row once; the row keeps the mode and reads the view', () => {
  const bar = read('src/pages/field3d/ViewToolbar.tsx');
  assert.equal(bar.match(/<RenderModeRow \/>/g)?.length, 1, 'one mount');
  assert.match(bar, /^import RenderModeRow from '\.\/RenderModeRow';$/m);
  const row = read('src/pages/field3d/RenderModeRow.tsx');
  assert.match(row, /export const RENDER_MODE_KEY = 'kinetic\.field3d\.renderMode';/);
  assert.match(row, /^setRenderModePreference\(asRenderMode\(readJSON<unknown>\(RENDER_MODE_KEY, null\)\) \?\? 'standard'\);$/m, 'the saved mode applies when the module loads');
  assert.match(row, /writeJSON\(RENDER_MODE_KEY, next\);\s+setRenderModePreference\(next\);/);
  assert.match(row, /<span>Render mode<\/span>/);
  assert.match(row, /RENDER_MODES\.map/);
  assert.match(row, /preferredViewStats\(\)/);
  assert.match(row, /frameReadout\(s\)/);
  assert.match(row, /On battery/);
  assert.doesNotMatch(row, /aria-live/, 'the readout is not a live region');
  // the page's view follows the preference (no mode); dashboard widgets keep Standard
  assert.match(read('src/pages/field3d/Field3dView.tsx'), /createFieldRenderer\(\{ container: host, background: fieldColors\(\)\.background \}\)/);
  assert.match(read('src/widgets/special/Field3dWidget.tsx'), /mode: 'standard', autoLowPower: true/);
  for (const f of ['src/pages/field3d/RenderModeRow.tsx', 'src/pages/field3d/ViewToolbar.tsx', 'src/field/3d/renderer.ts', 'tests/robot3d/renderMode.test.mjs']) {
    assert.ok(!read(f).includes('\r'), `${f} has LF line endings`);
  }
});

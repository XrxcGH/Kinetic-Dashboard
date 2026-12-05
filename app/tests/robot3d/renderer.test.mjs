// The 3D renderer's pure parts (item 8 S10; ROBOT3D-SPEC §3, §3b): render modes and profiles, automatic low power on
// battery, the pixel ratio, the adaptive resolution controller, the WebGL2-missing result, and full disposal.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import {
  AdaptiveResolution, asRenderMode, createFieldRenderer, disposeObject, effectiveRenderMode, expectedFrameMs, frameBudgetMs,
  pixelRatioFor, RENDER_MODE_LABEL, RENDER_MODES, RENDER_PROFILES, RENDERER_MESSAGES,
} from '../../src/field/3d/renderer.ts';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('three modes, each with a profile and a sentence-case label', () => {
  assert.deepEqual([...RENDER_MODES], ['cinematic', 'standard', 'lowPower']);
  for (const m of RENDER_MODES) {
    assert.equal(RENDER_PROFILES[m].mode, m);
    assert.match(RENDER_MODE_LABEL[m], /^[A-Z][a-z]+( [a-z]+)*$/);
  }
  // Cinematic draws the most, Low power the least.
  assert.ok(RENDER_PROFILES.cinematic.maxPixelRatio > RENDER_PROFILES.standard.maxPixelRatio);
  assert.ok(RENDER_PROFILES.standard.maxPixelRatio > RENDER_PROFILES.lowPower.maxPixelRatio);
  assert.equal(RENDER_PROFILES.cinematic.shadows, 'soft');
  assert.equal(RENDER_PROFILES.lowPower.shadows, 'off');
  assert.equal(RENDER_PROFILES.lowPower.shadowMapSize, 0);
  assert.equal(RENDER_PROFILES.lowPower.maxFps, 30);
  assert.equal(asRenderMode('standard'), 'standard');
  assert.equal(asRenderMode('Low power'), undefined);
  assert.equal(asRenderMode(undefined), undefined);
});

test('automatic low power applies only on battery and only when on', () => {
  assert.equal(effectiveRenderMode('cinematic', true, true), 'lowPower');
  assert.equal(effectiveRenderMode('cinematic', true, false), 'cinematic');
  assert.equal(effectiveRenderMode('cinematic', false, true), 'cinematic');
  assert.equal(effectiveRenderMode('standard', true, true), 'lowPower');
});

test('frame budget: the cap, or 60 a second without one', () => {
  assert.equal(frameBudgetMs(RENDER_PROFILES.cinematic), 1000 / 60);
  assert.equal(frameBudgetMs(RENDER_PROFILES.lowPower), 1000 / 30);
});

test('expected frame interval: the cap rounded up to whole display frames, never faster than the budget', () => {
  const { standard, lowPower, cinematic } = RENDER_PROFILES;
  const hz = (f) => 1000 / f;
  // A 60 cap: every frame at 60 Hz and 120 Hz, every second frame at 75 Hz, every third at 144 Hz.
  assert.equal(expectedFrameMs(standard, hz(60)), hz(60));
  near(expectedFrameMs(standard, hz(120)), hz(60));
  near(expectedFrameMs(standard, hz(75)), 2 * hz(75));
  near(expectedFrameMs(standard, hz(144)), 3 * hz(144));
  // A 30 cap: every second frame at 60 Hz, every fifth at 144 Hz.
  near(expectedFrameMs(lowPower, hz(60)), 2 * hz(60));
  near(expectedFrameMs(lowPower, hz(144)), 5 * hz(144));
  // No cap: the 60 budget on a fast display, the display frame on a 50 Hz one.
  assert.equal(expectedFrameMs(cinematic, hz(144)), hz(60));
  near(expectedFrameMs(cinematic, hz(50)), hz(50));
  // A measured "display frame" slower than 48 Hz is a slow GPU, not a display: it counts as 48 Hz.
  near(expectedFrameMs(cinematic, 40), hz(48));
  near(expectedFrameMs(standard, 40), hz(48));
  // A missing measurement counts as 60 Hz.
  assert.equal(expectedFrameMs(standard, NaN), hz(60));
  assert.equal(expectedFrameMs(standard, 0), hz(60));
});

test('a capped mode holding its cap between display frames never reads as slow', () => {
  // A 60 cap on a 75 Hz display renders every 26.7 ms. Against the plain 60 budget that would look slow and drop.
  const budget = expectedFrameMs(RENDER_PROFILES.standard, 1000 / 75);
  const a = new AdaptiveResolution({ budgetMs: budget, minScale: 0.5 });
  for (let i = 0; i < 2000; i++) assert.equal(a.sample(26.67), false);
  assert.equal(a.scale, 1);
});

test('pixel ratio: the screen ratio capped by the mode and the view, times the adaptive scale', () => {
  assert.equal(pixelRatioFor(3, RENDER_PROFILES.cinematic, 1), 2);
  assert.equal(pixelRatioFor(3, RENDER_PROFILES.standard, 1), 1.5);
  assert.equal(pixelRatioFor(1.25, RENDER_PROFILES.cinematic, 1), 1.25);
  assert.equal(pixelRatioFor(2, RENDER_PROFILES.cinematic, 0.5), 1);
  assert.equal(pixelRatioFor(2, RENDER_PROFILES.cinematic, 1, 1.25), 1.25);
  assert.equal(pixelRatioFor(2, RENDER_PROFILES.lowPower, 1), 1);
  // A bad screen ratio counts as 1; the result never drops below 0.25.
  assert.equal(pixelRatioFor(NaN, RENDER_PROFILES.standard, 1), 1);
  assert.equal(pixelRatioFor(1, RENDER_PROFILES.standard, 0.01), 0.25);
});

test('adaptive resolution drops when most recent frames run long, not after a stall or a short burst', () => {
  const a = new AdaptiveResolution({ budgetMs: 1000 / 60, minScale: 0.5, slowFrames: 20 });
  assert.equal(a.scale, 1);
  for (let i = 0; i < 30; i++) a.sample(16.7);
  // One stall changes nothing, and neither does a burst of five long frames.
  assert.equal(a.sample(200), false);
  for (let i = 0; i < 5; i++) assert.equal(a.sample(16.7), false);
  for (let i = 0; i < 5; i++) assert.equal(a.sample(40), false);
  for (let i = 0; i < 20; i++) assert.equal(a.sample(16.7), false);
  assert.equal(a.scale, 1);
  // A steady 30 frames a second against a 60 budget: drops once more than half of the window (11 of 20) is slow.
  let changed = 0;
  for (let i = 0; i < 60 && !changed; i++) if (a.sample(33.3)) changed = i + 1;
  assert.equal(changed, 11);
  assert.equal(a.scale, 0.85);
  // Keeps dropping while slow, but never below the minimum.
  for (let i = 0; i < 2000; i++) a.sample(50);
  assert.equal(a.scale, 0.5);
});

test('adaptive resolution climbs back when frames are on time for a while, never past the maximum', () => {
  const a = new AdaptiveResolution({ budgetMs: 1000 / 60, minScale: 0.5, slowFrames: 5, fastFrames: 30 });
  for (let i = 0; i < 400; i++) a.sample(60);
  assert.equal(a.scale, 0.5);
  let changed = false;
  for (let i = 0; i < 200 && !changed; i++) changed = a.sample(6);
  assert.ok(changed);
  assert.equal(a.scale, 0.55);
  for (let i = 0; i < 5000; i++) a.sample(6);
  assert.equal(a.scale, 1);
  // Frames near the budget hold the scale.
  const b = new AdaptiveResolution({ budgetMs: 1000 / 60, minScale: 0.5, slowFrames: 5, fastFrames: 30 });
  for (let i = 0; i < 1000; i++) b.sample(16.7);
  assert.equal(b.scale, 1);
  // Frames exactly on the budget are all a vsync-limited view can show, so they count as headroom: a dropped scale
  // climbs back at a steady 60 on a 60 Hz display (it cannot run faster).
  const c = new AdaptiveResolution({ budgetMs: 1000 / 60, minScale: 0.5, slowFrames: 5, fastFrames: 30 });
  for (let i = 0; i < 20; i++) c.sample(40);
  assert.ok(c.scale < 1);
  for (let i = 0; i < 5000; i++) c.sample(1000 / 60);
  assert.equal(c.scale, 1);
  // Frames between on time and slow (5% to 15% over) hold the scale either way.
  const d = new AdaptiveResolution({ budgetMs: 10, minScale: 0.5, slowFrames: 5, fastFrames: 30 });
  for (let i = 0; i < 20; i++) d.sample(30);
  const held = d.scale;
  for (let i = 0; i < 1000; i++) assert.equal(d.sample(11), false);
  assert.equal(d.scale, held);
});

test('a climb that runs slow again doubles the wait before the next climb', () => {
  const a = new AdaptiveResolution({ budgetMs: 10, minScale: 0.5, slowFrames: 5, fastFrames: 30 });
  for (let i = 0; i < 5; i++) a.sample(30); // drop
  assert.equal(a.scale, 0.85);
  const framesToClimb = () => {
    for (let i = 1; i <= 10000; i++) if (a.sample(10)) return i;
    return Infinity;
  };
  // The first climb: the window (5) fills, then 30 on-time frames.
  assert.equal(framesToClimb(), 34);
  assert.equal(a.scale, 0.94);
  for (let i = 0; i < 5; i++) a.sample(30); // too much: drops again
  assert.equal(a.scale, 0.8);
  assert.equal(framesToClimb(), 64); // the wait doubled to 60
  for (let i = 0; i < 5; i++) a.sample(30);
  assert.equal(framesToClimb(), 124); // and again, to 120
  // It never waits more than 8 times as long, and reset forgets the backoff.
  for (let k = 0; k < 6; k++) {
    for (let i = 0; i < 5; i++) a.sample(30);
    framesToClimb();
  }
  for (let i = 0; i < 5; i++) a.sample(30);
  assert.equal(framesToClimb(), 244);
  a.reset();
  for (let i = 0; i < 5; i++) a.sample(30);
  assert.equal(framesToClimb(), 34);
});

test('adaptive resolution ignores bad intervals and resets', () => {
  const a = new AdaptiveResolution({ budgetMs: 10, minScale: 0.5, slowFrames: 3 });
  for (const ms of [0, -5, NaN, 251, 5000, Infinity]) assert.equal(a.sample(ms), false);
  assert.equal(a.frameMs, 0);
  // A throttled window (frame callbacks every 600 ms while the page still counts as visible) never drops the scale.
  const t = new AdaptiveResolution({ budgetMs: 1000 / 60, minScale: 0.5, slowFrames: 5 });
  for (let i = 0; i < 100; i++) t.sample(600);
  assert.equal(t.scale, 1);
  for (let i = 0; i < 100; i++) a.sample(40);
  assert.ok(a.scale < 1);
  a.reset();
  assert.equal(a.scale, 1);
  assert.equal(a.frameMs, 0);
  // configure clamps the scale into the new limits.
  for (let i = 0; i < 1000; i++) a.sample(40);
  a.configure({ budgetMs: 10, minScale: 0.8 });
  assert.equal(a.scale, 0.8);
});

test('a canvas with no WebGL2 context gives the WebGL2-missing result, with a plain message', () => {
  const canvas = { getContext: () => null };
  const r = createFieldRenderer({ container: {}, canvas });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'noWebgl2');
  assert.equal(r.message, RENDERER_MESSAGES.noWebgl2);
  assert.match(r.message, /WebGL2/);
  assert.doesNotMatch(r.message, /!/);
  // A canvas whose getContext throws is the same case, never an exception.
  const throwing = { getContext: () => { throw new Error('blocked'); } };
  assert.equal(createFieldRenderer({ container: {}, canvas: throwing }).reason, 'noWebgl2');
});

test('disposeObject frees every geometry, material, and texture under a root', () => {
  const disposed = [];
  const watch = (o, name) => o.addEventListener('dispose', () => disposed.push(name));
  const tex = new Texture();
  watch(tex, 'texture');
  const matA = new MeshStandardMaterial({ map: tex });
  watch(matA, 'matA');
  const matB = new MeshStandardMaterial();
  watch(matB, 'matB');
  const geoA = new BoxGeometry(1, 1, 1);
  watch(geoA, 'geoA');
  const geoB = new BoxGeometry(2, 2, 2);
  watch(geoB, 'geoB');
  const root = new Group();
  const child = new Group();
  child.add(new Mesh(geoB, [matA, matB]));
  root.add(new Mesh(geoA, matA), child);
  disposeObject(root);
  for (const name of ['texture', 'matA', 'matB', 'geoA', 'geoB']) assert.ok(disposed.includes(name), `${name} disposed`);
});

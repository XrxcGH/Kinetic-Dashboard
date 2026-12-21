// The startup screen (index.html #boot): a step-response plot on the drafting grid where the Kinetic mark draws in and
// swings about the dashed setpoint, "Kinetic" centered under it, no status text, and the footer "Kinetic by Groundwork
// Robotics".  Every frame of the swing is a trace of the mark's own family (markGeometry.ts), written by
// scripts/make-boot-frames.mjs from src/lib/bootFrames.ts; reduced motion holds the logo still.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGO_H, MARK_DOT, MARK_JOINS_PATH, MARK_PATH, MARK_SQUARE_VIEWBOX, curvePath, markJoins } from '../../src/components/brand/markGeometry.ts';
import { BOOT_PLOT, BOOT_SETPOINT_Y, BOOT_SWING, bootKeyframesCss, bootStops } from '../../src/lib/bootFrames.ts';
import { STARTUP_CREDIT } from '../../shared/names.ts';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
const boot = html.slice(html.indexOf('<div id="boot"'), html.indexOf('<div id="root">'));
const style = (/<style>([\s\S]*?)<\/style>/.exec(html) ?? [])[1] ?? '';

/** The declarations of the first `selector {` block of the style (property -> value). */
function rule(selectorRe) {
  const m = selectorRe.exec(style);
  assert.ok(m, `rule ${selectorRe}`);
  const start = style.indexOf('{', m.index) + 1;
  const out = {};
  for (const d of style.slice(start, style.indexOf('}', start)).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

test('the plot: the mark on the logo, the dashed setpoint on its target line, the axes, and the drafting grid', () => {
  assert.match(boot, new RegExp(`<svg class="boot-plot" viewBox="0 0 ${BOOT_PLOT.w} ${BOOT_PLOT.h}" width="${BOOT_PLOT.w}" height="${BOOT_PLOT.h}"`));
  const mark = new RegExp(`<svg class="boot-mark" x="${BOOT_PLOT.markX}" y="${BOOT_PLOT.markY}" width="${BOOT_PLOT.markSize}" height="${BOOT_PLOT.markSize}" viewBox="${MARK_SQUARE_VIEWBOX}">`);
  assert.match(boot, mark);
  assert.ok(boot.includes(`<path class="boot-trace" pathLength="1" d="${MARK_PATH}" />`), 'the trace starts as the logo');
  assert.ok(boot.includes(`<circle cx="${MARK_DOT.cx}" cy="${MARK_DOT.cy}" r="${MARK_DOT.r}" />`));
  assert.ok(boot.includes(`<path class="boot-joins" d="${MARK_JOINS_PATH}" />`));
  assert.equal(BOOT_SETPOINT_Y, 145.31);
  assert.ok(boot.includes(`<path class="boot-setpoint" d="M0,${BOOT_SETPOINT_Y} H${BOOT_PLOT.w}" />`));
  assert.equal(rule(/\}\s*\.boot-setpoint \{/)['stroke-dasharray'], '4 6');
  assert.ok(boot.includes('<path class="boot-axes" d="M0.5,0 V359.5 H560" />'));
  // The drafting grid (product UI guide 6.6): Stone, 1 px lines at 5 %, 1.5 px registration crosses at 10 %.
  assert.equal(rule(/#boot \{/)['--boot-stone'], 'var(--stone, #7a756c)');
  assert.ok(boot.includes('<path class="boot-cross" d="M100,91 V109 M91,100 H109" />'));
  assert.equal(rule(/\.boot-grid \{/).opacity, '0.05');
  assert.deepEqual([rule(/\.boot-cross \{/).opacity, rule(/\.boot-cross \{/)['stroke-width']], ['0.1', '1.5']);
});

test('"Kinetic" is centered under the plot, with no status text, and the footer is the name only', () => {
  const b = rule(/#boot \{/);
  assert.equal(b['flex-direction'], 'column');
  assert.equal(b['align-items'], 'center');
  assert.equal(b['pointer-events'], 'none');
  assert.ok(boot.indexOf('boot-plot') < boot.indexOf('<div class="boot-word">Kinetic</div>'), 'the wordmark is under the plot');
  const w = rule(/\.boot-word \{/);
  assert.match(w['font-family'], /^'Archivo',/);
  assert.equal(w['font-weight'], '800');
  assert.equal(w['font-size'], 'calc(var(--boot-w) * 4 / 70)', '32 px at the 560 px plot, growing with it');
  assert.equal(b['--boot-w'], 'min(max(560px, 35vw), 80vw, calc((100vh - 220px) * 14 / 9))');
  assert.doesNotMatch(boot, /Starting|Loading|…/, 'no status text');
  assert.ok(boot.includes(`<div class="boot-credit">${STARTUP_CREDIT}</div>`));
  const c = rule(/\.boot-credit \{/);
  assert.deepEqual([c.position, c.bottom, c['text-align'], c['font-size']], ['absolute', '24px', 'center', '12px']);
  assert.match(c['font-family'], /^'Inter',/);
  // Both modes before React mounts: the pre-paint script sets data-theme, and the light rule swaps the colors.  The
  // fallbacks are Iris (the default): --text and --muted of each mode, the mark Iris Light in dark and Iris in light.
  assert.equal(b['--boot-text'], 'var(--text, #f5f1fb)');
  assert.equal(b['--boot-muted'], 'var(--muted, #aa9fc2)');
  assert.equal(b['--boot-mark'], 'var(--iris-light, #a98cd1)');
  const light = rule(/html\[data-theme='light'\] #boot \{/);
  assert.equal(light['--boot-text'], 'var(--text, #1e1530)');
  assert.equal(light['--boot-muted'], 'var(--muted, #5f5378)');
  assert.equal(light['--boot-mark'], 'var(--iris, #6b4a94)');
  // A saved Graphite theme: the pre-paint script sets data-theme-colors, and the startup screen follows it.
  assert.match(html, /a\.themeColors\.preset === 'graphite'\) document\.documentElement\.setAttribute\('data-theme-colors', 'graphite'\)/);
  const g = rule(/html\[data-theme-colors='graphite'\] #boot \{/);
  assert.deepEqual([g['--boot-text'], g['--boot-muted']], ['var(--text, #f7f4ef)', 'var(--muted, #b3ada4)']);
  const gl = rule(/html\[data-theme='light'\]\[data-theme-colors='graphite'\] #boot \{/);
  assert.deepEqual([gl['--boot-text'], gl['--boot-muted']], ['var(--text, #1c2126)', 'var(--muted, #575d63)']);
});

test('the swing: index.html holds the generated keyframes, every stop a trace of the family, the logo mid-swing', () => {
  const start = style.indexOf('/* boot-frames:start');
  const end = style.indexOf('/* boot-frames:end */');
  assert.ok(start > 0 && end > start, 'the boot-frames markers');
  const block = style.slice(style.indexOf('\n', start) + 1, style.lastIndexOf('\n', end) + 1);
  assert.equal(block, bootKeyframesCss(), 'run node scripts/make-boot-frames.mjs');
  const stops = bootStops();
  assert.equal(stops.length, BOOT_SWING.steps + 1);
  assert.equal(stops[0].h, LOGO_H + BOOT_SWING.amp, 'from the top of the swing');
  assert.ok(Math.abs(stops.at(-1).h - (LOGO_H - BOOT_SWING.amp)) < 1e-9, 'to the bottom');
  assert.equal(stops[BOOT_SWING.steps / 2].trace, MARK_PATH, 'through the logo');
  for (const s of stops) {
    assert.equal(s.trace, curvePath(s.h));
    assert.equal(s.joins, markJoins(s.trace).d);
  }
  const t = rule(/\.boot-mark \.boot-trace \{/);
  assert.match(t.animation, new RegExp(`boot-swing-trace ${(BOOT_SWING.periodS * 1000) / 2}ms linear infinite alternate`));
  assert.match(t.animation, new RegExp(`boot-draw ${BOOT_SWING.drawS * 1000}ms linear both`));
});

test('reduced motion: the logo holds still and the screen leaves at once', () => {
  const m = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n {6}\}/.exec(style);
  assert.ok(m, 'a reduced-motion block');
  assert.match(m[1], /#boot \{\s*transition: none;/);
  assert.match(m[1], /\.boot-mark \.boot-trace,\s*\.boot-mark \.boot-joins \{\s*animation: none;\s*stroke-dasharray: none;/);
});

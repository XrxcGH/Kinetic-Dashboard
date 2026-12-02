// Guards tests/fixtures/accent-snapshot.json: accentVariables() for the 9 team-color presets in both themes, captured
// in the browser from the Vite dev server before the color math moves out of lib/appearance.ts (lib/appearance.ts
// imports React, so node cannot load it). The moved color math must reproduce this file exactly; this test only checks
// that the snapshot is complete, matches the preset list in the source, and keeps the AA pairs it promises.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const snap = JSON.parse(readFileSync(new URL('./fixtures/accent-snapshot.json', import.meta.url), 'utf8'));

const KEYS = [
  '--card-head-bg', '--card-head-bg-active', '--card-head-text', '--card-head-hover', '--tabstrip-bg',
  '--tab-active-bg', '--tab-active-text', '--accent', '--accent-strong', '--accent-soft', '--accent-text',
  '--btn-primary-bg', '--btn-primary-hover', '--btn-primary-text', '--info', '--info-soft', '--grid-line',
  '--grid-line-strong', '--bg-glow', '--iris', '--iris-light', '--iris-deep',
];
const HEX = /^#[0-9a-f]{6}$/;
const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/;

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lum([r, g, b]) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** The preset list as written in the source: lib/accentPresets.ts once the presets move there, else lib/appearance.ts. */
function sourcePresets() {
  for (const rel of ['../src/lib/accentPresets.ts', '../src/lib/appearance.ts']) {
    const url = new URL(rel, import.meta.url);
    if (!existsSync(url)) continue;
    const text = readFileSync(url, 'utf8');
    const block = /\bACCENT_PRESETS\b[^=\n]*=\s*\[([\s\S]*?)\]\s*(?:as const\s*)?;/.exec(text);
    if (!block) continue;
    const def = /DEFAULT_ACCENT\s*=\s*'(#[0-9a-f]{6})'/i.exec(text)?.[1];
    return [...block[1].matchAll(/name:\s*'([^']+)',\s*hex:\s*(DEFAULT_ACCENT|'#[0-9a-f]{6}')/gi)].map((m) => ({
      name: m[1],
      hex: m[2] === 'DEFAULT_ACCENT' ? def : m[2].slice(1, -1),
    }));
  }
  return null;
}

test('accent snapshot: 9 presets x 2 themes, every key, well-formed values', () => {
  assert.deepEqual(snap.themes, ['dark', 'light']);
  assert.equal(snap.presets.length, 9);
  assert.equal(snap.presets[0].hex, snap.defaultAccent);
  for (const p of snap.presets) {
    for (const theme of snap.themes) {
      const vars = p[theme];
      assert.deepEqual(Object.keys(vars), KEYS, `${p.name} ${theme}`);
      for (const [k, v] of Object.entries(vars)) {
        assert.ok(HEX.test(v) || RGBA.test(v), `${p.name} ${theme} ${k} = ${v}`);
      }
    }
  }
});

test('accent snapshot: presets match the source list (names, hexes, order)', () => {
  const src = sourcePresets();
  assert.ok(src, 'ACCENT_PRESETS not found in lib/accentPresets.ts or lib/appearance.ts');
  assert.equal(src.length, 9, 'parsed preset count');
  assert.deepEqual(snap.presets.map(({ name, hex }) => ({ name, hex })), src);
});

test('accent snapshot: title bar and primary button text keep 4.5:1', () => {
  for (const p of snap.presets) {
    for (const theme of snap.themes) {
      const v = p[theme];
      const text = v['--card-head-text'];
      for (const bg of ['--card-head-bg', '--card-head-bg-active', '--btn-primary-bg', '--btn-primary-hover']) {
        assert.ok(ratio(text, v[bg]) >= 4.5, `${p.name} ${theme}: ${text} on ${bg} ${v[bg]}`);
      }
      assert.equal(v['--btn-primary-text'], text);
      assert.ok(ratio(v['--tab-active-text'], v['--tab-active-bg']) >= 4.5, `${p.name} ${theme}: active tab`);
      assert.ok(ratio(v['--accent-text'], v['--accent']) >= 4.5, `${p.name} ${theme}: accent text`);
    }
  }
});

// Unit tests for the custom title bar's pure helpers: shared/titlebar.ts, shared/colorMath.ts, and shared/altKey.ts
// (TITLEBAR-SPEC section 14).  Imports only pure modules with .ts-suffixed relative paths; never appearance.ts,
// uiScale.ts, or anything that reaches src/lib/ipc.ts.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, parseHex, toHex } from '../shared/colorMath.ts';
import {
  OVERLAY_HEIGHT_MAX,
  OVERLAY_HEIGHT_MIN,
  TITLEBAR_COLORS,
  frameMode,
  guestKeyAction,
  overlayHeightFor,
  sanitizeTitleBarRequest,
  titleBarColors,
  titlebarAccent,
} from '../shared/titlebar.ts';
import { ALT_IDLE, altTracker } from '../shared/altKey.ts';
import { ACCENT_PRESETS } from '../src/lib/accentPresets.ts';

// UI_SCALES lives in src/lib/uiScale.ts, which node cannot load (it touches localStorage and document): read it as text.
const UI_SCALES = (() => {
  const src = readFileSync(new URL('../src/lib/uiScale.ts', import.meta.url), 'utf8');
  const m = /export const UI_SCALES = \[([^\]]+)\]/.exec(src);
  assert.ok(m, 'UI_SCALES found in uiScale.ts');
  return m[1].split(',').map((s) => Number(s.trim()));
})();

const THEMES = ['dark', 'light'];
const rgb = (hex) => {
  const c = parseHex(hex);
  assert.ok(c, `valid hex ${hex}`);
  return c;
};

// ------------------------------------------------------------------------------------------------ overlay height

test('overlayHeightFor: the spec values, the floor, the cap, and NaN', () => {
  assert.equal(overlayHeightFor(0.9), 38);
  assert.equal(overlayHeightFor(1), 40);
  assert.equal(overlayHeightFor(1.1), 44);
  assert.equal(overlayHeightFor(1.25), 50);
  assert.equal(overlayHeightFor(1.5), 60);
  assert.equal(overlayHeightFor(0.5), OVERLAY_HEIGHT_MIN);
  assert.equal(overlayHeightFor(3), OVERLAY_HEIGHT_MAX);
  assert.equal(overlayHeightFor(NaN), 40);
  assert.equal(overlayHeightFor(Infinity), 40);
  assert.equal(overlayHeightFor('1.25'), 40);
});

test('overlayHeightFor: every UI scale keeps the bar tall enough and its controls clear of the resize band', () => {
  assert.deepEqual(UI_SCALES, [0.9, 1, 1.1, 1.25, 1.5]);
  for (const z of UI_SCALES) {
    const h = overlayHeightFor(z);
    assert.ok(h / z >= 40 - 0.5, `bar height ${h / z} CSS px at ${z}`);
    assert.ok((h - 28 * z) / 2 >= 6, `control top ${(h - 28 * z) / 2} DIP at ${z}`);
  }
});

test('sanitizeTitleBarRequest: bad themes are refused, heights are made safe', () => {
  const r = (theme, height) => ({ theme, height, colors: null });
  assert.equal(sanitizeTitleBarRequest(null), null);
  assert.equal(sanitizeTitleBarRequest('dark'), null);
  assert.equal(sanitizeTitleBarRequest({ theme: 'blue', height: 40 }), null);
  assert.equal(sanitizeTitleBarRequest({ height: 40 }), null);
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'dark', height: '40' }), r('dark', 40));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'light', height: NaN }), r('light', 40));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'light', height: Infinity }), r('light', 40));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'dark' }), r('dark', 40));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'dark', height: 31.6 }), r('dark', 38));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'dark', height: 100 }), r('dark', 72));
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'light', height: 44.4 }), r('light', 44));
  // only theme, height, and colors come back (no extra keys from the renderer)
  assert.deepEqual(Object.keys(sanitizeTitleBarRequest({ theme: 'dark', height: 40, color: '#fff' })), ['theme', 'height', 'colors']);
});

test('sanitizeTitleBarRequest: the theme colors are kept only when bg, text, and dim are all 6-digit hex colors', () => {
  const ok = { bg: '#0D1A14', text: '#f1fbf5', dim: '#9fc2ae' };
  assert.deepEqual(sanitizeTitleBarRequest({ theme: 'dark', height: 40, colors: ok }).colors, { bg: '#0d1a14', text: '#f1fbf5', dim: '#9fc2ae' });
  // extra keys inside colors are dropped
  assert.deepEqual(Object.keys(sanitizeTitleBarRequest({ theme: 'dark', height: 40, colors: { ...ok, hover: '#000000' } }).colors), ['bg', 'text', 'dim']);
  for (const bad of [null, 'red', {}, { ...ok, bg: '#fff' }, { ...ok, text: 'white' }, { ...ok, dim: undefined }, { ...ok, bg: '#0d1a14 ' }, { ...ok, dim: 12 }]) {
    const got = sanitizeTitleBarRequest({ theme: 'light', height: 40, colors: bad });
    assert.equal(got.colors, null, JSON.stringify(bad));
    assert.equal(got.theme, 'light');
  }
});

test('titleBarColors and titlebarAccent take a derived palette; without one they use TITLEBAR_COLORS', () => {
  const pal = { bg: '#0a1410', text: '#eef8f2', dim: '#98b8a6', hover: '#1b2b23' };
  assert.deepEqual(titleBarColors('dark', true, pal), { color: pal.bg, symbolColor: pal.text });
  assert.deepEqual(titleBarColors('dark', false, pal), { color: pal.bg, symbolColor: pal.dim });
  assert.deepEqual(titleBarColors('light', true, null), titleBarColors('light', true));
  for (const th of THEMES) {
    // the default palette gives the same mark as before
    assert.equal(titlebarAccent('#6b4a94', th, TITLEBAR_COLORS[th]), titlebarAccent('#6b4a94', th));
    // a broken palette falls back to the default
    assert.equal(titlebarAccent('#6b4a94', th, { bg: 'nope', text: '#ffffff', hover: '#000000' }), titlebarAccent('#6b4a94', th));
  }
  // every grid accent reaches 3:1 on a derived bar and its hover fill
  for (const hex of accentGrid()) {
    const mark = rgb(titlebarAccent(hex, 'dark', pal));
    assert.ok(contrast(mark, rgb(pal.bg)) >= 3 && contrast(mark, rgb(pal.hover)) >= 3, `${hex} on the derived bar`);
  }
});

// ------------------------------------------------------------------------------------------------ colors

test('TITLEBAR_COLORS: opaque #rrggbb values with the spec ratios', () => {
  for (const th of THEMES) {
    const p = TITLEBAR_COLORS[th];
    for (const [k, v] of Object.entries(p)) assert.match(v, /^#[0-9a-f]{6}$/, `${th}.${k}`);
    const bg = rgb(p.bg);
    assert.ok(contrast(rgb(p.text), bg) >= 4.5, `${th} text`);
    assert.ok(contrast(rgb(p.muted), bg) >= 4.5, `${th} muted`);
    assert.ok(contrast(rgb(p.dim), bg) >= 4.5, `${th} dim`);
    assert.ok(contrast(rgb(p.text), rgb(p.hover)) >= 4.5, `${th} text on hover`);
  }
  // the ratios the Groundwork product UI guide (8.2) quotes for the default bar
  const r = (a, b) => Math.round(contrast(rgb(a), rgb(b)) * 100) / 100;
  assert.equal(r(TITLEBAR_COLORS.dark.text, TITLEBAR_COLORS.dark.bg), 16.83);
  assert.equal(r(TITLEBAR_COLORS.light.text, TITLEBAR_COLORS.light.bg), 12.93);
  assert.equal(r(TITLEBAR_COLORS.dark.dim, TITLEBAR_COLORS.dark.bg), 8.29);
  assert.equal(r(TITLEBAR_COLORS.light.dim, TITLEBAR_COLORS.light.bg), 5.31);
});

test('titleBarColors: opaque bar color; symbols readable focused and dimmed', () => {
  for (const th of THEMES) {
    for (const focused of [true, false]) {
      const c = titleBarColors(th, focused);
      assert.match(c.color, /^#[0-9a-f]{6}$/);
      assert.match(c.symbolColor, /^#[0-9a-f]{6}$/);
      assert.equal(c.color, TITLEBAR_COLORS[th].bg);
      assert.equal(c.symbolColor, focused ? TITLEBAR_COLORS[th].text : TITLEBAR_COLORS[th].dim);
      assert.ok(contrast(rgb(c.symbolColor), rgb(c.color)) >= 4.5, `${th} focused=${focused}`);
    }
  }
});

/** Team colors to sweep: every preset plus hue 0-345 x saturation 0/40/80/100 % x lightness 5-95 %. */
function accentGrid() {
  const out = ACCENT_PRESETS.map((p) => p.hex);
  for (let h = 0; h < 360; h += 15) {
    for (const s of [0, 0.4, 0.8, 1]) {
      for (let l = 0.05; l < 0.96; l += 0.1) out.push(hsl(h, s, l));
    }
  }
  return out;
}
function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

test('titlebarAccent: every preset and the hue x saturation x lightness grid reach 3:1 on the bar and the hover fill', () => {
  const grid = accentGrid();
  assert.ok(grid.length > 900, 'grid size');
  for (const th of THEMES) {
    const bg = rgb(TITLEBAR_COLORS[th].bg);
    const hover = rgb(TITLEBAR_COLORS[th].hover);
    for (const hex of grid) {
      const mark = titlebarAccent(hex, th);
      assert.match(mark, /^#[0-9a-f]{6}$/);
      const c = rgb(mark);
      assert.ok(contrast(c, bg) >= 3, `${hex} ${th} on bar: ${contrast(c, bg)}`);
      assert.ok(contrast(c, hover) >= 3, `${hex} ${th} on hover: ${contrast(c, hover)}`);
    }
  }
});

test('titlebarAccent: an accent that already passes comes back unchanged; a bad hex uses the default', () => {
  for (const th of THEMES) {
    const bg = rgb(TITLEBAR_COLORS[th].bg);
    const hover = rgb(TITLEBAR_COLORS[th].hover);
    for (const hex of accentGrid()) {
      const c = rgb(hex);
      if (contrast(c, bg) >= 3 && contrast(c, hover) >= 3) assert.equal(titlebarAccent(hex, th), hex.toLowerCase());
    }
    assert.equal(titlebarAccent('not a color', th), titlebarAccent('#6b4a94', th));
  }
  // Ink: a pale accent passes as is; Paper: the same pale accent is pushed toward the text color
  assert.equal(titlebarAccent('#e0d0ff', 'dark'), '#e0d0ff');
  assert.notEqual(titlebarAccent('#e0d0ff', 'light'), '#e0d0ff');
});

// ------------------------------------------------------------------------------------------------ frame

test('frameMode: the custom bar on Windows only, and never with high contrast or the native setting', () => {
  assert.equal(frameMode('win32', 'custom', false), 'overlay');
  assert.equal(frameMode('win32', undefined, false), 'overlay');
  assert.equal(frameMode('win32', 'native', false), 'native');
  assert.equal(frameMode('win32', 'custom', true), 'native');
  assert.equal(frameMode('darwin', 'custom', false), 'native');
  assert.equal(frameMode('linux', 'custom', false), 'native');
});

// ------------------------------------------------------------------------------------------------ keys

const key = (k, mods = {}, extra = {}) => ({ type: 'keyDown', key: k, control: false, shift: false, alt: false, meta: false, ...mods, ...extra });
const DEV_GUEST = { isGuest: true, isPackaged: false };
const DEV_HOST = { isGuest: false, isPackaged: false };
const PKG_GUEST = { isGuest: true, isPackaged: true };
const PKG_HOST = { isGuest: false, isPackaged: true };

test('guestKeyAction: F11 toggles full screen in the window and in robot pages', () => {
  for (const o of [DEV_GUEST, DEV_HOST, PKG_GUEST, PKG_HOST]) assert.deepEqual(guestKeyAction(key('F11'), o), { kind: 'fullScreen' });
  assert.equal(guestKeyAction(key('F11', { control: true }), DEV_HOST), null);
  assert.equal(guestKeyAction({ ...key('F11'), type: 'keyUp' }, DEV_HOST), null);
});

test('guestKeyAction: reload and developer tools act on the host page, in development builds only', () => {
  for (const o of [DEV_GUEST, DEV_HOST]) {
    assert.deepEqual(guestKeyAction(key('r', { control: true }), o), { kind: 'reload' });
    assert.deepEqual(guestKeyAction(key('R', { control: true, shift: true }), o), { kind: 'reload' });
    assert.deepEqual(guestKeyAction(key('F5'), o), { kind: 'reload' });
    assert.deepEqual(guestKeyAction(key('F12'), o), { kind: 'devTools' });
    assert.deepEqual(guestKeyAction(key('I', { control: true, shift: true }), o), { kind: 'devTools' });
  }
  for (const o of [PKG_GUEST, PKG_HOST]) {
    assert.equal(guestKeyAction(key('r', { control: true }), o), null);
    assert.equal(guestKeyAction(key('F5'), o), null);
    assert.equal(guestKeyAction(key('F12'), o), null);
    assert.equal(guestKeyAction(key('I', { control: true, shift: true }), o), null);
  }
  // Ctrl+I alone is not the developer tools
  assert.equal(guestKeyAction(key('i', { control: true }), DEV_HOST), null);
});

test('guestKeyAction: robot pages forward the app shortcuts as window.key actions', () => {
  for (const o of [DEV_GUEST, PKG_GUEST]) {
    assert.deepEqual(guestKeyAction(key('F10'), o), { kind: 'send', action: 'menus' });
    assert.deepEqual(guestKeyAction(key('F1'), o), { kind: 'send', action: 'help' });
    assert.deepEqual(guestKeyAction(key('=', { control: true }, { code: 'Equal' }), o), { kind: 'send', action: 'zoom-in' });
    assert.deepEqual(guestKeyAction(key('+', { control: true, shift: true }, { code: 'Equal' }), o), { kind: 'send', action: 'zoom-in' });
    assert.deepEqual(guestKeyAction(key('+', { control: true }, { code: 'NumpadAdd' }), o), { kind: 'send', action: 'zoom-in' });
    assert.deepEqual(guestKeyAction(key('-', { control: true }, { code: 'Minus' }), o), { kind: 'send', action: 'zoom-out' });
    assert.deepEqual(guestKeyAction(key('-', { control: true }, { code: 'NumpadSubtract' }), o), { kind: 'send', action: 'zoom-out' });
    assert.deepEqual(guestKeyAction(key('0', { control: true }, { code: 'Digit0' }), o), { kind: 'send', action: 'zoom-reset' });
    assert.deepEqual(guestKeyAction(key('0', { control: true }, { code: 'Numpad0' }), o), { kind: 'send', action: 'zoom-reset' });
    assert.deepEqual(guestKeyAction(key(',', { control: true }, { code: 'Comma' }), o), { kind: 'send', action: 'settings' });
  }
});

test('guestKeyAction: only bare F10; Shift+F10 stays the context-menu key; Alt+letter stays with the robot page', () => {
  assert.equal(guestKeyAction(key('F10', { shift: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('F10', { control: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('F10', { alt: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('F10', { meta: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('f', { alt: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('Alt', { alt: true }), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('a'), DEV_GUEST), null);
  assert.equal(guestKeyAction(key('=', { control: true, alt: true }, { code: 'Equal' }), DEV_GUEST), null);
});

test('guestKeyAction: the app page handles its own Alt, F10, zoom, Ctrl+comma, and F1', () => {
  for (const o of [DEV_HOST, PKG_HOST]) {
    assert.equal(guestKeyAction(key('F10'), o), null);
    assert.equal(guestKeyAction(key('F1'), o), null);
    assert.equal(guestKeyAction(key('=', { control: true }, { code: 'Equal' }), o), null);
    assert.equal(guestKeyAction(key(',', { control: true }, { code: 'Comma' }), o), null);
  }
});

test('guestKeyAction: a held key repeats only the zoom steps', () => {
  const held = (k, mods = {}, extra = {}) => key(k, mods, { isAutoRepeat: true, ...extra });
  for (const o of [DEV_GUEST, DEV_HOST]) {
    assert.equal(guestKeyAction(held('F11'), o), null, 'F11 held: no repeated full-screen toggles');
    assert.equal(guestKeyAction(held('F5'), o), null);
    assert.equal(guestKeyAction(held('r', { control: true }), o), null);
    assert.equal(guestKeyAction(held('F12'), o), null);
  }
  assert.equal(guestKeyAction(held('F10'), DEV_GUEST), null);
  assert.equal(guestKeyAction(held('F1'), DEV_GUEST), null);
  assert.equal(guestKeyAction(held(',', { control: true }, { code: 'Comma' }), DEV_GUEST), null);
  assert.equal(guestKeyAction(held('0', { control: true }, { code: 'Digit0' }), DEV_GUEST), null);
  assert.deepEqual(guestKeyAction(held('=', { control: true }, { code: 'Equal' }), DEV_GUEST), { kind: 'send', action: 'zoom-in' });
  assert.deepEqual(guestKeyAction(held('-', { control: true }, { code: 'Minus' }), PKG_GUEST), { kind: 'send', action: 'zoom-out' });
});

// ------------------------------------------------------------------------------------------------ Alt alone

const down = (k, mods = {}) => ({ type: 'keydown', key: k, ...mods });
const up = (k, mods = {}) => ({ type: 'keyup', key: k, ...mods });

/** Runs events through altTracker and returns how many toggles happened. */
function run(events, start = ALT_IDLE) {
  let s = start;
  let toggles = 0;
  for (const e of events) {
    const r = altTracker(s, e);
    s = r.state;
    if (r.toggle) toggles++;
  }
  return { toggles, state: s };
}

test('altTracker: Alt down and up toggles once; twice toggles twice', () => {
  assert.equal(run([down('Alt'), up('Alt')]).toggles, 1);
  assert.equal(run([down('Alt'), up('Alt'), down('Alt'), up('Alt')]).toggles, 2);
  assert.equal(run([down('Alt'), down('Alt', { repeat: true }), down('Alt', { repeat: true }), up('Alt')]).toggles, 1, 'repeat ignored');
  assert.equal(run([up('Alt')]).toggles, 0, 'a keyup alone does nothing');
  assert.equal(run([down('Alt'), up('Alt')], undefined).toggles, 1);
  assert.equal(altTracker(undefined, down('Alt')).state.armed, true);
});

test('altTracker: another key, the pointer, the wheel, drag and drop, composition, and blur disarm', () => {
  assert.equal(run([down('Alt'), down('ArrowLeft'), up('ArrowLeft'), up('Alt')]).toggles, 0, 'Alt+Arrow');
  assert.equal(run([down('Alt'), down('f'), up('Alt')]).toggles, 0, 'Alt+F');
  for (const t of ['pointerdown', 'pointerup', 'wheel', 'dragstart', 'drop', 'compositionstart', 'blur']) {
    assert.equal(run([down('Alt'), { type: t, buttons: 0 }, up('Alt')]).toggles, 0, t);
  }
});

test('altTracker: no arm with Ctrl, Shift, Meta, composition, a held button, or a prevented keydown', () => {
  assert.equal(run([down('Alt', { ctrlKey: true }), up('Alt')]).toggles, 0, 'Ctrl+Alt');
  assert.equal(run([down('Control', { ctrlKey: true }), down('Alt', { ctrlKey: true }), up('Alt')]).toggles, 0, 'Ctrl then Alt');
  assert.equal(run([down('Shift', { shiftKey: true }), down('Alt', { shiftKey: true }), up('Alt')]).toggles, 0, 'Shift then Alt');
  assert.equal(run([down('Alt', { metaKey: true }), up('Alt')]).toggles, 0, 'Meta+Alt');
  assert.equal(run([down('Alt', { isComposing: true }), up('Alt')]).toggles, 0, 'composing');
  assert.equal(run([down('Alt', { defaultPrevented: true }), up('Alt')]).toggles, 0, 'prevented keydown');
  assert.equal(run([{ type: 'pointerdown', buttons: 1 }, down('Alt'), up('Alt')]).toggles, 0, 'button held (Alt+drop)');
  assert.equal(run([{ type: 'pointermove', buttons: 1 }, down('Alt'), up('Alt')]).toggles, 0, 'button held while moving');
  // once the button is released, Alt works again
  assert.equal(run([{ type: 'pointerdown', buttons: 1 }, { type: 'pointerup', buttons: 0 }, down('Alt'), up('Alt')]).toggles, 1);
  assert.equal(run([{ type: 'pointerdown', buttons: 1 }, { type: 'blur' }, down('Alt'), up('Alt')]).toggles, 1, 'blur clears a held button');
});

// ------------------------------------------------------------------------------------------------ color copies (W5)

/** `--name: value;` declarations of the first `selector { … }` block (comments stripped). */
function declarations(css, selectorRe) {
  const m = selectorRe.exec(css);
  assert.ok(m, `block ${selectorRe}`);
  const start = css.indexOf('{', m.index) + 1;
  const end = css.indexOf('}', start);
  const out = {};
  for (const d of css.slice(start, end).matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

test('color copies: every --titlebar-* color in brand.css and the index.html pre-paint strip equal TITLEBAR_COLORS', () => {
  const brand = readFileSync(new URL('../src/styles/brand.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = { dark: declarations(brand, /:root,\s*:root\[data-theme='dark'\]\s*\{/), light: declarations(brand, /:root\[data-theme='light'\]\s*\{/) };
  // token -> TITLEBAR_COLORS key; the divider (decorative, --border-strong) and the mark (titlebarAccent) are derived
  const COPY = { '--titlebar-bg': 'bg', '--titlebar-text': 'text', '--titlebar-muted': 'muted', '--titlebar-text-dim': 'dim', '--titlebar-hover': 'hover' };
  const DERIVED = new Set(['--titlebar-divider', '--titlebar-mark']);
  for (const th of THEMES) {
    const tokens = Object.entries(blocks[th]).filter(([k, v]) => k.startsWith('--titlebar-') && /^#[0-9a-f]{3,8}$/i.test(v));
    assert.ok(tokens.length >= Object.keys(COPY).length, `${th}: --titlebar-* colors found`);
    for (const [k, v] of tokens) {
      if (DERIVED.has(k)) continue;
      assert.ok(k in COPY, `${th}: ${k} is a title bar color with no copy in TITLEBAR_COLORS (shared/titlebar.ts)`);
      assert.equal(v.toLowerCase(), TITLEBAR_COLORS[th][COPY[k]], `${th} ${k}`);
    }
    for (const k of Object.keys(COPY)) assert.ok(k in blocks[th], `${th}: brand.css declares ${k}`);
    // Groundwork's mark: Iris Light on the dark bar, Iris on the light one (each already 3:1, so titlebarAccent keeps it)
    const mark = th === 'dark' ? '#a98cd1' : ACCENT_PRESETS[0].hex;
    assert.equal(blocks[th]['--titlebar-mark'].toLowerCase(), titlebarAccent(mark, th), `${th} --titlebar-mark is titlebarAccent(${mark})`);
  }
  // index.html: the strip painted before the app loads, one per theme, is exactly the bar color
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const style = (/<style>([\s\S]*?)<\/style>/.exec(html) ?? [])[1] ?? '';
  const pre = { dark: declarations(style, /(^|\n)\s*html\s*\{/), light: declarations(style, /html\[data-theme='light'\]\s*\{/) };
  for (const th of THEMES) {
    const colors = [...(pre[th]['background-image'] ?? '').matchAll(/#[0-9a-f]{3,8}/gi)].map((m) => m[0].toLowerCase());
    assert.ok(colors.length >= 1, `${th}: index.html pre-paint has a --titlebar-bg strip`);
    for (const c of colors) assert.equal(c, TITLEBAR_COLORS[th].bg, `${th}: index.html pre-paint strip`);
  }
});

// ------------------------------------------------------------------------------------------------ pure imports

test('the title bar helpers stay pure: no appearance.ts, uiScale.ts, ipc.ts, React, Electron, or @shared imports', () => {
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const src = readFileSync(url, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'";]*?from\s+['"]([^'"]+)['"]/gm)) {
      const [, typeOnly, spec] = m;
      if (spec.startsWith('node:')) continue;
      assert.ok(spec.startsWith('.'), `${url.pathname}: imports ${spec} (only relative, .ts-suffixed imports run under node)`);
      assert.doesNotMatch(spec, /(^|\/)(appearance|uiScale|ipc)(\.ts)?$/, `${url.pathname}: imports ${spec}`);
      if (!typeOnly) {
        assert.match(spec, /\.ts$/, `${url.pathname}: ${spec} needs its .ts suffix`);
        walk(new URL(spec, url));
      }
    }
  };
  for (const f of ['../shared/titlebar.ts', '../shared/colorMath.ts', '../shared/altKey.ts', '../src/lib/accentPresets.ts']) walk(new URL(f, import.meta.url));
  assert.ok(seen.size >= 4);
});

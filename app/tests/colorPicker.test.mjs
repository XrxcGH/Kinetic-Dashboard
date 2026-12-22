// Unit tests for the color picker's pure math: src/components/color/colorPickerMath.ts (THEME-SPEC 3.3 to 3.7 and 5.1).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clampHsv,
  hexToHsv,
  hexToRgb,
  hsvToHex,
  hsvToRgb,
  hueName,
  hueToPoint,
  hueValueText,
  parseHexInput,
  pointToHue,
  pointToSv,
  ratioText,
  rgbToHex,
  rgbToHsv,
  stepHue,
  stepSv,
  svToPoint,
  svValueText,
  swatchItems,
} from '../src/components/color/colorPickerMath.ts';

const maxChannelError = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

// ---- HEX box parsing (3.4) ----------------------------------------------------------------------------------------

test('parseHexInput: 3 or 6 digits, optional #, any case, trimmed, lowercase out', () => {
  assert.equal(parseHexInput('#abc'), '#aabbcc');
  assert.equal(parseHexInput('abc'), '#aabbcc');
  assert.equal(parseHexInput('ABC'), '#aabbcc');
  assert.equal(parseHexInput(' #A1B2C3 '), '#a1b2c3');
  assert.equal(parseHexInput('a1b2c3'), '#a1b2c3');
  assert.equal(parseHexInput('#6B4A94'), '#6b4a94');
  assert.equal(parseHexInput('\t000\n'), '#000000');
});

test('parseHexInput: rejects everything else', () => {
  for (const bad of ['', ' ', '#', '#abcd', '#12345', 'ggg', '#1234567', 'rgb(1,2,3)', '##abc', '# abc', 'a b c', '0x123']) {
    assert.equal(parseHexInput(bad), null, JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 123, {}, ['#abc']]) assert.equal(parseHexInput(bad), null, String(bad));
});

test('hexToRgb / rgbToHex: strict 6-digit storage form', () => {
  assert.deepEqual(hexToRgb('#6b4a94'), [0x6b, 0x4a, 0x94]);
  assert.deepEqual(hexToRgb('#FFFFFF'), [255, 255, 255]);
  assert.equal(hexToRgb('#abc'), null);
  assert.equal(hexToRgb('6b4a94'), null);
  assert.equal(rgbToHex([107, 74, 148]), '#6b4a94');
  assert.equal(rgbToHex([-4, 300, 127.6]), '#00ff80');
});

// ---- HSV conversions (3.7) ----------------------------------------------------------------------------------------

test('hsvToRgb: primaries, secondaries, grays, black, and white', () => {
  assert.deepEqual(hsvToRgb({ h: 0, s: 100, v: 100 }), [255, 0, 0]);
  assert.deepEqual(hsvToRgb({ h: 60, s: 100, v: 100 }), [255, 255, 0]);
  assert.deepEqual(hsvToRgb({ h: 120, s: 100, v: 100 }), [0, 255, 0]);
  assert.deepEqual(hsvToRgb({ h: 180, s: 100, v: 100 }), [0, 255, 255]);
  assert.deepEqual(hsvToRgb({ h: 240, s: 100, v: 100 }), [0, 0, 255]);
  assert.deepEqual(hsvToRgb({ h: 300, s: 100, v: 100 }), [255, 0, 255]);
  assert.deepEqual(hsvToRgb({ h: 200, s: 0, v: 50 }), [128, 128, 128]);
  assert.deepEqual(hsvToRgb({ h: 77, s: 63, v: 0 }), [0, 0, 0]);
  assert.deepEqual(hsvToRgb({ h: 0, s: 0, v: 100 }), [255, 255, 255]);
  // Out-of-range input clamps (never wraps).
  assert.deepEqual(hsvToRgb({ h: 999, s: 150, v: -3 }), [0, 0, 0]);
  assert.equal(hsvToHex({ h: -20, s: 100, v: 100 }), '#ff0000');
});

test('rgbToHsv: integer ranges, hue 0 for grays, never 360', () => {
  assert.deepEqual(rgbToHsv([255, 0, 0]), { h: 0, s: 100, v: 100 });
  assert.deepEqual(rgbToHsv([0, 0, 255]), { h: 240, s: 100, v: 100 });
  assert.deepEqual(rgbToHsv([128, 128, 128]), { h: 0, s: 0, v: 50 });
  assert.deepEqual(rgbToHsv([0, 0, 0]), { h: 0, s: 0, v: 0 });
  assert.equal(rgbToHsv([255, 0, 1]).h, 0); // 359.76 rounds to 360, which is red again
});

test('hsv <-> hex round trip for every 64th 24-bit color', () => {
  let worst = 0;
  for (let n = 0; n < 0x1000000; n += 64) {
    const hex = `#${n.toString(16).padStart(6, '0')}`;
    const hsv = hexToHsv(hex);
    assert.ok(Number.isInteger(hsv.h) && hsv.h >= 0 && hsv.h <= 359, `${hex} hue ${hsv.h}`);
    assert.ok(Number.isInteger(hsv.s) && hsv.s >= 0 && hsv.s <= 100, `${hex} saturation ${hsv.s}`);
    assert.ok(Number.isInteger(hsv.v) && hsv.v >= 0 && hsv.v <= 100, `${hex} brightness ${hsv.v}`);
    const back = hsvToHex(hsv);
    const err = maxChannelError(hexToRgb(back), hexToRgb(hex));
    if (err > worst) worst = err;
    // Integer HSV has 101 brightness and 360 hue steps, so a hex is matched to within 2 per channel...
    assert.ok(err <= 2, `${hex} -> ${JSON.stringify(hsv)} -> ${back} (off by ${err})`);
    // ...and the picker's own colors are stable: hex of an integer HSV -> HSV -> the same hex.
    assert.equal(hsvToHex(hexToHsv(back, hsv)), back, `${back} is not stable`);
  }
  assert.ok(worst <= 2);
});

test('hexToHsv: exact for the Iris default and the pure hues; null for a bad hex', () => {
  assert.equal(hsvToHex(hexToHsv('#6b4a94')), '#6b4a94');
  for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#ffffff', '#000000', '#808080']) {
    assert.equal(hsvToHex(hexToHsv(hex)), hex, hex);
  }
  assert.equal(hexToHsv('#abc'), null);
  assert.equal(hexToHsv(''), null);
});

test('hue retention: gray keeps the hue, black keeps the hue and saturation', () => {
  const prev = { h: 280, s: 60, v: 40 };
  assert.deepEqual(hexToHsv('#808080', prev), { h: 280, s: 0, v: 50 });
  assert.deepEqual(hexToHsv('#ffffff', prev), { h: 280, s: 0, v: 100 });
  assert.deepEqual(hexToHsv('#000000', prev), { h: 280, s: 60, v: 0 });
  // The hex never changes because of retention.
  assert.equal(hsvToHex(hexToHsv('#808080', prev)), '#808080');
  assert.equal(hsvToHex(hexToHsv('#000000', prev)), '#000000');
  // A colored hex takes its own hue, prev or not.
  assert.equal(hexToHsv('#00ff00', prev).h, 120);
  // Without prev, grays and black get hue 0.
  assert.deepEqual(hexToHsv('#000000'), { h: 0, s: 0, v: 0 });
  // A value set from outside that passes through black, then gray, then a color: the strip stays put until the color
  // has a hue of its own.
  let hsv = { h: 210, s: 80, v: 70 };
  hsv = hexToHsv('#000000', hsv);
  assert.deepEqual(hsv, { h: 210, s: 80, v: 0 });
  hsv = hexToHsv('#404040', hsv);
  assert.deepEqual(hsv, { h: 210, s: 0, v: 25 });
  hsv = hexToHsv('#336699', hsv);
  assert.equal(hsv.h, 210);
});

test('clampHsv: rounds and clamps every channel', () => {
  assert.deepEqual(clampHsv({ h: 400, s: -1, v: 100.4 }), { h: 359, s: 0, v: 100 });
  assert.deepEqual(clampHsv({ h: 12.5, s: 50.5, v: NaN }), { h: 13, s: 51, v: 0 });
});

// ---- keyboard (3.3) -----------------------------------------------------------------------------------------------

test('stepSv: every key of the square, with Shift, clamped at 0 and 100', () => {
  const c = { h: 280, s: 50, v: 50 };
  assert.deepEqual(stepSv(c, 'ArrowLeft'), { h: 280, s: 49, v: 50 });
  assert.deepEqual(stepSv(c, 'ArrowRight'), { h: 280, s: 51, v: 50 });
  assert.deepEqual(stepSv(c, 'ArrowUp'), { h: 280, s: 50, v: 51 });
  assert.deepEqual(stepSv(c, 'ArrowDown'), { h: 280, s: 50, v: 49 });
  assert.deepEqual(stepSv(c, 'ArrowLeft', true), { h: 280, s: 40, v: 50 });
  assert.deepEqual(stepSv(c, 'ArrowRight', true), { h: 280, s: 60, v: 50 });
  assert.deepEqual(stepSv(c, 'ArrowUp', true), { h: 280, s: 50, v: 60 });
  assert.deepEqual(stepSv(c, 'ArrowDown', true), { h: 280, s: 50, v: 40 });
  assert.deepEqual(stepSv(c, 'PageUp'), { h: 280, s: 50, v: 60 });
  assert.deepEqual(stepSv(c, 'PageDown'), { h: 280, s: 50, v: 40 });
  assert.deepEqual(stepSv(c, 'Home'), { h: 280, s: 0, v: 50 });
  assert.deepEqual(stepSv(c, 'End'), { h: 280, s: 100, v: 50 });
  // Clamping, no wrap.
  assert.deepEqual(stepSv({ h: 0, s: 0, v: 0 }, 'ArrowLeft'), { h: 0, s: 0, v: 0 });
  assert.deepEqual(stepSv({ h: 0, s: 0, v: 0 }, 'ArrowDown'), { h: 0, s: 0, v: 0 });
  assert.deepEqual(stepSv({ h: 0, s: 5, v: 3 }, 'ArrowLeft', true), { h: 0, s: 0, v: 3 });
  assert.deepEqual(stepSv({ h: 0, s: 5, v: 3 }, 'PageDown'), { h: 0, s: 5, v: 0 });
  assert.deepEqual(stepSv({ h: 0, s: 100, v: 100 }, 'ArrowRight'), { h: 0, s: 100, v: 100 });
  assert.deepEqual(stepSv({ h: 0, s: 95, v: 97 }, 'ArrowRight', true), { h: 0, s: 100, v: 97 });
  assert.deepEqual(stepSv({ h: 0, s: 95, v: 97 }, 'ArrowUp', true), { h: 0, s: 95, v: 100 });
  assert.deepEqual(stepSv({ h: 0, s: 95, v: 97 }, 'PageUp'), { h: 0, s: 95, v: 100 });
  // Keys it does not handle.
  for (const k of ['Tab', 'Enter', ' ', 'a', 'Escape', 'Delete']) assert.equal(stepSv(c, k), null, k);
});

test('stepHue: every key of the strip, with Shift, clamped at 0 and 359', () => {
  assert.equal(stepHue(180, 'ArrowLeft'), 179);
  assert.equal(stepHue(180, 'ArrowDown'), 179);
  assert.equal(stepHue(180, 'ArrowRight'), 181);
  assert.equal(stepHue(180, 'ArrowUp'), 181);
  assert.equal(stepHue(180, 'ArrowLeft', true), 170);
  assert.equal(stepHue(180, 'ArrowDown', true), 170);
  assert.equal(stepHue(180, 'ArrowRight', true), 190);
  assert.equal(stepHue(180, 'ArrowUp', true), 190);
  assert.equal(stepHue(180, 'PageUp'), 190);
  assert.equal(stepHue(180, 'PageDown'), 170);
  assert.equal(stepHue(180, 'Home'), 0);
  assert.equal(stepHue(180, 'End'), 359);
  // Clamping, no wrap.
  assert.equal(stepHue(0, 'ArrowLeft'), 0);
  assert.equal(stepHue(4, 'ArrowLeft', true), 0);
  assert.equal(stepHue(4, 'PageDown'), 0);
  assert.equal(stepHue(359, 'ArrowRight'), 359);
  assert.equal(stepHue(355, 'ArrowUp', true), 359);
  assert.equal(stepHue(355, 'PageUp'), 359);
  for (const k of ['Tab', 'Enter', ' ', 'Escape']) assert.equal(stepHue(10, k), null, k);
});

test('keys only: the committed hex is deterministic', () => {
  let c = hexToHsv('#6b4a94');
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowUp', 'PageDown']) c = stepSv(c, k);
  c = { ...c, h: stepHue(c.h, 'ArrowRight', true) };
  assert.deepEqual(c, { h: 277, s: 52, v: 49 });
  assert.equal(hsvToHex(c), hsvToHex({ h: 277, s: 52, v: 49 }));
});

// ---- pointer (3.3) ------------------------------------------------------------------------------------------------

test('pointToSv: corners, center, and points outside the square are clamped', () => {
  assert.deepEqual(pointToSv(0, 0, 280, 186), { s: 0, v: 100 });
  assert.deepEqual(pointToSv(280, 0, 280, 186), { s: 100, v: 100 });
  assert.deepEqual(pointToSv(0, 186, 280, 186), { s: 0, v: 0 });
  assert.deepEqual(pointToSv(280, 186, 280, 186), { s: 100, v: 0 });
  assert.deepEqual(pointToSv(140, 93, 280, 186), { s: 50, v: 50 });
  assert.deepEqual(pointToSv(-50, -50, 280, 186), { s: 0, v: 100 });
  assert.deepEqual(pointToSv(900, 900, 280, 186), { s: 100, v: 0 });
  assert.deepEqual(pointToSv(10, 10, 0, 0), { s: 0, v: 0 });
});

test('pointToHue: edges and points outside the strip are clamped to 0..359', () => {
  assert.equal(pointToHue(0, 300), 0);
  assert.equal(pointToHue(150, 300), 180);
  assert.equal(pointToHue(300, 300), 359);
  assert.equal(pointToHue(-20, 300), 0);
  assert.equal(pointToHue(5000, 300), 359);
  assert.equal(pointToHue(10, 0), 0);
});

test('handle positions: the inverse of the pointer math', () => {
  assert.deepEqual(svToPoint(0, 100), { x: 0, y: 0 });
  assert.deepEqual(svToPoint(100, 0), { x: 1, y: 1 });
  assert.deepEqual(svToPoint(150, -5), { x: 1, y: 1 });
  assert.equal(hueToPoint(0), 0);
  assert.equal(hueToPoint(180), 0.5);
  for (const h of [0, 45, 180, 270, 359]) assert.equal(pointToHue(hueToPoint(h) * 360, 360), h);
});

// ---- aria text (3.5) ----------------------------------------------------------------------------------------------

test('valuetext strings', () => {
  assert.equal(svValueText(60, 40), 'Saturation 60 percent, brightness 40 percent');
  assert.equal(svValueText(0, 100), 'Saturation 0 percent, brightness 100 percent');
  assert.equal(hueValueText(280), 'Hue 280 degrees, violet');
  assert.equal(hueValueText(300), 'Hue 300 degrees, purple');
  assert.equal(hueValueText(0), 'Hue 0 degrees, red');
  assert.equal(hueValueText(1), 'Hue 1 degree, red');
  assert.equal(hueValueText(359), 'Hue 359 degrees, red');
});

test('hueName: every boundary of THEME-SPEC 3.5', () => {
  const bands = [
    [0, 15, 'red'],
    [15, 45, 'orange'],
    [45, 70, 'yellow'],
    [70, 165, 'green'],
    [165, 195, 'teal'],
    [195, 255, 'blue'],
    [255, 290, 'violet'],
    [290, 330, 'purple'],
    [330, 355, 'pink'],
    [355, 360, 'red'],
  ];
  for (const [lo, hi, name] of bands) {
    assert.equal(hueName(lo), name, `${lo}`);
    assert.equal(hueName(hi - 1), name, `${hi - 1}`);
  }
  // Every integer hue has exactly one name from the list.
  const names = new Set(bands.map((b) => b[2]));
  for (let h = 0; h < 360; h++) assert.ok(names.has(hueName(h)), `${h}`);
  assert.equal(hueName(360), 'red');
  assert.equal(hueName(-10), 'pink');
  assert.equal(hueName(-5), 'red');
});

// ---- preview chips (3.6) ------------------------------------------------------------------------------------------

test('ratioText: two decimals, truncated so a failing pair never reads 4.50:1', () => {
  assert.equal(ratioText(5.123), '5.12:1');
  assert.equal(ratioText(4.4999), '4.49:1');
  assert.equal(ratioText(4.5), '4.50:1');
  assert.equal(ratioText(21), '21.00:1');
  assert.equal(ratioText(NaN), '0.00:1');
});

test('swatchItems: Ink chips, then Paper chips, in the order of the parts', () => {
  const pair = (bg, fg, ratio) => ({ bg, fg, ratio });
  const sw = {
    dark: { head: pair('#6b4a94', '#ffffff', 7.6), strip: pair('#3b2a5c', '#f5f1fb', 11.2), link: pair('#1c152d', '#b9a2e8', 7) },
    light: { head: pair('#6b4a94', '#ffffff', 7.6), strip: pair('#e7def3', '#1e1530', 13.1) },
  };
  const items = swatchItems(sw, [
    { key: 'head', label: 'title bar' },
    { key: 'strip', label: 'tab strip', min: 3 },
  ]);
  assert.deepEqual(
    items.map((i) => `${i.mode} ${i.label} ${i.bg} ${i.fg} ${i.ratio} ${i.min}`),
    [
      'Dark title bar #6b4a94 #ffffff 7.6 4.5',
      'Dark tab strip #3b2a5c #f5f1fb 11.2 3',
      'Light title bar #6b4a94 #ffffff 7.6 4.5',
      'Light tab strip #e7def3 #1e1530 13.1 3',
    ],
  );
  // A part a mode does not have is skipped.
  assert.deepEqual(
    swatchItems(sw, [{ key: 'link', label: 'link' }]).map((i) => i.mode),
    ['Dark'],
  );
  assert.deepEqual(swatchItems({}, [{ key: 'head', label: 'title bar' }]), []);
});

// ---- the component's contract (source checks; the component itself needs a DOM) -----------------------------------

test('ColorPicker.tsx: API, aria wiring, and copy match THEME-SPEC 3', () => {
  const src = readFileSync(new URL('../src/components/color/ColorPicker.tsx', import.meta.url), 'utf8');
  for (const prop of ['label: string', 'hint?: string', 'value: string', "onChange: (hex: string, phase: 'drag' | 'commit') => void",
    'resetLabel?: string', 'resetValue?: string', 'renderPreview?: (hex: string) => ReactNode', 'disabled?: boolean', 'idBase?: string']) {
    assert.ok(src.includes(prop), `prop ${prop}`);
  }
  for (const s of ['role="slider"', 'aria-roledescription="2D slider"', ': saturation and brightness`', ': hue`', ' hex code`',
    'aria-valuetext={svValueText(s, v)}', 'aria-valuetext={hueValueText(h)}', 'setPointerCapture', 'requestAnimationFrame',
    '"Pick a color from the screen"', "'Kinetic could not pick a color from the screen.'", "'Use 3 or 6 hex digits, for example #6b4a94.'",
    'maxLength={7}', 'spellCheck={false}', 'autoComplete="off"', 'KEY_COMMIT_MS = 300', "'AbortError'"]) {
    assert.ok(src.includes(s), s);
  }
  // No live region in the picker (nothing is announced while dragging) and no theme-engine import (THEME-SPEC 3).
  assert.ok(!/aria-live|role="(status|alert)"/.test(src), 'no live region');
  assert.ok(!/lib\/theme/.test(src), 'no lib/theme* import');
  const css = readFileSync(new URL('../src/components/color/color.css', import.meta.url), 'utf8');
  assert.ok(/touch-action:\s*none/.test(css), 'touch-action none');
  assert.ok(/forced-color-adjust:\s*none/.test(css), 'forced colors keep the gradients');
  assert.ok(css.includes('linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)'));
});

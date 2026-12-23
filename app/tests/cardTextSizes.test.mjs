// 1.9.1 B12: three text sizes on dashboard cards, and display steps for big live numbers.
//   tokens     brand.css sets --t-label 11 px, --t-body 13 px, and --t-title 13.5 px; the card title bar uses --t-title
//   card CSS   every font-size in the card stylesheets (widgets/**/*.css and the .wf card rules of dashboard.css) is a
//              token or relative to the number it sits beside; the few fixed sizes left are listed below with the reason
//   steps      fitSize snaps a fitted size down to 18, 24, 32, 44, 60, or 80 px, so similar cards match; under 18 and
//              over 80 the size keeps fitting, and it never grows past what fits
// Run: npm test   (Node 22.18+ / 23.6+)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { cssParts, readCss } from './helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every rule of `css` as { sel, body }, @container and @media blocks included (their inner rules). */
function rules(css) {
  return [...noComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] }));
}

const TOKENS = { '--t-label': 11, '--t-body': 13, '--t-title': 13.5 };

/**
 * Fixed sizes that stay, by file and selector, with the reason.  A new fixed size in a card stylesheet fails the test:
 * use a token, or add it here with its reason.
 */
const FIXED = {
  'widgets/basic/basic.css': {
    // The settings dialog's field label (an app page, not a card: the pages' sizes wait for the 1.10.0 UI pass).
    '.bw-field-label': '13px',
    // Glyphs centered in fixed discs or on a stepper button (icons, not text).
    '.bw-cell-icon': '12px',
    '.bw-battery-mark': '12px',
    '.btn.bw-step': '18px',
    '.bw-fill-done': '12px',
    '.bw-confirm': '14px',
    '.bw-alert-icon': '12px',
    // The Toggle card's state word beside its switch (open question: body, title, or a display step).
    '.bw-toggle-text': '15px',
    // The OpMode card's buttons: robot.tsx measures the compact and micro labels at 12 px to choose the layout, so the
    // size moves together with that code (a follow-up in robot.tsx).
    '.btn.bw-op': '14px',
    '.bw-opmode.compact .btn.bw-op': '12px',
    '.bw-opmode.tight .btn.bw-op': '12px',
    '.bw-opmode.micro .btn.bw-op': '12px',
  },
  'widgets/basic/robotStatus.css': {
    // Six 21 px rows and a two-line step fit a 4x4 card with about 1 px to spare (tests/fix19/widgetFit.test.mjs):
    // 13 px needs a live layout check first.
    '.rstat-step': '12.5px',
  },
  'widgets/special/camera.css': {
    // CameraWidget.tsx measures the overlay labels at 12 px mono to place them.
    '.sp-cam-overlay text': '12px',
  },
  'widgets/special/mecanum.css': {
    // SVG text in the drawing's own units: it scales with the drawing, down to 12 px as drawn.
    '.sp-mec-label': 'max(15px, calc(12px * var(--units-per-px, 1)))',
    '.sp-mec-value': 'max(17px, calc(12px * var(--units-per-px, 1)))',
  },
};

function cardSheets() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(APP, 'src', dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.css')) out.push(rel);
    }
  };
  walk('widgets');
  // A part of a larger stylesheet is read through the file that imports it.
  const parts = new Set(out.flatMap(cssParts));
  return out.filter((rel) => !parts.has(rel));
}

/** A size the scale allows: a token, a size relative to its parent, or max(a token, a relative size). */
// A token carries its own size as the fallback (the card stylesheets read alone too), and the fallback matches brand.css.
const TOKEN = String.raw`var\(--t-(?:label, 11px|body, 13px|title, 13\.5px)\)`;
const scaled = (v) => new RegExp(`^${TOKEN}$`).test(v) || /^[\d.]+em$/.test(v) || /^max\(var\(--t-label, 11px\), [\d.]+em\)$/.test(v);

test('brand.css: the three card text sizes', () => {
  const root = noComments(read('src/styles/brand.css'));
  for (const [name, px] of Object.entries(TOKENS)) {
    const m = new RegExp(`\\n\\s*${name}:\\s*([\\d.]+)px;`).exec(root);
    assert.ok(m, `${name} is set`);
    assert.equal(Number(m[1]), px, name);
  }
});

test('card stylesheets: every font-size is a size token or relative, except the listed fixed sizes', () => {
  const sheets = cardSheets();
  assert.ok(sheets.includes('widgets/basic/basic.css') && sheets.includes('widgets/basic/robotStatus.css'));
  const stray = [];
  const seen = new Set();
  for (const rel of sheets) {
    const fixed = FIXED[rel] ?? {};
    for (const r of rules(readCss(rel))) {
      for (const m of r.body.matchAll(/(?:^|;|\s)font-size:\s*([^;]+);/g)) {
        const v = m[1].trim();
        if (scaled(v)) continue;
        if (fixed[r.sel] === v) {
          seen.add(`${rel} ${r.sel}`);
          continue;
        }
        stray.push(`${rel}: ${r.sel} { font-size: ${v} }`);
      }
      assert.doesNotMatch(r.body.replace(new RegExp(TOKEN, 'g'), 'var(--t)'), /(?:^|;|\s)font:\s*[^;]*\d+(?:\.\d+)?px/, `${rel} ${r.sel}: a font shorthand with a fixed size`);
    }
  }
  assert.deepEqual(stray, [], 'use --t-label, --t-body, or --t-title (brand.css), or list the size with its reason');
  // The list stays honest: every listed size is still there.
  for (const [rel, sels] of Object.entries(FIXED)) for (const sel of Object.keys(sels)) assert.ok(seen.has(`${rel} ${sel}`), `${rel} ${sel} is listed but gone`);
});

test('dashboard.css: the card frame uses the tokens (title bar, nested title, pill, messages)', () => {
  const css = readCss('dashboard/dashboard.css');
  const card = rules(css).filter((r) => /(^|[\s,>])\.wf[\w-]*/.test(r.sel) && !/\.(dash|sd|tt|wg)-/.test(r.sel));
  const bySel = {};
  for (const r of card) bySel[r.sel] ??= r.body; // the first rule per selector (not a narrow-card override)
  assert.match(bySel['.wf-title'], /font: 600 var\(--t-title, 13\.5px\)\/1\.2 var\(--font-ui\);/);
  assert.match(bySel['.wf.wf-nested > .wf-title'], /font-size: var\(--t-body, 13px\);/);
  assert.match(bySel['.wf-pill'], /font-size: var\(--t-label, 11px\);/);
  // The captions over values are labels, not notes: 12 px in a card, whatever the shared kit has.
  const captions = ['.wf .label, .wf .table th', '.wf .sp-stat .k, .wf .diag-kv dt'];
  for (const sel of captions) assert.match(bySel[sel] ?? '', /font-size: 12px;/, sel);
  for (const r of card) {
    if (captions.includes(r.sel)) continue;
    for (const m of r.body.matchAll(/(?:^|;|\s)font-size:\s*([^;]+);/g)) assert.ok(scaled(m[1].trim()) || m[1].trim() === 'inherit', `${r.sel}: ${m[1]}`);
    assert.doesNotMatch(r.body.replace(new RegExp(TOKEN, 'g'), 'var(--t)'), /(?:^|;|\s)font:\s*[^;]*\d+(?:\.\d+)?px/, `${r.sel}: a font shorthand with a fixed size`);
  }
});

// ------------------------------------------------------------------------------------------------ display steps

/** textFit.ts, bundled for node with lib/theme stubbed (it reaches the window and the robot store). */
async function textFit() {
  const out = await build({
    entryPoints: [path.join(APP, 'src/widgets/basic/textFit.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'stub-theme',
        setup(b) {
          b.onResolve({ filter: /lib\/theme$/ }, () => ({ path: 'theme', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: "export const cssVar = () => '';", loader: 'js' }));
        },
      },
    ],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

test('displayStep: the largest step at or under the size; under 18 and over 80 the size itself', async () => {
  const { displayStep, DISPLAY_STEPS } = await textFit();
  assert.deepEqual([...DISPLAY_STEPS], [18, 24, 32, 44, 60, 80]);
  const cases = [
    [11, 11], [13, 13], [17.9, 17.9], [18, 18], [23.99, 18], [24, 24], [31, 24], [32, 32], [43.5, 32], [44, 44],
    [59, 44], [60, 60], [79.9, 60], [80, 80], [88, 88], [150, 150],
  ];
  for (const [px, want] of cases) assert.equal(displayStep(px), want, `${px} px`);
  for (let px = 18; px <= 80; px += 0.5) {
    const s = displayStep(px);
    assert.ok(s <= px, `never larger than what fits (${px})`);
    assert.ok(DISPLAY_STEPS.includes(s), `a step (${px} -> ${s})`);
  }
  assert.ok(Number.isNaN(displayStep(NaN)), 'NaN passes through (no made-up size)');
});

test('fitSize: fitted to the card, then snapped down to a step; the min and max still hold', async () => {
  const { fitSize } = await textFit();
  // 200 x 40 for a 2 em line: 96 px wide, 33.3 px tall -> 32.
  assert.equal(fitSize(200, 40, 2), 32);
  // Two similar cards (a few px apart) now match: 36 and 38.4 px both show 32.
  assert.equal(fitSize(150, 200, 4, 13, 44), 32);
  assert.equal(fitSize(160, 200, 4, 13, 44), 32);
  // The max clamps first, then the step: a 34 px cap shows 32.
  assert.equal(fitSize(1000, 1000, 1, 13, 34, 1.3), 32);
  // Small text keeps fitting continuously (down to the min); big text over 80 keeps fitting.
  assert.equal(fitSize(100, 15, 2, 11), 12.5);
  assert.equal(fitSize(20, 20, 4, 13), 13);
  assert.equal(fitSize(1000, 88, 1, 14, 220, 1), 88);
});

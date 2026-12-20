// 1.9.9 UI audit (run 50623321401): the Shot table's "Inside table" badge read 4.28:1 on Paper with no robot data.
// The cause is the dashboard's offline dim (dashboard/dashboard.css: content of a card with no robot data at 0.92
// opacity): go on its tint is 4.98:1, and the dim takes about 0.7 off any status color on its tint.  The fix keeps the
// dim and the tints and moves a dimmed card's badge text a little toward --text.  Guarded here as source and as colors:
// every theme preset in both modes, each status badge on --panel and --panel-2, read the way the UI audit reads it (the
// text at the dim's opacity over the badge) and the way the browser paints it (the whole card at that opacity over
// --panel).
// Run: npm test   (Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, mix, over, parseHex, toHex } from '../shared/colorMath.ts';
import { deriveTheme } from '../src/lib/themeEngine.ts';
import { THEME_PRESETS } from '../src/lib/themePresets.ts';
import { FIXED_TOKENS } from '../src/lib/themeTokens.ts';

const css = readFileSync(new URL('../src/dashboard/dashboard.css', import.meta.url), 'utf8');
const DIMMED = '.wf.offline:not(.wf-list) > .wf-body > .wf-content > :not(.ws, .ws-host)';
/** The declarations of the rule whose selector is exactly `selector`. */
function rule(selector) {
  const i = css.indexOf(`${selector} {`);
  assert.ok(i >= 0, `no rule for ${selector}`);
  return css.slice(i, css.indexOf('}', i));
}
/** [r, g, b, a] of rgba(...) or #rrggbb. */
function rgba(c) {
  const m = /rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/.exec(c);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const h = parseHex(c);
  assert.ok(h, `not a color: ${c}`);
  return [...h, 1];
}
const BADGES = { ok: ['--go', '--go-soft'], warn: ['--warn', '--warn-soft'], err: ['--stop', '--stop-soft'], info: ['--accent', '--accent-soft'] };

const dim = Number(/opacity:\s*([\d.]+)/.exec(rule(DIMMED))[1]);
/** Each badge's share of its own status color in a dimmed card (the rest is --text). */
const share = {};
for (const [cls, [ink]] of Object.entries(BADGES)) {
  const m = new RegExp(`color:\\s*color-mix\\(in srgb, var\\(${ink}\\) (\\d+)%, var\\(--text\\)\\)`).exec(rule(`${DIMMED} .badge.${cls}`));
  assert.ok(m, `.badge.${cls} in a dimmed card mixes ${ink} with --text`);
  share[cls] = Number(m[1]) / 100;
}

/** A badge's text and tint in a dimmed card on `surface`: [audit model, painted model] contrast ratios. */
function dimmedBadge(v, cls, surface, keep) {
  const [ink, soft] = BADGES[cls];
  const s = rgba(v[soft]);
  const back = parseHex(v[surface]);
  const bg = over(s.slice(0, 3), s[3], back);
  const fg = mix(parseHex(v[ink]), parseHex(v['--text']), 1 - keep);
  const audit = contrast(over(fg, dim, bg), bg);
  const card = parseHex(v['--panel']);
  const painted = contrast(over(fg, dim, card), over(bg, dim, card));
  return [audit, painted];
}
const vars = (p, mode) => ({ ...FIXED_TOKENS[mode], ...deriveTheme(p, mode).vars });

test('the offline dim stays, and every status badge in a dimmed card mixes its color toward --text', () => {
  assert.ok(dim > 0.85 && dim < 1, `dim ${dim}`);
  for (const [cls, k] of Object.entries(share)) assert.ok(k >= 0.75 && k < 1, `${cls} keeps most of its status color (${k})`);
});

test('the cause: without the mix, the default Paper go badge falls under 4.5:1 in a dimmed card', () => {
  const v = vars(THEME_PRESETS[0], 'light');
  const [audit] = dimmedBadge(v, 'ok', '--panel-2', 1);
  assert.ok(audit < 4.5, `unmixed ${audit.toFixed(2)}:1`);
});

test('every status badge in a dimmed card reads at 4.5:1, for every theme preset in both modes, on --panel and --panel-2', () => {
  for (const mode of ['dark', 'light']) {
    for (const p of THEME_PRESETS) {
      const v = vars(p, mode);
      for (const cls of Object.keys(BADGES)) {
        for (const surface of ['--panel', '--panel-2']) {
          const [audit, painted] = dimmedBadge(v, cls, surface, share[cls]);
          const what = `${mode} ${p.name} .badge.${cls} on ${surface}`;
          assert.ok(audit >= 4.5, `${what}: ${audit.toFixed(2)}:1 (audit)`);
          assert.ok(painted >= 4.5, `${what}: ${painted.toFixed(2)}:1 (painted)`);
        }
      }
    }
  }
});

test('custom themes too: the linked grid of tests/themeEngine.test.mjs (hue step 30) keeps every dimmed badge at 4.5:1', () => {
  const hsv = (h, sat, val) => {
    const f = (n) => {
      const k = (n + h / 60) % 6;
      return val - val * sat * Math.max(0, Math.min(k, 4 - k, 1));
    };
    return toHex([f(5) * 255, f(3) * 255, f(1) * 255]);
  };
  const grid = new Set(['#000000', '#ffffff', '#ffff00', '#00ffff']);
  for (let h = 0; h < 360; h += 30) for (const sat of [0, 0.4, 1]) for (const val of [0.1, 0.5, 0.9, 1]) grid.add(hsv(h, sat, val));
  for (const c of grid) {
    for (const mode of ['dark', 'light']) {
      const v = vars({ primary: c, accent: c }, mode);
      for (const cls of Object.keys(BADGES)) {
        for (const surface of ['--panel', '--panel-2']) {
          const [audit, painted] = dimmedBadge(v, cls, surface, share[cls]);
          assert.ok(Math.min(audit, painted) >= 4.5, `${mode} ${c} .badge.${cls} on ${surface}: ${audit.toFixed(2)} / ${painted.toFixed(2)}:1`);
        }
      }
    }
  }
});

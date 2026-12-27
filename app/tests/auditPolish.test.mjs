// S2W7 audit polish: the layout and contrast fixes behind four UI audit findings, guarded as source and as colors.
//   OpMode Control  the Telemetry header's OpMode chip shortens any team's OpMode name with an ellipsis (an inner
//                  .truncate: the chip is a flex box, so text-overflow on the chip itself clipped without one), may
//                  take the header's whole row first, and keeps the full name in its tooltip and for screen readers
//   Dashboard      a widget title longer than its card is an intended ellipsis with the full title in the tooltip;
//                  the title is centered on the card with the buttons over its end, and locking hides them (1.9.1 B2)
//   Logs           the info pill on a hovered row has no accent tint, so its text reads at 4.5:1 for every theme in
//                  both modes (the tint over --panel-hover gave 4.46:1)
//   Settings       the Developer tab's banner text fills the banner's row (even left and right padding)
// Run: npm test   (Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, over, parseHex } from '../shared/colorMath.ts';
import { deriveTheme } from '../src/lib/themeEngine.ts';
import { THEME_PRESETS } from '../src/lib/themePresets.ts';
import { readCss } from './helpers/css.mjs';

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css, selector) {
  const i = css.indexOf(`${selector} {`);
  assert.ok(i >= 0, `no rule for ${selector}`);
  return css.slice(i, css.indexOf('}', i));
}
/** A font-size in px: a number, or one of the card size tokens of brand.css (--t-label, --t-body, --t-title). */
function fontPx(decls) {
  const m = /font-size:\s*(?:var\((--[\w-]+)(?:,\s*[\d.]+px)?\)|(\d+(?:\.\d+)?)px)/.exec(decls);
  assert.ok(m, 'a font-size in px or a size token');
  if (m[2]) return Number(m[2]);
  const t = new RegExp(`${m[1]}:\\s*([\\d.]+)px;`).exec(src('styles/brand.css'));
  assert.ok(t, `${m[1]} is set in brand.css`);
  return Number(t[1]);
}

test('OpMode Control: the OpMode chip ellipsizes inside, with the full name in its tooltip and for screen readers', () => {
  const tsx = src('pages/DriverPage.tsx');
  const at = tsx.indexOf('ds-tel-op');
  const chip = tsx.slice(tsx.lastIndexOf('<span', at), at + 320);
  assert.ok(!/className="chip[^"]*\btruncate\b/.test(chip), 'the chip itself is not .truncate (a flex box clips without an ellipsis)');
  assert.match(chip, /title=\{`OpMode: \$\{telemetry\.opMode\}`\}/);
  assert.match(chip, /data-audit-allow-truncate/);
  assert.match(chip, /<span className="sr-only">OpMode: <\/span>/);
  assert.match(chip, /<span className="truncate">\{telemetry\.opMode\}<\/span>/);
  const css = rule(readCss('pages/driver/driver.css'), '.ds-tel-head .chip.ds-tel-op');
  assert.match(css, /min-width:\s*0/);
  assert.match(css, /max-width:\s*100%/);
  assert.match(css, /position:\s*relative/, 'the sr-only label is placed inside the chip');
  assert.match(rule(readCss('pages/driver/driver.css'), '.ds-tel-head'), /flex-wrap:\s*wrap/, 'a long name moves to its own row first');
});

test('Dashboard: a widget title that does not fit wraps to two lines, with the full title as its tooltip', () => {
  const tsx = src('dashboard/WidgetFrame.tsx');
  const at = tsx.indexOf('className="wf-name"');
  assert.ok(at >= 0, 'no one-line ellipsis class on the title');
  const name = rule(readCss('dashboard/dashboard.css'), '.wf-name');
  assert.match(name, /-webkit-line-clamp:\s*2/, 'two lines before an ellipsis');
  assert.match(name, /white-space:\s*normal/);
  assert.match(name, /line-height:\s*1\.15/, 'two lines fit the 36 px title bar');
  assert.doesNotMatch(rule(readCss('dashboard/dashboard.css'), '.wf-title'), /min-height/, 'the bar keeps one height on every card');
  const span = tsx.slice(at, tsx.indexOf('>', tsx.indexOf('data-audit-allow-truncate', at)));
  assert.match(span, /title=\{titleHint\}/);
  assert.match(span, /data-audit-allow-truncate/);
  // every titleHint starts with the title (the audit's clip-text-allowed check, and the tooltip a user reads)
  const hint = tsx.slice(tsx.indexOf('const titleHint'), tsx.indexOf(';', tsx.indexOf('const titleHint')));
  assert.match(hint, /\?\s*title\s*:/);
  const literals = hint.match(/`[^`]*`/g) ?? [];
  assert.ok(literals.length >= 2);
  for (const l of literals) assert.ok(l.startsWith('`${title}'), `titleHint starts with the title: ${l.slice(0, 40)}`);
  assert.match(tsx, /aria-label=\{`\$\{title\} widget/);
});

test('Dashboard: a nested widget title stays on one line inside its 28 px bar, with the full title as its tooltip', () => {
  const css = readCss('dashboard/dashboard.css');
  const bar = rule(css, '.wf.wf-nested > .wf-title');
  const height = Number(/height:\s*(\d+(?:\.\d+)?)px/.exec(bar)?.[1]);
  const font = fontPx(bar);
  const lineHeight = Number(/line-height:\s*(\d+(?:\.\d+)?)/.exec(rule(css, '.wf-name'))?.[1]);
  assert.ok(height && font && lineHeight);
  assert.ok(2 * font * lineHeight > height, 'two lines would not fit the nested bar, so it must hold one');
  assert.ok(font * lineHeight <= height, 'one line fits the nested bar');
  const name = rule(css, '.wf.wf-nested > .wf-title .wf-name');
  assert.match(name, /white-space:\s*nowrap/);
  assert.match(name, /text-overflow:\s*ellipsis/);
  assert.match(name, /overflow:\s*hidden/);
  assert.match(name, /-webkit-line-clamp:\s*none/);
  assert.match(name, /display:\s*block/, 'the two-line box is turned off, so the ellipsis shows on the first line');
});

/** Every rule of `css` (comments out) as { sel: [selectors], body }, @container and @media blocks included. */
function rules(css) {
  const out = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ sel: m[1].split(',').map((x) => x.trim().replace(/^@[^{]*\{\s*/, '')), body: m[2] });
  }
  return out;
}

test('Dashboard B3: the title is centered on the card; the buttons float over its end with a fade, on every width', () => {
  const css = readCss('dashboard/dashboard.css');
  const bar = rule(css, '\n.wf-title'); // the rule at the start of a line (not a dragging card's cursor rule)
  assert.match(bar, /grid-template-columns: auto minmax\(0, 1fr\) auto;/, 'start side, title, and its mirror');
  assert.match(bar, /position: relative;/);
  assert.match(bar, /background: var\(--wf-bar\);/);
  assert.match(rule(css, '.wf-title-mirror'), /visibility: hidden;/, 'the start side copy keeps the title centered, unseen');
  const actions = rule(css, '.wf-actions');
  assert.match(actions, /position: absolute;/, 'the buttons never take room from the title');
  assert.match(actions, /visibility: hidden;/, 'hidden with visibility: the buttons keep their size (the audit picks them by width)');
  assert.match(actions, /linear-gradient\(to right, transparent, var\(--wf-bar\) 14px\)/, 'a short fade from the bar color');
  // No width turns the title back to the left (2-wide cards center too), and no width puts the buttons back in a column.
  for (const r of rules(css)) {
    if (r.sel.some((x) => /\.wf-name$/.test(x))) assert.doesNotMatch(r.body, /text-align:\s*left/, `${r.sel.join(', ')} keeps the title centered`);
    if (r.sel.some((x) => /\.wf-actions$/.test(x))) assert.doesNotMatch(r.body, /position:\s*(static|relative)/, `${r.sel.join(', ')}`);
  }
  const tsx = src('dashboard/WidgetFrame.tsx');
  assert.match(tsx, /<span className="wf-title-side wf-title-mirror" aria-hidden>\s*\{titleStart\(true\)\}/);
  assert.match(tsx, /\$\{renaming \? ' wf-renaming' : ''\}/, 'renaming hides the buttons, so the field has the whole track');
  assert.match(rule(css, '.wf.editing > .wf-title.wf-renaming .wf-actions'), /visibility: hidden;/);
});

test('Dashboard B2: locked, the card buttons and the Found automatically marker are hidden on every screen', () => {
  const css = readCss('dashboard/dashboard.css');
  // Every rule that shows the buttons needs an unlocked card, touch screens (hover: none) included.
  const shows = rules(css).filter((r) => /visibility:\s*visible/.test(r.body) && r.sel.some((x) => /\.wf-actions$/.test(x)));
  assert.ok(shows.length >= 2, 'a hover rule and a touch rule');
  for (const r of shows) for (const x of r.sel) assert.match(x, /^\.wf\.editing\b/, `${x} shows the buttons only while unlocked`);
  assert.ok(
    shows.some((r) => r.sel.includes('.wf.editing > .wf-title .wf-actions')),
    'touch screens show them while unlocked (no hover to reveal them)',
  );
  const tsx = src('dashboard/WidgetFrame.tsx');
  assert.match(tsx, /const found = editing && guessed\.length > 0 \?/, 'the marker shows only while unlocked');
  assert.match(tsx, /\{editing && <TitleButton className="wf-btn wf-nodrag danger" icon="close"/, 'the close button only while unlocked');
  // Locked, the card menu (with Settings) still opens: right-click or a long press on the card, Shift+F10, ContextMenu.
  assert.match(tsx, /onContextMenu=\{\(e\) => \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*onContextMenu\(e, inst\);/);
  assert.match(tsx, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
});

test('Logs: the hovered info pill drops its tint and draws an outline in --info', () => {
  const css = readCss('pages/logs/logs.css');
  const r = rule(css, '.log-row.info:hover .log-lvl');
  assert.match(r, /background:\s*transparent/);
  assert.match(r, /box-shadow:\s*inset 0 0 0 1px var\(--info/);
  assert.match(rule(css, '.log-row:hover'), /background:\s*var\(--panel-hover\)/);
});

test('Logs: the info level text reads at 4.5:1 on a hovered row and on a plain row, for every theme preset, both modes', () => {
  const brand = src('styles/brand.css');
  for (const mode of ['dark', 'light']) {
    for (const p of THEME_PRESETS) {
      const v = deriveTheme(p, mode).vars;
      const info = parseHex(v['--info']);
      const softA = Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(v['--info-soft'])[1]);
      // hovered row: the pill is transparent on --panel-hover
      const hover = contrast(info, parseHex(v['--panel-hover']));
      assert.ok(hover >= 4.5, `${mode} ${p.name}: hovered ${hover.toFixed(2)}:1`);
      // a plain row on a panel: the pill keeps its tint
      for (const s of [parseHex(v['--panel']), parseHex(v['--panel-2'])]) {
        const plain = contrast(info, over(info, softA, s));
        assert.ok(plain >= 4.5, `${mode} ${p.name}: plain ${plain.toFixed(2)}:1`);
      }
    }
  }
  // the brand.css defaults the presets start from
  assert.match(brand, /--info: #b79ce0;/);
  assert.match(brand, /--info: #6b4a94;/);
});

test('Settings: the Developer banner text fills the banner row', () => {
  const css = rule(src('pages/settings/settings.css'), '.settings-banner > div');
  assert.match(css, /flex:\s*1 1 auto/);
  assert.match(css, /min-width:\s*0/);
});

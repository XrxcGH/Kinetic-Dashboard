// 1.9.1 run mode and quiet cards (visual audit B1): while the dashboard layout is locked, a card shows
// values, states, and the buttons that act on the robot, and leaves out its setup helpers and explanatory sentences.
//   WidgetState    on a locked card an empty, all clear, or no-topic state is its icon and title (the hint is read out
//                  and in the tooltip); offline, waiting, missing, and error keep their hint; setup actions (Choose
//                  topic, Show me how, and any gear or help action) hide; other actions (Reconnect, Turn on readings)
//                  stay.  Unlocked, and outside a dashboard card, nothing changes.
//   Field card     Tools (Always / While unlocked / Off), Text readout, and Pose box; hidden tools reserve no room
//   Robot cards    one short line per hint; the OpMode card's step hint leaves while locked
// The widgets are .tsx, so this bundles WidgetState with esbuild into a fresh OS temp folder; nothing is written inside
// the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readCss } from './helpers/css.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

/** Server rendering needs no real DOM; a permissive stand-in answers the browser calls some modules make at load. */
function installBrowserStandIns() {
  const anything = () =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
      apply: () => anything(),
      construct: () => anything(),
      set: () => true,
    });
  const store = new Map();
  globalThis.window ??= globalThis;
  globalThis.document ??= anything();
  globalThis.localStorage ??= {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
}

let M;
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-run-mode-'));
  const src = (p) => JSON.stringify(path.join(APP, p).replace(/\\/g, '/'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { WidgetState, isSetupAction, QUIET_WHEN_LOCKED } from ${src('src/components/WidgetState.tsx')};`,
        `export { WidgetEnvContext } from ${src('src/dashboard/widgetEnv.tsx')};`,
        `export { createElement } from 'react';`,
        `export { renderToStaticMarkup } from 'react-dom/server';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'runMode.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    alias: { '@shared': path.join(APP, 'shared'), '@': path.join(APP, 'src') },
    define: { 'import.meta.env.DEV': 'false', 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    absWorkingDir: APP,
  });
  installBrowserStandIns();
  M = createRequire(import.meta.url)(out);
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

/** WidgetState as a dashboard card renders it (locked or unlocked), or outside a card (env undefined). */
function render(props, env) {
  const el = M.createElement(M.WidgetState, props);
  if (!env) return M.renderToStaticMarkup(el);
  const value = { id: 'w1', updatePeriodMs: 50, connected: true, openSettings() {}, ...env };
  return M.renderToStaticMarkup(M.createElement(M.WidgetEnvContext.Provider, { value }, el));
}
const LOCKED = { editing: false };
const UNLOCKED = { editing: true };
const showHow = { label: 'Show me how', icon: 'help', onClick() {} };

// ------------------------------------------------------------------------------------------------ WidgetState

test('setup actions: the gear and help icons (and no icon) by default, or the explicit setup flag', () => {
  assert.equal(M.isSetupAction({ label: 'Choose topic', onClick() {} }), true, 'no icon draws the gear');
  assert.equal(M.isSetupAction({ label: 'Choose topic', icon: 'gear', onClick() {} }), true);
  assert.equal(M.isSetupAction(showHow), true);
  for (const icon of ['refresh', 'play', 'list']) assert.equal(M.isSetupAction({ label: 'x', icon, onClick() {} }), false, icon);
  assert.equal(M.isSetupAction({ label: 'x', icon: 'play', setup: true, onClick() {} }), true);
  assert.equal(M.isSetupAction({ label: 'x', icon: 'gear', setup: false, onClick() {} }), false);
  assert.deepEqual([...M.QUIET_WHEN_LOCKED].sort(), ['clear', 'empty', 'unbound']);
});

test('locked card: an empty state is its icon and title; the hint is read out and in the tooltip; Show me how hides', () => {
  const props = { kind: 'empty', title: 'No telemetry yet', hint: 'Start an OpMode to see its telemetry.', icon: 'help', action: showHow };
  const locked = render(props, LOCKED);
  assert.match(locked, /^<div class="ws ws-empty ws-quiet"/);
  assert.match(locked, /<span class="ws-hint">Start an OpMode to see its telemetry\.<\/span>/, 'still real text');
  assert.match(locked, /title="No telemetry yet\nStart an OpMode to see its telemetry\."/, 'the tooltip has both');
  assert.doesNotMatch(locked, /ws-act/, 'no setup button');
  const unlocked = render(props, UNLOCKED);
  assert.match(unlocked, /^<div class="ws ws-empty"/);
  assert.doesNotMatch(unlocked, /ws-quiet/);
  assert.match(unlocked, /<span class="ws-act-label">Show me how<\/span>/);
});

test('locked card: all clear and no topic are quiet too; offline, waiting, missing, and error keep their hint', () => {
  assert.match(render({ kind: 'clear', title: 'All clear', hint: 'Alerts from the robot stay here until you dismiss them.' }, LOCKED), /^<div class="ws ws-clear ws-quiet"/);
  assert.match(render({ kind: 'unbound' }, LOCKED), /^<div class="ws ws-unbound ws-quiet"/);
  for (const kind of ['offline', 'missing', 'error']) {
    const html = render({ kind, hint: 'Do this.' }, LOCKED);
    assert.doesNotMatch(html, /ws-quiet/, kind);
    assert.match(html, /<span class="ws-hint">Do this\.<\/span>/, kind);
  }
  // A state without a hint has nothing to quiet.
  assert.doesNotMatch(render({ kind: 'empty', title: 'Nothing here yet' }, LOCKED), /ws-quiet/);
});

test('locked card: Choose topic (the default action) hides; Reconnect and Turn on readings stay', () => {
  assert.doesNotMatch(render({ kind: 'missing' }, LOCKED), /Choose topic/);
  assert.match(render({ kind: 'missing' }, UNLOCKED), /<span class="ws-act-label">Choose topic<\/span>/);
  assert.match(render({ kind: 'error', action: { label: 'Reconnect', icon: 'refresh', onClick() {} } }, LOCKED), /<span class="ws-act-label">Reconnect<\/span>/);
  assert.match(render({ kind: 'offline', action: { label: 'Turn on readings', icon: 'play', onClick() {} } }, LOCKED), /Turn on readings/);
});

test('outside a dashboard card (special pages) nothing changes', () => {
  const html = render({ kind: 'empty', title: 'No telemetry yet', hint: 'Start an OpMode to see its telemetry.', action: showHow });
  assert.doesNotMatch(html, /ws-quiet/);
  assert.match(html, /Show me how/);
});

test('the quiet hint is visually hidden, not display: none, so it is still read out', () => {
  const css = readCss('widgets/basic/basic.css');
  const i = css.indexOf('\n.ws.ws-quiet .ws-hint {');
  assert.ok(i >= 0, 'a .ws.ws-quiet .ws-hint rule');
  const block = css.slice(i, css.indexOf('}', i));
  assert.match(block, /position: absolute;/);
  assert.match(block, /clip: rect\(0, 0, 0, 0\);/);
  assert.doesNotMatch(block, /display: none/);
  // After the tier rules that show the hint, so it wins at every size.
  assert.ok(i > css.indexOf('@container ws (min-width: 200px) and (min-height: 186px)'));
});

// ------------------------------------------------------------------------------------------------ Field card

test('Field card: the card passes its Tools setting and the lock; the Autos page keeps its tools', () => {
  const tsx = read('src/widgets/special/FieldWidget.tsx');
  assert.match(tsx, /hideTools=\{!fieldToolsShown\(config\.tools, !editing\)\} locked=\{!editing\}/);
  assert.doesNotMatch(tsx, /useWidgetEnv\(\)\.editing/, 'keyed off the card prop, so a page without a card keeps its tools');
  const autos = read('src/pages/AutosPage.tsx');
  assert.doesNotMatch(autos, /<FieldView[^>]*hideTools/);
  // The Tools row is only in the card's settings (FieldCardSettings); the Autos page's form leaves it out.
  assert.match(tsx, /settings: FieldCardSettings,/);
  const form = read('src/widgets/special/FieldSettings.tsx');
  assert.match(form, /setConfig, card = false \}/);
  assert.match(form, /return <FieldSettings \{\.\.\.props\} card \/>;/);
  assert.doesNotMatch(autos, /<FieldSettings[^>]*\bcard\b/);
  // New cards from the gallery or the Topics panel start with the tools behind the Tools button.
  const def = tsx.slice(tsx.indexOf('  defaultConfig(topic) {'), tsx.indexOf('  fit(topic) {'));
  assert.match(def, /const base: FieldConfig = \{ \.\.\.FIELD_DEFAULTS, tools: NEW_FIELD_TOOLS \};/);
  assert.equal((def.match(/\.\.\.base,/g) ?? []).length, 4, 'every topic kind starts from the same base');
});

test('Field card: hidden tools reserve no room, and locking stops the active tool and closes the menus', () => {
  const tsx = read('src/widgets/special/FieldWidget.tsx');
  assert.match(tsx, /const \{ direct, overflow, plan \} = hideTools \? NO_TOOLS : toolsInMenu \? menuTools\([^\n]+\) : splitTools\(/, 'splitTools would plan a row for an empty list');
  assert.match(tsx, /\{!hideTools && \(\n\s+<FieldToolChips /, 'no tools element at all');
  assert.doesNotMatch(tsx, /sp-tools/, 'the tools element is only in FieldToolChips');
  assert.match(read('src/widgets/special/FieldToolChips.tsx'), /return \(\n\s+<div\n\s+className=\{`sp-tools /);
  const at = tsx.indexOf('    if (!hideTools) return;');
  assert.ok(at > 0);
  const effect = tsx.slice(at, tsx.indexOf('}, [hideTools, markDirty]);', at));
  for (const step of ["setTool('none');", 'measure.current = { a: null, b: null };', 'setMoreAt(null);', 'setLayersAt(null);', 'markDirty();']) assert.ok(effect.includes(step), step);
});

test('Field card: Text readout and Pose box settings; the readout keeps its screen reader rows', () => {
  const tsx = read('src/widgets/special/FieldWidget.tsx');
  assert.match(tsx, /const showReadout = roomy && config\.showReadout !== false;/);
  assert.match(tsx, /\{!showReadout && readout\.rows\.length > 0 && \(\n\s+<div className="sp-sr-only"/);
  // The pose box: the reference line follows the setting alone; the pose source, vision ghost, and error lines are also
  // left out while the readout under the field says them.
  const frame = read('src/widgets/special/fieldFrame.ts');
  assert.match(frame, /const poseBox = c\.showPoseBox !== false;/);
  assert.match(frame, /const poseLines = poseBox && !input\.readoutShown && fieldPx >= INFO_POSE_FIELD;/);
  assert.match(tsx, /readoutShown\.current = showReadout;/);
  assert.match(tsx, /readoutShown: readoutShown\.current,/);
  assert.match(read('src/widgets/special/fieldMarks.ts'), /if \(c\.reference && mainShown && f\.poseBox\)/);
  // A locked card's empty state line is its title; offline and waiting keep the hint beside it.
  assert.match(tsx, /const stateHint = !!chip && roomy && innerW >= 320 && !\(locked && chip\.kind === 'empty'\);/);
  const settings = read('src/widgets/special/FieldSettings.tsx');
  assert.match(settings, /\/> Text readout\n/);
  assert.match(settings, /\/> Pose box\n/);
  assert.match(settings, /\{ value: 'edit', label: 'Tools button' \},\n\s+\{ value: 'always', label: 'Always' \},\n\s+\{ value: 'unlocked', label: 'While unlocked' \},\n\s+\{ value: 'off', label: 'Off' \},/);
  // The Overlays tool's layer toggles are in the settings too, so Off keeps them reachable.
  assert.match(settings, /overlayLayerChoices\(layerGroups, config\.hiddenOverlays\)/);
  assert.match(settings, /toggleOverlayLayer\(config\.hiddenOverlays, g\)/);
});

// ------------------------------------------------------------------------------------------------ copy

/** Words in a hint, with a code call such as Kinetic.notify(...) counted as one. */
const words = (s) => s.split(/\s+/).filter(Boolean).length;

test('one short line per empty-state hint (B5): robot cards, slot states, and the default hints', () => {
  const robot = read('src/widgets/basic/robot.tsx');
  const hints = [...robot.matchAll(/<WidgetState kind="(?:empty|clear|offline)"[^>]* hint="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hints.length >= 6, 'Telemetry, Log, and Alerts, each empty (or clear) and offline');
  for (const h of hints) assert.ok(words(h) <= 10, `${h}: at most 10 words`);
  assert.ok(robot.includes('hint="Alerts from the robot stay here until you dismiss them."'), 'Alerts says it in plain words');
  const slot = read('src/dashboard/SlotState.tsx');
  assert.match(slot, /hint: 'Many robots send this only while an OpMode runs\.',/);
  const ws = read('src/components/WidgetState.tsx');
  const block = ws.slice(ws.indexOf('const STATE_HINT'), ws.indexOf('};', ws.indexOf('const STATE_HINT')));
  for (const [, h] of block.matchAll(/: '([^']+)',/g)) assert.ok(words(h) <= 10, `${h}: at most 10 words`);
});

test("slot help hints are one short line each (the empty states and the What's missing? list show them)", async () => {
  const { BIND_HELP, CARD_HELP } = await import('../src/dashboard/slotHelp.ts');
  for (const h of [...Object.values(BIND_HELP), ...Object.values(CARD_HELP)]) assert.ok(words(h.hint) <= 12, `${h.id}: ${h.hint}`);
});

test('the OpMode card leaves out its step hint and numbers while locked; offline keeps its line', () => {
  const robot = read('src/widgets/basic/robot.tsx');
  assert.match(robot, /function OpModeControl\(\{ id, width, height, editing \}/);
  assert.match(robot, /const stepHint = editing \|\| !connected;/);
  assert.match(robot, /const numbered = !compact && stepHint && width >= 330;/);
  assert.match(robot, /const showHint = stepHint \|\| !!notice \|\| !!swap;/, 'an auto that runs nothing is said on a locked card, too');
  assert.match(robot, /\{!compact &&\n\s+showHint &&\n\s+\(connected \? \(/);
  assert.match(robot, /title=\{compact \|\| !stepHint \|\| notice \|\| swap \? hint : undefined\}/, 'the hint stays the tooltip');
});

// ------------------------------------------------------------------------------------------------ Edit menu and tab strip

test('locked: the Edit menu entries that change the arrangement are disabled; Lock and Fit to window stay', () => {
  const menus = read('src/dashboard/dashMenus.tsx');
  const entry = (label) => {
    const at = menus.indexOf(`label: '${label}'`);
    assert.ok(at > 0, label);
    return menus.slice(at, menus.indexOf('onSelect', at));
  };
  for (const label of ['Paste cards', 'Cards for this robot…', 'New tab…', 'Clear this tab…', 'Clear layout…', 'Select all cards']) {
    assert.match(entry(label), /disabled: c\.locked( \|\||,)/, label);
  }
  for (const label of ['Lock layout', 'Fit to window']) assert.doesNotMatch(entry(label), /disabled/, label);
  // Every other way to add a tab asks to unlock first (the + button is hidden while locked).
  const tabBar = read('src/dashboard/TabBar.tsx');
  assert.match(tabBar, /export async function promptNewTab\(\) \{\s*if \(!ensureUnlocked\('add a tab'\)\) return;/);
  // The tab's menu button is named for what it is.
  assert.match(tabBar, /className="dash-tab-menu"/);
  assert.doesNotMatch(tabBar + readCss('dashboard/dashboard.css'), /dash-tab-close/);
});

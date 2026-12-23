// 1.9.1 B6, B7, and B11: a layout from the robot or a file.  The record remembers where the layout came from and how it
// looked right after loading (src/dashboard/layoutRev.ts, run in node), so the setup prompts wait until the user edits
// it; loading it closes the side panel; and the grid draws every layout at one scale that fills the window (Fit to
// window, user 2026-12-18).  The wiring is checked in the sources as text.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LAYOUT_GEN, layoutRevAction, loadedUntouched, markOffered, mergeLayoutAutoRecord, parseLayoutAutoRecord } from '../src/dashboard/layoutRev.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

// ------------------------------------------------------------------------------------------------ the record

test('parse keeps a robot or file origin and its signature, and drops anything else', () => {
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify({ sig: null, features: [], origin: 'robot', originSig: 'S' })), {
    sig: null,
    features: [],
    origin: 'robot',
    originSig: 'S',
  });
  assert.equal(parseLayoutAutoRecord(JSON.stringify({ sig: null, features: [], origin: 'file' })).origin, 'file');
  const odd = parseLayoutAutoRecord(JSON.stringify({ sig: null, features: [], origin: 'cloud', originSig: 7 }));
  assert.equal('origin' in odd, false, 'an unknown origin is dropped');
  assert.equal('originSig' in odd, false, 'a signature that is not text is dropped');
  // a record written before 1.9.1 reads as before
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify({ sig: 'A', features: ['x'], gen: 2 })), { sig: 'A', features: ['x'], gen: 2 });
});

test('merge sets, keeps, and clears the origin', () => {
  const base = { sig: 'A', features: ['x'], gen: 2, offeredRev: 2 };
  const set = mergeLayoutAutoRecord(base, { origin: 'robot', originSig: 'S' });
  assert.deepEqual(set, { ...base, origin: 'robot', originSig: 'S' });
  // a patch that leaves the origin out keeps it (writing the features after a robot connect)
  assert.deepEqual(mergeLayoutAutoRecord(set, { features: ['x', 'y'] }), { ...base, features: ['x', 'y'], origin: 'robot', originSig: 'S' });
  // naming it with undefined clears it (makeDefaultLayout: Reset to the default layout)
  const cleared = mergeLayoutAutoRecord(set, { sig: 'B', origin: undefined, originSig: undefined });
  assert.deepEqual(cleared, { ...base, sig: 'B' });
  assert.equal('origin' in cleared, false);
  // the offer mark keeps it
  assert.equal(markOffered(set).origin, 'robot');
});

test('loadedUntouched: only while the layout is exactly as it was loaded', () => {
  const rec = { sig: null, features: [], origin: 'file', originSig: 'S' };
  assert.equal(loadedUntouched(rec, 'S'), true);
  assert.equal(loadedUntouched(rec, 'S2'), false, 'edited');
  assert.equal(loadedUntouched({ sig: null, features: [], originSig: 'S' }, 'S'), false, 'no origin');
  assert.equal(loadedUntouched(null, 'S'), false);
  assert.equal(loadedUntouched(undefined, 'S'), false);
});

test('an origin does not change what the generator may do with the layout', () => {
  // no record before, an origin-only record now: still offered the new defaults (once it is edited)
  assert.equal(layoutRevAction(null, 'S'), 'offer');
  assert.equal(layoutRevAction(mergeLayoutAutoRecord(null, { origin: 'robot', originSig: 'S' }), 'S'), 'offer');
  // a generated record of the current generation replaced from a file: the user's layout, as before
  assert.equal(layoutRevAction(mergeLayoutAutoRecord({ sig: 'A', features: [], gen: DEFAULT_LAYOUT_GEN }, { origin: 'file', originSig: 'S' }), 'S'), 'user');
  // one of an older generation: offered the new defaults (once it is edited), as without the origin
  assert.equal(layoutRevAction(mergeLayoutAutoRecord({ sig: 'A', features: [], gen: 2 }, { origin: 'file', originSig: 'S' }), 'S'), 'offer');
});

// ------------------------------------------------------------------------------------------------ the wiring

test('B7 and B11: every robot and file load records the origin; the panel closes for the layout on screen', () => {
  const dialogs = read('src/dashboard/dialogs.tsx');
  assert.match(dialogs, /mergeLayout\(layout, mode\);\s*\/\/[^\n]*\n\s*noteLayoutFrom\('robot'\);/, 'Download from robot, every mode');
  const files = read('src/dashboard/layoutFiles.ts');
  assert.match(files, /replaceLayout\(layout\);\s*\/\/[^\n]*\n\s*noteLayoutFrom\('file'\);/, 'File > Open (menu and Ctrl+O)');
  const tab = read('src/pages/settings/LayoutsTab.tsx');
  assert.match(tab, /noteLayoutFrom\('file', \{ name: name\.trim\(\), layout: fitLayout\(layout\)\.layout \}\);/, 'Settings > Layouts: the stored layout');
  assert.match(tab, /if \(await switchLayout\(name\.trim\(\)\)\) noteLayoutFrom\('file'\);/, 'and again once it is on screen');
  // Save as: the copy keeps the origin and the generation, without the signature (it is never redrawn as the
  // untouched defaults)
  assert.match(tab, /writeLayoutAutoRecord\(name\.trim\(\), \{ \.\.\.from, features: from\.features\.slice\(\), sig: null \}\);\s*await saveLayoutAs\(name\.trim\(\)\);/);
  const dl = read('src/dashboard/defaultLayout.ts');
  assert.match(dl, /if \(!stored\) closeSidePanelForLoadedLayout\(\);/);
  const settings = read('src/dashboard/layoutSettings.ts');
  assert.match(settings, /export function closeSidePanelForLoadedLayout\(\) \{\s*writeLS\(SIDE_PANEL_VISIBLE_KEY, '0'\);/);
  assert.match(read('src/dashboard/useSidePanelState.ts'), /useEffect\(\(\) => onSidePanelCloseRequest\(\(\) => closeRef\.current\(\)\), \[\]\);/);
  // the first-run default is unchanged
  assert.match(settings, /open = window\.innerWidth \/ zoom >= PANEL_FIRST_RUN_MIN_WIDTH;/);
});

test('B11: the three prompts wait for an edit, and the robot cards can be asked for from the menu', () => {
  const dl = read('src/dashboard/defaultLayout.ts');
  assert.match(dl, /if \(loadedUntouched\(rec, layoutSignature\(l\.layout\)\)\) return;\s*\/\/ The user's own layout: offer the cards once/, 'Cards for this robot');
  assert.match(dl, /gen: DEFAULT_LAYOUT_GEN,\s*origin: undefined,\s*originSig: undefined,/, 'the defaults clear the origin');
  assert.match(read('src/dashboard/NewDefaultsDialog.tsx'), /if \(layoutRevAction\(rec, sig\) !== 'offer'\) return;[\s\S]{0,200}if \(loadedUntouched\(rec, sig\)\) return;\s*\/\/ At most once per layout name/, 'New default tabs, not marked as offered');
  const page = read('src/pages/DashboardPage.tsx');
  assert.match(page, /if \(currentLayoutLoadedUntouched\(\)\) \{/, 'Getting started');
  assert.match(page, /if \(unseen && !locked\) showGettingStartedTip\(\);\s*\}, \[loaded, locked, layoutNow, settingUp\]\);/);
  const menus = read('src/dashboard/dashMenus.tsx');
  assert.match(menus, /label: 'Cards for this robot…'[^\n]*onSelect: offerCardsForRobot/);
});

test('B6: Fit to window is an app setting, on by default, in Settings and the View menu', () => {
  const settings = read('src/dashboard/layoutSettings.ts');
  assert.match(settings, /export const FIT_TO_WINDOW_KEY = 'fitToWindow';/);
  assert.match(settings, /useAppSetting<boolean>\(FIT_TO_WINDOW_KEY, true\);\s*return \[raw !== false, setRaw\];/);
  assert.match(read('src/pages/settings/AppearanceTab.tsx'), /<Toggle name="Fit to window" checked=\{fit\} onChange=\{setFit\} \/>/);
  assert.match(read('src/dashboard/dashMenus.tsx'), /label: 'Fit to window',[\s\S]{0,160}checked: c\.fitToWindow,/);
});

test('Fit to window (user 2026-12-18): the grid scales every layout, centered, and pointer math follows the scale', () => {
  const grid = read('src/dashboard/Grid.tsx');
  assert.doesNotMatch(grid, /fitToWindowApplies|readLayoutAutoRecord|scheduleDefaultLayoutFit/, 'every layout: the default tabs, and from the robot or a file');
  assert.match(grid, /const usedExtents = useMemo\(\(\) => layoutExtents\(wholeLayout\), \[wholeLayout\]\);/, 'one scale for every tab');
  assert.match(grid, /const extents = useMemo\(\(\) => fitExtents\(usedExtents, cell\), \[usedExtents, cell\]\);/);
  assert.match(grid, /const scaled = fitOn && view\.w > 0 && view\.h > 0 && usedExtents\.cols > 0;/, 'an empty layout is not scaled');
  assert.match(grid, /const offset = scaled \? fitOffset\(extents, area, cell, GAP, scale\) : \{ x: 0, y: 0 \};/, 'centered');
  assert.match(grid, /const area = scaled \? \{ w: view\.w, h: view\.fitH \} : view;\s*const scale = scaled \? fitScale\(extents, area, cell, GAP\) : 1;/, 'an open message does not change the scale');
  assert.match(grid, /transform: `translate\(\$\{offset\.x \* scale\}px, \$\{offset\.y \* scale\}px\) scale\(\$\{scale\}\)`,\s*transformOrigin: '0 0'/);
  // no rearranging while scaled: the side panel reflow is for Fit to window off only
  assert.match(grid, /\(\) => \(!scaled && view\.panel && view\.w > 0 && savedCols > fitCols \? reflowIntoCols\(tab\.widgets, fitCols\) : null\)/);
  // nothing scrolls while scaled
  assert.match(grid, /<div className=\{`grid-scroll\$\{scaled \? ' is-fit' : ''\}\$\{scaled && area\.h > view\.h \? ' under-message' : ''\}\$\{fitOn \? ' fit-window' : ''\}`\} ref=\{scrollRef\}>/);
  assert.match(read('src/dashboard/dashboard.css'), /\.grid-scroll\.is-fit \{\s*overflow: clip;\s*scrollbar-gutter: auto;\s*\}/);
  // the side panel lies over the grid while Fit to window is on (user 2026-12-18), so opening it never changes the
  // scale; new cards go in the columns left of it
  assert.match(read('src/dashboard/dashboard.css'), /\.dash-body:has\(\.grid-scroll\.fit-window\) \.side-panel \{\s*position: absolute;/);
  assert.match(grid, /const fitCols = Math\.max\(4, Math\.floor\(\(\(view\.w - cover\) \/ scale - offset\.x - GAP\) \/ cell\)\);/);
  assert.match(grid, /const off = onSidePanelChange\(measure\);/);
  assert.match(read('src/dashboard/useSidePanelState.ts'), /useEffect\(\(\) => notifySidePanelChange\(\), \[panelShown, panelWidth\]\);/);
  // new cards go in the grid on screen at this scale
  assert.match(grid, /setVisibleSize\(fitCols, fitRows\);/);
  // react-grid-layout's transformScale and the drop math measure the wrap on screen, transform included
  assert.match(grid, /const r = el\.getBoundingClientRect\(\)\.width \/ el\.offsetWidth;[\s\S]{0,120}\[view\.w, transformScale, ratio, gridWidth, scale\]\);/);
  assert.match(grid, /transformScale=\{ratio\}/);
  assert.match(grid, /return \{ r, k: el\.offsetWidth \? r\.width \/ el\.offsetWidth : 1 \};/);
  // the box around the wrap stays mounted, so the cards never mount again when the scale starts or ends
  assert.match(grid, /<div className="grid-fit" style=\{fitBox \?\? \{ display: 'contents' \}\}>/);
});

test('Fit to window: cards that measure or hit-test themselves divide the scale out (a transform: no resize when it changes)', () => {
  const grid = read('src/dashboard/Grid.tsx');
  assert.match(grid, /data-fit-scale=\{scaled \? scale : undefined\}/);
  const canvas = read('src/lib/canvas.ts');
  assert.match(canvas, /export function fitScaleOf\(el: Element \| null \| undefined\): number \{\s*const v = Number\(\(el\?\.closest\('\[data-fit-scale\]'\)/);
  // useElementSize: the size a card lays itself out for does not depend on the scale
  assert.match(canvas, /const k = fitScaleOf\(el\);\s*const width = r\.width \/ k;\s*const height = r\.height \/ k;/);
  // the Field draws, measures, and hit-tests in its CSS px with the scale read at that moment, and redraws on a new scale
  const field = read('src/widgets/special/FieldWidget.tsx');
  assert.match(field, /const screenZoom = \(el: Element \| null\) => zoomRef\.current \* fitScaleOf\(el\);/);
  assert.equal((field.match(/const z = screenZoom\(/g) ?? []).length, 3, 'drawFrame, fitCanvas, and fieldPoint');
  assert.match(field, /attributeFilter: \['data-fit-scale'\]/);
  // the Mechanism view's drag maps screen px to its drawing's CSS px
  assert.match(read('src/widgets/special/MechanismViewWidget.tsx'), /const value = dragValue\(drag, \(e\.clientX - rect\.left\) \/ k, \(e\.clientY - rect\.top\) \/ k\);/);
});

test('Fit to window: canvases keep a backing pixel for every screen pixel at any scale, and redraw when it changes', () => {
  const canvas = read('src/lib/canvas.ts');
  assert.match(canvas, /return \(\(typeof window !== 'undefined' && window\.devicePixelRatio\) \|\| 1\) \* fitScaleOf\(canvas\);/, 'device pixels times the scale');
  assert.match(canvas, /export function prepCanvas\(canvas: HTMLCanvasElement, w: number, h: number, ratio = canvasPixelRatio\(canvas\)\)/);
  assert.match(canvas, /export function useFitScale\(ref: RefObject<Element>\): number \{[\s\S]{0,600}attributeFilter: \['data-fit-scale'\]/);
  // The Trajectory and Shot table charts redraw on a new scale (CSS sizes unchanged: useElementSize divides it out)
  const traj = read('src/widgets/special/TrajectoryWidget.tsx');
  assert.match(traj, /const plotFit = useFitScale\(plotRef\);/);
  assert.match(traj, /useEffect\(markDirty, \[[^\]]*plotSize\.width, plotSize\.height, plotFit, markDirty\]\);/);
  const shot = read('src/widgets/special/ShotTableWidget.tsx');
  assert.match(shot, /const fitK = useFitScale\(ref\);/);
  assert.match(shot, /useEffect\(markDirty, \[rows, fit, size\.width, size\.height, fitK, markDirty\]\);/);
  // The Field folds the scale into its own zoom, so its backing store takes the device pixel ratio alone
  assert.match(read('src/widgets/special/FieldWidget.tsx'), /const ctx = prepCanvas\(canvas, w \* z, h \* z, window\.devicePixelRatio \|\| 1\);/);
  // The Graph reads the scale every frame (a new backing size redraws it)
  assert.match(read('src/widgets/basic/TimeChart.tsx'), /const dpr = \(window\.devicePixelRatio \|\| 1\) \* \(Number\.isFinite\(fit\) && fit > 0 \? fit : 1\);/);
});

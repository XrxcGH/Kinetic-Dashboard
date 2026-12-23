// Item 9 S17b: the Dashboard offers the robot project's own layout (TeamCode/src/main/assets/kinetic/layout.json).
// The pure parts (src/dashboard/projectLayout.ts) run in node: where the file is, when it differs from the layout on
// screen (ids do not count), and the per-project record of the one-time offer.  The wiring (the card, its mount on the
// Dashboard page, and the read and confirmation in layoutFiles.ts) is checked in the sources as text.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  layoutContentKey,
  layoutDiffSummary,
  markOfferAnswered,
  offerAnswered,
  parseOfferRecord,
  PROJECT_LAYOUT_OFFER_KEY,
  PROJECT_LAYOUT_PATH,
  projectKey,
  projectLayoutDiffers,
} from '../src/dashboard/projectLayout.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

const widget = (id, extra = {}) => ({ id, type: 'number', title: 'Speed', x: 0, y: 0, w: 2, h: 2, config: { topic: 'Drive/Speed', digits: 2 }, ...extra });
const layout = (tabId, widgets, extra = {}) => ({ version: 1, tabs: [{ id: tabId, name: 'TeleOp', mode: 'teleop', widgets, ...extra }] });

// ------------------------------------------------------------------------------------------------ the file

test('the project layout sits next to the template map, where the robot serves it from', () => {
  assert.equal(PROJECT_LAYOUT_PATH, 'TeamCode/src/main/assets/kinetic/layout.json');
  assert.equal(PROJECT_LAYOUT_OFFER_KEY, 'kinetic.projectLayoutOffer');
});

// ------------------------------------------------------------------------------------------------ differs

test('tab and widget ids do not count, so the same layout read twice is not offered', () => {
  const a = layout('tab-a', [widget('w-1')]);
  const b = layout('tab-b', [widget('w-2')]);
  assert.equal(layoutContentKey(a), layoutContentKey(b));
  assert.equal(projectLayoutDiffers(a, b), false);
});

test('settings written in another key order are the same layout', () => {
  const a = layout('t', [widget('w', { config: { topic: 'Drive/Speed', digits: 2, nested: { b: 1, a: 2 } } })]);
  const b = layout('t', [widget('w', { config: { nested: { a: 2, b: 1 }, digits: 2, topic: 'Drive/Speed' } })]);
  assert.equal(projectLayoutDiffers(a, b), false);
});

test('a moved, resized, retitled, or rebound widget, a renamed tab, a tab mode, or a list child makes it differ', () => {
  const base = layout('t', [widget('w')]);
  const changes = [
    layout('t', [widget('w', { x: 1 })]),
    layout('t', [widget('w', { h: 3 })]),
    layout('t', [widget('w', { title: 'Velocity' })]),
    layout('t', [widget('w', { config: { topic: 'Drive/Other', digits: 2 } })]),
    layout('t', [widget('w', { updatePeriodMs: 100 })]),
    layout('t', [widget('w')], { name: 'Driver' }),
    layout('t', [widget('w')], { mode: undefined }),
    layout('t', [widget('w', { children: [widget('c')] })]),
    { version: 1, tabs: [...base.tabs, { id: 'x', name: 'Auto', widgets: [] }] },
  ];
  for (const c of changes) assert.equal(projectLayoutDiffers(c, base), true, JSON.stringify(c.tabs));
});

// ------------------------------------------------------------------------------------------------ the record

test('one key per folder: slashes, a trailing slash, and the case of a Windows path do not matter', () => {
  assert.equal(projectKey('C:\\Users\\Team\\Robot\\'), 'c:/users/team/robot');
  assert.equal(projectKey('c:/Users/Team/Robot'), 'c:/users/team/robot');
  assert.equal(projectKey('\\\\server\\Share\\Robot'), '//server/share/robot');
  // a macOS or Linux path keeps its case
  assert.equal(projectKey('/Users/Team/Robot/'), '/Users/Team/Robot');
});

test('a used or dismissed offer is kept per project, and a bad record reads as empty', () => {
  assert.deepEqual(parseOfferRecord(null), []);
  assert.deepEqual(parseOfferRecord('not json'), []);
  assert.deepEqual(parseOfferRecord('{"a":1}'), []);
  assert.deepEqual(parseOfferRecord('["c:/a", 3, ""]'), ['c:/a']);

  let rec = markOfferAnswered([], 'C:\\Robots\\A');
  assert.equal(offerAnswered(rec, 'c:/robots/a/'), true);
  assert.equal(offerAnswered(rec, 'C:\\Robots\\B'), false, 'another project is still offered its layout');
  rec = markOfferAnswered(rec, 'C:\\Robots\\A');
  assert.equal(rec.length, 1, 'answering again does not add a second entry');
});

test('the record keeps the 50 most recent projects', () => {
  let rec = [];
  for (let i = 0; i < 60; i++) rec = markOfferAnswered(rec, `/robots/${i}`);
  assert.equal(rec.length, 50);
  assert.equal(offerAnswered(rec, '/robots/9'), false);
  assert.equal(offerAnswered(rec, '/robots/59'), true);
});

test('what a card writes while it is used does not make two layouts differ, nor does the order cards are saved in', () => {
  const a = layout('t', [widget('w1', { config: { topic: 'A/B', markers: [1], history: [], stepA: 5 } }), widget('w2', { x: 4 })]);
  const b = layout('u', [widget('w3', { x: 4 }), widget('w4', { config: { topic: 'A/B', markers: [], stepA: 9, stepPeriod: 2 } })]);
  assert.equal(projectLayoutDiffers(a, b), false);
  assert.equal(projectLayoutDiffers(a, layout('u', [widget('w4', { config: { topic: 'A/C' } }), widget('w3', { x: 4 })])), true);
});

test('layoutDiffSummary names the cards that differ', () => {
  const tabs = (route, shots, extra = []) => ({
    version: 1,
    tabs: [
      { id: '1', name: 'Route', widgets: [widget('r', { title: 'Route and alliance', w: route })] },
      { id: '2', name: 'TeleOp', widgets: [widget('s', { title: 'Shots', w: shots }), widget('k', { title: 'Keep', x: 6 })] },
      ...extra,
    ],
  });
  assert.equal(layoutDiffSummary(tabs(2, 2), tabs(3, 3)), 'Same 2 tabs; 2 cards differ: Route (Route and alliance), TeleOp (Shots).');
  assert.equal(layoutDiffSummary(tabs(2, 2), tabs(2, 3)), 'Same 2 tabs; 1 card differs: TeleOp (Shots).');
  const pit = [{ id: '3', name: 'Pit', widgets: [] }];
  assert.equal(layoutDiffSummary(tabs(2, 2, pit), tabs(2, 2)), 'Adds 1 tab (Pit).');
  assert.equal(layoutDiffSummary(tabs(2, 2), tabs(2, 2, pit)), 'Leaves out 1 tab (Pit).');
  const swapped = tabs(2, 2);
  swapped.tabs.reverse();
  assert.equal(layoutDiffSummary(swapped, tabs(2, 2)), 'Same 2 tabs; in another order.');
  const many = (w) => layout('t', Array.from({ length: 8 }, (_, i) => widget(`c${i}`, { title: `Card ${i}`, x: i, w })));
  assert.equal(layoutDiffSummary(many(1), many(2)), 'Same 1 tab; 8 cards differ: TeleOp (8).');
});

// ------------------------------------------------------------------------------------------------ wiring

test('layoutFiles reads the project file and replaces the tabs only after a confirmation', () => {
  const src = read('src/dashboard/layoutFiles.ts');
  const body = src.slice(src.indexOf('export async function readProjectLayout'), src.indexOf('// ----', src.indexOf('export async function readProjectLayout')));
  assert.match(body, /joinPath\(dir, PROJECT_LAYOUT_PATH\)/);
  assert.match(body, /if \(!dir \|\| !isElectron\) return null;/, 'a plain browser has no project folder to read');
  assert.match(body, /return validateLayout\(parseLayoutJson\(await native\.fs\.readText\(path\)\)\);/, 'not fitted: replaceLayout says when widgets grow');
  const open = body.slice(body.indexOf('export async function openProjectLayout'));
  assert.ok(open.indexOf('askConfirm(') > 0 && open.indexOf('askConfirm(') < open.indexOf('replaceLayout(next)'), 'asks before replacing');
  assert.match(open, /if \(!ok\) return false;/);
  assert.match(open, /noteLayoutFrom\('file'\)/);
});

test('the card is mounted on the Dashboard page between the tab strip and the grid, and remembers its answer', () => {
  const page = read('src/pages/DashboardPage.tsx');
  assert.match(page, /import \{ ProjectLayoutOffer \} from '\.\.\/dashboard\/ProjectLayoutOffer';/);
  assert.match(page, /\/>\n {10}<ProjectLayoutOffer \/>\n {10}\{tab \? \(/);
  const card = read('src/dashboard/ProjectLayoutOffer.tsx');
  assert.match(card, /useTemplateProject\(\)/, 'one project loader (item 9 S16) for every consumer');
  assert.match(card, /openProjectLayout\(offer\.dir, offer\.layout\)/);
  assert.match(card, /if \(ok\) answer\(\);/, 'a cancelled confirmation keeps the card');
  assert.match(card, /onClick=\{answer\}/, 'dismissing is remembered');
  assert.match(card, /fitLayout\(offer\.layout\)\.layout/, 'compared as replaceLayout would show it');
  assert.match(card, /projectLayoutDiffers\(fitted, current\)/);
});

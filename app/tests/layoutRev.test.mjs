// Unit tests for src/dashboard/layoutRev.ts: which layouts the default layout
// generator may redraw, the one-time "New default tabs" offer, and the generation record that remembers both.  The
// rule under test: a user's layout is never redrawn, and a layout an older generation drew (even an untouched one) is
// never redrawn by the new generator; it is offered the new tabs once per layout name.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT_GEN,
  FIRST_TAB_NAME,
  NEW_LAYOUT_NAME,
  SHOW_GRID_MODES,
  SHOW_GRID_MODE_LABELS,
  blankLayout,
  freeLayoutName,
  gridShown,
  layoutHasSlots,
  layoutNameProblem,
  layoutRevAction,
  loadedUntouched,
  markOffered,
  mergeLayoutAutoRecord,
  newDefaultsOfferGen,
  newLayoutRecord,
  parseLayoutAutoRecord,
  showGridChoice,
  showGridMode,
} from '../src/dashboard/layoutRev.ts';
import { DEFAULT_TAB_DEFS, slotDef } from '../src/dashboard/defaultTabDefs.ts';
import { readFileSync } from 'node:fs';
import { readCss } from './helpers/css.mjs';

const SIG = '[["Setup","disabled",[]]]';
/** The current generation (4 since default tabs 2: one 24 x 13 grid that scales to fit the window). */
const G = DEFAULT_LAYOUT_GEN;
const EDITED = '[["Setup","disabled",["moved"]]]';

// ------------------------------------------------------------------------------------------------ layoutRevAction (§8 table)

test('the generation is 4', () => {
  assert.equal(DEFAULT_LAYOUT_GEN, 4);
});

test('current gen, untouched: follow (it may be redrawn for the window and the robot)', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: G }, SIG), 'follow');
  // Whatever was offered before.
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: G, offeredRev: G }, SIG), 'follow');
});

test('current gen, changed by the user (or not generated): user, never redrawn', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: G }, EDITED), 'user');
  assert.equal(layoutRevAction({ sig: null, features: [], gen: G }, SIG), 'user');
  assert.equal(layoutRevAction({ sig: SIG, features: ['camera'], gen: G, offeredRev: G }, EDITED), 'user');
});

test('gen 4: a layout gen 2 drew (1.4.0 to 1.9.0), untouched or changed, gets the offer once and is never redrawn', () => {
  for (const sig of [SIG, EDITED]) {
    const rec = { sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 };
    assert.equal(layoutRevAction(rec, sig), 'offer');
    assert.equal(layoutRevAction(markOffered(rec), sig), 'none');
  }
});

test('gen 4: an untouched 1.9.1 default (gen 3) gets the offer once and is never redrawn; an edited one too', () => {
  for (const sig of [SIG, EDITED]) {
    const rec = { sig: SIG, features: [], gen: 3, offeredRev: 2 };
    assert.equal(layoutRevAction(rec, sig), 'offer', 'never follow: the new generator never redraws it');
    assert.equal(layoutRevAction(markOffered(rec), sig), 'none');
  }
});

test('gen 1 untouched (a record from before generations): offer, never follow', () => {
  // The exact record shape v1.3.0 and earlier wrote: only sig and features.
  const rec = parseLayoutAutoRecord(JSON.stringify({ sig: SIG, features: ['camera', 'choosers'] }));
  assert.equal(rec.gen, undefined);
  assert.equal(layoutRevAction(rec, SIG), 'offer');
  // An explicit gen 1 is the same.
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: 1 }, SIG), 'offer');
});

test('gen 1 edited: offer, never follow', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [] }, EDITED), 'offer');
  assert.equal(layoutRevAction({ sig: null, features: ['shooterSpeed'] }, EDITED), 'offer');
});

test('no record (imported, downloaded, or from the robot): offer', () => {
  assert.equal(layoutRevAction(null, SIG), 'offer');
  assert.equal(layoutRevAction(undefined, SIG), 'offer');
});

test('already offered: none (treated as the user layout), for gen 1 and for no record', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [], offeredRev: G }, SIG), 'none');
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: 1, offeredRev: G }, EDITED), 'none');
  assert.equal(layoutRevAction({ sig: null, features: [], offeredRev: G + 1 }, SIG), 'none');
  // Offered an older generation only: offered again for this one.
  assert.equal(layoutRevAction({ sig: SIG, features: [], offeredRev: G - 1 }, SIG), 'offer');
});

test('a layout a newer generation drew is never redrawn and never offered older defaults', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: G + 1 }, SIG), 'user');
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: G + 1 }, EDITED), 'user');
});

test('a later generation offers again to layouts the current one drew', () => {
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: 2, offeredRev: 2 }, SIG, 3), 'offer');
  assert.equal(layoutRevAction({ sig: SIG, features: [], gen: 2, offeredRev: 3 }, SIG, 3), 'none');
});

test('only follow may redraw: every gen-1 and unrecorded case is something else', () => {
  const recs = [
    null,
    { sig: null, features: [] },
    { sig: SIG, features: [] },
    { sig: SIG, features: [], gen: 1 },
    { sig: SIG, features: [], offeredRev: 2 },
    { sig: SIG, features: [], gen: 1, offeredRev: 2 },
  ];
  for (const rec of recs) for (const sig of [SIG, EDITED]) assert.notEqual(layoutRevAction(rec, sig), 'follow', JSON.stringify({ rec, sig }));
});

// ------------------------------------------------------------------------------------------------ parseLayoutAutoRecord

test('parseLayoutAutoRecord keeps gen and offeredRev', () => {
  const rec = parseLayoutAutoRecord(JSON.stringify({ sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 }));
  assert.deepEqual(rec, { sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 });
});

test('parseLayoutAutoRecord reads a pre-gen record with gen undefined', () => {
  const rec = parseLayoutAutoRecord(JSON.stringify({ sig: SIG, features: ['camera', 'flywheel'] }));
  assert.deepEqual(rec, { sig: SIG, features: ['camera', 'flywheel'] });
  assert.equal(rec.gen, undefined);
  assert.equal(rec.offeredRev, undefined);
});

test('parseLayoutAutoRecord drops non-numbers and non-finite numbers', () => {
  for (const bad of ['2', null, true, [2], { n: 2 }]) {
    const rec = parseLayoutAutoRecord(JSON.stringify({ sig: SIG, features: [], gen: bad, offeredRev: bad }));
    assert.equal(rec.gen, undefined, JSON.stringify(bad));
    assert.equal(rec.offeredRev, undefined, JSON.stringify(bad));
    assert.ok(!('gen' in rec) && !('offeredRev' in rec));
  }
  // JSON has no Infinity or NaN (they become null), so only a hand-made object can carry them.
  assert.equal(parseLayoutAutoRecord('{"sig":null,"features":[],"gen":1e999}').gen, undefined);
});

test('parseLayoutAutoRecord: bad sig and features become null and []; junk is no record', () => {
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify({ sig: 5, features: 'camera' })), { sig: null, features: [] });
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify({ features: ['camera', 3, null, 'flywheel'] })), { sig: null, features: ['camera', 'flywheel'] });
  for (const raw of [null, undefined, '', 'not json', '[]', '"text"', 'null', '42']) assert.equal(parseLayoutAutoRecord(raw), null, String(raw));
});

test('a record survives a write and a read with its generation and offer', () => {
  const rec = { sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 };
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify(rec)), rec);
});

// ------------------------------------------------------------------------------------------------ writes keep the record

test('mergeLayoutAutoRecord keeps gen and offeredRev when the features or the sig change', () => {
  const rec = { sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 };
  assert.deepEqual(mergeLayoutAutoRecord(rec, { features: ['camera', 'flywheel'] }), { sig: SIG, features: ['camera', 'flywheel'], gen: 2, offeredRev: 2 });
  assert.deepEqual(mergeLayoutAutoRecord(rec, { sig: EDITED }), { sig: EDITED, features: ['camera'], gen: 2, offeredRev: 2 });
  // A gen-1 record that was offered keeps its offer when the per-feature path records new features.
  const old = { sig: SIG, features: [], offeredRev: G };
  const next = mergeLayoutAutoRecord(old, { features: ['shooterSpeed'] });
  assert.deepEqual(next, { sig: SIG, features: ['shooterSpeed'], offeredRev: G });
  assert.equal(layoutRevAction(next, SIG), 'none');
});

test('mergeLayoutAutoRecord never changes its input, and no record starts empty', () => {
  const rec = { sig: SIG, features: ['camera'], gen: 2 };
  const copy = structuredClone(rec);
  const next = mergeLayoutAutoRecord(rec, { features: ['flywheel'], offeredRev: 2 });
  assert.deepEqual(rec, copy);
  assert.notEqual(next.features, rec.features);
  assert.deepEqual(mergeLayoutAutoRecord(null, { features: ['camera'] }), { sig: null, features: ['camera'] });
  // An undefined field in the patch keeps the old value.
  assert.deepEqual(mergeLayoutAutoRecord(rec, { sig: undefined, gen: undefined }), rec);
});

test('makeDefaultLayout-style write over an older record: the current gen, follow, the old offer kept', () => {
  const old = parseLayoutAutoRecord(JSON.stringify({ sig: 'old', features: ['camera'], offeredRev: 2 }));
  const next = mergeLayoutAutoRecord(old, { sig: SIG, features: [], gen: DEFAULT_LAYOUT_GEN });
  assert.deepEqual(next, { sig: SIG, features: [], gen: G, offeredRev: 2 });
  assert.equal(layoutRevAction(next, SIG), 'follow');
  // Ctrl+Z brings the old tabs back: their signature differs, so they are the user's layout (never redrawn, no offer).
  assert.equal(layoutRevAction(next, 'old'), 'user');
});

// ------------------------------------------------------------------------------------------------ the offer, once

test('markOffered: the offer shows once per layout name', () => {
  const rec = parseLayoutAutoRecord(JSON.stringify({ sig: SIG, features: ['camera'] }));
  assert.equal(layoutRevAction(rec, SIG), 'offer');
  const offered = markOffered(rec);
  assert.deepEqual(offered, { sig: SIG, features: ['camera'], offeredRev: G });
  assert.equal(layoutRevAction(offered, SIG), 'none');
  assert.equal(layoutRevAction(offered, EDITED), 'none');
  // The layout itself is not touched by the offer: sig and features stay, gen stays absent.
  assert.equal(offered.gen, undefined);
  // The input is not changed.
  assert.equal(rec.offeredRev, undefined);
});

test('markOffered on a layout with no record creates { sig: null, features: [] }', () => {
  assert.deepEqual(markOffered(null), { sig: null, features: [], offeredRev: G });
  assert.equal(layoutRevAction(markOffered(null), SIG), 'none');
});

test('markOffered never lowers offeredRev and is idempotent', () => {
  assert.equal(markOffered({ sig: null, features: [], offeredRev: 5 }).offeredRev, 5);
  const once = markOffered(null);
  assert.deepEqual(markOffered(once), once);
});

// ------------------------------------------------------------------------------------------------ helpers

const W = (config = {}, children) => ({ id: 'w', type: 'gauge', title: 'G', x: 0, y: 0, w: 2, h: 2, config, ...(children ? { children } : {}) });
const L = (...widgets) => ({ version: 1, tabs: [{ id: 't', name: 'T', widgets }] });

test('layoutHasSlots: only a card with a slot of the generated tabs counts', () => {
  assert.equal(layoutHasSlots({ version: 1, tabs: [] }), false);
  assert.equal(layoutHasSlots(L(W({ topic: 'Robot/Battery' }))), false);
  assert.equal(layoutHasSlots(L(W({ slot: '' }))), false);
  assert.equal(layoutHasSlots(L(W({ slot: 7 }))), false);
  assert.equal(layoutHasSlots(L(W(), W({ topic: '', slot: 'setup.battery' }))), true);
  // Inside a list layout too.
  assert.equal(layoutHasSlots(L(W({}, [W({ slot: 'auto.heading' })]))), true);
});

// ------------------------------------------------------------------------------------------------ the gen 4 offer (default tabs 2)

/** Today's slot types, as NewDefaultsDialog passes them. */
const slotType = (slot) => slotDef(slot)?.type;
/** The 1.9.0 (generation 2) type of the battery slots: a voltage bar, and a dial on TeleOp. */
const GEN2_TYPE = { 'setup.battery': 'voltage', 'auto.battery': 'voltage', 'testing.battery': 'voltage', 'teleop.battery': 'gauge' };
/** The 1.9.1 (generation 3) slots that default tabs 2 dropped, by tab, with their types. */
const GEN3_GONE = {
  Autonomous: [
    ['auto.alerts', 'alerts'],
    ['auto.battery', 'battery'],
    ['auto.readouts', 'readouts'],
    ['auto.opMode', 'opmode-control'],
  ],
  TeleOp: [['teleop.alerts', 'alerts']],
  Testing: [['testing.battery', 'battery']],
};
/** The default tabs as cards with their slots; `typeOf` picks each card's type (today's by default). */
const slotLayout = (typeOf = (s) => slotDef(s).type) => ({
  version: 1,
  tabs: DEFAULT_TAB_DEFS.map((t) => ({
    id: t.name,
    name: t.name,
    widgets: t.columns.flatMap((c) => c.slots.map((s) => ({ id: s.slot, type: typeOf(s.slot), title: s.title, x: 0, y: 0, w: 2, h: 2, config: { slot: s.slot } }))),
  })),
});
/** The 1.9.1 default tabs (generation 3): today's slots and the ones default tabs 2 dropped. */
const gen3Layout = (typeOf = (s, type) => type) => {
  const l = slotLayout((s) => typeOf(s, slotDef(s).type));
  for (const t of l.tabs)
    for (const [slot, type] of GEN3_GONE[t.name] ?? []) t.widgets.push({ id: slot, type: typeOf(slot, type), title: slot, x: 0, y: 0, w: 2, h: 2, config: { slot } });
  return l;
};
const gen2Layout = () => gen3Layout((s, type) => GEN2_TYPE[s] ?? type);

/** What NewDefaultsOffer decides, in its order: the generation action, the robot or file rule, then which offer. */
const offerFor = (rec, sig, layout) =>
  layoutRevAction(rec, sig) !== 'offer' || loadedUntouched(rec, sig) ? null : newDefaultsOfferGen(layout, slotType, rec?.offeredRev);

test('gen 4 offer: an untouched 1.9.1 default layout (gen 3) gets the short new arrangement offer', () => {
  assert.equal(offerFor({ sig: SIG, features: [], gen: 3, offeredRev: 2 }, SIG, gen3Layout()), 4);
  assert.equal(newDefaultsOfferGen(gen3Layout(), slotType, 3), 4);
  // Even with only the dropped Autonomous slots left in it.
  assert.equal(newDefaultsOfferGen(L(W({ slot: 'auto.opMode' })), slotType), 4);
});

test('gen 4 offer: a 1.9.0 default layout (gen 2) gets it too, untouched or edited, also inside a list layout', () => {
  assert.equal(offerFor({ sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 }, SIG, gen2Layout()), 4);
  assert.equal(offerFor({ sig: SIG, features: [], gen: 2 }, EDITED, gen2Layout()), 4);
  // Only the battery types differ: today's Setup tab with a 1.9.0 voltage bar.
  const L2 = slotLayout((s) => (s === 'setup.battery' ? 'voltage' : slotDef(s).type));
  const t = L2.tabs[0];
  t.widgets = [{ ...W(), children: t.widgets }];
  assert.equal(newDefaultsOfferGen(L2, slotType), 4);
});

test('gen 4 offer: none when every slot card already has its slot type; the gen 2 offer for a layout without slots', () => {
  assert.equal(newDefaultsOfferGen(slotLayout(), slotType), null);
  assert.equal(newDefaultsOfferGen({ version: 1, tabs: [] }, slotType), null);
  // A card whose slot no longer exists counts as not current.
  assert.equal(newDefaultsOfferGen(L(W({ slot: 'gone.card' })), slotType), 4);
  // Older layouts (gen 1, imported, or with no record) keep the full "new tabs" offer.
  assert.equal(offerFor({ sig: SIG, features: [] }, SIG, L(W({ topic: 'Robot/Battery' }))), 2);
  assert.equal(offerFor(null, SIG, L(W({ topic: 'Robot/Battery' }))), 2);
  // A layout without slot cards that was already offered the slot tabs (and kept its own) is not asked again.
  assert.equal(offerFor({ sig: SIG, features: [], offeredRev: 2 }, SIG, L(W({ topic: 'Robot/Battery' }))), null);
  assert.equal(newDefaultsOfferGen(L(W({ topic: 'Robot/Battery' })), slotType, 2), null);
  // A slot layout still gets the gen 4 offer after the gen 2 one.
  assert.equal(newDefaultsOfferGen(gen2Layout(), slotType, 2), 4);
});

test('gen 4 offer: a layout exactly as it came from the robot or a file gets none until it is edited (B11)', () => {
  for (const origin of ['robot', 'file']) {
    const rec = { sig: null, features: [], origin, originSig: SIG };
    assert.equal(offerFor(rec, SIG, gen2Layout()), null, origin);
    assert.equal(offerFor(rec, SIG, L(W({ topic: 'Robot/Battery' }))), null, origin);
    // Not marked as offered, so the first load after an edit offers it.
    assert.equal(offerFor(rec, EDITED, gen2Layout()), 4, origin);
  }
});

test('gen 4 offer: declining (Keep my tabs) changes no tab, and the offer never comes back', () => {
  const layout = gen3Layout();
  const before = JSON.stringify(layout);
  const rec = markOffered({ sig: SIG, features: [], gen: 3, offeredRev: 2 });
  assert.equal(offerFor(rec, SIG, layout), null);
  assert.equal(layoutRevAction(rec, SIG), 'none', 'not redrawn either');
  assert.equal(JSON.stringify(layout), before);
  const tsx = readFileSync(new URL('../src/dashboard/NewDefaultsDialog.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /<button type="button" className="btn" onClick=\{onClose\}>\s*Keep my tabs/, 'Keep my tabs only closes the dialog');
  // The page asks newDefaultsOfferGen with today's slot types, after the generation and robot or file checks.
  assert.match(tsx, /if \(loadedUntouched\(rec, sig\)\) return;[\s\S]{0,600}const gen = newDefaultsOfferGen\(l\.layout, \(slot\) => slotDef\(slot\)\?\.type, rec\?\.offeredRev\);\s*if \(gen === null\) return;/);
  assert.match(tsx, /gen === 4\s*\? "Kinetic's default tabs have a new arrangement/);
});

test('freeLayoutName: the base name, else the first free number (names compare without case)', () => {
  assert.equal(freeLayoutName('Kinetic defaults', []), 'Kinetic defaults');
  assert.equal(freeLayoutName('Kinetic defaults', ['default', 'Match']), 'Kinetic defaults');
  assert.equal(freeLayoutName('Kinetic defaults', ['Kinetic defaults']), 'Kinetic defaults 2');
  assert.equal(freeLayoutName('Kinetic defaults', ['kinetic DEFAULTS', 'Kinetic defaults 2']), 'Kinetic defaults 3');
  assert.equal(freeLayoutName('Kinetic defaults', new Set(['Kinetic defaults ', 'Kinetic defaults 3'])), 'Kinetic defaults 2');
});

// ------------------------------------------------------------------------------------------------ the faint grid (user 2026-12-18)

test('Show grid: the user\'s own choice always wins; automatic shows it only while a blank layout is set up and unlocked', () => {
  const setup = { sig: null, features: [], settingUp: true };
  const plain = { sig: null, features: [] };
  for (const rec of [null, plain, setup]) {
    for (const locked of [false, true]) {
      assert.equal(gridShown(true, rec, locked), true, 'on stays on');
      assert.equal(gridShown(false, rec, locked), false, 'off stays off');
    }
  }
  // Automatic (never chosen): hidden for the default tabs, a layout from the robot or a file, and any other layout...
  assert.equal(gridShown(undefined, null, false), false);
  assert.equal(gridShown(undefined, plain, false), false);
  assert.equal(gridShown(undefined, { sig: 'S', features: [], gen: G }, false), false, 'the default tabs');
  assert.equal(gridShown(undefined, { sig: null, features: [], origin: 'robot', originSig: SIG }, false), false, 'from the robot');
  // ...shown while a layout set up from blank is unlocked, and hidden once it is locked.
  assert.equal(gridShown(undefined, setup, false), true);
  assert.equal(gridShown(undefined, setup, true), false);
});

test('Show grid: settingUp is kept by parse and merge, and cleared by naming it with undefined', () => {
  assert.equal(parseLayoutAutoRecord('{"sig":null,"features":[],"settingUp":true}').settingUp, true);
  assert.equal('settingUp' in parseLayoutAutoRecord('{"sig":null,"features":[],"settingUp":"yes"}'), false, 'only true');
  assert.equal('settingUp' in parseLayoutAutoRecord('{"sig":null,"features":[]}'), false);
  const on = mergeLayoutAutoRecord({ sig: 'S', features: ['a'], gen: G, offeredRev: 2 }, { settingUp: true });
  assert.deepEqual(on, { sig: 'S', features: ['a'], gen: G, offeredRev: 2, settingUp: true });
  assert.equal(mergeLayoutAutoRecord(on, { features: ['b'] }).settingUp, true, 'a patch that leaves it out keeps it');
  assert.equal(markOffered(on).settingUp, true, 'and so does the offer');
  const off = mergeLayoutAutoRecord(on, { settingUp: undefined });
  assert.equal('settingUp' in off, false);
  assert.deepEqual(off, { sig: 'S', features: ['a'], gen: G, offeredRev: 2 });
});

test('Show grid: a blank layout starts setup, the first lock ends it, and the defaults or a loaded layout never have it', () => {
  const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  const store = ['layoutTabs', 'layoutWidgets', 'layoutLock'].map((f) => src(`dashboard/${f}.ts`)).join('\n');
  assert.match(store, /if \(get\(\)\.layout\.tabs\.some\(\(t\) => t\.widgets\.length\)\) markSettingUp\(\);\s*commit\(/, 'Clear layout…');
  assert.match(store, /if \(!get\(\)\.layout\.tabs\.length\) markSettingUp\(\);/, 'the first tab of a layout with no tabs');
  assert.match(store, /if \(locked && rec\?\.settingUp\) patchLayoutAutoRecord\(name, \{ settingUp: undefined \}\);/, 'the first lock');
  assert.match(store, /return \[gridShown\(choice, rec, locked\), setChoice\];/);
  const dl = src('dashboard/defaultLayout.ts');
  assert.match(dl, /originSig: undefined,\s*settingUp: undefined,\s*\}\);/, 'the default tabs');
  assert.match(dl, /originSig: layoutSignature\(stored\?\.layout \?\? l\.layout\), settingUp: undefined \}\);/, 'from the robot or a file');
  // The stored setting: unset is automatic (the old default true was never written, so a stored value is a choice).
  const settings = src('dashboard/layoutSettings.ts');
  assert.match(settings, /useAppSetting<boolean \| undefined>\(SHOW_GRID_KEY, undefined\);\s*return \[raw === true \|\| raw === false \? raw : undefined, setRaw\];/);
  // The menu item keeps its words, and its check is what is shown; the lines still brighten while cards are arranged.
  assert.match(src('dashboard/dashMenus.tsx'), /\{ label: 'Show grid', text: 'Show grid', checked: c\.showGrid, onSelect: \(\) => c\.setShowGrid\(!c\.showGrid\) \}/);
  assert.match(readCss('dashboard/dashboard.css'), /\.grid-wrap\.show-grid \.grid-lines,\s*\.grid-wrap\.is-arranging \.grid-lines,/);
});

test('Show grid in Settings: Automatic, On, and Off; Automatic removes the stored choice, so gridShown decides', () => {
  assert.deepEqual([...SHOW_GRID_MODES], ['auto', 'on', 'off']);
  assert.deepEqual(SHOW_GRID_MODES.map((m) => SHOW_GRID_MODE_LABELS[m]), ['Automatic', 'On', 'Off']);
  assert.equal(showGridMode(undefined), 'auto');
  assert.equal(showGridMode(true), 'on');
  assert.equal(showGridMode(false), 'off');
  for (const m of SHOW_GRID_MODES) assert.equal(showGridMode(showGridChoice(m)), m, `${m} round-trips`);
  assert.equal(showGridChoice('auto'), undefined);
  // Automatic: the rules apply again (shown only while a layout set up from blank is unlocked).
  const setup = { sig: null, features: [], settingUp: true };
  assert.equal(gridShown(showGridChoice('auto'), setup, false), true);
  assert.equal(gridShown(showGridChoice('auto'), setup, true), false);
  assert.equal(gridShown(showGridChoice('auto'), null, false), false);
  assert.equal(gridShown(showGridChoice('on'), null, true), true);
  assert.equal(gridShown(showGridChoice('off'), setup, false), false);
});

test('Show grid in Settings: a three-way choice that writes the stored choice; the View menu stays a check', () => {
  const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  const tab = src('pages/settings/AppearanceTab.tsx');
  assert.doesNotMatch(tab, /<Toggle name="Show grid"/);
  assert.match(tab, /const setGridMode = \(m: ShowGridMode\) => setGridChoice\(showGridChoice\(m\)\);/);
  assert.match(tab, /role="radiogroup" aria-labelledby="set-show-grid-label" onKeyDown=\{\(e\) => rovingKeyDown\(e, SHOW_GRID_MODES, gridMode, setGridMode\)\}/);
  assert.match(tab, /\{SHOW_GRID_MODE_LABELS\[m\]\}/);
  // The hook that ends the automatic grid on the first lock still runs in Settings.
  assert.match(tab, /^\s*useShowGrid\(\);$/m);
  // The setter takes undefined (Automatic), which removes the key from the settings file.
  assert.match(src('dashboard/layoutSettings.ts'), /useShowGridChoice\(\): \[boolean \| undefined, \(on: boolean \| undefined\) => void\]/);
});

// ------------------------------------------------------------------------------------------------ File > New layout… (user 2026-12-18)

test('New layout: one empty tab named like a first tab', () => {
  assert.equal(NEW_LAYOUT_NAME, 'New layout');
  assert.equal(FIRST_TAB_NAME, 'Tab 1');
  assert.deepEqual(blankLayout('tab-x'), { version: 1, tabs: [{ id: 'tab-x', name: 'Tab 1', widgets: [] }] });
  assert.notEqual(blankLayout('a').tabs, blankLayout('a').tabs, 'a fresh layout each time');
  // The New tab dialog suggests the same name for the first tab of a layout with no tabs.
  assert.match(readFileSync(new URL('../src/dashboard/TabBar.tsx', import.meta.url), 'utf8'), /initial: `Tab \$\{useLayout\.getState\(\)\.layout\.tabs\.length \+ 1\}`/);
});

test('New layout: its record is set up from blank, the user\'s own, and survives a round trip', () => {
  const rec = newLayoutRecord(['drive', 'imu']);
  assert.deepEqual(rec, { sig: null, features: ['drive', 'imu'], gen: G, offeredRev: G, settingUp: true });
  assert.deepEqual(newLayoutRecord(), { sig: null, features: [], gen: G, offeredRev: G, settingUp: true });
  const feats = ['a'];
  newLayoutRecord(feats).features.push('b');
  assert.deepEqual(feats, ['a'], 'the features are copied');
  // Set up from blank: the grid shows on Automatic until the first lock.
  assert.equal(gridShown(undefined, rec, false), true);
  assert.equal(gridShown(undefined, rec, true), false);
  // Never redrawn, and no "New default tabs" offer, whatever it becomes.
  assert.equal(layoutRevAction(rec, '[["Tab 1","none",[]]]'), 'user');
  assert.equal(newDefaultsOfferGen(blankLayout('t'), () => undefined, rec.offeredRev), null);
  assert.equal(loadedUntouched(rec, SIG), false);
  assert.deepEqual(parseLayoutAutoRecord(JSON.stringify(rec)), rec);
});

test('New layout: the name must be free, without file-name characters', () => {
  assert.equal(layoutNameProblem('Practice', ['default']), null);
  assert.equal(layoutNameProblem('  ', []), 'Type a name.');
  assert.equal(layoutNameProblem('a/b', []), 'Do not use \\ / : * ? " < > or |.');
  assert.equal(layoutNameProblem(' new LAYOUT ', ['New layout']), 'A layout has this name already.');
  assert.equal(freeLayoutName(NEW_LAYOUT_NAME, ['default', 'New layout']), 'New layout 2');
});

test('New layout: File menu and Ctrl+N; stored, recorded, opened unlocked, with a fresh undo history', () => {
  const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  const menus = src('dashboard/dashMenus.tsx');
  const file = menus.slice(menus.indexOf("id: 'file'"), menus.indexOf("id: 'edit'"));
  assert.match(file, /^\s*items: \(\) => \[\s*\{ label: 'New layout…', icon: <DashIcon name="plus" \/>, shortcut: 'Ctrl\+N',[^\n]*onSelect: \(\) => void promptNewLayout\(\) \},/m, 'first in File');
  assert.match(src('dashboard/useDashShortcuts.ts'), /mod === 'newLayout'\) \{\s*e\.preventDefault\(\);\s*void promptNewLayout\(\);/);
  const files = src('dashboard/layoutFiles.ts');
  const prompt = files.slice(files.indexOf('export async function promptNewLayout'), files.indexOf('export async function exportLayoutFile'));
  assert.match(prompt, /initial: freeLayoutName\(NEW_LAYOUT_NAME, taken\),/);
  assert.match(prompt, /validate: \(v\) => layoutNameProblem\(v, taken\),/);
  assert.match(prompt, /taken\.push\(useLayout\.getState\(\)\.name\);/, 'the open layout counts as taken');
  const store = src('dashboard/namedLayouts.ts');
  const fn = store.slice(store.indexOf('export async function newLayout'), store.indexOf('export async function saveLayoutAs'));
  const order = ['if (get().dirty) await saveNow(true);', 'await writeLayout(name, blankLayout(uid(\'tab\')));', 'writeLayoutAutoRecord(name, newLayoutRecord(', 'await switchLayout(name,', 'setLocked(false);'];
  let at = -1;
  for (const step of order) {
    const i = fn.indexOf(step);
    assert.ok(i > at, step);
    at = i;
  }
  // switchLayout starts a fresh undo history, as every layout switch does.
  assert.match(src('dashboard/layoutSaving.ts'), /set\(\{ name, layout, activeTabId: layout\.tabs\[0\]\?\.id \?\? '', undoStack: fit\.grown \? \[raw\] : \[\], redoStack: \[\],/);
});

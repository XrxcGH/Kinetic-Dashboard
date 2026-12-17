// Unit tests for src/dashboard/layoutRev.ts (DEFAULT-TABS-SPEC §8 and §9, U4): which layouts the default layout
// generator may redraw, the one-time "New default tabs" offer, and the generation record that remembers both.  The
// rule under test: a user's layout is never redrawn, and a layout an older generation drew (even an untouched one) is
// never redrawn by the new generator; it is offered the new tabs once per layout name.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYOUT_GEN,
  freeLayoutName,
  layoutHasSlots,
  layoutRevAction,
  loadedUntouched,
  markOffered,
  mergeLayoutAutoRecord,
  newDefaultsOfferGen,
  parseLayoutAutoRecord,
} from '../src/dashboard/layoutRev.ts';
import { DEFAULT_TAB_DEFS, slotDef } from '../src/dashboard/defaultTabDefs.ts';
import { readFileSync } from 'node:fs';

const SIG = '[["Setup","disabled",[]]]';
/** The current generation (3 since 1.9.1: one Battery card on every default tab). */
const G = DEFAULT_LAYOUT_GEN;
const EDITED = '[["Setup","disabled",["moved"]]]';

// ------------------------------------------------------------------------------------------------ layoutRevAction (§8 table)

test('the generation is 3', () => {
  assert.equal(DEFAULT_LAYOUT_GEN, 3);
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

test('gen 3: a layout gen 2 drew (1.4.0 to 1.9.0), untouched or changed, gets the offer once and is never redrawn', () => {
  for (const sig of [SIG, EDITED]) {
    const rec = { sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 };
    assert.equal(layoutRevAction(rec, sig), 'offer');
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

// ------------------------------------------------------------------------------------------------ the gen 3 offer (1.9.1 B9)

/** Today's slot types, as NewDefaultsDialog passes them. */
const slotType = (slot) => slotDef(slot)?.type;
/** The 1.9.0 (generation 2) type of the battery slots: a voltage bar, and a dial on TeleOp. */
const GEN2_TYPE = { 'setup.battery': 'voltage', 'auto.battery': 'voltage', 'testing.battery': 'voltage', 'teleop.battery': 'gauge' };
/** The default tabs as cards with their slots; `typeOf` picks each card's type (today's by default). */
const slotLayout = (typeOf = (s) => slotDef(s).type) => ({
  version: 1,
  tabs: DEFAULT_TAB_DEFS.map((t) => ({
    id: t.name,
    name: t.name,
    widgets: t.columns.flatMap((c) => c.slots.map((s) => ({ id: s.slot, type: typeOf(s.slot), title: s.title, x: 0, y: 0, w: 2, h: 2, config: { slot: s.slot } }))),
  })),
});
const gen2Layout = () => slotLayout((s) => GEN2_TYPE[s] ?? slotDef(s).type);

/** What NewDefaultsOffer decides, in its order: the generation action, the robot or file rule, then which offer. */
const offerFor = (rec, sig, layout) =>
  layoutRevAction(rec, sig) !== 'offer' || loadedUntouched(rec, sig) ? null : newDefaultsOfferGen(layout, slotType, rec?.offeredRev);

test('gen 3 offer: an untouched 1.9.0 default layout (gen 2) gets the short Battery card offer', () => {
  assert.equal(offerFor({ sig: SIG, features: ['camera'], gen: 2, offeredRev: 2 }, SIG, gen2Layout()), 3);
  // Edited too, and with the battery cards inside a list layout.
  assert.equal(offerFor({ sig: SIG, features: [], gen: 2 }, EDITED, gen2Layout()), 3);
  const L2 = gen2Layout();
  const t = L2.tabs[0];
  t.widgets = [{ ...W(), children: t.widgets }];
  assert.equal(newDefaultsOfferGen(L2, slotType), 3);
});

test('gen 3 offer: none when every slot card already has its slot type; the gen 2 offer for a layout without slots', () => {
  assert.equal(newDefaultsOfferGen(slotLayout(), slotType), null);
  assert.equal(newDefaultsOfferGen({ version: 1, tabs: [] }, slotType), null);
  // A card whose slot no longer exists counts as not current.
  assert.equal(newDefaultsOfferGen(L(W({ slot: 'gone.card' })), slotType), 3);
  // Older layouts (gen 1, imported, or with no record) keep the full "new tabs" offer.
  assert.equal(offerFor({ sig: SIG, features: [] }, SIG, L(W({ topic: 'Robot/Battery' }))), 2);
  assert.equal(offerFor(null, SIG, L(W({ topic: 'Robot/Battery' }))), 2);
  // A layout without slot cards that was already offered the slot tabs (and kept its own) is not asked again.
  assert.equal(offerFor({ sig: SIG, features: [], offeredRev: 2 }, SIG, L(W({ topic: 'Robot/Battery' }))), null);
  assert.equal(newDefaultsOfferGen(L(W({ topic: 'Robot/Battery' })), slotType, 2), null);
  // A slot layout still gets the gen 3 offer after the gen 2 one.
  assert.equal(newDefaultsOfferGen(gen2Layout(), slotType, 2), 3);
});

test('gen 3 offer: a layout exactly as it came from the robot or a file gets none until it is edited (B11)', () => {
  for (const origin of ['robot', 'file']) {
    const rec = { sig: null, features: [], origin, originSig: SIG };
    assert.equal(offerFor(rec, SIG, gen2Layout()), null, origin);
    assert.equal(offerFor(rec, SIG, L(W({ topic: 'Robot/Battery' }))), null, origin);
    // Not marked as offered, so the first load after an edit offers it.
    assert.equal(offerFor(rec, EDITED, gen2Layout()), 3, origin);
  }
});

test('gen 3 offer: declining (Keep my tabs) changes no tab, and the offer never comes back', () => {
  const layout = gen2Layout();
  const before = JSON.stringify(layout);
  const rec = markOffered({ sig: SIG, features: [], gen: 2, offeredRev: 2 });
  assert.equal(offerFor(rec, SIG, layout), null);
  assert.equal(layoutRevAction(rec, SIG), 'none', 'not redrawn either');
  assert.equal(JSON.stringify(layout), before);
  const tsx = readFileSync(new URL('../src/dashboard/NewDefaultsDialog.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /<button type="button" className="btn" onClick=\{onClose\}>\s*Keep my tabs/, 'Keep my tabs only closes the dialog');
  // The page asks newDefaultsOfferGen with today's slot types, after the generation and robot or file checks.
  assert.match(tsx, /if \(loadedUntouched\(rec, sig\)\) return;[\s\S]{0,600}const gen = newDefaultsOfferGen\(l\.layout, \(slot\) => slotDef\(slot\)\?\.type, rec\?\.offeredRev\);\s*if \(gen === null\) return;/);
  assert.match(tsx, /gen === 3\s*\? "Kinetic's default tabs now have one Battery card/);
});

test('freeLayoutName: the base name, else the first free number (names compare without case)', () => {
  assert.equal(freeLayoutName('Kinetic defaults', []), 'Kinetic defaults');
  assert.equal(freeLayoutName('Kinetic defaults', ['default', 'Match']), 'Kinetic defaults');
  assert.equal(freeLayoutName('Kinetic defaults', ['Kinetic defaults']), 'Kinetic defaults 2');
  assert.equal(freeLayoutName('Kinetic defaults', ['kinetic DEFAULTS', 'Kinetic defaults 2']), 'Kinetic defaults 3');
  assert.equal(freeLayoutName('Kinetic defaults', new Set(['Kinetic defaults ', 'Kinetic defaults 3'])), 'Kinetic defaults 2');
});

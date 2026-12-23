// Custom season editor tests (item 11 S25, PRACTICE-MATCH-SPEC T22): edit a copy of the shipped BIOBUZZ pack, change a
// ranking point threshold, validation errors carry their paths (and land on the editor's fields), and the shipped pack
// is untouched (the file on disk, the store's shipped entry, and the source object).  Paths, the copy id, and the
// threshold values are pinned.  src/lib/season.ts is loaded as it is through ./seasonHooks.mjs (browser fallback:
// saved packs go to localStorage, as seasons.write does in the desktop app).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './seasonHooks.mjs';
import { decodePack, ultimateGoalPack } from './packs.mjs';

const E = await import('../../src/practice/seasonEdit.ts');
const S = await import('../../src/lib/season.ts');
const { presetZoneIds } = await import('../../src/field/presets/index.ts');

const PACK_URL = new URL('../../shared/seasons/ftc-2026-biobuzz.season.json', import.meta.url);
const shippedText = readFileSync(PACK_URL, 'utf8');
const SHIPPED_IDS = ['ftc-2026-biobuzz'];
const opts = { zonesFor: presetZoneIds };

/** Freezes every object and list, so a test fails if anything writes into the source. */
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const pollinatorIndex = (raw) => raw.rankingPoints.findIndex((r) => r.id === 'pollinator1');

test('paths: parse, read, and set without changing the input', () => {
  assert.deepEqual(E.parsePath('rankingPoints[1].threshold.default'), ['rankingPoints', 1, 'threshold', 'default']);
  assert.deepEqual(E.parsePath('id'), ['id']);
  for (const bad of ['', '.id', 'id.', 'a[1', 'a..b', '[0]', 'a[x]', 'a b']) assert.throws(() => E.parsePath(bad), /Bad path/, bad);
  const src = deepFreeze({ a: { b: [{ c: 1 }, { c: 2 }] }, keep: { x: 1 } });
  const next = E.setAt(src, 'a.b[1].c', 5);
  assert.equal(E.getAt(next, 'a.b[1].c'), 5);
  assert.equal(E.getAt(src, 'a.b[1].c'), 2, 'the source is unchanged');
  assert.equal(next.keep, src.keep, 'objects off the path are shared, not copied');
  assert.equal(next.a.b[0], src.a.b[0]);
  assert.equal(E.getAt(next, 'a.missing.c'), undefined);
  assert.deepEqual(E.setAt(src, 'keep.x', undefined).keep, {}, 'undefined removes the key');
  assert.deepEqual(E.setAt(src, 'keep.y', 2).keep, { x: 1, y: 2 }, 'a missing last key is added');
  assert.throws(() => E.setAt(src, 'nope.x', 1), /Nothing at nope\.x/);
  assert.throws(() => E.setAt(src, 'a.b[2].c', 1), /Nothing at/);
});

test('copy ids: free, valid, and at most 64 characters', () => {
  assert.equal(E.copyId('ftc-2026-biobuzz', ['ftc-2026-biobuzz']), 'ftc-2026-biobuzz-copy');
  assert.equal(E.copyId('ftc-2026-biobuzz', ['ftc-2026-biobuzz-copy']), 'ftc-2026-biobuzz-copy-2');
  assert.equal(E.copyId('ftc-2026-biobuzz-copy', ['ftc-2026-biobuzz-copy']), 'ftc-2026-biobuzz-copy-2', 'a copy of a copy counts on');
  const long = E.copyId('a'.repeat(80), []);
  assert.equal(long.length, 64);
  assert.match(long, /^a+-copy$/);
  assert.equal(E.copyId('Not An Id', []), 'season-copy');
  assert.equal(E.copyName('BIOBUZZ'), 'Custom BIOBUZZ');
  assert.equal(E.copyName('Custom BIOBUZZ'), 'Custom BIOBUZZ');
});

test('edit a copy of BIOBUZZ and change a threshold', () => {
  const start = E.startEdit(shippedText, 'shipped', SHIPPED_IDS);
  assert.equal(start.copied, true);
  assert.equal(start.raw.id, 'ftc-2026-biobuzz-copy');
  assert.equal(start.raw.name, 'Custom BIOBUZZ');
  const i = pollinatorIndex(start.raw);
  assert.ok(i >= 0);
  const path = `rankingPoints[${i}].threshold.default`;
  assert.equal(E.getAt(start.raw, path), 4, 'the shipped POLLINATOR 1 threshold');

  // The editor lists the threshold as a field (an empty one means "to be announced").
  const groups = E.editFields(start.raw);
  const hit = E.findField(groups, path);
  assert.ok(hit, 'the threshold is a field');
  assert.equal(hit.row.label, 'POLLINATOR 1');
  assert.equal(hit.field.label, 'Threshold');
  assert.equal(hit.field.nullable, true);
  assert.equal(E.fieldText(start.raw, hit.field), '4');
  assert.equal(E.fieldText(start.raw, E.findField(groups, `rankingPoints[${i}].threshold.championship`).field), '', 'null shows empty');

  const edited = E.setAt(start.raw, path, E.fieldValue(hit.field, '5'));
  const v = E.checkEdited(edited, SHIPPED_IDS, opts);
  assert.deepEqual(v.errors, []);
  assert.equal(v.pack.id, 'ftc-2026-biobuzz-copy');
  assert.equal(v.pack.rankingPoints.find((r) => r.id === 'pollinator1').threshold.default, 5);
  assert.equal(E.getAt(start.raw, path), 4, 'the start of the edit is unchanged');
  // Everything else is the shipped pack as written (notes and unknown keys kept).
  const shipped = JSON.parse(shippedText);
  const back = { ...E.setAt(edited, path, 4), id: shipped.id, name: shipped.name };
  assert.equal(E.packText(back), `${JSON.stringify(shipped, null, 2)}\n`);
  // An empty threshold stores null ("to be announced"), which is valid.
  assert.deepEqual(E.checkEdited(E.setAt(edited, path, E.fieldValue(hit.field, '')), SHIPPED_IDS, opts).errors, []);
});

test('validation errors carry their paths and land on the fields', () => {
  const { raw } = E.startEdit(shippedText, 'shipped', SHIPPED_IDS);
  const groups = E.editFields(raw);
  const field = (p) => E.findField(groups, p).field;
  const rp = pollinatorIndex(raw);
  const cue = raw.cues.findIndex((c) => c.id === 'final20');
  let bad = raw;
  bad = E.setAt(bad, 'periods[0].seconds', E.fieldValue(field('periods[0].seconds'), '')); // required number left empty
  bad = E.setAt(bad, `cues[${cue}].remainingS`, E.fieldValue(field(`cues[${cue}].remainingS`), '500')); // longer than TELEOP
  bad = E.setAt(bad, `rankingPoints[${rp}].threshold.default`, E.fieldValue(field(`rankingPoints[${rp}].threshold.default`), '-1'));
  bad = E.setAt(bad, 'fouls.major', E.fieldValue(field('fouls.major'), 'abc'));
  bad = E.setAt(bad, 'name', E.fieldValue(field('name'), '   '));
  const v = E.checkEdited(bad, SHIPPED_IDS, opts);
  assert.equal(v.pack, null, 'a pack with errors cannot be saved');
  const paths = v.errors.map((e) => e.path);
  for (const p of ['periods[0].seconds', `cues[${cue}].remainingS`, `rankingPoints[${rp}].threshold.default`, 'fouls.major', 'name']) {
    assert.ok(paths.includes(p), `an error at ${p} (got ${paths.join(', ')})`);
    assert.ok(E.findField(groups, p), `${p} is a field the editor shows`);
    assert.ok(E.errorsAt(v.errors, p).length >= 1);
  }
  const cueErr = E.errorsAt(v.errors, `cues[${cue}].remainingS`)[0];
  assert.match(cueErr.message, /longer than the teleop period \(120 s\)/);
  assert.match(cueErr.fix, /from 0 to 120/);
  for (const e of v.errors) assert.ok(e.message && e.fix, `every error has a message and a fix (${e.path})`);

  // The id: never a shipped pack's id, the validator's grammar, and a file name seasons.write accepts.
  const same = E.checkEdited(E.setAt(raw, 'id', 'ftc-2026-biobuzz'), SHIPPED_IDS, opts);
  assert.equal(same.pack, null);
  assert.deepEqual(same.errors.map((e) => e.path), ['id']);
  assert.match(same.errors[0].message, /ships a pack with the id "ftc-2026-biobuzz"/);
  assert.match(same.errors[0].fix, /"ftc-2026-biobuzz-copy"/);
  assert.deepEqual(E.checkEdited(E.setAt(raw, 'id', 'My Pack'), SHIPPED_IDS, opts).errors.map((e) => e.path), ['id']);
  const long = E.checkEdited(E.setAt(raw, 'id', 'a'.repeat(65)), SHIPPED_IDS, opts);
  assert.deepEqual(long.errors.map((e) => e.path), ['id']);
  assert.match(long.errors[0].fix, /at most 64/);
  assert.equal(E.fieldValue(field('id'), '  my-pack  '), 'my-pack', 'the id is trimmed');
  // An optional field left empty removes its key; it is not an error.
  const noTu = E.setAt(raw, 'source.teamUpdatesThrough', E.fieldValue(field('source.teamUpdatesThrough'), ''));
  assert.equal('teamUpdatesThrough' in noTu.source, false);
  assert.deepEqual(E.checkEdited(noTu, SHIPPED_IDS, opts).errors, []);
});

test('the shipped pack is untouched: the file, the store, and the source object', async () => {
  const before = readFileSync(PACK_URL, 'utf8');
  const entry = S.useSeason.getState().shipped[0];
  assert.equal(entry.origin, 'shipped');
  const entryText = entry.text;
  const source = deepFreeze(JSON.parse(entry.text));
  const start = E.startEdit(entry.text, entry.origin, SHIPPED_IDS);
  const i = pollinatorIndex(start.raw);
  const edited = E.setAt(start.raw, `rankingPoints[${i}].threshold.default`, 6);
  assert.equal(source.rankingPoints[i].threshold.default, 4);

  // Save as the dialog does: through saveImportedSeason (seasons.write in the desktop app).
  const saved = S.parseSeasonText(E.packText(edited), 'imported', edited.id);
  assert.deepEqual(saved.errors, []);
  await S.saveImportedSeason(saved);
  const stored = JSON.parse(localStorage.getItem(S.SEASON_LS_KEY));
  assert.deepEqual(Object.keys(stored), ['ftc-2026-biobuzz-copy'], 'saved under the copy id only');
  assert.equal(JSON.parse(stored['ftc-2026-biobuzz-copy']).rankingPoints[i].threshold.default, 6);

  const st = S.useSeason.getState();
  assert.equal(st.shipped[0].text, entryText, 'the shipped entry is unchanged');
  assert.equal(st.shipped[0].pack.rankingPoints[i].threshold.default, 4);
  assert.equal(st.imported.find((e) => e.id === 'ftc-2026-biobuzz-copy').pack.rankingPoints[i].threshold.default, 6);
  assert.equal(readFileSync(PACK_URL, 'utf8'), before, 'the shipped file on disk is unchanged');

  // Editing the saved copy again edits it in place (it is the user's own file), under the same id.
  const again = E.startEdit(stored['ftc-2026-biobuzz-copy'], 'imported', ['ftc-2026-biobuzz', 'ftc-2026-biobuzz-copy']);
  assert.equal(again.copied, false);
  assert.equal(again.raw.id, 'ftc-2026-biobuzz-copy');
  assert.equal(again.raw.name, 'Custom BIOBUZZ');
  assert.deepEqual(E.checkEdited(again.raw, SHIPPED_IDS, opts).errors, []);
  localStorage.removeItem(S.SEASON_LS_KEY);
  await S.loadImportedSeasons(true);
});

test('any season: the fields follow the pack (DECODE and Ultimate Goal fixtures)', () => {
  for (const pack of [decodePack(), ultimateGoalPack()]) {
    const groups = E.editFields(pack);
    const ids = groups.map((g) => g.id);
    assert.ok(ids.includes('pack') && ids.includes('timing') && ids.includes('scoring'), `${pack.id}: ${ids.join(', ')}`);
    for (const g of groups) {
      for (const row of g.rows) {
        assert.ok(row.label.trim(), `${pack.id} ${row.id} has a label`);
        for (const f of row.fields) {
          if (!f.optional) assert.notEqual(E.getAt(pack, f.path), undefined, `${pack.id} ${f.path} exists`);
          assert.match(E.fieldDomId(f.path), /^season-edit-[A-Za-z0-9-]+$/);
        }
      }
    }
    const periodRows = groups.find((g) => g.id === 'timing').rows.filter((r) => r.id.startsWith('periods['));
    assert.equal(periodRows.length, pack.periods.length);
  }
  assert.deepEqual(E.editFields(null).map((g) => g.id), ['pack'], 'a broken file still offers its name and id');
});

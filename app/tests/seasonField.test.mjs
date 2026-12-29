// The field drawing without a choice by the team follows the active season (lib/season.ts useFieldDefaults), in a real DOM:
// the 3D Field panels, the Field card's size, and Settings.  Synthetic packs; run through the memory guard.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP, HELLO, setupDom } from './solo/dom.mjs';
import { biobuzzPack } from './practice/packs.mjs';

/** Another season: a pack with its own field, no tag layout, and nothing of BIOBUZZ. */
const other = (id, fieldPreset) => {
  const raw = { ...biobuzzPack(), id, name: 'Other', fieldPreset };
  delete raw.tagLayout;
  delete raw.activeFrom;
  delete raw.activeTo;
  if (fieldPreset === undefined) delete raw.fieldPreset;
  return raw;
};
const PACKS = { plainseason: other('plainseason', 'plain'), newseason: other('newseason', 'not-in-kinetic'), nofield: other('nofield', undefined) };
const BIOBUZZ_WORDS = /HIVE|FLOWER|GARDEN|LOADING|BIOBUZZ|(red|blue) aim point|nearest tag/i;

let D;
let M;
let used;
before(async () => {
  D = await setupDom(
    'seasonfield',
    [
      `export { setAppSetting } from './src/lib/appSettings.ts';`,
      `export { useFieldDefaults, useSeason, activeSeason, seasonTagLayoutId } from './src/lib/season.ts';`,
      `export { seasonFieldPreset } from './src/field/presets/index.ts';`,
      `export { fieldScene3d, field3dPreset } from './src/field/3d/fieldModel.ts';`,
      `export { useMeasureView } from './src/field/3d/measureObjects.ts';`,
      `export { usePoiStore } from './src/field/3d/poiStore.ts';`,
      `export { useDisplayFrame } from './src/widgets/special/useDisplayFrame.ts';`,
      `export { useResolvedFieldConfig } from './src/widgets/special/fieldTopics.ts';`,
      `export { FIELD_DEFAULTS } from './src/widgets/special/fieldConfig.ts';`,
      `export { default as MeasurePanel } from './src/pages/field3d/MeasurePanel.tsx';`,
      `export { default as CameraCheckPanel } from './src/pages/field3d/CameraCheckPanel.tsx';`,
      `export { ProjectTab } from './src/pages/settings/ProjectTab.tsx';`,
      `export { seasonTags, savedTags } from './src/lib/season.ts';`,
      `export { tagSizeIn } from './src/components/cameraOverlay.tsx';`,
      `export { CameraSettings } from './src/widgets/special/CameraSettings.tsx';`,
      `export { openTagMapEditor } from './src/pages/vision/TagMapEditor.tsx';`,
      `export { openAccuracyTest } from './src/pages/vision/AccuracyTest.tsx';`,
    ],
    {
      beforeLoad: (win) => {
        globalThis.devicePixelRatio = 1;
        globalThis.MutationObserver = win.MutationObserver;
        win.HTMLCanvasElement.prototype.getContext = () => null;
        win.CSS = globalThis.CSS = { escape: (s) => s };
        win.localStorage.setItem('kinetic.seasons.user', JSON.stringify(Object.fromEntries(Object.entries(PACKS).map(([k, v]) => [k, JSON.stringify(v)]))));
      },
    },
  );
  M = D.M;
  const sock = D.connect();
  await M.act(async () => {
    sock.deliver(HELLO);
    sock.deliver({ t: 'topics', topics: [{ name: 'Field/Robot', type: 'double[]', kind: 'pose', writable: false, meta: { frame: 'pedro' } }] });
    sock.deliver({ t: 'values', ts: 1000, v: { 'Field/Robot': [72, 24, Math.PI / 2] } });
    M.usePoiStore.setState({
      pois: [{ id: 'cam', name: 'Cam', type: 'camera', xIn: 0, yIn: 0, zIn: 12, yawDeg: 0, pitchDeg: 10, rollDeg: 0, visible: true, notes: '', camera: { hfovDeg: 100, vfovDeg: 80, resolution: [640, 480] } }],
    });
  });
});
after(() => D?.cleanup());

const wait = (ms = 400) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const use = async (season, preset) => {
  await M.act(async () => {
    void M.setAppSetting('season.active', season);
    void M.setAppSetting('fieldDefaults', preset ? { preset } : {});
  });
};
function Probe() {
  used = { app: M.useFieldDefaults(), size: M.useDisplayFrame().size, card: M.useResolvedFieldConfig(M.FIELD_DEFAULTS).preset, own: M.useResolvedFieldConfig({ ...M.FIELD_DEFAULTS, preset: 'plain' }).preset };
  return null;
}
/** Mounts the panels and gives their text, the select in Settings, and what the hooks said. */
async function look() {
  const ctx = { layers: [], setLayer() {}, robot: { kind: 'box', name: '', loading: false, fallback: '' }, setRobotModel: async () => {}, camera: null };
  const p = await D.mount(
    M.createElement('div', null, M.createElement(Probe), M.createElement(M.MeasurePanel, { ctx }), M.createElement(M.CameraCheckPanel, { ctx }), M.createElement(M.ProjectTab)),
  );
  await wait();
  const $ = (s) => p.host.querySelector(s);
  const out = {
    ...used,
    measure: $('[data-ms]').textContent,
    camera: $('[data-cc]').textContent,
    cameraTags: p.host.querySelectorAll('[data-cc-row]').length,
    select: $('#set-field-preset').value,
    layout: M.seasonTagLayoutId(M.activeSeason().pack, used.app.preset),
  };
  await p.unmount();
  return out;
}

test('the rule: the pack\'s own field, plain tiles when it has none Kinetic knows, BIOBUZZ with no pack', () => {
  assert.equal(M.seasonFieldPreset({ fieldPreset: 'biobuzz-2026' }), 'biobuzz-2026');
  assert.equal(M.seasonFieldPreset({ fieldPreset: 'plain' }), 'plain');
  assert.equal(M.seasonFieldPreset({ fieldPreset: 'not-in-kinetic' }), 'plain');
  assert.equal(M.seasonFieldPreset({}), 'plain');
  assert.equal(M.seasonFieldPreset(null), 'biobuzz-2026');
});

test('the BIOBUZZ season and no season rules: the BIOBUZZ field, its size, its targets, and its tags, as before', async () => {
  for (const season of [undefined, 'ftc-2026-biobuzz', 'none']) {
    await use(season);
    const r = await look();
    const name = String(season);
    assert.deepEqual([r.app.preset, r.card, r.select, r.layout], ['biobuzz-2026', 'biobuzz-2026', 'biobuzz-2026', 'biobuzz'], name);
    assert.equal(r.size, 141.348, name);
    assert.match(r.measure, /Red aim point.*Blue aim point/, name);
    assert.match(r.measure, /Nearest tag/, name);
    assert.ok(r.cameraTags > 0, name);
  }
});

test('another season with plain tiles, an unknown field, or none: no BIOBUZZ tag, HIVE, or FLOWER in 3D Field, Measure, or Camera check', async () => {
  for (const season of Object.keys(PACKS)) {
    await use(season);
    const r = await look();
    assert.equal(M.activeSeason().pack?.id, season);
    assert.deepEqual([r.app.preset, r.card, r.select, r.layout], ['plain', 'plain', 'plain', undefined], season);
    assert.doesNotMatch(r.measure, BIOBUZZ_WORDS, season);
    assert.doesNotMatch(r.measure, /Tag \d/, season);
    assert.equal(r.cameraTags, 0, season);
    assert.doesNotMatch(r.camera, BIOBUZZ_WORDS, season);
    const scene = M.fieldScene3d(r.app.preset, 'pedro');
    assert.equal(scene.primitives.some((x) => x.kind === 'tag'), false, season);
    assert.doesNotMatch(JSON.stringify(scene.primitives), BIOBUZZ_WORDS, season);
  }
});

// -------------------------------------------------------------------------------- tags the team measured

const KEY = 'kinetic.tagMap.teamTags';
const mine = (id, x = 10) => ({ id, name: `Mine ${id}`, family: 'tag36h11', size: 3, x, y: 20, z: 6, yawDeg: 90, tiltDeg: 0 });
const save = (lists) => D.win.localStorage.setItem(KEY, JSON.stringify(lists));
const saved = () => JSON.parse(D.win.localStorage.getItem(KEY));
const doc = () => D.win.document;
const ids = () => M.seasonTags(M.activeSeason().pack, M.seasonFieldPreset(M.activeSeason().pack)).tags.map((t) => t.id);
const button = (text) => [...doc().querySelectorAll('.modal button')].find((b) => b.textContent.trim() === text);
const layoutPicks = () => [...doc().querySelectorAll('.modal select')].filter((s) => [...s.options].some((o) => o.value === 'decode'));
const closeAll = () => M.act(async () => [...doc().querySelectorAll('.modal [aria-label="Close"]')].forEach((b) => b.click()));

test('tags measured for DECODE are offered in a season without a layout, by name, and show everywhere once they are taken over', async () => {
  const wall = [[-60, 0, 0], [60, 0, 180], [0, -60, 90], [0, 60, -90]].map(([x, y, yawDeg], i) => ({ ...mine(41 + i), x, y, yawDeg }));
  const lists = { decode: wall, biobuzz: [mine(30)] };
  save(lists);
  await use('plainseason');
  assert.deepEqual(ids(), [], 'not taken over silently');
  assert.doesNotMatch((await look()).measure, /Tag \d/);
  await M.act(async () => M.openTagMapEditor());
  await wait();
  assert.match(doc().body.textContent, /4 tags you measured are saved under DECODE \(2025-2026\)\./);
  assert.match(doc().body.textContent, /1 tag you measured is saved under BIOBUZZ \(2026-2027\)\./);
  assert.deepEqual(saved(), lists, 'looking changes nothing');
  await M.act(async () => button('Use here, too').click());
  await closeAll();
  assert.deepEqual({ decode: saved().decode, biobuzz: saved().biobuzz }, lists, 'the stored lists stay as they were');
  const r = await look();
  assert.match(r.measure, /Tag 4\dNearest tag/);
  assert.doesNotMatch(r.measure, /Tag (30|20|24)/);
  assert.ok(r.cameraTags > 0);
  await M.act(async () => (M.openTagMapEditor(), M.openAccuracyTest()));
  await wait();
  assert.deepEqual(layoutPicks().map((s) => s.selectedOptions[0].textContent), ['My own tags', 'My own tags']);
  assert.match(doc().body.textContent, /Tag 41: x -60/);
  assert.ok([...doc().querySelectorAll('.modal option')].some((o) => o.textContent.trim() === 'Tag 41'), 'the accuracy test offers it');
  await closeAll();
});

test('when a season gets a layout later, its own tags stay reachable and stored', async () => {
  const lists = { 'own:plainseason': [mine(41), mine(42)], decode: [mine(42, 5)] };
  save(lists);
  await use('plainseason');
  const before = M.useSeason.getState().imported;
  await M.act(async () => M.useSeason.setState({ imported: before.map((e) => (e.id === 'plainseason' ? { ...e, pack: { ...e.pack, tagLayout: 'decode' } } : e)) }));
  await M.act(async () => M.openTagMapEditor());
  await wait();
  const pick = () => layoutPicks()[0];
  assert.equal(pick().value, 'decode');
  assert.match(doc().body.textContent, /1 more tag you measured is saved under My own tags\./);
  await M.act(async () => button('Use here, too').click());
  assert.deepEqual(saved().decode, [mine(42, 5), mine(41)], 'a tag that is there already is not replaced');
  assert.deepEqual(saved()['own:plainseason'], lists['own:plainseason']);
  assert.ok(ids().includes(41));
  // The other position of tag 42 is still there to look at.
  await M.act(async () => {
    pick().value = 'own:plainseason';
    pick().dispatchEvent(new D.win.Event('change', { bubbles: true }));
  });
  assert.match(doc().body.textContent, /Tag 42: x 10/);
  await closeAll();
  save({ decode: [mine(41)] });
  await M.act(async () => M.openTagMapEditor());
  await wait();
  assert.equal([...pick().options].some((o) => o.value.startsWith('own:')), false, 'no empty list to pick');
  await closeAll();
  await M.act(async () => M.useSeason.setState({ imported: before }));
});

test('the Camera card reads tag sizes with the measured tags, and its settings name them', async () => {
  save({ 'own:plainseason': [mine(35)], decode: [mine(20)] });
  await use('plainseason');
  const own = `own:plainseason`;
  assert.equal(M.tagSizeIn(M.savedTags(own), 35), 3);
  assert.equal(M.tagSizeIn(M.savedTags(own), 20), undefined);
  assert.equal(M.tagSizeIn(M.savedTags('decode'), 20), 3);
  const text = async () => {
    const p = await D.mount(M.createElement(M.CameraSettings, { config: {}, setConfig() {} }));
    const t = p.host.querySelector('[aria-label="Tag layout"]').options[0].textContent;
    await p.unmount();
    return t;
  };
  assert.equal(await text(), 'Automatic (My own tags)');
  save({ decode: [mine(20)] });
  assert.equal(await text(), 'Automatic');
  const src = fs.readFileSync(path.join(APP, 'src/widgets/special/useCameraOverlay.ts'), 'utf8');
  assert.match(src, /savedTags\(resolveTagLayoutId\(config\.tagLayout, seasonTagList\(/);
});

test('a tag added in the Tag map is there again, and in 3D Field; tags saved under a layout can be taken over', async () => {
  const before = { decode: [mine(1)], biobuzz: [mine(30), mine(1, 5)] };
  save(before);
  await use('plainseason');
  await M.act(async () => M.openTagMapEditor());
  await wait();
  await M.act(async () => button('Add tag').click());
  assert.doesNotMatch(doc().body.textContent, /saved under DECODE/, 'tag 1 is in the list now');
  assert.match(doc().body.textContent, /1 more tag you measured is saved under BIOBUZZ/);
  await M.act(async () => button('Use here, too').click());
  assert.equal(button('Use here, too'), undefined);
  await closeAll();
  assert.deepEqual(ids(), [1, 30]);
  assert.deepEqual({ decode: saved().decode, biobuzz: saved().biobuzz }, before, 'the stored lists stay as they were');
  await M.act(async () => M.openTagMapEditor());
  await wait();
  assert.equal(doc().querySelectorAll('.modal [aria-label^="Remove tag"]').length, 2);
  for (let i = 0; i < 2; i++) await M.act(async () => doc().querySelector('.modal [aria-label^="Remove tag"]').click());
  await closeAll();
  assert.deepEqual(ids(), [], 'removed tags do not come back from the old list');
  await use('newseason');
  save({ ...saved(), 'own:newseason': [mine(43)] });
  assert.deepEqual(ids(), [43], 'each season has its own list');
});

test('the BIOBUZZ season keeps its own list and layout, and never reads another one', async () => {
  save({ decode: [mine(41)], biobuzz: [mine(30)], 'own:none': [mine(43)] });
  for (const season of ['ftc-2026-biobuzz', 'none']) {
    await use(season);
    assert.ok(ids().includes(30) && !ids().includes(41) && !ids().includes(43), season);
  }
  save({ decode: [mine(41)] });
  assert.ok(!ids().includes(41));
  D.win.localStorage.removeItem(KEY);
});

test('a choice by the team always wins, and a card\'s own choice wins over both', async () => {
  await use('plainseason', 'biobuzz-2026');
  const r = await look();
  assert.deepEqual([r.app.preset, r.card, r.select, r.own], ['biobuzz-2026', 'biobuzz-2026', 'biobuzz-2026', 'plain']);
  await use('ftc-2026-biobuzz', 'plain');
  const q = await look();
  assert.deepEqual([q.app.preset, q.card, q.select], ['plain', 'plain', 'plain']);
  assert.doesNotMatch(q.measure, BIOBUZZ_WORDS);
});

test('one helper for all fields: only Settings and the shot log read the setting without the season', () => {
  const found = [];
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(d.name) && /useFieldAppDefaults\(\)|\?\? DEFAULT_FIELD_PRESET/.test(fs.readFileSync(p, 'utf8'))) found.push(path.relative(path.join(APP, 'src'), p).replace(/\\/g, '/'));
    }
  };
  walk(path.join(APP, 'src'));
  // ShotSession.tsx reads the frame and the robot size only; the two pure modules have no season to ask.
  assert.deepEqual(found.sort(), ['field/presets/index.ts', 'lib/appSettings.ts', 'lib/season.ts', 'pages/settings/ProjectTab.tsx', 'pages/shooter/ShotSession.tsx', 'widgets/special/fieldConfig.ts']);
});

test('Tag map: the line about field poses fits one tag and more', async () => {
  const line = async (tags) => {
    save({ 'own:plainseason': tags });
    await use('plainseason');
    await M.act(async () => M.openTagMapEditor());
    await wait();
    const text = doc().body.textContent;
    await closeAll();
    return text;
  };
  const one = await line([mine(41)]);
  assert.match(one, /The tag has a field pose\./);
  assert.doesNotMatch(one, /All 1 tags/);
  assert.match(await line([mine(41), mine(42)]), /All 2 tags have a field pose\./);
});

test('Measure: a heading typed by hand near 180° never reads -180', async () => {
  const read = async (deg) => {
    await M.act(async () => M.useMeasureView.setState({ mode: 'manual', manual: { x: 72, y: 72, heading: (deg * Math.PI) / 180 } }));
    const p = await D.mount(M.createElement(M.MeasurePanel, { ctx: { layers: [], setLayer() {}, robot: { kind: 'box', name: '', loading: false, fallback: '' }, setRobotModel: async () => {}, camera: null } }));
    await wait(50);
    const v = p.host.querySelector('[data-ms-num="heading"]').value;
    await p.unmount();
    return v;
  };
  const all = [];
  for (const d of [-179.98, 179.98, -89.98, 89.98, -90.02, 90.02, -0.02, 0.02]) all.push(await read(d));
  assert.ok(all.includes('180'), all.join(', '));
  assert.equal(all.includes('-180'), false, all.join(', '));
});

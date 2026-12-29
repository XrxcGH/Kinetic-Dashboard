// 3D Field: Align and save takes each model Import CAD shows, however fast the view shows it. The view below answers as
// Field3dScene's setRobot does for a model without textures: `loading` and the shown model land in one React render.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setupDom } from '../solo/dom.mjs';

const DIR = '/data/cad-preview';
const files = new Map();
let D;
let M;
let picked = '';
let importReply = async () => ({ status: 'ok' });
let previewReadable = true;
let viewFails = false;
let serial = 0;

const answers = {
  'app.info': () => ({ userDataDir: '/data' }),
  'dialog.openFile': () => picked,
  'fs.stat': () => ({ size: 10 }),
  'fs.exists': (p) => files.has(p),
  'fs.writeText': (p, t) => void files.set(p, t),
  'fs.writeBinary': (p, b) => void files.set(p, b),
  'fs.readText': (p) => files.get(p),
  'fs.readBinary': (p) => {
    const b = files.get(p);
    if (!b) throw new Error('no file');
    return b;
  },
  'cad.import': async () => ({ triangles: 12, originalTriangles: 12, parts: [], fromCache: false, key: 'k', ...(await importReply()) }),
  'cad.export': () => {
    files.set(`${DIR}/preview.glb`, new Uint8Array(100).fill(++serial));
    return { status: 'ok', glbPath: `${DIR}/preview.glb`, jsonPath: `${DIR}/robot3d.json` };
  },
  'cad.cacheInfo': () => ({ entries: [] }),
};

before(async () => {
  D = await setupDom('alignimport', [
    `export { default as AlignSavePanel } from './src/pages/field3d/AlignStep.tsx';`,
    `export { default as ImportCadPanel } from './src/pages/field3d/ImportDialog.tsx';`,
    `export { useModelStore } from './src/field/3d/modelStore.ts';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
    `export { useState, useRef } from 'react';`,
  ], {
    beforeLoad: (win) => {
      win.kineticNative = { on: () => () => {}, invoke: async (channel, ...a) => answers[channel]?.(...a) ?? null };
    },
  });
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms = 80) => M.act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const $ = (s) => D.win.document.querySelector(s);
/** Waits until the import has ended (its dialog has no Cancel import button left). */
const ended = async () => {
  for (let i = 0; i < 100 && ($('[data-imp-cancel]') || i === 0); i++) await wait();
};
const press = async (s) => {
  await M.act(async () => $(s).click());
  await wait();
};

const seen = [];
function Page() {
  const [robot, setRobot] = M.useState({ kind: 'box', name: '', loading: false, fallback: '' });
  seen.push(robot.loading);
  const setRobotModel = async (model) => {
    setRobot({ kind: 'model', name: model.name, loading: true, fallback: '' });
    await Promise.resolve();
    if (viewFails) {
      setRobot({ kind: 'box', name: '', loading: false, fallback: 'The model could not be read.', imported: false });
      return;
    }
    if (!previewReadable) files.delete(`${DIR}/preview.glb`);
    setRobot({ kind: 'model', name: model.name, loading: false, fallback: '', imported: !!model.imported });
  };
  const ctx = { layers: [{ id: 'grid' }], setLayer() {}, robot, setRobotModel, camera: null };
  return M.createElement('div', null, M.createElement(M.ImportCadPanel, { ctx }), M.createElement(M.AlignSavePanel, { ctx }));
}

async function importFile(path) {
  picked = path;
  if (!$('.modal')) await press('[data-imp-open]');
  if ($('[data-imp-choose]')) {
    await press('[data-imp-choose]');
    return ended();
  }
  await M.act(async () => [...D.win.document.querySelectorAll('.modal button')].find((b) => /^Import another/.test(b.textContent)).click());
  await ended();
}
const close = async () => {
  await M.act(async () => D.win.document.querySelector('.modal').dispatchEvent(new D.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await wait();
};
const model = () => M.useModelStore.getState().model;

test('Align and save appears for an imported model, for the next one too, and keeps the old one when an import fails', async () => {
  const ui = await D.mount(M.createElement(Page));
  await wait();
  assert.equal($('[data-al-save]') === null, true, 'nothing to save before an import');
  await importFile('/cad/Arm.stl');
  assert.equal(seen.includes(true), false, 'the page never rendered `loading`');
  assert.equal(model()?.name, 'Arm');
  assert.equal(!!$('[data-al-save-btn]'), true);
  await close();

  // the same file name again: the new file counts, not the one before
  const first = model().bytes[0];
  await importFile('/cad/Arm.stl');
  assert.equal(model().bytes[0], first + 1);
  await close();

  // a show the panel asks for is not an import
  const id = M.useModelStore.getState().modelId;
  await M.act(async () => M.useModelStore.getState().setChoices({ floorOffsetIn: 2 }));
  await wait(400);
  assert.equal(M.useModelStore.getState().modelId, id);
  assert.equal(M.useModelStore.getState().choices.floorOffsetIn, 2, 'the choices stay');

  // canceled and failed imports leave the model before them, under its own name
  importReply = async () => ({ status: 'canceled' });
  await importFile('/cad/Lift.stl');
  assert.equal(model().name, 'Arm');
  await close();
  importReply = async () => { throw new Error('broken file'); };
  await importFile('/cad/Lift.stl');
  assert.equal(model().name, 'Arm');
  assert.match($('[data-al-save] .al-status').textContent, /^Arm is not saved yet/, 'Save says which model it saves');
  await close();
  importReply = async () => ({ status: 'ok' });
  viewFails = true;
  await importFile('/cad/Lift.stl');
  assert.equal(model().name, 'Arm');
  assert.match($('[data-al-panel]').textContent, /another robot now, not Arm/);
  await close();
  viewFails = false;

  // shown, but its files are gone: the model before it is not offered as this one
  previewReadable = false;
  await importFile('/cad/Arm.stl');
  assert.equal(model() === null, true);
  assert.equal($('[data-al-save]') === null, true);
  assert.match($('[data-al-panel] [role="alert"]').textContent, /Import the CAD file again/);
  await ui.unmount();
});

test('a save over another model says what it replaces, and can keep the points this model does not have', async () => {
  const dir = '/data/robot3d';
  const poi = (id, name) => ({ id, name, type: 'sensor', xIn: 1, yIn: 2, zIn: 3, yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
  previewReadable = true;
  const ui = await D.mount(M.createElement('div', null, M.createElement(Page), M.createElement(M.DialogHost)));
  const dialog = () => $('[role="dialog"], [role="alertdialog"]');
  const button = async (label) => {
    await M.act(async () => [...dialog().querySelectorAll('button')].find((b) => b.textContent === label).click());
    await wait();
  };
  for (const [answer, names] of [['Cancel', ['Left', 'Right']], ['Keep them', ['Left', 'Right']], ['Replace all', []]]) {
    await importFile('/cad/Arm.stl');
    await close();
    files.set(`${dir}/robot.glb`, new Uint8Array(5));
    files.set(`${dir}/robot3d.json`, JSON.stringify({ format: 'kinetic.robot3d/1', name: 'Old', pois: [poi('l', 'Left'), poi('r', 'Right')] }));
    await press('[data-al-save-btn]');
    for (let i = 0; i < 50 && !dialog(); i++) await wait(); // a slow computer
    assert.match(dialog().textContent, /This model has none of its 2 points\. Keep them if it is the same robot\./);
    await button(answer);
    assert.deepEqual((JSON.parse(files.get(`${dir}/robot3d.json`)).pois ?? []).map((p) => p.name), names, answer);
    assert.equal(files.get(`${dir}/robot.glb`).length, answer === 'Cancel' ? 5 : 100, answer);
  }
  await ui.unmount();
});

test('the 3D view reports an import it shows, and both imports say they are one', () => {
  const read = (f) => fs.readFileSync(new URL(`../../src/pages/field3d/${f}`, import.meta.url), 'utf8');
  assert.match(read('Field3dScene.ts'), /onRobot\(\{ kind: this\.robotKind,[^\n]*imported: !res\.fallback && !!src\.imported \}\)/);
  assert.match(read('ImportDialog.tsx'), /setRobotModel\(\{ \.\.\.out\.model, imported: true \}\)/);
  assert.match(read('AdvantageScopeDialog.tsx'), /setRobotModel\(\{ [^\n]*imported: true \}\)/);
});

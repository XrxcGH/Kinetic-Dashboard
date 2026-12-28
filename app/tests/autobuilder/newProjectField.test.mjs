// A new Auto Builder project starts with the team's field drawing, else the active season's; an opened project keeps its own.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../../src/autobuilder/model.ts';
import { serializeProject } from '../../src/autobuilder/modelSerialize.ts';
import { freshProject } from '../../src/autobuilder/ioCore.ts';
import { io, ui, useAutoBuilder, useRobot } from './ioHarness.mjs';
import { biobuzzPack } from '../practice/packs.mjs';

const { setAppSetting } = await import('../../src/lib/appSettings.ts');
const { loadImportedSeasons } = await import('../../src/lib/season.ts');

const other = { ...biobuzzPack(), id: 'other-season', name: 'Other', fieldPreset: 'plain' };
delete other.tagLayout;
localStorage.setItem('kinetic.seasons.user', JSON.stringify({ 'other-season': JSON.stringify(other) }));
await loadImportedSeasons(true);

const newProject = async (season, preset) => {
  void setAppSetting('season.active', season);
  void setAppSetting('fieldDefaults', preset ? { preset } : undefined);
  assert.equal(await io.openLocation({ kind: 'none' }, { skipConfirm: true, quiet: true }), true);
  return useAutoBuilder.getState().project;
};

beforeEach(() => {
  ui.log.length = 0;
  ui.answers = [];
  useAutoBuilder.getState().reset();
});

test('the BIOBUZZ season and no season rules: the same new project as before', async () => {
  for (const season of [undefined, 'ftc-2026-biobuzz', 'none']) assert.deepEqual(await newProject(season), freshProject(), String(season));
  assert.equal(freshProject().fieldPreset, 'biobuzz-2026');
  assert.ok(freshProject().keepOut.length > 0);
});

test('another season: its field, with no BIOBUZZ no-go area; the team\'s choice wins', async () => {
  const p = await newProject('other-season');
  assert.equal(p.fieldPreset, 'plain');
  assert.deepEqual(p.keepOut, []);
  assert.deepEqual(await newProject('other-season', 'biobuzz-2026'), freshProject());
  assert.equal((await newProject('ftc-2026-biobuzz', 'plain')).fieldPreset, 'plain');
});

test('an opened project keeps its own field, whatever the season', async () => {
  const text = serializeProject({ ...defaultProject(), fieldPreset: 'biobuzz-2026' });
  globalThis.fetch = async (url) => {
    const rel = new URL(url).searchParams.get('path');
    if (rel === null) return Response.json({ root: '/', apkTime: null, version: 1, files: [{ path: 'kinetic.project.json', size: text.length, mtime: 0, hash: '0', source: 'sdcard', sdcard: true, apk: false }] });
    return new Response(text);
  };
  void setAppSetting('season.active', 'other-season');
  void setAppSetting('fieldDefaults', undefined);
  useRobot.setState({ status: 'connected', source: 'live' });
  assert.equal(await io.openLocation({ kind: 'robot' }, { skipConfirm: true, quiet: true }), true);
  assert.equal(useAutoBuilder.getState().project.fieldPreset, 'biobuzz-2026');
});

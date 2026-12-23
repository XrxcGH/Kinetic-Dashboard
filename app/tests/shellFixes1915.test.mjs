// The 1.9.15 shell lane: the library's age on Code & Deploy (K34), the version of a browser build (K46), what a browser
// cannot do (K47), and a season pack without a field (K41).  Pure helpers plus text checks of the pages.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bundle } from './fix19/bundle.mjs';
import { browserVersionText, BUILD_VERSION } from '../src/lib/version.ts';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
let M;
let cleanup;
before(async () => {
  const b = await bundle('shell-1915', ["export { compareLibrary } from './src/shell/update/libraryCheck.ts';"]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => cleanup?.());

test('K34: Overview knows an older library without a robot, and offers the same update as Settings > About', () => {
  const old = M.compareLibrary('1.9.14', '1.9.9', null);
  assert.equal(old.projectOutdated, true);
  assert.equal(old.message, 'Your project has Kinetic 1.9.9; this app ships 1.9.14.');
  for (const [bundled, project] of [['1.9.14', '1.9.14'], ['1.9.14', '1.9.15'], ['1.9.14', null], [null, '1.9.9'], [null, null]]) {
    const c = M.compareLibrary(bundled, project, null);
    assert.deepEqual([c.projectOutdated, c.message], [false, null], `${bundled} and ${project}`);
  }
  assert.match(read('../src/pages/code/ProjectCard.tsx'), /updateLibraryInProject\(dir\)/);
});

test('K46: the build puts the package version in, and a browser shows it', () => {
  assert.equal(BUILD_VERSION, null, 'nothing defines it here');
  assert.equal(browserVersionText('1.9.14'), '1.9.14 (browser)');
  assert.equal(browserVersionText(null), 'Browser preview');
  assert.match(read('../vite.config.ts'), /__KINETIC_VERSION__: JSON\.stringify\(version\)/);
  for (const tab of ['AboutTab', 'DeveloperTab']) assert.match(read(`../src/pages/settings/${tab}.tsx`), /browserVersionText\(\)/, tab);
});

test('K47: a browser is told what needs the desktop app, and no page claims USB from the address alone', () => {
  assert.match(read('../src/pages/field3d/SourceBar.tsx'), /Run sim needs the desktop app\./);
  assert.match(read('../src/controllers/ui/BindingsCard.tsx'), /Scan TeleOp source needs the desktop app\./);
  assert.doesNotMatch(read('../src/pages/IntegrationsPage.tsx'), /Robot pages are forwarded by the desktop app over USB/);
});

test('K41: a pack that names no field warns while a season field is chosen (Plain tiles needs no warning)', () => {
  assert.match(read('../src/pages/settings/ProjectTab.tsx'), /!pack\.fieldPreset && fieldPreset\(comparePreset\) && \(/);
});

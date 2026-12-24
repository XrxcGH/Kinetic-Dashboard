// The question of a send (src/autobuilder/SendDialog.tsx), and the buttons that open it.
// Run: npm test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, read } from '../fix19/bundle.mjs';

const { mod, cleanup } = await bundle('send-dialog', [
  `import { createElement } from 'react';`,
  `import { renderToStaticMarkup } from 'react-dom/server';`,
  `import { SendCheckMessage } from './src/autobuilder/SendDialog.tsx';`,
  `export const html = (review) => renderToStaticMarkup(createElement(SendCheckMessage, { review, save: false }));`,
]);
after(cleanup);

const names = (n) => Array.from({ length: n }, (_, i) => `Item ${i + 1}`);
const review = (patch) => ({
  affected: names(1).map((name) => ({ name, stops: null })), every: true, notOpen: false, affectedByPaths: [], newProject: false,
  projectChanges: [], unseen: [], canKeepProject: false, keepBlocked: null, ...patch,
});

test('a long list opens with a button; the names in a sentence are all there', () => {
  const html = mod.html(review({ projectChanges: names(10), unseen: names(9) }));
  assert.match(html, /<button[^>]*aria-expanded="false"[^>]*>Show 5 more changes<\/button>/);
  assert.match(html, /copy of the Item 1, .*Item 8, and Item 9\./);
  assert.doesNotMatch(mod.html(review({ projectChanges: names(6) })), /<button/);
});

test('a robot without a project file is named as such', () => {
  assert.match(mod.html(review({ newProject: true, projectChanges: names(1) })), /has no project file and uses the defaults/);
});

test('the buttons that can open the question are not disabled while busy, so they keep the keyboard focus', () => {
  for (const [file, call] of [
    ['src/autobuilder/Toolbar.tsx', 'void sendActiveToRobot()'],
    ['src/autobuilder/Toolbar.tsx', 'void saveAll()'],
    ['src/autobuilder/ConflictDialog.tsx', 'sendThisCopy(fileKey)'],
    ['src/pages/MechanismsPage.tsx', 'void saveProject()'],
  ]) {
    const src = read(file);
    const at = src.indexOf(call);
    const button = src.slice(src.lastIndexOf('<button', at), src.indexOf('</button>', at));
    assert.match(button, /aria-disabled=\{!!busy/, `${file}: ${call}`);
    assert.doesNotMatch(button, /\sdisabled=\{[^}]*busy/, `${file}: ${call}`);
    assert.match(button, /if \(!busy\)|!busy &&/, `${file}: ${call}`);
  }
});

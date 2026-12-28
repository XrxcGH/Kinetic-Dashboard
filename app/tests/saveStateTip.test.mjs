// The tooltip of "Not saved" says how to keep the changes when another browser window changed, renamed, or deleted the
// layout (M-16): never only to reload, which loses them.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './solo/dom.mjs';

let D;
before(async () => (D = await setupDom('savetip', [`export { saveStateTip } from './src/dashboard/dashMenus.tsx';`], { beforeLoad: () => (globalThis.devicePixelRatio = 1) })));
after(() => D?.cleanup());

test('Not saved after another window took or changed the layout: save it under another name', () => {
  const tip = (more) => D.M.saveStateTip({ dirty: true, saveFailed: true, notKept: true, changedElsewhere: true, gone: false, ...more });
  assert.match(tip({ gone: true }), /renamed or deleted this layout.*To keep them, save them under another name in Settings > Layouts\. Reloading the page loses them\./);
  assert.match(tip({}), /changed this layout.*To keep them, save them under another name in Settings > Layouts\. Reloading the page shows the other version and loses yours\./);
  assert.match(tip({ changedElsewhere: false }), /could not save your changes\. It tries again, but closing it/);
  assert.equal(tip({ saveFailed: false }), 'Saving your changes');
  assert.equal(tip({ dirty: false }), 'Every change is saved on this laptop');
});

test('the Dashboard asks whether the layout is gone', () => {
  const page = readFileSync(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /title=\{saveStateTip\(\{ \.\.\.p, gone: p\.changedElsewhere && removedInOtherWindow\(p\.layoutName\) \}\)\}/);
});

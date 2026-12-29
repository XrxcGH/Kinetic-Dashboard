// Dialogs that delete or discard start the focus on the harmless button, so Enter pressed twice deletes nothing (P-9).
// Run: npm test
import fs from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('danger-focus', [`export { askChoice, askConfirm, DialogHost } from './src/components/Modal.tsx';`]);
  M = D.M;
});
after(() => D?.cleanup());

test('the focus starts on Cancel in a dialog that deletes, and on the answer in any other', async () => {
  const page = await D.mount(M.createElement(M.DialogHost));
  const focused = async (ask) => {
    let answer = 'open';
    await M.act(async () => void ask().then((v) => (answer = v)));
    const at = D.win.document.activeElement;
    const text = at.textContent;
    await M.act(async () => at.click());
    return [text, answer];
  };
  const del = { id: 'del', label: 'Replace it', danger: true };
  assert.deepEqual(await focused(() => M.askConfirm({ title: 'Delete it?', okLabel: 'Delete', danger: true })), ['Cancel', false]);
  assert.deepEqual(await focused(() => M.askConfirm({ title: 'Use it?', okLabel: 'Use it' })), ['Use it', true]);
  assert.deepEqual(await focused(() => M.askConfirm({ title: 'Use it?', okLabel: 'Use it', focusCancel: true })), ['Cancel', false]);
  assert.deepEqual(await focused(() => M.askChoice({ title: 'Replace?', choices: [del] })), ['Cancel', null]);
  assert.deepEqual(await focused(() => M.askChoice({ title: 'Replace?', choices: [del, { id: 'keep', label: 'Keep it' }] })), ['Keep it', 'keep']);
  assert.deepEqual(await focused(() => M.askChoice({ title: 'Delete it?', danger: true, choices: [{ id: 'load', label: 'Load from disk' }, del] })), ['Cancel', null]);
  await page.unmount();
});

test('every question that replaces something starts on Cancel', () => {
  const src = new URL('../src/', import.meta.url);
  const found = [];
  for (const f of fs.readdirSync(src, { recursive: true })) {
    if (!/\.tsx?$/.test(f)) continue;
    const text = fs.readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8');
    for (const [call] of text.matchAll(/askConfirm\(\{[\s\S]*?\n\s*\}\)/g)) if (/okLabel: ['"`]Replace/.test(call)) found.push([f, /focusCancel: true/.test(call)]);
  }
  assert.ok(found.length >= 6);
  assert.deepEqual(found.filter(([, ok]) => !ok), []);
});

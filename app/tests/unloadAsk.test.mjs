// The question before the window closes or reloads with unsaved work (electron/lib/unloadAsk.ts): it never blocks, asks
// once, and "Leave without saving" continues what was started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unloadAsk } from '../electron/lib/unloadAsk.ts';

/** A window whose page always blocks the unload.  `system`: the open system dialogs. */
function setup({ pageShows = true } = {}) {
  const s = { asked: 0, left: [], canceled: 0, ended: [], system: [] };
  const u = unloadAsk({
    showMs: 30,
    askPage: () => {
      s.asked++;
      if (pageShows) u.shown();
    },
    askSystem: (gone) => new Promise((answer) => s.system.push({ answer, gone })),
    leave: (what) => {
      s.left.push(what);
      go(what);
    },
    canceled: () => s.canceled++,
  });
  /** As Electron does it: quit closes the window, and a reload has no event. */
  const go = (what) => {
    if (what === 'quit') u.starts('quit');
    if (what !== 'reload') u.starts('close');
    u.prevented({ preventDefault: () => s.ended.push(what) });
  };
  return { s, u, go };
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));

for (const what of ['reload', 'close', 'quit'])
  test(`Leave without saving continues a ${what}, once`, () => {
    const { s, u, go } = setup();
    go(what);
    assert.deepEqual([s.asked, s.ended], [1, []], 'it waits for the answer');
    u.answer(true);
    assert.deepEqual([s.asked, s.left, s.ended, s.canceled], [1, [what], [what], 0]);
    u.answer(true);
    assert.deepEqual(s.left, [what]);
  });

test('Cancel leaves everything as it was, and the next close asks again', () => {
  const { s, u, go } = setup();
  go('quit');
  u.answer(false);
  assert.deepEqual([s.canceled, s.left, s.ended], [1, [], []]);
  go('reload');
  u.answer(true);
  assert.deepEqual([s.asked, s.left], [2, ['reload']], 'the canceled quit is forgotten');
});

test('a quit while the question about a reload is open quits, and a close does not weaken a quit', () => {
  const { s, u, go } = setup();
  go('reload');
  go('quit');
  go('close');
  u.answer(true);
  assert.deepEqual(s.left, ['quit']);
});

test('a page that does not show the question: one system dialog asks', async () => {
  const { s, go } = setup({ pageShows: false });
  go('close');
  go('close');
  await later(60);
  go('close');
  await later(60);
  assert.equal(s.system.length, 1);
  s.system[0].answer(true);
  await later(0);
  assert.deepEqual([s.left, s.ended], [['close'], ['close']]);
});

test('the page shows the question late: the system dialog goes away, and that is no answer', async () => {
  const { s, u, go } = setup({ pageShows: false });
  go('close');
  await later(60);
  u.shown();
  assert.equal(s.system[0].gone.aborted, true);
  s.system[0].answer(false);
  await later(0);
  assert.equal(s.canceled, 0);
  u.answer(true);
  assert.deepEqual(s.left, ['close']);
});

test('the page with the question ends: nothing is left, and nothing asks later', async () => {
  const { s, u, go } = setup({ pageShows: false });
  go('quit');
  u.pageGone();
  await later(60);
  assert.deepEqual([s.canceled, s.system.length, s.left], [1, 0, []]);
  u.answer(true);
  assert.deepEqual(s.left, [], 'an old answer does nothing');
});

test('after a reload without saving, the new page asks again', () => {
  const { s, u, go } = setup();
  go('reload');
  u.answer(true);
  u.pageGone(); // the new page
  go('close');
  assert.deepEqual([s.asked, s.ended], [2, ['reload']]);
});

test('no dialog of the main process blocks it while the window is open', () => {
  const read = (f) => fs.readFileSync(new URL(`../electron/${f}`, import.meta.url), 'utf8');
  for (const f of ['main.ts', 'ipc/window.ts']) assert.doesNotMatch(read(f), /showMessageBoxSync/);
  const main = read('main.ts');
  assert.match(main, /win\.on\('close', \(\) => unload\.starts\('close'\)\);/);
  assert.match(main, /app\.on\('before-quit', \(\) => unload\.starts\('quit'\)\);/);
  assert.match(main, /'will-prevent-unload', \(ev\) => unload\.prevented\(ev\)/);
});

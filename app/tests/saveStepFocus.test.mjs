// Mechanisms, Save: the button that writes to the code keeps the keyboard focus after its question and while it writes,
// and when the preview (and the button with it) is gone after the write, the focus goes to Preview the changes.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';
import { exampleFlywheel } from './mechanisms/codegenExamples.mjs';

let D;
let M;
let finish;
before(async () => {
  D = await setupDom('savefocus', [
    `export { DialogHost } from './src/components/Modal.tsx';`,
    `export { PathCCard } from './src/pages/mechanisms/PathCCard.tsx';`,
    `export { useState } from 'react';`,
  ], {
    beforeLoad: (win) => {
      win.kineticNative = {
        on: () => () => {},
        invoke: async (channel, _dir, edits, dryRun) => {
          if (channel === 'git.status') return { repo: true, dirty: true };
          if (channel !== 'source.writeTargets') return null;
          if (!dryRun) await new Promise((r) => (finish = r));
          return edits.map((e) => ({ id: e.id, status: 'ok', current: '0' }));
        },
      };
    },
  });
  M = D.M;
  D.win.Element.prototype.getClientRects = () => [{}];
});
after(() => D?.cleanup());

const wait = () => M.act(async () => { await new Promise((r) => setTimeout(r, 10)); });

test('the write button keeps the focus after the question and while it writes; then Preview the changes has it', async () => {
  const doc = D.win.document;
  const Page = () => {
    const [kinetic, setKinetic] = M.useState(() => ({ ...exampleFlywheel(), output: { path: 'C', file: null, lastWritten: {}, pathC: { file: 'TeamCode/Shooter.java', className: 'Shooter', variable: 'ff' } } }));
    return M.createElement('div', null,
      M.createElement(M.PathCCard, { name: 'Shooter', kinetic, projectDir: '/p', canWriteFiles: true, beforeWrite: async () => true, onWritten: async () => setKinetic((k) => ({ ...k })) }),
      M.createElement(M.DialogHost));
  };
  const ui = await D.mount(M.createElement(Page));
  const press = async (el) => {
    await M.act(async () => { el.focus(); el.click(); });
    await wait();
  };
  await press(doc.querySelector('[data-pathc-preview]'));
  const write = doc.querySelector('[data-pathc-write]');
  await press(write);
  const ok = [...doc.querySelectorAll('.modal button')].find((b) => b.textContent === 'Write the values');
  assert.ok(ok, 'it asks about the uncommitted changes');
  await press(ok);
  assert.equal(doc.activeElement === write, true, 'the focus is back on the button while it writes');
  assert.deepEqual([write.disabled, write.getAttribute('aria-disabled')], [false, 'true']);
  const first = finish;
  await press(write);
  assert.equal(finish === first, true, 'a second press while it writes does nothing');
  await M.act(async () => finish());
  await wait();
  assert.equal(doc.querySelector('[data-pathc-write]') === null, true, 'the preview is gone after the write');
  assert.equal(doc.activeElement === doc.querySelector('[data-pathc-preview]'), true);
  await ui.unmount();
});

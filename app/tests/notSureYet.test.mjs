// What Kinetic does not know yet never looks fine: a saved tunable value that waits for INIT, and the project's library
// while its version is read or cannot be read.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
let M;
const asked = [];
before(async () => {
  D = await setupDom('notsureyet', [
    `export { TunableRow } from './src/pages/tunables/TunableRow.tsx';`,
    `export { useLibraryVersions } from './src/shell/update/libraryCheck.ts';`,
  ], {
    beforeLoad: (win) => {
      win.kineticNative = {
        on: () => () => {},
        invoke: (channel, dir) => (channel === 'update.libraryVersions' ? new Promise((ok, no) => asked.push({ dir, ok, no })) : Promise.resolve(null)),
      };
    },
  });
  M = D.M;
});
after(() => D?.cleanup());

const field = (more) => ({ id: 'A.B', group: 'A', name: 'B', className: 'A', type: 'double', value: 1, defaultValue: 1, saved: true, modified: false, source: 'kinetic', ...more });

test('a saved value that waits for the next INIT does not show as Saved', async () => {
  for (const [more, words, tone] of [[{ waits: true }, 'Saved, waits for INIT', 'warn'], [{}, 'Saved', 'ok']]) {
    const row = await D.mount(M.createElement(M.TunableRow, { field: field(more), connected: true, showSource: false, groupReason: '' }));
    const badges = [...row.host.querySelectorAll('.tn-states .badge')];
    assert.deepEqual(badges.map((b) => b.textContent.trim()), [words]);
    assert.equal(badges[0].classList.contains(tone), true);
    await row.unmount();
  }
});

test('the library versions of a project are unknown until they are read, also after another project', async () => {
  const seen = [];
  const Probe = ({ dir }) => (seen.push(M.useLibraryVersions(dir, 0)), null);
  const p = await D.mount(M.createElement(Probe, { dir: 'A' }));
  assert.equal(seen.at(-1), undefined);
  const v = { bundled: '1.2.0', project: '1.2.0' };
  await M.act(async () => asked.at(-1).ok(v));
  assert.deepEqual(seen.at(-1), v);
  await p.render(M.createElement(Probe, { dir: 'B' }));
  assert.equal(seen.at(-1), undefined, 'not those of project A');
  await M.act(async () => asked.at(-1).no(new Error('no')));
  assert.equal(seen.at(-1), null, 'could not be read');
  await p.unmount();
});

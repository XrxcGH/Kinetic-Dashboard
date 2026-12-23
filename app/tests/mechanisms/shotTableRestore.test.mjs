// The way back from a shot table that was tried live or kept on the robot (widgets/special/ShotTableWidget.tsx), in a
// real DOM: the button shows only when the robot's rows are not the code's, asks first, and sends the same revert as
// the Tunables page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

const ID = 'Shooter.SHOT_TABLE';
const CODE = [[24, 1000, 0.21], [36, 1150, 0.34]];
const TRIED = [[24, 1000, 0.21], [36, 1200, 0.34]];
let D;

before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('shot-restore', [
    `export { ShotTableEditor } from './src/widgets/special/ShotTableWidget.tsx';`,
    `export { useShotDrafts } from './src/tuning/shotTable.ts';`,
    `export { DialogHost } from './src/components/Modal.tsx';`,
  ]);
  globalThis.MutationObserver = D.win.MutationObserver;
  D.win.HTMLCanvasElement.prototype.getContext = () => null;
});
after(() => D?.cleanup());

const field = (o) => ({ id: ID, group: 'Shooter', name: 'SHOT_TABLE', className: 'Shooter', type: 'double[][]', value: CODE, defaultValue: CODE, saved: false, modified: false, ...o });
const buttons = (name) => [...D.win.document.querySelectorAll('button')].filter((b) => b.textContent.trim() === name);
const press = (b) => D.M.act(async () => { b.dispatchEvent(new D.win.MouseEvent('click', { bubbles: true })); await D.flush(); });

test("Restore the code's table: only when the rows differ from the code, after a question, and the rows follow", async () => {
  const { M } = D;
  const asked = [];
  const seed = (f) => M.act(async () => M.useRobot.setState({ status: 'connected', tunableById: { [ID]: f } }));
  M.useRobot.setState({
    tuneRevert: async (ids) => {
      asked.push(ids);
      M.useRobot.setState({ tunableById: { [ID]: field() } });
      return { ok: true };
    },
  });
  await seed(field());
  const h = await D.mount(M.createElement('div', null, M.createElement(M.ShotTableEditor, { config: { tunableId: null, showChart: false } }), M.createElement(M.DialogHost)));
  const name = "Restore the code's table";
  assert.equal(buttons(name).length, 0, "the robot already uses the code's rows");

  await seed(field({ value: TRIED, modified: true }));
  assert.equal(buttons('Revert').length, 0, 'nothing unsent');
  assert.equal(buttons(name).length, 1, 'after Try (live)');
  await press(buttons(name)[0]);
  assert.equal(asked.length, 0, 'it asks first');
  await press(buttons('Restore')[0]);
  assert.deepEqual(asked, [[ID]]);
  assert.deepEqual(M.useShotDrafts.getState().drafts[ID].rows.map((r) => [r.d, r.v, ...(r.out ?? [])]), CODE, 'every column is back');
  assert.equal(buttons(name).length, 0);

  await seed(field({ saved: true }));
  assert.equal(buttons(name).length, 1, 'rows kept on the robot');
  await seed(field({ value: TRIED, modified: true, readOnly: true }));
  assert.equal(buttons(name).length, 0, 'a read-only table cannot be changed');
  await h.unmount();
});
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

test("Restore rows: only when the rows differ from the code, after a question, and the rows follow", async () => {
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
  const name = 'Restore rows';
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

test('Add row: the other columns follow the distance you type, and stay at the nearest row past the ends', async () => {
  const { M } = D;
  const table = [[24, 1000, 35.5, 0.25], [36, 1150, 40, 0.5], [48, 1300, 47, 0.75]];
  const sent = [];
  await M.act(async () =>
    M.useRobot.setState({
      status: 'connected',
      tunableById: { [ID]: field({ value: table, defaultValue: table }) },
      tune: async (_id, value) => {
        sent.push(value);
        return { ok: true };
      },
    }),
  );
  await M.act(async () => M.useShotDrafts.getState().reset(ID, table));
  const h = await D.mount(M.createElement(M.ShotTableEditor, { config: { tunableId: null, showChart: false } }));
  const distance = async (row, v) => {
    const el = D.win.document.querySelector(`input[aria-label="Row ${row} distance (in)"]`);
    await M.act(async () => {
      Object.getOwnPropertyDescriptor(D.win.HTMLInputElement.prototype, 'value').set.call(el, String(v));
      el.dispatchEvent(new D.win.Event('input', { bubbles: true }));
      el.dispatchEvent(new D.win.FocusEvent('focusout', { bubbles: true }));
      await D.flush();
    });
  };
  for (const [d, out] of [[42, [43.5, 0.625]], [20, [35.5, 0.25]], [60, [47, 0.75]]]) {
    await M.act(async () => M.useShotDrafts.getState().reset(ID, table));
    await press(buttons('Add row')[0]);
    await distance(4, d);
    if (buttons('Sort by distance').length) await press(buttons('Sort by distance')[0]);
    await press(buttons('Try (live)')[0]);
    const value = sent.pop();
    assert.deepEqual(value.find((r) => r[0] === d)?.slice(2), out, `at ${d} in`);
    assert.deepEqual(value.filter((r) => r[0] !== d), table, 'the rows of the table keep their own values');
  }
  await M.act(async () => M.useShotDrafts.getState().reset(ID, table));
  await distance(3, 50);
  await press(buttons('Try (live)')[0]);
  assert.deepEqual(sent.pop()[2], [50, 1300, 47, 0.75], 'a row of the table keeps its values at a new distance');
  await h.unmount();
});

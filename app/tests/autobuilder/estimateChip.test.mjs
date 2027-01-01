// The "Estimated AUTO" chip shows the waiting route's estimate, not the one of the files: its paths and its project
// settings both.  Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from '../solo/dom.mjs';

let D;
let M;
before(async () => {
  D = await setupDom('estimatechip', [
    `export { useOpenAutoEstimate } from './src/autobuilder/EstimateChip.tsx';`,
    `export { useAutoBuilder, fileKey } from './src/autobuilder/store.ts';`,
    `export { useOptimizer } from './src/autobuilder/optimize/ui/state.ts';`,
    `export { defaultProject, newPath } from './src/autobuilder/model.ts';`,
  ]);
  M = D.M;
});
after(() => D?.cleanup());

test('the chip follows the paths and the project of the waiting route', async () => {
  const base = M.defaultProject();
  const project = { ...base, allianceFlip: 'none', keepOut: [], robot: { ...base.robot, lengthIn: 16, widthIn: 16, bumperIn: 0 } };
  const line = (a, b) => ({
    ...M.newPath('Go', project),
    waypoints: [
      { anchor: { x: a[0], y: a[1] }, prevControl: null, nextControl: { x: a[0] + (b[0] - a[0]) / 3, y: a[1] + (b[1] - a[1]) / 3 } },
      { anchor: { x: b[0], y: b[1] }, prevControl: { x: b[0] - (b[0] - a[0]) / 3, y: b[1] - (b[1] - a[1]) / 3 }, nextControl: null },
    ],
  });
  // only a corner of the robot reaches the parking zone
  const park = line([40, 60], [19.4, 86.8]);
  const auto = { version: 1, name: 'A', startingPose: null, command: { type: 'sequential', children: [{ type: 'path', path: 'Go' }] } };
  const entry = (kind, name, doc) => ({ ...M.useAutoBuilder.getState().files[M.fileKey(kind, name)], kind, name, doc });
  const files = (path) => ({ [M.fileKey('auto', 'A')]: entry('auto', 'A', auto), [M.fileKey('path', 'Go')]: entry('path', 'Go', path) });

  let text = '';
  const Chip = () => {
    text = M.useOpenAutoEstimate('A').view?.chipText ?? '';
    return null;
  };
  const wait = (path, proposed) =>
    M.act(async () => M.useOptimizer.setState({ phase: 'result', result: { status: 'faster', paths: [{ name: 'Go', path }], autos: {}, ...(proposed ? { project: proposed } : {}) } }));
  await M.act(async () => M.useAutoBuilder.setState({ files: files(park), project }));
  const page = await D.mount(M.createElement(Chip));
  assert.match(text, /PARK/);
  await wait(line([40, 60], [40, 40]));
  assert.doesNotMatch(text, /PARK/, 'the waiting path ends away from the zone');
  await wait(park, { ...project, robot: { ...project.robot, lengthIn: 2, widthIn: 2 } });
  assert.doesNotMatch(text, /PARK/, 'the waiting settings keep the robot out of the zone');
  await M.act(async () => M.useOptimizer.setState({ phase: 'closed', result: null }));
  assert.match(text, /PARK/);
  await page.unmount();
});

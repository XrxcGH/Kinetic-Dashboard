// The settings of the specialized cards say when the robot does not send a topic (components/TopicNote.tsx), as the
// basic cards' settings do.  In a real DOM, with generic topics.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

let D;
before(async () => {
  globalThis.devicePixelRatio ??= 1; // uPlot reads it at load
  D = await setupDom('topic-notes', [`export { specialWidgets } from './src/widgets/special/index.ts';`]);
  globalThis.MutationObserver = D.win.MutationObserver;
  D.win.HTMLCanvasElement.prototype.getContext = () => null;
});
after(() => D?.cleanup());

const NAME = 'Arm/Angel';
const CARDS = {
  flywheelTuner: { setpointTopic: NAME },
  pidTuner: { setpointTopic: NAME },
  shotTable: { rangeTopic: NAME },
  mecanum: { fl: NAME },
  camera: { txTopic: NAME },
  field: { tagsTopic: NAME },
};
const notes = async (type, patch) => {
  const { M } = D;
  const def = M.specialWidgets.find((w) => w.type === type);
  const base = typeof def.defaultConfig === 'function' ? def.defaultConfig() : def.defaultConfig;
  const h = await D.mount(M.createElement(def.settings, { config: { ...base, ...patch }, setConfig() {} }));
  const out = [...h.host.querySelectorAll('.bw-topic-note')].map((n) => n.textContent).filter((t) => t.includes(`"${NAME}"`));
  await h.unmount();
  return out;
};
const robot = (names, topicsListed = true) =>
  D.M.act(async () =>
    D.M.useRobot.setState({ status: 'connected', source: 'live', topicsListed, values: {}, topics: Object.fromEntries(names.map((name) => [name, { name, type: 'double', writable: false }])) }),
  );

for (const [type, patch] of Object.entries(CARDS)) {
  test(`${type}: the settings say that the robot does not send the topic, and nothing once it does`, async () => {
    await robot(['Robot/Battery']);
    assert.equal((await notes(type, patch)).length, 1);
    await robot(['Robot/Battery', NAME]);
    assert.deepEqual(await notes(type, patch), []);
    await robot([], false);
    assert.deepEqual(await notes(type, patch), [], 'no topic list yet');
  });
}

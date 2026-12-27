// Settings that are not on the disk never look saved: the message comes back with the next change that is not saved, and
// Settings and the competition mode banner say it for as long as it lasts, also after the message was closed.
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom } from './solo/dom.mjs';

const PROBLEM = 'The disk is full. Kinetic tries again.';
const listeners = {};
let D;
let M;
before(async () => {
  D = await setupDom('settingsnotsaved', [
    `export { default as SettingsPage } from './src/pages/SettingsPage.tsx';`,
    `export { CompetitionBanner } from './src/shell/CompetitionBanner.tsx';`,
    `export { ToastHost } from './src/components/toast.tsx';`,
    `export { watchSettingsSave } from './src/lib/settingsSave.ts';`,
  ], {
    beforeLoad: (win) => {
      globalThis.devicePixelRatio = 1;
      globalThis.MutationObserver = win.MutationObserver;
      win.kineticNative = {
        on: (channel, fn) => ((listeners[channel] = fn), () => {}),
        invoke: async (channel) => (channel === 'app.settings' ? {} : null),
      };
    },
  });
  M = D.M;
});
after(() => D?.cleanup());

const wait = (ms = 60) => M.act(async () => new Promise((r) => setTimeout(r, ms)));
const say = async (problem) => {
  await M.act(async () => listeners['app.settingsSaveProblem'](problem));
  await wait();
};

test('a closed message comes back with the next change that is not saved; Settings and the banner keep saying it', async () => {
  const stop = M.watchSettingsSave();
  M.useRobot.setState({ competitionLocal: true });
  const ui = await D.mount(M.createElement('div', null, M.createElement(M.CompetitionBanner), M.createElement('main', null, M.createElement(M.SettingsPage)), M.createElement(M.ToastHost)));
  await wait();
  const doc = D.win.document;
  const banner = () => doc.querySelector('.competition-banner').textContent;
  const page = () => doc.querySelector('main').textContent;
  const toasts = () => [...doc.querySelectorAll('.toast')].filter((t) => /Settings are not saved/.test(t.textContent) && !/leav|out/.test(t.className));
  assert.match(page(), /Changes are saved right away/);
  assert.doesNotMatch(banner(), /not saved/);

  await say(PROBLEM);
  assert.equal(toasts().length, 1);
  await M.act(async () => toasts()[0].querySelector('button').click());
  await wait(600);
  assert.equal(toasts().length, 0, 'closed');
  assert.doesNotMatch(page(), /Changes are saved right away/);
  assert.match(page(), /Settings are not saved\. The disk is full/);
  assert.match(banner(), /competition mode may be off again after a restart/);

  await say(PROBLEM);
  assert.equal(toasts().length, 1, 'said again');
  await say(null);
  await wait(600);
  assert.match(page(), /Changes are saved right away/);
  assert.doesNotMatch(banner(), /not saved/);
  await ui.unmount();
  stop();
});

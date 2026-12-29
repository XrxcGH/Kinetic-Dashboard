// The robot-library notice (src/shell/update/libraryNotice.ts through UpdatePrompt) and the note on the laptop gamepad's
// panel: a robot with a library older than 1.9.14 can keep driving after the laptop gamepad's connection ends.  The real
// components run in jsdom with a stand-in for the desktop app.  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { bundle } from './fix19/bundle.mjs';

const RISK = /can keep driving: press STOP on the Driver Station\./;
let M;
let cleanup;
let root;
let versions;
let updated;
let installed = '';
let applied = true;
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });

before(async () => {
  for (const k of ['window', 'document', 'HTMLElement', 'Node', 'Element', 'localStorage', 'MutationObserver', 'getComputedStyle', 'addEventListener', 'removeEventListener', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    const v = k === 'window' ? dom.window : dom.window[k];
    globalThis[k] = typeof v === 'function' && /^[a-z]/.test(k) ? v.bind(dom.window) : v;
  }
  dom.window.ResizeObserver = globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  dom.window.matchMedia = globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const answers = {
    'app.getSettings': () => ({}),
    'update.status': () => ({ supported: true, currentVersion: '1.9.17', state: { kind: 'idle' }, whatsNew: updated }),
    'update.libraryVersions': () => versions,
    'project.info': () => ({ dir: 'C:\\robot', isFtcProject: true, hasKinetic: true, hasKineticGradle: applied, git: null }),
    'project.installKinetic': () => ({ ok: true, code: 0, stdout: installed, stderr: '' }),
  };
  dom.window.kineticNative = { invoke: async (ch) => answers[ch]?.() ?? null, on: () => () => {} };
  const b = await bundle('library-notice', [
    "export { UpdatePrompt } from './src/shell/update/UpdatePrompt.tsx';",
    "export { useUpdate } from './src/shell/update/updateStore.ts';",
    "export { ToastHost } from './src/components/toast.tsx';",
    "export { DialogHost } from './src/components/Modal.tsx';",
    "export { compareLibrary, updateLibraryInProject } from './src/shell/update/libraryCheck.ts';",
    "export { leftoversText } from './electron/lib/libLeftovers.ts';",
    "export { GamepadPanel } from './src/pages/driver/gamepad/GamepadPanel.tsx';",
    "export { useRobot } from './src/robot/store.ts';",
    "export { ProjectCard } from './src/pages/code/ProjectCard.tsx';",
    "export { setAppSetting } from './src/lib/appSettings.ts';",
    "export { createElement } from 'react';",
    "export { createRoot } from 'react-dom/client';",
    "export { flushSync } from 'react-dom';",
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => {
  root?.unmount();
  cleanup?.();
  dom.window.close();
});

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const hello = (version, { name = 'Robot A', sim, gamepad = true } = {}) => ({ t: 'hello', protocol: 1, server: `kinetic-robot/${version}`, ts: 1, robot: { name, sim }, cameras: [], features: { gamepad } });
const connect = async (h, source = 'live') => {
  M.flushSync(() => M.useRobot.setState({ status: 'connected', source, hello: h }));
  await wait();
};
const drop = async () => {
  M.flushSync(() => M.useRobot.setState({ status: 'connecting' }));
  await wait();
};
const toasts = () => [...document.querySelectorAll('.toast:not(.leaving)')];
const texts = () => toasts().map((e) => e.querySelector('.toast-body').textContent);
const press = async (sel) => {
  M.flushSync(() => document.querySelector(sel).click());
  await wait(260);
};
/** A new start of the app: nothing on screen, and what the last one stored is still there. */
async function start({ project = '', lib = { bundled: '1.9.17', project: null }, whatsNew = null, page } = {}) {
  root?.unmount();
  for (const b of document.querySelectorAll('.toast-close')) b.click();
  versions = lib;
  updated = whatsNew;
  M.useRobot.setState({ status: 'disconnected', source: 'live', hello: null });
  M.useUpdate.setState({ status: null });
  void M.setAppSetting('projectDir', project);
  root = M.createRoot(document.getElementById('root'));
  M.flushSync(() => root.render([M.createElement(M.ToastHost, { key: 't' }), M.createElement(page ?? M.UpdatePrompt, { key: 'p' })]));
  // What is left of the last test's messages leaves without counting as closed by a person.
  await wait(260);
}
beforeEach(() => dom.window.localStorage.clear());

test('an older library says what can happen and what to do, and stays until it is closed', async () => {
  await start();
  await connect(hello('1.9.13'));
  assert.equal(toasts().length, 1);
  assert.match(texts()[0], /Update the robot library.*Kinetic library 1\.9\.13\./s);
  assert.match(texts()[0], RISK);
  assert.match(texts()[0], /choose your project folder on Code & Deploy/);
  assert.equal(document.querySelector('.toast-action button').textContent, 'Open Code & Deploy');
  await drop();
  assert.equal(toasts().length, 1, 'a lost connection leaves it up');
  await connect(hello('1.9.13'));
  assert.equal(toasts().length, 1, 'a reconnect adds no copy');
  await press('.toast-close');
  await drop();
  await connect(hello('1.9.13'));
  assert.equal(toasts().length, 0, 'closed for this robot and version');
  await connect(hello('1.9.12'));
  assert.equal(toasts().length, 1, 'another version');
  await connect(hello('1.9.13', { name: 'Robot B' }));
  assert.equal(toasts().length, 1, 'another robot, still one message');
  await connect(hello('1.9.14', { name: 'Robot B' }));
  assert.equal(toasts().length, 0, 'the update ends it');
});

test('the button matches the project, and using it does not count as closing the message', async () => {
  await start({ project: 'C:\\robot', lib: { bundled: '1.9.17', project: '1.9.17' } });
  await connect(hello('1.9.13'));
  assert.match(texts()[0], /Your project already has the new library: build and deploy it\./);
  await press('.toast-action button');
  assert.equal(toasts().length, 0);
  await drop();
  await connect(hello('1.9.13'));
  assert.equal(toasts().length, 1);
  await press('.toast-close');
  dom.window.localStorage.clear();
  await start({ project: 'C:\\robot', lib: { bundled: '1.9.17', project: '1.9.13' } });
  await connect(hello('1.9.13'));
  assert.equal(document.querySelector('.toast-action button').textContent, 'Update Kinetic in this project');
  await press('.toast-close');
});

test('no notice for a new library, a simulator, a robot without the laptop gamepad, or a recording', async () => {
  await start();
  for (const h of [hello('1.9.14'), hello('2.0.0'), hello('1.9.13', { sim: true }), hello('1.9.13', { gamepad: false })]) {
    await connect(h);
    assert.deepEqual(texts(), []);
  }
  await connect(hello('1.9.13'), 'replay');
  assert.deepEqual(texts(), []);
});

test('after an app update there is one library message, not two', async () => {
  await start({ project: 'C:\\robot', lib: { bundled: '1.9.17', project: '1.9.13' }, whatsNew: { version: '1.9.17', from: '1.9.13', notes: '', url: '' } });
  M.flushSync(() => M.useUpdate.setState({ status: { supported: true, currentVersion: '1.9.17', state: { kind: 'idle' }, whatsNew: updated } }));
  const library = () => texts().filter((x) => /library/i.test(x));
  for (let i = 0; i < 100 && !library().length; i++) await wait(50); // it reads the project first
  assert.match(library().join('|'), /^Warning: Robot libraryYour project has Kinetic 1\.9\.13; this app ships 1\.9\.17\.[^|]*$/);
  await connect(hello('1.9.13'));
  await wait(260);
  assert.equal(library().length, 1);
  assert.match(library()[0], RISK);
});

test('the laptop gamepad panel says it too, only while such a robot is connected', async () => {
  await start({ page: M.GamepadPanel });
  const notes = () => [...document.querySelectorAll('.ds-pad-note')].filter((e) => RISK.test(e.textContent)).length;
  assert.equal(notes(), 0);
  await connect(hello('1.9.13'));
  assert.equal(notes(), 1);
  await connect(hello('1.9.14'));
  assert.equal(notes(), 0);
  await drop();
});

test('after a library update, a message that names files stays until it is closed; one without files goes by itself', async (t) => {
  await start({ page: M.DialogHost });
  const gone = [];
  const real = window.setTimeout; // 10 s: how long the live region says it
  t.after(() => { window.setTimeout = real; });
  window.setTimeout = (fn, ms, ...a) => (ms >= 1500 && ms !== 10_000 ? (gone.push(ms), 0) : real(fn, ms, ...a));
  for (const [text, timers] of [[`Copied 3 files\n${M.leftoversText(['TeamHelper.java'])}`, 0], ['Copied 3 files', 1]]) {
    installed = text;
    gone.length = 0;
    const done = M.updateLibraryInProject('C:\\robot');
    await wait();
    [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Update Kinetic').click();
    assert.equal(await done, true);
    await wait();
    assert.equal(gone.length, timers, text);
  }
});

test('a project with the new version but some old files is offered the update again', () => {
  const whole = M.compareLibrary('1.9.17', '1.9.17', null, []);
  assert.deepEqual([whole.projectOutdated, whole.projectMixed, whole.message], [false, false, null]);
  const half = M.compareLibrary('1.9.17', '1.9.17', null, ['ApiLog.java', 'Kinetic.java', 'ftc/A.java', 'ftc/B.java']);
  assert.deepEqual([half.projectOutdated, half.projectMixed], [true, true]);
  assert.match(half.message, /^4 files of Kinetic in the project are missing .*Kinetic 1\.9\.17: ApiLog\.java, Kinetic\.java, ftc\/A\.java, and 1 more\. Updating replaces them, also changes your team made on purpose, and keeps a copy of the old files\.$/);
  const robotToo = M.compareLibrary('1.9.17', '1.9.17', hello('1.9.13'), ['ApiLog.java']);
  assert.match(robotToo.message, /^Your robot code has Kinetic 1\.9\.13; this app ships 1\.9\.17\. 1 file of/);
});

test('the update says when it adds a line to the build file, and a copy with an unreadable version is not called installed', async () => {
  await start({ page: M.DialogHost });
  const ask = async (has) => {
    applied = has;
    versions = { bundled: '1.9.17', project: '1.9.13', replaces: [] };
    const answer = M.updateLibraryInProject('C:\\robot');
    await wait();
    const text = document.querySelector('.modal').textContent;
    [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Cancel').click();
    await answer;
    await wait(260);
    return text;
  };
  assert.match(await ask(true), /Your code outside com\/kinetic is not touched\./);
  assert.match(await ask(false), /It also adds the line that applies kinetic\.gradle to the end of the build file in TeamCode\. Your other code outside/);
  applied = true;

  const ctx = { dir: 'C:\\robot', info: { dir: 'C:\\robot', isFtcProject: true, hasKinetic: true, hasKineticGradle: true, git: null }, tools: null, setDir() {}, reload() {}, refresh() {} };
  const library = async (lib) => {
    await start({ project: 'C:\\robot', lib, page: () => M.createElement(M.ProjectCard, { ctx }) });
    await wait();
    return document.body.textContent;
  };
  const broken = await library({ bundled: '1.9.17', project: null });
  assert.match(broken, /! Unknown version/);
  assert.match(broken, /Update Kinetic in this project/);
  assert.match(await library({ bundled: '1.9.17', project: '1.9.17' }), /✓ Installed/);
});

test('the update names the files it replaces, and where the old ones go, before the click', async () => {
  await start({ page: M.DialogHost });
  const J = 'TeamCode/src/main/java/com/kinetic';
  const ask = async (replaces) => {
    versions = { bundled: '1.9.17', project: '1.9.17', replaces };
    const answer = M.updateLibraryInProject('C:\\robot');
    await wait();
    const text = document.querySelector('.modal').textContent;
    [...document.querySelectorAll('.modal button')].find((b) => b.textContent === 'Cancel').click();
    assert.equal(await answer, false);
    await wait(260);
    return text;
  };
  const many = await ask(['A', 'ftc/B', 'C', 'D', 'E', 'F', 'G'].map((f) => `${J}/${f}.java`));
  assert.match(many, /7 files will be replaced: A\.java, ftc\/B\.java, C\.java, D\.java, E\.java, and 2 more\./);
  assert.match(many, /Any change your team made in them is replaced, too\. .*copy of the old files in the project's kinetic-backup folder/);
  // The rest is one click away.
  assert.match(many, /Show all 7 files.*F\.javaG\.java/s);
  const few = await ask(['TeamCode/kinetic.gradle']);
  assert.doesNotMatch(few, /Show all/);
  assert.match(few, /1 file will be replaced: kinetic\.gradle\. Any change your team made in it /);
  assert.doesNotMatch(await ask([]), /replaced/);
  assert.match(await ask(undefined), /The files of the older copy will be replaced\. Any change your team made in them /);
});

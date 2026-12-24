// The message lane (src/components/toast.tsx): which messages stay, how many show at once, and what a repeat does.  The
// real <ToastHost/> runs in jsdom with a mocked clock.  Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { bundle } from './fix19/bundle.mjs';

let M;
let cleanup;
let root;
let ids = [];
const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });

before(async () => {
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  dom.window.ResizeObserver = globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const b = await bundle('toast-lane', [
    "export { notify, dismissToast, ToastHost } from './src/components/toast.tsx';",
    "export { createElement } from 'react';",
    "export { createRoot } from 'react-dom/client';",
    "export { flushSync } from 'react-dom';",
  ]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => {
  cleanup?.();
  dom.window.close();
});

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  dom.window.setTimeout = globalThis.setTimeout;
  dom.window.clearTimeout = globalThis.clearTimeout;
  dom.window.innerHeight = 640;
  root = M.createRoot(document.getElementById('root'));
  M.flushSync(() => root.render(M.createElement(M.ToastHost)));
});
afterEach(() => {
  for (const id of ids) say(() => M.dismissToast(id));
  ids = [];
  pass(1000);
  M.flushSync(() => root.unmount());
  mock.timers.reset();
});

const say = (fn) => M.flushSync(fn);
const notify = (...a) => say(() => ids.push(M.notify(...a)));
const pass = (ms) => say(() => mock.timers.tick(ms));
const texts = () => [...document.querySelectorAll('.toast:not(.leaving) .toast-body')].map((e) => e.lastChild.nodeType === 3 ? e.lastChild.data : e.childNodes[e.childNodes.length - 2].data);
const press = (sel) => say(() => document.querySelector(sel).click());
const action = { label: 'Fix it', onClick() {} };

test('an error or a warning with a button stays, whatever time its caller names; the others go away', () => {
  notify('Error', 'err', { action, timeoutMs: 4000 });
  notify('Warning', 'warn', { action, timeoutMs: 15000 });
  pass(3_600_000);
  assert.deepEqual(texts(), ['Error', 'Warning']);
  press('.toast .toast-close');
  pass(300);
  press('.toast .toast-action button');
  pass(300);
  assert.deepEqual(texts(), []);
  notify('Saved', 'ok', { action });
  notify('Note', 'info');
  pass(16_000);
  assert.deepEqual(texts(), []);
});

test('a short window shows two; a new message always shows, and a warning it hides comes back', () => {
  notify('STOP failed', 'err', { timeoutMs: 0 });
  notify('Old library', 'warn', { action });
  notify('Saved', 'ok');
  assert.deepEqual(texts(), ['STOP failed', 'Saved'], 'the error keeps its place');
  notify('Copied', 'ok');
  assert.deepEqual(texts(), ['STOP failed', 'Copied']);
  pass(6000);
  assert.deepEqual(texts(), ['STOP failed', 'Old library']);
});

test('a tall window shows four, and older Undo messages do not come back', () => {
  dom.window.innerHeight = 1000;
  for (let i = 1; i <= 6; i++) notify(`Deleted ${i}`, 'info', { action: { label: 'Undo', onClick() {} } });
  assert.deepEqual(texts(), ['Deleted 3', 'Deleted 4', 'Deleted 5', 'Deleted 6']);
  press('.toast .toast-close');
  pass(300);
  assert.deepEqual(texts(), ['Deleted 4', 'Deleted 5', 'Deleted 6']);
});

test('a repeated warning that stays is one message, and its button does the newest thing', () => {
  const done = [];
  for (const n of [1, 2, 3]) notify('Could not send', 'warn', { action: { label: 'Try again', onClick: () => done.push(n) } });
  assert.deepEqual(texts(), ['Could not send']);
  press('.toast .toast-action button');
  pass(300);
  assert.deepEqual([done, texts()], [[3], []]);
});

test('a repeated message shows once, as a new one with its full time', () => {
  dom.window.innerHeight = 1000;
  notify('The target speed is 0', 'warn');
  pass(4000);
  const before = document.querySelector('.toast');
  notify('The target speed is 0', 'warn');
  assert.deepEqual(texts(), ['The target speed is 0']);
  assert.ok(document.querySelector('.toast') !== before, 'it slides in again: this happened again');
  notify('INIT was refused', 'err');
  notify('The target speed is 0', 'info');
  assert.equal(texts().length, 3, 'another text or kind is another message');
  pass(4000);
  assert.equal(texts().length, 3);
  pass(1500);
  assert.deepEqual(texts(), ['INIT was refused']);
});

test('two Undo messages with the same words both stay: each brings back something else', () => {
  dom.window.innerHeight = 1000;
  for (let i = 0; i < 2; i++) notify('Card deleted', 'info', { action: { label: 'Undo', onClick() {} } });
  assert.equal(texts().length, 2);
});

test('the locked layout says so in a note that goes away, once', () => {
  const src = readFileSync(new URL('../src/dashboard/layoutStore.ts', import.meta.url), 'utf8');
  assert.ok(/The layout is locked\. Unlock it to \$\{what\}\.`, 'info', \{\s+timeoutMs: 4500,\s+once: true,/.test(src));
});

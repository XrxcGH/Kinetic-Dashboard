// A robot web page that crashed or hangs is noticed (src/pages/integrations/pageHealth.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASK_MS, watchPage } from '../src/pages/integrations/pageHealth.ts';

function start(t) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const on = {};
  const answers = [];
  const page = {
    isConnected: true,
    loading: false,
    hangs: false,
    isLoading: () => page.loading,
    executeJavaScript: () => new Promise((r) => (page.hangs ? answers.push(r) : r(0))),
    addEventListener: (type, f) => (on[type] = f),
    asks: false,
  };
  const said = [];
  watchPage(page, (h) => said.push(h), () => page.asks);
  const pass = async (n) => {
    for (let i = 0; i < n; i++) {
      t.mock.timers.tick(ASK_MS);
      await new Promise((r) => setImmediate(r));
    }
  };
  return { page, on, said, answers, pass };
}

test('a page that answers says nothing; one that stops answering is not responding, until it answers again', async (t) => {
  const { page, on, said, answers, pass } = start(t);
  on['dom-ready']();
  await pass(10);
  assert.deepEqual(said, []);
  page.hangs = true;
  await pass(2);
  assert.deepEqual(said, [], 'busy for a moment');
  await pass(1);
  assert.deepEqual(said, ['hung']);
  page.hangs = false;
  answers[0](0);
  await pass(3);
  assert.deepEqual(said, ['hung', 'ok']);
});

test('a page whose process ended has stopped, until it loads again', async (t) => {
  const { on, said, pass } = start(t);
  on['dom-ready']();
  on['render-process-gone']();
  await pass(5);
  assert.deepEqual(said, ['stopped']);
  on['did-start-loading']();
  assert.deepEqual(said, ['stopped', 'ok']);
});

test('a page that waits for the answer to its message is not a hang, but one that hangs afterward is', async (t) => {
  const { page, on, said, answers, pass } = start(t);
  on['dom-ready']();
  page.hangs = true;
  await pass(2);
  page.asks = true;
  await pass(20);
  assert.deepEqual(said, []);
  page.asks = false;
  await pass(1);
  assert.deepEqual(said, [], 'the time with the message does not count');
  await pass(1);
  assert.deepEqual([said, answers.length], [['hung'], 1]);
  page.asks = true;
  await pass(1);
  assert.deepEqual(said, ['hung', 'ok']);
  page.asks = false;
  on['render-process-gone']();
  page.asks = true;
  await pass(3);
  assert.deepEqual(said, ['hung', 'ok', 'stopped']);
});

test('a slow load is not a hang, and a closed tab is not asked', async (t) => {
  const { page, said, answers, pass } = start(t);
  page.hangs = page.loading = true;
  await pass(20);
  page.loading = false;
  page.isConnected = false;
  await pass(5);
  assert.deepEqual([said, answers.length], [[], 0]);
});

test('Robot Web Apps watches each page and names both states', () => {
  const src = readFileSync(new URL('../src/pages/IntegrationsPage.tsx', import.meta.url), 'utf8');
  assert.match(src, /watchPage\(/);
  assert.match(src, /This page stopped/);
  assert.match(src, /This page is not responding/);
});

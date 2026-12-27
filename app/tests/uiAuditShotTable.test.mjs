// The UI audit's Shot table visit on a Dashboard whose tab changes under it (Auto tabs goes back to Setup when an auto
// ends): it finds the card's tab again, and a card without its fit switch still fails.  jsdom stands in for the page.
// Run: npm test
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-visit-'));
process.env.UI_AUDIT_OUT = out;
const { visitShotTable } = await import('../scripts/ui-audit/visits/shot-table.mjs');
const { errors, results } = await import('../scripts/ui-audit/run.mjs');
after(() => fs.rmSync(out, { recursive: true, force: true }));

/** Setup and Tuning tabs; the card is on Tuning.  `leave()` is the app's own way back to Setup. */
function dashboard({ fits = ['Off', 'Line', 'Curve'], open = 0 } = {}) {
  const { window } = new JSDOM('<main class="page"><div role="tablist"><button role="tab">Setup</button><button role="tab">Tuning</button></div><div id="body"></div></main>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const { document } = window;
  window.Element.prototype.getBoundingClientRect = () => ({ width: 50, height: 20 }); // jsdom has no layout
  window.Element.prototype.scrollIntoView = () => {};
  window.__uiAudit = { run: () => ({ findings: [], stats: { ms: 0 } }) };
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const show = (i) => {
    tabs.forEach((t, k) => t.setAttribute('aria-selected', String(k === i)));
    document.getElementById('body').innerHTML =
      i === 1
        ? `<div data-shot-table="Shooter/Table"><div class="sp-toolbar"><button>Hardware</button></div><i data-shot-stale></i><div data-shot-fit><div role="radiogroup">${fits.map((f) => `<button>${f}</button>`).join('')}</div></div></div>`
        : '';
    document.querySelector('.sp-toolbar button')?.addEventListener('click', () => document.getElementById('body').insertAdjacentHTML('beforeend', '<i data-shot-setup></i>'));
  };
  tabs.forEach((t, i) => t.addEventListener('click', () => show(i)));
  show(open);
  const names = ['window', 'document', 'localStorage', 'requestAnimationFrame', 'getComputedStyle'];
  const page = {
    async evaluate(fn, ...args) {
      const old = names.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
      for (const n of names) Object.defineProperty(globalThis, n, { value: n === 'window' ? window : typeof window[n] === 'function' ? window[n].bind(window) : window[n], configurable: true, writable: true });
      try {
        return await fn(...args);
      } finally {
        names.forEach((n, i) => (old[i] ? Object.defineProperty(globalThis, n, old[i]) : delete globalThis[n]));
      }
    },
    async waitForSelector(sel, { timeout }) {
      for (const end = Date.now() + Math.min(timeout, 200); ; await new Promise((r) => setTimeout(r, 10))) {
        const e = document.querySelector(sel);
        if (e) return { evaluate: async (fn) => fn(e) };
        if (Date.now() > end) throw new Error(`no ${sel}`);
      }
    },
    $: async (sel) => document.querySelector(sel),
    // each picture is a moment in which the auto may end
    screenshot: async () => show(0),
    keyboard: { press: async () => {} },
  };
  return page;
}

const visit = async (page) => {
  errors.length = results.length = 0;
  await visitShotTable(page, { id: 'c', label: 'c' }, { id: 'dashboard', label: 'Dashboard' });
  return errors.map((e) => e.message);
};

for (const open of [0, 1])
  test(`the visit finds the card's tab again after the app left it (${open ? 'the card was on screen' : 'the card is on another tab'} at first)`, async () => {
    assert.deepEqual(await visit(dashboard({ open })), []);
    assert.deepEqual(results.map((r) => r.state), ['Shot table: shot log seeded', 'Shot table: line fit', 'Shot table: curve fit', 'Shot table: hardware setup']);
  });

test('a card that lacks a fit button still fails', async () => {
  assert.deepEqual(await visit(dashboard({ fits: ['Off', 'Line'] })), ['The fit switch has no Curve button']);
});

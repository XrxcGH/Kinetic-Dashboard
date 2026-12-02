// Unit tests for the UI audit's prelude (scripts/ui-audit/prelude.js): the settings it seeds before the app loads, in
// particular the generic cfg.appSettings seed (item 4 S9) that later runs use for other keys (competitionMode).
// The prelude runs in a page; here it runs against small stand-ins for localStorage, sessionStorage, and the DOM.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../scripts/ui-audit/prelude.js', import.meta.url), 'utf8');

class MemStorage {
  constructor(init = {}) {
    this.m = new Map(Object.entries(init));
  }
  getItem(k) {
    return this.m.has(k) ? this.m.get(k) : null;
  }
  setItem(k, v) {
    this.m.set(k, String(v));
  }
  removeItem(k) {
    this.m.delete(k);
  }
}

/** Runs the prelude with `cfg` and returns the two storages afterwards. */
function runPrelude(cfg, { local = {}, session = {} } = {}) {
  const localStorage = new MemStorage(local);
  const sessionStorage = new MemStorage(session);
  class Ctx {}
  for (const n of ['beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'closePath', 'arc', 'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'strokeRect', 'clearRect', 'fillRect', 'fillText', 'strokeText'])
    Ctx.prototype[n] = () => {};
  const window = { localStorage, sessionStorage, WebSocket: function WS() {} };
  const document = { readyState: 'complete', getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } };
  const g = {};
  new Function('window', 'document', 'globalThis', 'CanvasRenderingContext2D', 'location', `${SRC}\n__kineticAuditPrelude(${JSON.stringify(cfg)});`)(window, document, g, Ctx, { href: 'http://localhost:5181/' });
  return { local: localStorage, session: sessionStorage };
}

const BASE = { theme: 'dark', scale: 1.25, accent: null, host: 'localhost', port: 5811, basePort: '5181', showPages: [], startPage: 'dashboard' };
const settings = (s) => JSON.parse(s.local.getItem('kinetic.appSettings'));

test('the combo basics: theme, UI scale, robot address, and the start page on the first load only', () => {
  const s = runPrelude(BASE);
  assert.equal(s.local.getItem('kinetic.theme'), 'dark');
  assert.equal(s.local.getItem('kinetic.uiScale'), '1.25');
  assert.deepEqual(JSON.parse(s.local.getItem('kinetic.connection')), { host: 'localhost', port: 5811 });
  assert.equal(s.local.getItem('kinetic.page'), 'dashboard');
  const again = runPrelude({ ...BASE, startPage: 'settings' }, { local: { 'kinetic.__auditSeeded': '1', 'kinetic.page': 'autos' } });
  assert.equal(again.local.getItem('kinetic.page'), 'autos', 'a reload keeps the page the audit went to');
});

test('cfg.appSettings is merged into kinetic.appSettings; null removes a key; the team color still applies', () => {
  const s = runPrelude(
    { ...BASE, accent: '#c58a0a', appSettings: { teamIdentity: { number: '888888', name: '' }, textInputSendButton: false, competitionMode: null } },
    { local: { 'kinetic.appSettings': JSON.stringify({ projectDir: 'C:/team', competitionMode: true }) } },
  );
  assert.deepEqual(settings(s), { projectDir: 'C:/team', accentColor: '#c58a0a', teamIdentity: { number: '888888', name: '' }, textInputSendButton: false });
});

test('no accent and no appSettings: the team color key is removed and nothing else changes', () => {
  const s = runPrelude(BASE, { local: { 'kinetic.appSettings': JSON.stringify({ accentColor: '#123456', recentHosts: ['a'] }) } });
  assert.deepEqual(settings(s), { recentHosts: ['a'] });
  // a later key can be seeded the same way (AUDIT-45 seeds competitionMode)
  assert.deepEqual(settings(runPrelude({ ...BASE, appSettings: { competitionMode: true } })), { competitionMode: true });
  // a malformed appSettings is ignored
  assert.deepEqual(settings(runPrelude({ ...BASE, appSettings: ['x'] })), {});
});

test('a requested Dashboard tab is added to the saved layout once, replacing a tab with the same id', () => {
  const layout = { version: 1, tabs: [{ id: 't1', name: 'Setup', widgets: [] }, { id: 'audit-text-input', name: 'old', widgets: [] }] };
  const tab = { id: 'audit-text-input', name: 'Text input', widgets: [{ id: 'w', type: 'text-input', x: 0, y: 0, w: 4, h: 2, config: {} }] };
  const s = runPrelude(BASE, {
    local: { 'kinetic.layoutName': 'Match day', 'kinetic.layout.Match day': JSON.stringify(layout) },
    session: { 'kinetic.__auditAddTab': JSON.stringify(tab) },
  });
  const out = JSON.parse(s.local.getItem('kinetic.layout.Match day'));
  assert.deepEqual(out.tabs.map((t) => t.name), ['Setup', 'Text input']);
  assert.equal(s.session.getItem('kinetic.__auditAddTab'), null, 'the request is used once');
  // no saved layout yet: nothing is written
  const none = runPrelude(BASE, { session: { 'kinetic.__auditAddTab': JSON.stringify(tab) } });
  assert.equal(none.local.getItem('kinetic.layout.default'), null);
});

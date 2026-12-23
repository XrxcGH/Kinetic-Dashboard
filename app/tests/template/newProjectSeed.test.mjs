// The New project dialog's audit seed (app/src/pages/code/newProjectAuditSeed.dev.ts) and the wiring around
// it: the seed is loaded only in dev builds and registers only while the UI audit runs; a preview makes no native call
// (every native call of the dialog is in LIVE_OPS, and each use of LIVE_OPS stops first in a preview); the Template
// tab is the Project card's sixth tab; and the audit visits the dialog and the wrist.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
/** The source with its line comments blanked out (same length, so indexes stay). */
const code = (src) => src.replace(/^[ \t]*\/\/.*$/gm, (m) => ' '.repeat(m.length));

test('the seed loads only behind import.meta.env.DEV, from CodePage alone, and its host renders only in dev builds', () => {
  const page = read('src/pages/CodePage.tsx');
  assert.match(page, /\nif \(import\.meta\.env\.DEV\) void import\('\.\/code\/newProjectAuditSeed\.dev'\);\n/);
  const browser = page.slice(page.indexOf('if (!isElectron) {'), page.indexOf('return <CodePageDesktop />;'));
  assert.match(browser, /\{import\.meta\.env\.DEV && <NewProjectPreviewHost \/>\}/, 'the host sits in the plain-browser fallback');
  assert.equal((page.match(/NewProjectPreviewHost \/>/g) ?? []).length, 1);
  const users = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !e.name.startsWith('newProjectAuditSeed') && /(import\(|from )'[^']*newProjectAuditSeed/.test(fs.readFileSync(p, 'utf8'))) users.push(path.relative(APP, p).replace(/\\/g, '/'));
    }
  };
  walk(path.join(APP, 'src'));
  assert.deepEqual(users, ['src/pages/CodePage.tsx']);
});

test('the seed registers only under globalThis.__kineticAudit and calls nothing native', () => {
  const seed = code(read('src/pages/code/newProjectAuditSeed.dev.ts'));
  assert.match(seed, /\nif \(G\.__kineticAudit\) G\.__kineticNewProjectSeed = seed;\n/);
  assert.equal((seed.match(/__kineticNewProjectSeed =/g) ?? []).length, 1);
  assert.doesNotMatch(seed, /\bnative\.|lib\/ipc|window\.kinetic|fetch\(|WebSocket/);
  for (const s of ['unavailable', 'form', 'kit', 'advanced', 'problems', 'running', 'success', 'successInitOnly', 'error', 'reset']) {
    assert.ok(seed.includes(`'${s}'`), `state ${s}`);
  }
});

test('a preview makes no native call: native.* is only in LIVE_OPS, and each LIVE_OPS use stops in a preview first', () => {
  const src = code(read('src/pages/code/NewProjectDialog.tsx'));
  const start = src.indexOf('const LIVE_OPS: NewProjectOps = {');
  const end = read('src/pages/code/NewProjectDialog.tsx').indexOf('// --- end LIVE_OPS ---');
  assert.ok(start > 0 && end > start);
  for (const m of src.matchAll(/\bnative\./g)) assert.ok(m.index > start && m.index < end, `native call outside LIVE_OPS at ${m.index}`);
  const uses = [...src.matchAll(/LIVE_OPS\.\w+\(/g)];
  assert.ok(uses.length >= 5);
  for (const m of uses) {
    // the handler around it: from the nearest arrow or function start
    const before = src.slice(Math.max(0, m.index - 1500), m.index);
    const handler = before.slice(Math.max(before.lastIndexOf('async () => {'), before.lastIndexOf('onClick={')));
    assert.match(handler, /if \(preview[^)]*\) return;|preview \?|preview \|\|/, `LIVE_OPS use without a preview guard: ${src.slice(m.index, m.index + 40)}`);
  }
  // The project's guide opens on the Help page, with the new project open, not in another program.
  assert.match(src, /onOpenProject\(actions\.projectDir\);\n\s+onClose\(\);\n\s+navigate\('docs', \{ path: actions\.doc\.path \}\);/);
  assert.doesNotMatch(src, /shell\.openPath/);
  // Close and Escape wait while it runs.
  assert.match(src, /const close = \(\) => \{\n {4}if \(!running\) onClose\(\);\n {2}\};/);
  assert.match(src, /<Modal title="New robot project" onClose=\{close\}/);
});

test('the Template tab is the Project card’s sixth tab, and its body is TemplateTab', () => {
  const card = read('src/pages/code/ProjectCard.tsx');
  assert.match(card, /type ProjectTab = 'overview' \| 'history' \| 'local' \| 'github' \| 'robot' \| 'template';/);
  assert.match(card, /\{ id: 'template', label: 'Template', icon: 'box', title: `Start a new robot project from the \$\{PRODUCT\} starter template` \}/);
  assert.match(card, /<CardTabPanel idBase="proj" id="template" active=\{tab === 'template'\}>\s*<TemplateTab ctx=\{tabCtx\} active=\{tab === 'template'\} \/>/);
  const tabs = read('src/pages/code/SourceTabs.tsx');
  assert.match(tabs, /export function TemplateTab\(\{ ctx, active \}: \{ ctx: Ctx; active: boolean \}\)/);
  assert.match(tabs, /onOpenProject=\{\(d\) => ctx\.setDir\(d\)\}/, 'a new project opens through tabCtx.setDir (its Overview)');
});

test('the UI audit visits New project on code and the wrist on mechanisms, each in its own function', () => {
  const src = read('scripts/ui-audit/audit.mjs');
  assert.match(src, /\n {2}if \(p\.id === 'code'\) await visitNewProject\(page, combo, p\); \/\/ tpl-dialog\n/);
  assert.match(src, /\n {2}if \(p\.id === 'mechanisms'\) await visitMechanismsWrist\(page, combo, p\); \/\/ tpl-dialog\n/);
  const block = src.slice(src.indexOf('\n// --- tpl-dialog ---\n'), src.indexOf('\n// --- end tpl-dialog ---\n'));
  assert.ok(block.length > 0);
  assert.match(block, /async function visitNewProject\(page, combo, p\)/);
  assert.match(block, /async function visitMechanismsWrist\(page, combo, p\)/);
  assert.match(block, /window\.__kineticNewProjectSeed is missing/, 'a missing seed is an error');
  const wrist = block.slice(block.indexOf('async function visitMechanismsWrist'));
  for (const sel of ['data-mech-mounted-on', 'data-mech-feedback', 'data-mech-step="check"', 'data-mech-remove']) assert.ok(wrist.includes(sel), sel);
  assert.match(wrist, /is not in the "Mounted on" picker/, 'a missing arm is an error, not a skip');
  assert.doesNotMatch(wrist, /data-mech-save|testStart|simOp\(/, 'nothing is saved or started');
});

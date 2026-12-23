// Text checks of the navigation wiring for the Auto Builder page (no TSX imports): its entry in src/pages/index.ts
// right after Autos & Field, the full-height page set in App.tsx, and its icon in shell/NavIcons.tsx.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

/** The page entries in order, parsed the way the UI audit's readPages() does (one `{ id, label, ... }` per page). */
function pageEntries() {
  const src = read('pages/index.ts');
  const start = src.indexOf('export const pages');
  assert.ok(start >= 0, 'pages/index.ts exports `pages`');
  const body = src.slice(start, src.indexOf('];', start));
  const re = /\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g;
  const hits = [];
  let m;
  while ((m = re.exec(body))) hits.push({ id: m[1], label: m[2], at: m.index });
  return hits.map((h, i) => {
    const chunk = body.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : body.length);
    return { id: h.id, label: h.label, section: /section:\s*'([^']+)'/.exec(chunk)?.[1], optional: /optional:\s*true/.test(chunk), chunk };
  });
}

test('pages/index.ts lists the Auto Builder directly after Autos & Field, both in the Autos & Field group', () => {
  const pages = pageEntries();
  const at = pages.findIndex((p) => p.id === 'autos');
  assert.ok(at >= 0, 'autos is listed');
  const next = pages[at + 1];
  assert.equal(next?.id, 'autobuilder');
  assert.equal(next.label, 'Auto Builder');
  assert.equal(pages[at].section, 'Autos & Field');
  assert.equal(next.section, 'Autos & Field');
  assert.equal(next.optional, false, 'the Auto Builder is always listed');
  assert.match(next.chunk, /component:\s*AutoBuilderPage\b/);
  assert.match(read('pages/index.ts'), /import AutoBuilderPage from '\.\.\/autobuilder\/AutoBuilderPage';/);
  assert.equal(pages.filter((p) => p.id === 'autobuilder').length, 1, 'listed once');
});

test('App.tsx: the Auto Builder is a full-height page (FILL_PAGES)', () => {
  const m = /const FILL_PAGES = new Set\(\[([^\]]*)\]\)/.exec(read('App.tsx'));
  assert.ok(m, 'App.tsx defines FILL_PAGES');
  const ids = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(ids.includes('autobuilder'), `FILL_PAGES has autobuilder (${ids.join(', ')})`);
  assert.ok(ids.includes('dashboard'), 'FILL_PAGES keeps the dashboard');
});

test('NAV_ICONS has an Auto Builder icon, different from the Autos & Field icon', () => {
  const file = fs.existsSync(path.join(SRC, 'shell', 'NavIcons.tsx')) ? 'shell/NavIcons.tsx' : 'App.tsx';
  const src = read(file);
  const start = src.indexOf('const NAV_ICONS');
  assert.ok(start >= 0, `${file} defines NAV_ICONS`);
  const body = src.slice(start);
  const icon = (id) => {
    const m = new RegExp(`\\n\\s*${id}:\\s*(\\(|<)`).exec(body);
    if (!m) return null;
    const from = m.index + m[0].length;
    const next = body.slice(from).search(/\n {2}(\/\/|[a-z]+:)/);
    return body.slice(from, next < 0 ? undefined : from + next).trim();
  };
  const ab = icon('autobuilder');
  assert.ok(ab, `${file}: NAV_ICONS has an autobuilder key`);
  assert.match(ab, /<path\b/, 'the icon draws a path');
  assert.notEqual(ab, icon('autos'), 'it differs from the Autos & Field icon');
});

test('the side menu groups (1.9.13): each page in its group, and each group in one run', () => {
  const groups = [];
  for (const p of pageEntries()) {
    if (groups.at(-1)?.[0] !== p.section) groups.push([p.section, []]);
    groups.at(-1)[1].push(p.id);
  }
  assert.deepEqual(groups, [
    ['Drive', ['dashboard', 'driver', 'controllers', 'practice']],
    ['Robot', ['hardware', 'testday', 'tunables', 'mechanisms', 'drivetuning', 'shooter', 'vision']],
    ['Autos & Field', ['autos', 'autobuilder', 'field3d']],
    ['Code', ['editor', 'code', 'integrations']],
    ['App', ['logs', 'docs', 'settings']],
  ]);
});

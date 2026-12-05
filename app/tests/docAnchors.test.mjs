// Help links from the app land on a guide and a heading (item 6 C7; plan .claude/handoff/plans/item6-copy.md §3 S2):
// every literal openDoc(page, anchor) in app/src (a string or a string constant) and every slotHelp `doc` entry names
// a guide that exists in docs/ and, when it has an anchor, a heading (or an explicit <a id>) of that guide. Anchors use
// the Help page's own slugify, read from app/src/pages/docs/markdown.ts, with its "-1", "-2" suffixes for repeats.
// A docs lane that renames a heading changes its slug: it reports the rename and lane 6-fixups (6 S19) updates every
// link; KNOWN_BROKEN below lists the links that were already broken when this test was written, for 6 S19 to fix.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIND_HELP, CARD_HELP } from '../src/dashboard/slotHelp.ts';

const APP = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(APP, 'src');
const DOCS = fileURLToPath(new URL('../../docs/', import.meta.url));
const rel = (abs) => relative(APP, abs).split('\\').join('/');

/**
 * Links that were broken on main 462e972 when this test was written (none); item 6 S19 fixes each and removes its row.
 * Each row: 'page#anchor' with the file that links it.
 */
const KNOWN_BROKEN = new Map([
  // ['robot-api.md#some-anchor', 'src/x.tsx: reason; for 6 S19'],
]);

// ---------------------------------------------------------------------------------------------- the Help page's rule

const MARKDOWN_TS = readFileSync(join(SRC, 'pages', 'docs', 'markdown.ts'), 'utf8');

/** slugify exactly as markdown.ts writes it (its body, which has no types, run as a function). */
const slugify = (() => {
  const m = /export function slugify\(text: string\): string \{\n([\s\S]*?)\n\}/.exec(MARKDOWN_TS);
  assert.ok(m, 'app/src/pages/docs/markdown.ts exports slugify(text: string): string');
  return new Function('text', m[1]);
})();

/** The heading anchors of a guide as the Help page gives them, plus every explicit <a id> or <a name>. */
function anchorsOf(markdown) {
  const out = new Set();
  const used = new Map();
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    for (const a of line.matchAll(/<a\s+(?:[^>]*\s)?(?:id|name)\s*=\s*"([^"]+)"/gi)) out.add(a[1]);
    const h = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    // as rendered: link text kept, HTML tags dropped, code and emphasis marks dropped
    const shown = h[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[`*]/g, '');
    const base = slugify(shown) || 'section';
    let n = used.get(base) ?? 0;
    let id = n ? `${base}-${n}` : base;
    while (out.has(id)) id = `${base}-${++n}`;
    used.set(base, n + 1);
    out.add(id);
  }
  return out;
}

const anchorCache = new Map();
function guideAnchors(page) {
  if (!anchorCache.has(page)) anchorCache.set(page, anchorsOf(readFileSync(join(DOCS, page), 'utf8')));
  return anchorCache.get(page);
}

// ---------------------------------------------------------------------------------------------- the links

function codeFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) codeFiles(p, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const SOURCES = codeFiles(SRC).map((f) => ({ file: rel(f), text: readFileSync(f, 'utf8') }));

/** String constants (`const NAME = '...'`), per file and across app/src (for imported ones such as SETUP_DOC). */
function constants() {
  const local = new Map();
  const global = new Map();
  for (const { file, text } of SOURCES) {
    const m = new Map();
    for (const c of text.matchAll(/\bconst ([A-Z][A-Z0-9_]*)\s*=\s*'([^'\n]*)'/g)) {
      m.set(c[1], c[2]);
      if (/export const/.test(text.slice(Math.max(0, c.index - 7), c.index + 6))) global.set(c[1], c[2]);
    }
    local.set(file, m);
  }
  return { local, global };
}

const STR = String.raw`'([^'\n]*)'|"([^"\n]*)"|([A-Z][A-Z0-9_]*)`;
const OPEN_DOC = new RegExp(String.raw`\bopenDoc\(\s*(?:${STR})\s*(?:,\s*(?:${STR})\s*)?\)`, 'g');

/** Every openDoc call whose arguments are literals or string constants: {file, line, page, anchor}. */
export function openDocLinks() {
  const { local, global } = constants();
  const out = [];
  for (const { file, text } of SOURCES) {
    for (const m of text.matchAll(OPEN_DOC)) {
      const val = (s1, s2, id) => (s1 ?? s2 ?? (id ? (local.get(file).get(id) ?? global.get(id) ?? `<unresolved ${id}>`) : undefined));
      out.push({ file, line: text.slice(0, m.index).split('\n').length, page: val(m[1], m[2], m[3]), anchor: val(m[4], m[5], m[6]) ?? null });
    }
  }
  return out;
}

/** Every slotHelp doc entry: the literal `doc: { page, anchor }` rows of slotHelp.ts and the exported help objects. */
export function slotHelpLinks() {
  const out = new Map();
  const src = readFileSync(join(SRC, 'dashboard', 'slotHelp.ts'), 'utf8');
  for (const m of src.matchAll(/\bdoc:\s*\{\s*page:\s*'([^']+)',\s*anchor:\s*'([^']*)'\s*\}/g)) {
    out.set(`${m[1]}#${m[2]}`, { file: 'src/dashboard/slotHelp.ts', line: src.slice(0, m.index).split('\n').length, page: m[1], anchor: m[2] });
  }
  for (const h of [...Object.values(BIND_HELP), ...Object.values(CARD_HELP)]) {
    if (!h?.doc) continue;
    const k = `${h.doc.page}#${h.doc.anchor}`;
    if (!out.has(k)) out.set(k, { file: `src/dashboard/slotHelp.ts (${h.id})`, line: 0, page: h.doc.page, anchor: h.doc.anchor });
  }
  return [...out.values()];
}

function problemOf(link) {
  if (!link.page || link.page.startsWith('<unresolved')) return `the page is not a literal or a string constant (${link.page})`;
  if (!existsSync(join(DOCS, link.page))) return `no guide docs/${link.page}`;
  if (link.anchor && !guideAnchors(link.page).has(link.anchor)) return `no heading "${link.anchor}" in docs/${link.page}`;
  return null;
}

// ---------------------------------------------------------------------------------------------- tests

test('slugify is the Help page rule (read from markdown.ts) and anchorsOf numbers repeats', () => {
  assert.equal(slugify('Kinetic shows port 5812'), 'kinetic-shows-port-5812');
  assert.equal(slugify('  Shooter & Vision: the Aim card  '), 'shooter--vision-the-aim-card');
  const a = anchorsOf('# T\n## Hubs card\n```\n## not a heading\n```\n## `Kinetic.loop()` and the **Loop** card\n## Hubs card\n<a id="old-name"></a>\n## [Auto Builder](x.md) page\n');
  assert.deepEqual([...a], ['t', 'hubs-card', 'kineticloop-and-the-loop-card', 'hubs-card-1', 'old-name', 'auto-builder-page']);
});

test('the openDoc and slotHelp scans find the links the app has', () => {
  const od = openDocLinks();
  assert.ok(od.length >= 10, `found only ${od.length} openDoc calls with literal arguments`);
  assert.ok(od.some((l) => l.page === 'auto-builder.md' && l.anchor === 'run-it-on-the-robot'), 'the Auto Builder "Run it on the robot" link');
  assert.ok(
    od.some((l) => l.file === 'src/pages/TunablesPage.tsx' && l.page === 'robot-setup.md' && l.anchor === 'recommended-make-your-constants-tunable'),
    'SETUP_DOC (imported) + TUNABLES_DOC_HASH (local) resolve in TunablesPage.tsx',
  );
  assert.ok(od.some((l) => l.file === 'src/shell/ConnectionBar.tsx' && l.page === 'robot-setup.md' && l.anchor === null), 'openDoc(SETUP_DOC) with no anchor');
  const sh = slotHelpLinks();
  assert.ok(sh.length >= 10, `found only ${sh.length} slotHelp doc entries`);
  assert.ok(sh.every((l) => l.anchor), 'every slotHelp entry has an anchor');
});

test('every literal openDoc(page, anchor) and every slotHelp doc entry lands on a guide and a heading', () => {
  const problems = [];
  const stillBroken = new Set();
  for (const link of [...openDocLinks(), ...slotHelpLinks()]) {
    const p = problemOf(link);
    const key = `${link.page}#${link.anchor ?? ''}`;
    if (p && KNOWN_BROKEN.has(key)) {
      stillBroken.add(key);
      continue;
    }
    if (p) problems.push(`${link.file}${link.line ? `:${link.line}` : ''}  openDoc(${link.page}${link.anchor ? `, ${link.anchor}` : ''}): ${p}`);
  }
  assert.deepEqual(
    problems,
    [],
    'Help links that do not resolve. A heading rename changes its slug (app/src/pages/docs/markdown.ts slugify): report it; lane 6-fixups (6 S19) updates the link.',
  );
  const fixed = [...KNOWN_BROKEN.keys()].filter((k) => !stillBroken.has(k));
  assert.deepEqual(fixed, [], 'These KNOWN_BROKEN links work now: remove their rows');
});

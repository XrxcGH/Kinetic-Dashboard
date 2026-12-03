// Relative links in the shipped guides resolve: every `[text](file.md)` and `[text](file.md#anchor)` in docs/**/*.md,
// README.md, and robot/README.md names a file that exists, and every anchor (`#anchor` in the same file or another
// guide) names a heading of that file.  Anchors follow the Help page's own rule (app/src/pages/docs/markdown.ts
// slugify: GitHub-style, lowercase, punctuation dropped, spaces to dashes, "-1", "-2" for repeats).  Links inside code
// blocks and inline code are not links.  Web links (http, https, mailto) are not checked here (docsLinks.test.mjs
// checks the banned hosts).
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

const rel = (abs) => relative(REPO, abs).split('\\').join('/');

function mdFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) mdFiles(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

/** The same rule as app/src/pages/docs/markdown.ts slugify. */
export function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** A heading's text as the rendered page shows it: inline code, emphasis, and link targets dropped. */
function headingText(md) {
  return md
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|[^\w])\*(?!\s)([^*]*?)\*/g, '$1$2')
    .replace(/\s+#+\s*$/, '');
}

/** The lines of a markdown file outside fenced code blocks, with their line numbers. */
function proseLines(text) {
  const out = [];
  let fence = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^\s*(```+|~~~+)/.exec(line);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
      return;
    }
    if (!fence) out.push({ line, n: i + 1 });
  });
  return out;
}

/** Every heading anchor of a markdown text, with the Help page's repeat suffixes. */
export function anchorsOf(text) {
  const used = new Map();
  const out = new Set();
  for (const { line } of proseLines(text)) {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const base = slugify(headingText(m[2])) || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

/** Every relative link target of a markdown text (inline code removed first), with its line number. */
export function relativeLinks(text) {
  const out = [];
  for (const { line, n } of proseLines(text)) {
    const plain = line.replace(/`[^`]*`/g, '');
    for (const m of plain.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
      const href = m[1];
      if (/^(https?:|mailto:|data:)/i.test(href)) continue;
      out.push({ href, line: n });
    }
  }
  return out;
}

test('slugify and anchorsOf follow the Help page rule', () => {
  assert.equal(slugify('Kinetic shows port 5812'), 'kinetic-shows-port-5812');
  assert.equal(slugify('Without the Kinetic library'), 'without-the-kinetic-library');
  const a = anchorsOf('# T\n## Hubs card\n```\n## not a heading\n```\n## `Kinetic.loop()` and the **Loop** card\n## Hubs card\n');
  assert.deepEqual([...a], ['t', 'hubs-card', 'kineticloop-and-the-loop-card', 'hubs-card-1']);
});

test('relativeLinks skips web links, code blocks, and inline code', () => {
  const links = relativeLinks('[a](x.md#y) [b](https://e.org) `[c](z.md)`\n```\n[d](w.md)\n```\n[e](#local)');
  assert.deepEqual(
    links.map((l) => l.href),
    ['x.md#y', '#local'],
  );
});

test('every relative link and anchor in the shipped guides resolves', () => {
  const files = [...mdFiles(join(REPO, 'docs')), join(REPO, 'README.md'), join(REPO, 'robot', 'README.md')].filter((f) => existsSync(f));
  assert.ok(files.length > 15, `found only ${files.length} guides`);
  const anchorCache = new Map();
  const anchors = (abs) => {
    if (!anchorCache.has(abs)) anchorCache.set(abs, anchorsOf(readFileSync(abs, 'utf8')));
    return anchorCache.get(abs);
  };
  const problems = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const { href, line } of relativeLinks(text)) {
      const [pathPart, hash] = href.split('#');
      let target = file;
      if (pathPart) {
        let p = pathPart;
        try {
          p = decodeURIComponent(pathPart);
        } catch {
          /* keep */
        }
        target = resolve(dirname(file), p);
        if (!existsSync(target)) {
          problems.push(`${rel(file)}:${line}  ${href}  (no such file)`);
          continue;
        }
      }
      if (hash && target.endsWith('.md') && !anchors(target).has(hash)) {
        problems.push(`${rel(file)}:${line}  ${href}  (no heading "${hash}" in ${rel(target)})`);
      }
    }
  }
  assert.deepEqual(problems, [], `Broken relative links or anchors:\n${problems.join('\n')}`);
});

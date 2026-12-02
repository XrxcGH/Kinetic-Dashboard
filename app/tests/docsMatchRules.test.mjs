// One docs place for Competition Manual rule numbers (CONTROLLERS-SPEC section 2): the "Match rules" section of
// docs/controllers.md.  The app quotes the numbers from MATCH_RULES in shared/protocol.ts, and the other guides link to
// that section, so a renumbering is a one-line fix in each place.  This test keeps it that way:
//   - every MATCH_RULES number is in "Match rules", and docs/controllers.md has no rule number outside that section;
//   - no other shipped guide (docs/**, README.md, robot/README.md) names a rule number, except the changelog, whose
//     released sections are history.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MATCH_RULES } from '../shared/protocol.ts';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
/** A Competition Manual rule number: a rule section letter and three digits (R704, R904, E301, G401, ...; not a model name such as F310). */
const RULE_RE = /\b[EGHIRT]\d{3}\b/g;
/** Guides that may name rule numbers: the one section (checked below) and the changelog's history. */
const ALLOWED = new Set(['docs/controllers.md', 'docs/changelog.md']);

const rel = (abs) => relative(REPO, abs).split('\\').join('/');

function mdFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) mdFiles(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

/** The text of a level-2 section ("## Title" up to the next "## "), or null. */
function section(text, title) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return { body: lines.slice(start + 1, end).join('\n'), before: lines.slice(0, start).join('\n'), after: lines.slice(end).join('\n') };
}

test('docs/controllers.md "Match rules" has every MATCH_RULES number, and the page names rules nowhere else', () => {
  const text = readFileSync(join(REPO, 'docs/controllers.md'), 'utf8');
  const s = section(text, 'Match rules');
  assert.ok(s, 'docs/controllers.md needs a "## Match rules" section');
  for (const n of Object.values(MATCH_RULES)) assert.match(s.body, new RegExp(`\\b${n}\\b`), `"Match rules" should name ${n}`);
  assert.deepEqual([...`${s.before}\n${s.after}`.matchAll(RULE_RE)].map((m) => m[0]), [], 'rule numbers belong in "Match rules" only');
});

test('other guides link to "Match rules" instead of naming rule numbers', () => {
  const files = [...mdFiles(join(REPO, 'docs')), join(REPO, 'README.md'), join(REPO, 'robot/README.md')];
  const found = [];
  for (const f of files) {
    const name = rel(f);
    if (ALLOWED.has(name)) continue;
    readFileSync(f, 'utf8')
      .split(/\r?\n/)
      .forEach((line, i) => {
        for (const m of line.matchAll(RULE_RE)) found.push(`${name}:${i + 1} ${m[0]}`);
      });
  }
  assert.deepEqual(found, [], 'name the rule in docs/controllers.md "Match rules" and link there');
});

test('the changelog names rule numbers only in released sections', () => {
  const text = readFileSync(join(REPO, 'docs/changelog.md'), 'utf8');
  const s = section(text, 'Unreleased');
  if (s) assert.deepEqual([...s.body.matchAll(RULE_RE)].map((m) => m[0]), [], 'link to "Match rules" in new changelog bullets');
});

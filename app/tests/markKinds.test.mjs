// Recording marks have one definition (PRACTICE-MATCH-SPEC §4.9): robot/events.ts MARK_KINDS and MARK_KIND_LABELS.
// Every consumer (TimeChart marks, the recording plot, the Events list, legends) imports them; this test greps app/src
// for stray copies: a list of mark kinds, an object keyed by mark kinds that is not typed Record<MarkKind, ...> (so it
// is not checked against MARK_KINDS), a switch over mark kinds, a copy of a kind's label, and a second definition of
// the mark label box sizes.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const EVENTS = 'robot/events.ts';
const events = fs.readFileSync(path.join(SRC, EVENTS), 'utf8');
const KINDS = [...(/export const MARK_KINDS = \[([^\]]*)\]/.exec(events)?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
const LABELS = [...(/export const MARK_KIND_LABELS[^{]*\{([^}]*)\}/.exec(events)?.[1] ?? '').matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]);

/** Every .ts / .tsx file under src, as [path relative to src with forward slashes, source]. */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(d.name)) out.push([path.relative(SRC, p).replace(/\\/g, '/'), fs.readFileSync(p, 'utf8')]);
    }
  };
  walk(SRC);
  return out;
}
const ALL = sources();
const OTHERS = ALL.filter(([f]) => f !== EVENTS);
const kindsIn = (text, re) => new Set([...text.matchAll(re)].map((m) => m[1]).filter((k) => KINDS.includes(k)));
const line = (src, i) => src.slice(0, i).split('\n').length;

/** The text of the block that starts at the `{` at index `open` (braces counted; strings and comments not parsed). */
function block(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  return src.slice(open);
}

test('the one definition is where this test reads it', () => {
  assert.deepEqual(KINDS, ['practice', 'cue', 'shot', 'note', 'gain', 'test', 'robot', 'diag']);
  assert.equal(LABELS.length, KINDS.length, 'one label per kind');
});

test('no list of mark kinds outside robot/events.ts (use MARK_KINDS)', () => {
  const found = [];
  for (const [f, src] of OTHERS)
    for (const m of src.matchAll(/\[[^[\]]*\]/g)) if (kindsIn(m[0], /'([a-z]+)'/g).size >= 3) found.push(`${f}:${line(src, m.index)} ${m[0].slice(0, 80)}`);
  assert.deepEqual(found, []);
});

test('an object keyed by mark kinds is typed Record<MarkKind, ...> (checked against MARK_KINDS)', () => {
  const found = [];
  for (const [f, src] of OTHERS) {
    for (const m of src.matchAll(/\{[^{}]*\}/g)) {
      if (kindsIn(m[0], /(?:^|[\s,{])'?([a-z]+)'?\s*:/g).size < 3) continue;
      const head = src.slice(Math.max(0, m.index - 160), m.index);
      if (/Record<MarkKind\b[^>]*>\s*=\s*$/.test(head)) continue;
      found.push(`${f}:${line(src, m.index)} ${m[0].replace(/\s+/g, ' ').slice(0, 80)}`);
    }
  }
  assert.deepEqual(found, []);
});

test('no switch over mark kinds (a Record<MarkKind, ...> map makes a new kind a compile error)', () => {
  const found = [];
  for (const [f, src] of OTHERS) {
    for (const m of src.matchAll(/switch\s*\([^)]*\)\s*\{/g)) {
      const body = block(src, m.index + m[0].length - 1);
      if (kindsIn(body, /case\s+'([a-z]+)'\s*:/g).size >= 3) found.push(`${f}:${line(src, m.index)}`);
    }
  }
  assert.deepEqual(found, []);
});

test("no copy of a kind's label (use MARK_KIND_LABELS)", () => {
  // only the labels that cannot be ordinary words elsewhere ("Note", "Test", and "Practice match" are used for other
  // things, such as the Timer widget's practice mode)
  const own = LABELS.filter((l) => /\s/.test(l) && l !== 'Practice match');
  assert.ok(own.length >= 3, `labels to look for: ${own.join(', ')}`);
  const found = [];
  for (const [f, src] of OTHERS) for (const l of own) if (src.includes(`'${l}'`) || src.includes(`"${l}"`)) found.push(`${f}: '${l}'`);
  assert.deepEqual(found, []);
});

test('the mark label box sizes are defined once in src', () => {
  for (const name of ['MARK_FONT_PX', 'MARK_BOX_H', 'MARK_PAD_X']) {
    const where = ALL.filter(([, src]) => new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name}\\s*=`).test(src)).map(([f]) => f);
    assert.equal(where.length, 1, `${name} is defined in ${where.join(', ')}: import it from one place`);
  }
});

test('the consumers import the one definition', () => {
  const viewer = ALL.find(([f]) => f === 'pages/logs/RecordingViewer.tsx')[1];
  assert.match(viewer, /import \{[^}]*\bMARK_KIND_LABELS\b[^}]*\} from '\.\.\/\.\.\/robot\/events'/);
  assert.match(viewer, /const MARK_KIND_ICONS: Record<MarkKind, IconName> = \{/);
  const chart = ALL.find(([f]) => f === 'widgets/basic/TimeChart.tsx')[1];
  assert.match(chart, /import \{[^}]*\blayoutMarkLabels\b[^}]*\} from '\.\.\/\.\.\/robot\/events'/);
});

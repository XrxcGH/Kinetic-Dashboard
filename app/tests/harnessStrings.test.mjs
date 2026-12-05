// The UI audit harness finds elements by their text (item 6 C6; plan .claude/handoff/plans/item6-copy.md §3 S2):
// `textContent.trim() === 'Disconnect'`, `[aria-label="Device Tester"]`, `/^Scan TeleOp source/` passed to clickMain,
// and so on in app/scripts/ui-audit/audit.mjs and prelude.js. Every such literal label must still exist in app/src, so
// a copy edit that renames one fails here instead of silently skipping an audit state. Wave B lanes do not rename a
// harness-matched label; if one must change, the lane reports it and lane 6-fixups (6 S19) changes audit.mjs.
// A label is found when a string of app/src (a literal, a template part, JSX text, or a visible text the copy lint
// extracts, with computed parts as X) matches it the way the harness does: equal, starts with, contains (any case),
// or the regular expression.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { extractTs } from '../scripts/copy-lint/extract.mjs';

const APP = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(APP, 'src');
const HARNESS = ['scripts/ui-audit/audit.mjs', 'scripts/ui-audit/prelude.js'];

/**
 * Labels the harness matches that do not come from app/src: the simulator's data, the audit's own fixtures, or the
 * harness's own additions. Each still has to be in the harness (a stale row fails).
 */
const EXTERNAL = new Map([
  ['exact:OPEN', "A servo preset name from the simulator's mechanisms profile (robot/sim)"],
  ['exact:launcher', "A motor name from the simulator's mechanisms profile (robot/sim)"],
]);

/**
 * Labels app/src builds from values, so only their fixed parts are literals: label → the fixed parts, each matched
 * against the strings of app/src like a harness label (computed parts read as X; template parts are trimmed).
 */
const COMPUTED = new Map([
  // ServoRangeFinder.tsx: `Clamped: every command stays from ${lo} to ${hi}`
  ['regex:Clamped: every command stays from 0\\.250 to 0\\.750', [{ kind: 'prefix', value: 'Clamped: every command stays from X to X' }]],
  // HistoryTab.tsx: `${shown ? 'Hide changes' : 'Changes'} of ${hash}`
  ['prefix:Changes of ', [{ kind: 'exact', value: 'Changes' }, { kind: 'exact', value: 'of' }]],
  ['prefix:Hide changes of ', [{ kind: 'exact', value: 'Hide changes' }, { kind: 'exact', value: 'of' }]],
]);

// ---------------------------------------------------------------------------------------------- what the harness matches

const unquote = (s) => s.replace(/\\(['"\\])/g, '$1');

/** Every label the harness matches by text: {kind: exact | prefix | includes | regex, value, flags, where}. */
export function harnessLabels() {
  const out = [];
  const add = (kind, value, flags, file, text, index) => {
    if (!value || /\$\{/.test(value) || !/\p{L}/u.test(value)) return;
    out.push({ kind, value, flags: flags ?? '', where: `${file}:${text.slice(0, index).split('\n').length}` });
  };
  const TEXTISH = /textContent|innerText|getAttribute\('(?:aria-label|title)'\)|\bname\(\w+\)|\.title\b/;
  for (const file of HARNESS) {
    const text = readFileSync(join(APP, file), 'utf8');
    // [aria-label="X"], [title="X"], [aria-label^="X"]
    for (const m of text.matchAll(/\[(?:aria-label|title)(\^?)="([^"]+)"\]/g)) add(m[1] ? 'prefix' : 'exact', m[2], '', file, text, m.index);
    // <text> === 'X' and <text>.startsWith('X')
    for (const m of text.matchAll(/(textContent|innerText|getAttribute\('(?:aria-label|title)'\)|\bname\(\w+\))(?:(?!getAttribute\(|=>|&&)[^;\n])*?(===|\.startsWith\()\s*'((?:[^'\\\n]|\\.)+)'/g)) {
      add(m[2] === '===' ? 'exact' : 'prefix', unquote(m[3]), '', file, text, m.index);
    }
    // /re/.test(<text>)
    for (const m of text.matchAll(/(?<![\w)\]])\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/([a-z]*)\.test\(([^)\n]*\)?[^)\n]*)\)/g)) {
      if (TEXTISH.test(m[3])) add('regex', m[1], m[2], file, text, m.index);
    }
    // helpers that take a text pattern: clickMain(page, /re/), clickMenuItem(page, /re/), exportAllDialog(..., /re/)
    for (const m of text.matchAll(/\b(clickMain|clickMenuItem|exportAllDialog)\(([^\n]*)/g)) {
      if (/^\s*page\s*,\s*re\s*\)/.test(m[2]) || /async function|=>/.test(m[2].slice(0, 30))) continue;
      const res = [...m[2].matchAll(/(?<![\w)\]])\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/([a-z]*)/g)];
      const pick = m[1] === 'exportAllDialog' ? res.slice(-1) : res.slice(0, 1);
      for (const r of pick) add('regex', r[1], `${r[2]}i`.replace(/(.)(?=.*\1)/g, ''), file, text, m.index);
    }
    // named(x, /re/): a button's aria-label, title, and text, with the regular expression's own flags
    for (const m of text.matchAll(/\bnamed\(\w+,\s*\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+)\/([a-z]*)\)/g)) add('regex', m[1], m[2], file, text, m.index);
    // helpers that take a text: clickIn(sel, 'X') (equal), mdView('X') (equal), side/showSide('X') (aria-label starts
    // with), clickTab('x') (contains, any case)
    for (const m of text.matchAll(/\bclickIn\([^,\n]+,\s*'((?:[^'\\\n]|\\.)+)'\)/g)) add('exact', unquote(m[1]), '', file, text, m.index);
    for (const m of text.matchAll(/\bmdView\('((?:[^'\\\n]|\\.)+)'\)/g)) add('exact', unquote(m[1]), '', file, text, m.index);
    for (const m of text.matchAll(/\b(?:side|showSide)\('((?:[^'\\\n]|\\.)+)'\)/g)) add('prefix', unquote(m[1]), '', file, text, m.index);
    for (const m of text.matchAll(/\bclickTab\('((?:[^'\\\n]|\\.)+)'\)/g)) add('includes', unquote(m[1]), '', file, text, m.index);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- the strings of app/src

function codeFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) codeFiles(p, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** Every string piece of app/src, whitespace collapsed: literals, template parts, JSX text, and the lint's texts. */
export function srcStrings() {
  const out = new Set();
  const put = (s) => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (t && /\p{L}/u.test(t)) out.add(t);
  };
  for (const abs of codeFiles(SRC)) {
    const file = relative(APP, abs).split('\\').join('/');
    const source = readFileSync(abs, 'utf8');
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) put(node.text);
      else if (ts.isJsxText(node)) put(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
    for (const item of extractTs(file, source)) put(item.text);
  }
  return [...out];
}

const keyOf = (l) => `${l.kind}:${l.value}`;

function found(label, strings) {
  const v = label.value;
  switch (label.kind) {
    case 'exact':
      return strings.some((s) => s === v);
    case 'prefix':
      return strings.some((s) => s.startsWith(v));
    case 'includes':
      return strings.some((s) => s.toLowerCase().includes(v.toLowerCase()));
    default: {
      const re = new RegExp(v, label.flags.replace(/g/g, ''));
      return strings.some((s) => re.test(s));
    }
  }
}

// ---------------------------------------------------------------------------------------------- tests

const LABELS = harnessLabels();

test('the harness scan finds the labels audit.mjs matches by text', () => {
  const keys = new Set(LABELS.map(keyOf));
  for (const k of ['exact:Disconnect', 'exact:Connect', 'exact:Device Tester', 'exact:Cancel', 'regex:^Scan TeleOp source', 'regex:^All routes', 'exact:Sign check', 'exact:Split', 'prefix:Explorer', 'includes:recordings', 'regex:^help$', 'regex:export png', 'regex:more tools']) {
    assert.ok(keys.has(k), `the scan reads ${k}`);
  }
  assert.ok(keys.size >= 60, `only ${keys.size} labels found`);
});

test('every label the UI audit harness matches by text exists in app/src', (t) => {
  const strings = srcStrings();
  const missing = [];
  const seen = new Set();
  for (const l of LABELS) {
    const k = keyOf(l);
    if (seen.has(k)) continue;
    seen.add(k);
    if (EXTERNAL.has(k)) continue;
    if (COMPUTED.has(k)) {
      for (const part of COMPUTED.get(k)) if (!found({ flags: '', ...part }, strings)) missing.push(`${l.where}  ${k}  (its fixed part "${part.value}" is gone)`);
      continue;
    }
    if (!found(l, strings)) missing.push(`${l.where}  ${k}`);
  }
  t.diagnostic(`${seen.size} distinct labels, ${strings.length} strings in app/src`);
  assert.deepEqual(
    missing,
    [],
    'The UI audit matches these labels by text, and app/src no longer has them. Keep the label, or report the rename for lane 6-fixups (6 S19), which updates app/scripts/ui-audit/audit.mjs.',
  );
  for (const k of [...EXTERNAL.keys(), ...COMPUTED.keys()]) assert.ok(seen.has(k), `${k} is no longer in the harness: remove its row`);
  for (const k of EXTERNAL.keys()) {
    const [kind, ...rest] = k.split(':');
    assert.ok(!found({ kind, value: rest.join(':'), flags: '' }, strings), `${k} is in app/src now: remove its EXTERNAL row`);
  }
});

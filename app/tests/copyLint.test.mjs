// The copy lint over the whole repo (item 6 S2; plan .claude/handoff/plans/item6-copy.md §2, §3 S2, §3 S20, §4),
// strict since S20: no finding outside the allow entries, every allow entry still matches a finding and says why, no
// baseline folder or --write-baseline comes back, every file the lint reads belongs to exactly one area of areas.json,
// the twin constants (C8) still exist, and the CLI's pieces behave (globs, exceptions, worker split).
// scripts/copy-lint/README.md explains the workflow.
// Run: npm test   (or: npm run lint:copy for the readable report)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOW_DIR,
  LINT_DIR,
  REPO,
  allowProblems,
  applyExceptions,
  areasOfFile,
  filesFor,
  globToRegExp,
  lintFiles,
  lintRepo,
  loadAreas,
  properNouns,
  runLint,
  sourceFiles,
  twinOf,
} from '../scripts/copy-lint/lint.mjs';
import { extractFile } from '../scripts/copy-lint/extract.mjs';

const LINT = fileURLToPath(new URL('../scripts/copy-lint/lint.mjs', import.meta.url));
const APP = fileURLToPath(new URL('..', import.meta.url));
const areaData = loadAreas();
const ids = [...areaData.byId.keys()];

// ---------------------------------------------------------------------------------------------- the repo

test('the whole repo has no copy finding outside the allow entries, and no stale allow entry', async (t) => {
  const r = await runLint();
  t.diagnostic(`${r.files} files, ${r.items} strings, ${r.findings.length} findings (${r.allowed} allowed), ${r.ms} ms`);
  const show = (f) => `${f.file}:${f.line}:${f.col} ${f.rule} ${JSON.stringify(f.match)} → ${f.suggestion}\n    in: ${f.text}`;
  assert.deepEqual(
    r.fresh.map(show),
    [],
    'Copy findings. Fix the text (scripts/copy-lint/README.md), or add an allow entry with a reason.',
  );
  assert.deepEqual(
    r.staleAllow.map((e) => `allow/${e.area}.json: ${e.file} ${e.rule} ${JSON.stringify(e.text)}`),
    [],
    'Allow entries that match nothing: remove them.',
  );
  assert.deepEqual(
    r.staleLedger.map((s) => `program-nouns.json: ${s.file} ${JSON.stringify(s.noun)} ${s.ledger} (found ${s.found})`),
    [],
    'Program-noun counts above what the file holds: lower each to the number found (FRC plan P24).',
  );
  assert.deepEqual(r.allowProblems, []);
  assert.deepEqual(r.unassigned, []);
  assert.ok(r.files > 500 && r.items > 10000, `the walker read only ${r.files} files and ${r.items} strings`);
  // C10: the target is under 5 s on an idle laptop (about 2 s with the worker split); the bound here only catches a
  // regression of several times, because npm test runs every test file at once.
  assert.ok(r.ms < 20000, `the copy lint took ${r.ms} ms (target: under 5 s on an idle machine)`);
});

test('every file the lint reads belongs to exactly one area', () => {
  const files = sourceFiles();
  const bad = files.map((f) => ({ f, a: areasOfFile(areaData, f) })).filter((x) => x.a.length !== 1);
  assert.deepEqual(
    bad.map((x) => `${x.f}: ${x.a.length ? x.a.join(' and ') : 'no area'}`),
    [],
    'Give the file one area glob in scripts/copy-lint/areas.json (a glob for its folder, not a file list)',
  );
  for (const want of ['app/src/App.tsx', 'app/shared/protocol.ts', 'docs/robot-api.md', 'README.md', 'app/index.html', 'app/package.json']) {
    assert.ok(files.includes(want), `the walker reads ${want}`);
  }
  for (const f of files) {
    assert.ok(/^(app\/(src|electron|shared)\/|robot\/(src|sim\/src)\/|docs\/)/.test(f) || ['README.md', 'DESIGN.md', 'robot/README.md', 'robot/sdkstubs/README.md', 'app/index.html', 'app/package.json'].includes(f), f);
    assert.ok(!/node_modules|\.d\.ts$/.test(f), f);
  }
});

// ---------------------------------------------------------------------------------------------- areas.json

test('areas.json follows item 6 §4 with the PARALLEL-SCHEDULE-3 A2 split', () => {
  assert.deepEqual(ids, [
    'ui-ab', 'ui-dash', 'ui-shell', 'ui-core', 'ui-pb', 'ui-pa', 'ui-tune', 'ui-elec',
    'lib', 'doc-start', 'doc-api', 'doc-ref', 'doc-auto', 'doc-guides', 'doc-meta',
    'java-sim', 'twins',
  ]);
  const wave = (w) => areaData.areas.filter((a) => a.wave === w).map((a) => a.step);
  assert.deepEqual(wave('B1'), ['6 S3', '6 S4', '6 S5', '6 S6', '6 S7', '6 S8', '6 S9', '6 S10']);
  assert.deepEqual(wave('B2'), ['6 S11', '6 S12', '6 S13', '6 S14', '6 S15', '6 S16', '6 S17']);
  assert.deepEqual(wave('C'), ['6 S18', '6 S18']);
  for (const a of areaData.areas) {
    assert.match(a.lane, /^6-[a-z-]+$/, a.id);
    assert.ok(a.title && a.title.length > 5, a.id);
    assert.ok(a.id === 'twins' ? a.globs.length === 0 && a.twins.length > 0 : a.globs.length > 0, a.id);
  }
  assert.equal(areasOfFile(areaData, 'app/src/pages/index.ts')[0], 'ui-shell');
  assert.equal(areasOfFile(areaData, 'app/src/pages/editor/FileTree.tsx')[0], 'ui-pb');
  assert.equal(areasOfFile(areaData, 'docs/code-editor.md')[0], 'doc-ref');
  assert.equal(areasOfFile(areaData, 'docs/examples/team-38063.md')[0], 'doc-meta');
});

test('every area has an allow file (an array), and allow files name known areas only', () => {
  for (const id of ids) {
    const f = join(ALLOW_DIR, `${id}.json`);
    assert.ok(existsSync(f), `allow/${id}.json exists`);
    assert.ok(Array.isArray(JSON.parse(readFileSync(f, 'utf8'))), `allow/${id}.json is an array`);
  }
  for (const name of readdirSync(ALLOW_DIR)) {
    assert.match(name, /\.json$/, name);
    assert.ok(ids.includes(name.replace(/\.json$/, '')), `${name} names an area of areas.json`);
  }
});

test('the lint is strict: there is no baseline folder (retired at item 6 S20)', () => {
  assert.ok(
    !existsSync(join(LINT_DIR, 'baseline')),
    'scripts/copy-lint/baseline/ is back. The lint reads no baselines since item 6 S20: fix the text, or add an allow entry with a reason, then delete the folder.',
  );
});

test('allow entries sit in the file of their own area (twin strings in twins.json)', () => {
  const twinFiles = new Set(areaData.twins.map((t) => t.file));
  for (const id of ids) {
    for (const e of JSON.parse(readFileSync(join(ALLOW_DIR, `${id}.json`), 'utf8'))) {
      const ok = id === 'twins' ? twinFiles.has(e.file) : areasOfFile(areaData, e.file)[0] === id;
      assert.ok(ok, `allow/${id}.json names ${e.file}, which is in area ${areasOfFile(areaData, e.file).join(', ') || 'none'}`);
    }
  }
});

test('the twin constants of item 6 C8 still exist, and their strings belong to twins', () => {
  const byFile = new Map();
  for (const tw of areaData.twins) {
    assert.ok(existsSync(join(REPO, tw.file)), tw.file);
    assert.ok(tw.source && existsSync(join(REPO, tw.source.split(' ')[0])), `${tw.file} ${tw.symbol}: source names a parity test`);
    if (!byFile.has(tw.file)) byFile.set(tw.file, extractFile(tw.file, readFileSync(join(REPO, tw.file), 'utf8')));
  }
  for (const tw of areaData.twins) {
    // Some twins hold no string the extractor reads today (numbers, one-word lowercase results such as 'ok'); they
    // are listed so S18 owns them, and must still be declared in their file.
    const name = tw.symbol.split('.').pop();
    const src = readFileSync(join(REPO, tw.file), 'utf8');
    const declared = new RegExp(`\\b${name}\\b\\s*[=(]|\\b(?:class|interface|enum)\\s+${name}\\b`).test(src);
    const hit = byFile.get(tw.file).filter((it) => twinOf(areaData, it) === tw);
    assert.ok(declared, `twins: ${tw.symbol} is not declared in ${tw.file} (renamed? update areas.json)`);
    if (tw.startsWith) assert.ok(hit.length > 0, `twins: no string of ${tw.symbol} starts with ${JSON.stringify(tw.startsWith)}`);
  }
  const tester = byFile.get('robot/src/com/kinetic/ftc/KineticDeviceTester.java');
  assert.ok(tester.find((it) => it.text === 'no encoder change' && twinOf(areaData, it)));
  const core = extractFile('robot/src/com/kinetic/core/KineticCore.java', readFileSync(join(REPO, 'robot/src/com/kinetic/core/KineticCore.java'), 'utf8'));
  const hw = core.filter((it) => it.symbol === 'KineticCore.handleHwSet');
  assert.ok(hw.some((it) => twinOf(areaData, it)), 'the hwSet prop list is a twin');
  assert.ok(hw.some((it) => !twinOf(areaData, it)), 'the other hwSet texts stay in lib');
});

test('proper nouns come from the nav labels, app/shared, and the theme presets', () => {
  const nouns = properNouns();
  for (const n of ['Drive Station', 'Shooter & Vision', 'Code & Deploy', 'Auto Builder', 'goBILDA', 'HD Hex Motor', 'Kinetic', 'Groundwork', 'BIOBUZZ']) {
    assert.ok(nouns.includes(n), n);
  }
  assert.deepEqual(nouns, [...nouns].sort());
});

// ---------------------------------------------------------------------------------------------- CLI pieces

test('globToRegExp: **, *, ?, and {a,b}', () => {
  const g = (glob, path) => globToRegExp(glob).test(path);
  assert.ok(g('app/src/autobuilder/**', 'app/src/autobuilder/panels/Inspector.tsx'));
  assert.ok(g('app/src/autobuilder/**', 'app/src/autobuilder/x.ts'));
  assert.ok(!g('app/src/autobuilder/**', 'app/src/autobuilderX.ts'));
  assert.ok(g('docs/**/*.md', 'docs/a.md') && g('docs/**/*.md', 'docs/x/y/a.md'));
  assert.ok(g('docs/{a,b-c}.md', 'docs/b-c.md') && !g('docs/{a,b-c}.md', 'docs/c.md'));
  assert.ok(g('app/src/pages/{Hardware,Logs}Page.tsx', 'app/src/pages/LogsPage.tsx'));
  assert.ok(!g('app/src/*.tsx', 'app/src/pages/X.tsx') && g('app/src/*.tsx', 'app/src/App.tsx'));
  assert.ok(g('README.md', 'README.md') && !g('README.md', 'docs/README.md') && !g('README.md', 'READMEXmd'));
  assert.ok(g('a?c', 'abc') && !g('a?c', 'a/c'));
});

const F = (o) => ({ area: 'ui-ab', file: 'app/src/a.tsx', line: 1, col: 1, level: 'error', rule: 'terms', match: 'opmode', suggestion: 'OpMode', text: 'Pick an opmode', kind: 'label', symbol: null, ...o });

test('applyExceptions: allow entries by text or match, every occurrence, and stale entries', () => {
  const f1 = F({});
  const f2 = F({ line: 9 });
  const f3 = F({ rule: 'no-exclamation', match: 'Saved!', text: 'Saved!' });
  const r = applyExceptions([f1, f2, f3], {
    allow: [{ area: 'ui-ab', file: f1.file, rule: 'no-exclamation', text: 'Saved!', reason: 'A quoted product name' }],
  });
  assert.deepEqual(r.fresh, [f1, f2], 'a finding no allow entry names stays a finding');
  assert.equal(r.allowed, 1);
  assert.deepEqual(r.staleAllow, []);
  assert.deepEqual(Object.keys(r).sort(), ['allowed', 'fresh', 'staleAllow'], 'no baseline fields since item 6 S20');
  const r2 = applyExceptions([f1, f2], { allow: [{ area: 'ui-ab', file: f1.file, rule: 'terms', text: 'Pick an opmode', reason: 'An example of the old name' }] });
  assert.deepEqual(r2.fresh, [], 'an allow entry covers every occurrence in its file');
  assert.equal(r2.allowed, 2);
  const r3 = applyExceptions([f1], { allow: [{ area: 'ui-ab', file: f1.file, rule: 'terms', text: 'opmode', reason: 'An example of the old name' }] });
  assert.deepEqual(r3.fresh, [], 'an allow entry may name the match instead of the whole string');
  const r4 = applyExceptions([f1], { allow: [{ area: 'ui-ab', file: 'app/src/b.tsx', rule: 'terms', text: 'Pick an opmode', reason: 'Another file entirely here' }] });
  assert.deepEqual(r4.fresh, [f1]);
  assert.equal(r4.staleAllow.length, 1);
  const r5 = applyExceptions([F({ area: 'twins' })], { allow: [{ area: 'ui-ab', file: f1.file, rule: 'terms', text: 'Pick an opmode', reason: 'Belongs in the twins file' }] });
  assert.equal(r5.fresh.length, 1, "an allow entry excuses findings of its own area only (a twin string's entry goes in twins.json)");
  assert.equal(r5.staleAllow.length, 1);
});

test('allowProblems: every field and a real reason are required, and the rule must exist', () => {
  assert.deepEqual(allowProblems([{ area: 'ui-ab', file: 'a', rule: 'terms', text: 't', reason: 'Quoted from the FTC app' }]), []);
  const p = allowProblems([
    { area: 'ui-ab', file: 'a', rule: 'terms', text: 't' },
    { area: 'ui-ab', file: 'a', rule: 'no-such-rule', text: 't', reason: 'Quoted from the FTC app' },
    { area: 'ui-ab', file: 'a', rule: 'terms', text: 't', reason: 'ok' },
  ]);
  assert.equal(p.length, 3, p.join('\n'));
  assert.match(p[0], /needs a "reason"/);
  assert.match(p[1], /unknown rule/);
  assert.match(p[2], /why/);
});

test('the worker split gives the same findings as one thread', async () => {
  const files = filesFor('ui-pb', { areaData });
  const one = lintFiles(files, { areaData });
  const split = await lintRepo({ area: 'ui-pb', areaData, workers: 3 });
  const key = (f) => `${f.file}:${f.line}:${f.col}:${f.rule}:${f.match}`;
  assert.deepEqual(split.findings.map(key), [...one.findings].sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line || x.col - y.col)).map(key));
  assert.equal(split.items, one.items);
});

test('the CLI: --area, --json, --strict as a no-op, exit codes, --write-baseline, and a bad option', () => {
  const run = (...args) => spawnSync(process.execPath, [LINT, ...args], { cwd: APP, encoding: 'utf8' });
  const ok = run('--area', 'twins', '--json');
  assert.equal(ok.status, 0, ok.stderr);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.ok, true);
  assert.deepEqual(Object.keys(j.perArea), ['twins']);
  assert.ok(j.items > 50, 'the twin strings are read');
  assert.ok(!('baselined' in j) && !('staleBaseline' in j), 'the JSON has no baseline fields since item 6 S20');
  const strict = run('--area', 'twins', '--json', '--strict');
  assert.equal(strict.status, 0, strict.stderr);
  const pick = ({ ok: o, items, allowed, findings, staleAllow }) => ({ o, items, allowed, findings, staleAllow });
  assert.deepEqual(pick(JSON.parse(strict.stdout)), pick(j), '--strict changes nothing (every run is strict)');
  const write = run('--write-baseline');
  assert.equal(write.status, 2, write.stdout);
  assert.match(write.stderr, /retired at item 6 S20/);
  assert.match(write.stderr, /allow entry/);
  assert.ok(!existsSync(join(LINT_DIR, 'baseline')), '--write-baseline wrote nothing');
  assert.equal(run('--area', 'no-such-area').status, 2);
  assert.equal(run('--frobnicate').status, 2);
});

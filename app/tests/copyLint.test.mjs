// The copy lint over the whole repo (item 6 S2; plan .claude/handoff/plans/item6-copy.md §2, §3 S2, §4): no finding
// outside the area baselines and allow entries, every baseline and allow entry still matches a finding (a lane that
// changes a baselined string removes its entry), allow entries say why, every file the lint reads belongs to exactly
// one area of areas.json, the twin constants (C8) still exist, and the CLI's pieces behave (globs, exceptions,
// deterministic baselines, worker split). scripts/copy-lint/README.md explains the workflow.
// Run: npm test   (or: npm run lint:copy for the readable report)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOW_DIR,
  BASELINE_DIR,
  REPO,
  allowProblems,
  applyExceptions,
  areasOfFile,
  baselineEntries,
  baselineJson,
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

test('the whole repo has no copy finding outside the baselines and allow entries, and no stale entry', async (t) => {
  const r = await runLint();
  t.diagnostic(`${r.files} files, ${r.items} strings, ${r.findings.length} findings (${r.baselined} baselined, ${r.allowed} allowed), ${r.ms} ms`);
  const show = (f) => `${f.file}:${f.line}:${f.col} ${f.rule} ${JSON.stringify(f.match)} → ${f.suggestion}\n    in: ${f.text}`;
  assert.deepEqual(
    r.fresh.map(show),
    [],
    'New copy findings. Fix the text (scripts/copy-lint/README.md), or add an allow entry with a reason; never re-baseline your own new text.',
  );
  assert.deepEqual(
    r.staleBaseline.map((e) => `baseline/${e.area}.json: ${e.file} ${e.rule} ${JSON.stringify(e.match)} in ${JSON.stringify(e.text)}`),
    [],
    'Baseline entries that match nothing: the string changed or the finding is fixed. Remove these entries (your lane changed the string).',
  );
  assert.deepEqual(
    r.staleAllow.map((e) => `allow/${e.area}.json: ${e.file} ${e.rule} ${JSON.stringify(e.text)}`),
    [],
    'Allow entries that match nothing: remove them.',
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

test('every area has an allow file (an array), and baseline and allow files name known areas only', () => {
  for (const id of ids) {
    const f = join(ALLOW_DIR, `${id}.json`);
    assert.ok(existsSync(f), `allow/${id}.json exists`);
    assert.ok(Array.isArray(JSON.parse(readFileSync(f, 'utf8'))), `allow/${id}.json is an array`);
  }
  for (const dir of [ALLOW_DIR, BASELINE_DIR]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      assert.match(name, /\.json$/, name);
      assert.ok(ids.includes(name.replace(/\.json$/, '')), `${name} names an area of areas.json`);
    }
  }
});

test('baseline files are in the written form: sorted, one entry per line, stable keys', () => {
  if (!existsSync(BASELINE_DIR)) return;
  for (const name of readdirSync(BASELINE_DIR)) {
    const text = readFileSync(join(BASELINE_DIR, name), 'utf8');
    const entries = JSON.parse(text);
    assert.ok(entries.length > 0, `${name}: an area with no findings has no baseline file; delete it`);
    const expanded = entries.flatMap((e) => Array.from({ length: e.count ?? 1 }, () => e));
    assert.equal(text, baselineJson(baselineEntries(expanded)), `${name} is not in --write-baseline form (run the command in README.md)`);
    for (const e of entries) assert.equal(areasOfFile(areaData, e.file).length, 1, `${name}: ${e.file}`);
  }
});

test('baseline and allow entries sit in the file of their own area (twin strings in twins.json)', () => {
  const twinFiles = new Set(areaData.twins.map((t) => t.file));
  for (const id of ids) {
    for (const [kind, dir] of [['baseline', BASELINE_DIR], ['allow', ALLOW_DIR]]) {
      const f = join(dir, `${id}.json`);
      if (!existsSync(f)) continue;
      for (const e of JSON.parse(readFileSync(f, 'utf8'))) {
        const ok = id === 'twins' ? twinFiles.has(e.file) : areasOfFile(areaData, e.file)[0] === id;
        assert.ok(ok, `${kind}/${id}.json names ${e.file}, which is in area ${areasOfFile(areaData, e.file).join(', ') || 'none'}`);
      }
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
  for (const n of ['Drive Station', 'Shooter & Vision', 'Code & Deploy', 'Auto Builder', 'goBILDA', 'HD Hex Motor', 'Kinetic', 'Iris', 'BIOBUZZ']) {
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

test('applyExceptions: baseline counts, allow entries by text or match, and stale entries', () => {
  const f1 = F({});
  const f2 = F({ line: 9 });
  const f3 = F({ rule: 'no-exclamation', match: 'Saved!', text: 'Saved!' });
  const r = applyExceptions([f1, f2, f3], {
    baseline: [
      { area: 'ui-ab', file: f1.file, rule: 'terms', match: 'opmode', text: 'Pick an opmode' },
      { area: 'ui-ab', file: f1.file, rule: 'terms', match: 'gone', text: 'Gone' },
    ],
    allow: [{ area: 'ui-ab', file: f1.file, rule: 'no-exclamation', text: 'Saved!', reason: 'A quoted product name' }],
  });
  assert.deepEqual(r.fresh, [f2], 'one baseline entry covers one finding');
  assert.equal(r.baselined, 1);
  assert.equal(r.allowed, 1);
  assert.deepEqual(r.staleBaseline.map((e) => e.match), ['gone']);
  assert.deepEqual(r.staleAllow, []);
  const r2 = applyExceptions([f1, f2], { baseline: [{ file: f1.file, rule: 'terms', match: 'opmode', text: 'Pick an opmode', count: 3 }] });
  assert.deepEqual(r2.fresh, []);
  assert.deepEqual(r2.staleBaseline.map((e) => e.count), [1], 'an unused part of a count is stale');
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

test('baselineEntries and baselineJson are deterministic (sorted, counted, stable keys)', () => {
  const a = F({ file: 'b.tsx' });
  const b = F({ file: 'a.tsx', rule: 'us-spelling', match: 'colour', text: 'The colour' });
  const c = F({ file: 'a.tsx', rule: 'oxford-comma', match: 'x and', text: 'w, v, x and y' });
  const once = baselineJson(baselineEntries([a, b, c, a]));
  const again = baselineJson(baselineEntries([c, a, b, a]));
  assert.equal(once, again);
  assert.equal(
    once,
    '[\n' +
      '  {"file":"a.tsx","rule":"oxford-comma","match":"x and","text":"w, v, x and y"},\n' +
      '  {"file":"a.tsx","rule":"us-spelling","match":"colour","text":"The colour"},\n' +
      '  {"file":"b.tsx","rule":"terms","match":"opmode","text":"Pick an opmode","count":2}\n' +
      ']\n',
  );
  assert.equal(baselineJson([]), '[]\n');
});

test('the worker split gives the same findings as one thread', async () => {
  const files = filesFor('ui-pb', { areaData });
  const one = lintFiles(files, { areaData });
  const split = await lintRepo({ area: 'ui-pb', areaData, workers: 3 });
  const key = (f) => `${f.file}:${f.line}:${f.col}:${f.rule}:${f.match}`;
  assert.deepEqual(split.findings.map(key), [...one.findings].sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line || x.col - y.col)).map(key));
  assert.equal(split.items, one.items);
});

test('the CLI: --area, --json, exit codes, and a bad option', () => {
  const run = (...args) => spawnSync(process.execPath, [LINT, ...args], { cwd: APP, encoding: 'utf8' });
  const ok = run('--area', 'twins', '--json');
  assert.equal(ok.status, 0, ok.stderr);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.ok, true);
  assert.deepEqual(Object.keys(j.perArea), ['twins']);
  assert.ok(j.items > 50, 'the twin strings are read');
  const strict = run('--area', 'doc-start', '--strict');
  assert.equal(strict.status, existsSync(join(BASELINE_DIR, 'doc-start.json')) ? 1 : 0, strict.stdout);
  assert.equal(run('--area', 'no-such-area').status, 2);
  assert.equal(run('--frobnicate').status, 2);
});

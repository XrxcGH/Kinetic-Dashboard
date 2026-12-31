// Runs a robot template's unit tests with many valid team settings, for .github/workflows/template-sweep.yml: a team that
// types in its own correct numbers must never get a red test. The settings are in template-sweep/ftc.mjs and frc.mjs.
//   node scripts/template-sweep.mjs --list <ftc|frc> <templateDir> [--only <text|regex>] [--shards n]   shard numbers, JSON
//   node scripts/template-sweep.mjs --check <ftc|frc> <templateDir> [--only ...]     applies every entry to a copy (no Gradle)
//   node scripts/template-sweep.mjs --run <ftc|frc> <templateDir> --shard i/n [--only ...] [--out file.json]
//   node scripts/template-sweep.mjs --summary <folder of shard results>
// --run changes the template's files and puts them back with git, so it only starts in a clean checkout.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readConstant, setConstant } from './template-sweep/java.mjs';

const TEST_TIMEOUT_MS = 20 * 60 * 1000;

const git = (dir, ...args) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const changedFiles = (dir) =>
  git(dir, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all').split('\0').filter(Boolean).map((l) => l.slice(3));

/** Puts the checked-out files back; build folders stay, so compiled classes are used again. */
export function restore(dir) {
  git(dir, 'checkout', '-q', '--', '.');
  git(dir, 'clean', '-fdq', '-e', 'build', '-e', '.gradle');
}

const same = (a, b) => a.trim() === b.trim() || (Number.isFinite(Number(a)) && Number(a) === Number(b));

/** Applies template.base, then one entry, to a clean checkout. Throws when the entry cannot apply or changes nothing. */
export function apply(template, dir, entry) {
  const file = path.join(dir, template.constants);
  const shipped = fs.readFileSync(file, 'utf8');
  let base = shipped;
  for (const [name, expr] of Object.entries(template.base ?? {})) base = setConstant(base, name, expr);
  let source = base;
  for (const [name, expr] of Object.entries(entry.set ?? {})) {
    if (same(readConstant(source, name), expr)) throw new Error(`${name} = ${expr} changes nothing: it is the shipped value.`);
    source = setConstant(source, name, expr);
  }
  if (source !== shipped) fs.writeFileSync(file, source);
  if (entry.json) {
    const jsonFile = path.join(dir, entry.jsonFile);
    const value = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
    const before = JSON.stringify(value);
    entry.json(value, dir);
    if (JSON.stringify(value) !== before) fs.writeFileSync(jsonFile, JSON.stringify(value, null, 2) + '\n');
  }
  entry.edit?.(dir);
  const other = changedFiles(dir).filter((f) => f !== template.constants);
  if (!other.length && fs.readFileSync(file, 'utf8') === base) throw new Error('The entry changes nothing.');
  return other;
}

/** --only: a case-insensitive text or regular expression, matched against "group: name". */
export function select(entries, only) {
  const names = new Set();
  for (const e of entries) {
    if (names.has(e.name)) throw new Error(`Two entries are named ${e.name}.`);
    names.add(e.name);
  }
  if (!only) return entries;
  let pattern = null;
  try {
    pattern = new RegExp(only, 'i');
  } catch {
    /* not a regular expression: only the text match */
  }
  const out = entries.filter((e) => {
    const label = `${e.group}: ${e.name}`;
    return label.toLowerCase().includes(only.toLowerCase()) || pattern?.test(label);
  });
  if (!out.length) throw new Error(`No entry matches ${only}.`);
  return out;
}

/** Applies every entry to a temporary copy of the template's tracked files; returns the problems. */
export function check(template, dir, entries) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'template-sweep-'));
  try {
    for (const f of git(dir, 'ls-files', '-z').split('\0').filter(Boolean)) {
      if (!fs.existsSync(path.join(dir, f))) continue;
      fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true });
      fs.copyFileSync(path.join(dir, f), path.join(copy, f));
    }
    git(copy, 'init', '-q');
    git(copy, 'add', '-A', '-f');
    git(copy, '-c', 'user.name=sweep', '-c', 'user.email=sweep@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'copy');
    const problems = [];
    for (const entry of entries) {
      try {
        apply(template, copy, entry);
      } catch (e) {
        problems.push(`${entry.name}: ${e.message}`);
      }
      restore(copy);
    }
    return problems;
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

const xmlText = (s) =>
  s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, n) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[n]);

/** The JUnit XML reports in a folder. */
export function readResults(folder) {
  const out = { tests: 0, skipped: 0, passed: [], failed: [] };
  for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    if (!f.endsWith('.xml')) continue;
    const xml = fs.readFileSync(path.join(folder, f), 'utf8');
    for (const [, attrs, , body = ''] of xml.matchAll(/<testcase((?:\s+[\w:-]+="[^"]*")*)\s*(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const attr = (name) => xmlText(new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? '');
      const test = `${attr('classname').split('.').pop()}.${attr('name')}`;
      out.tests++;
      const failure = /<(?:failure|error)\b[^>]*?(?:\smessage="([^"]*)")?[^>]*>/.exec(body);
      if (failure) out.failed.push({ test, message: xmlText(failure[1] ?? '').split(/\r?\n/)[0].slice(0, 300) });
      else if (/<skipped\b/.test(body)) out.skipped++;
      else out.passed.push(test);
    }
  }
  return out;
}

/** What makes a run red: a failure that is not allowed, an allowed test that did not fail, or no usable result. */
export function judge(entry, results, status) {
  const allowed = entry.allowed ?? {};
  const failed = results.failed.filter((f) => !(f.test in allowed));
  const stale = Object.keys(allowed).filter((t) => !results.failed.some((f) => f.test === t));
  let error = null;
  if (!results.tests) error = 'no test results (a compile error, or Gradle stopped)';
  else if (status !== 0 && !results.failed.length) error = 'Gradle failed with no failed test';
  return { failed, stale: error ? [] : stale, error, red: !!(error || failed.length || stale.length) };
}

export function run(template, dir, entries, onResult) {
  if (changedFiles(dir).length) throw new Error(`${dir} has changes; --run needs a clean checkout, because it restores the files with git.`);
  const [command, ...args] = template.test;
  // Without this, Gradle's build cache can hand back the results of another run.
  if (command.includes('gradlew')) args.push('--no-build-cache');
  const reports = path.join(dir, template.results);
  for (const entry of entries) {
    const start = Date.now();
    let result;
    try {
      const files = apply(template, dir, entry);
      fs.rmSync(reports, { recursive: true, force: true });
      const r = spawnSync(command, args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, timeout: TEST_TIMEOUT_MS });
      const results = readResults(reports);
      const verdict = judge(entry, results, r.status);
      const log = verdict.error ? `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trimEnd().split('\n').slice(-30) : [];
      result = { files, tests: results.tests, skipped: results.skipped, ...verdict, log };
    } catch (e) {
      result = { files: [], tests: 0, skipped: 0, failed: [], stale: [], error: e.message, red: true, log: [] };
    } finally {
      restore(dir);
    }
    onResult({ name: entry.name, group: entry.group, set: entry.set ?? {}, ...result, seconds: Math.round((Date.now() - start) / 1000) });
  }
}

/** The Markdown report of every shard's results; `ok` is false when something is red or has no result. */
export function summarize(shards) {
  const results = shards.flatMap((s) => s.entries);
  const ran = new Set(results.map((r) => r.name));
  const missing = [...new Set(shards.flatMap((s) => s.expected))].filter((n) => !ran.has(n));
  const leftOut = shards[0]?.leftOut ?? [];
  const cell = (s) => String(s).replaceAll('|', '\\|').replaceAll('<', '&lt;').replace(/\s+/g, ' ');
  const red = results.filter((r) => r.red);
  const rows = [...red, ...results.filter((r) => !r.red)].map((r) => {
    const set = Object.entries(r.set).map(([k, v]) => `${k} = ${v}`);
    const values = [...set, ...r.files.map((f) => `file ${path.posix.basename(f)}`)].join(', ');
    const failures = [
      ...(r.error ? [r.error] : []),
      ...r.failed.slice(0, 15).map((f) => f.test),
      ...(r.failed.length > 15 ? [`and ${r.failed.length - 15} more`] : []),
      ...r.stale.map((t) => `${t} is allowed to fail but did not`),
    ].join(', ');
    return `| ${r.red ? 'RED' : 'ok'} | ${cell(`${r.group}: ${r.name}`)} | ${cell(values)} | ${cell(failures)} |`;
  });
  const lines = [
    '## Template sweep',
    '',
    `${results.length} settings ran, ${red.length} red, ${missing.length} without a result.`,
    '',
    ...(missing.length ? ['No result: ' + missing.map(cell).join(', '), ''] : []),
    '| Result | Setting | Constants and values | Failing tests |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '| Left out | Reason |',
    '| --- | --- |',
    ...leftOut.map((l) => `| ${cell(l.setting)} | ${cell(l.reason)} |`),
  ];
  return { markdown: lines.join('\n') + '\n', ok: !!results.length && !red.length && !missing.length };
}

function readShards(folder) {
  return fs.readdirSync(folder, { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')));
}

async function main(argv) {
  const [mode, ...rest] = argv;
  const flags = {};
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i] ?? '';
    else words.push(rest[i]);
  }
  if (mode === '--summary') {
    const { markdown, ok } = summarize(readShards(words[0]));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
    console.log(markdown);
    return ok;
  }
  const [name, folder] = words;
  if (!['--list', '--check', '--run'].includes(mode) || !['ftc', 'frc'].includes(name) || !folder) {
    throw new Error('Use --list, --check, or --run with ftc or frc and the template folder, or --summary <folder>.');
  }
  const dir = path.resolve(folder);
  const { template, settings, leftOut } = await import(`./template-sweep/${name}.mjs`);
  const entries = select(settings(dir), flags.only);
  if (mode === '--list') {
    const shards = Number(flags.shards || 16);
    if (!Number.isInteger(shards) || shards < 1) throw new Error('--shards must be a whole number above 0.');
    console.log(JSON.stringify(Array.from({ length: Math.min(shards, entries.length) }, (_, i) => i + 1)));
    return true;
  }
  if (mode === '--check') {
    const problems = check(template, dir, entries);
    for (const p of problems) console.error(p);
    const groups = {};
    for (const e of entries) groups[e.group] = (groups[e.group] ?? 0) + 1;
    console.log(`${entries.length} entries (${Object.entries(groups).map(([g, n]) => `${g} ${n}`).join(', ')}), ${leftOut.length} left out, ${problems.length} problems`);
    return !problems.length;
  }
  const [, i, n] = /^(\d+)\/(\d+)$/.exec(flags.shard ?? '') ?? [];
  if (!(Number(i) >= 1 && Number(i) <= Number(n))) throw new Error('--run needs --shard i/n.');
  const mine = entries.filter((_, k) => k % Number(n) === Number(i) - 1);
  const out = path.resolve(flags.out || `sweep-results/shard-${i}.json`);
  const shard = { template: name, shard: Number(i), expected: entries.map((e) => e.name), leftOut, entries: [] };
  const save = () => fs.writeFileSync(out, JSON.stringify(shard, null, 1));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  save();
  run(template, dir, mine, (r) => {
    shard.entries.push(r);
    save(); // after every entry, so a job that runs out of time keeps what it has
    console.log(`${r.red ? 'RED' : 'ok '} ${r.group}: ${r.name} (${r.tests} tests, ${r.failed.length} failed, ${r.skipped} skipped, ${r.seconds} s)`);
    for (const f of r.failed) console.log(`    ${f.test}: ${f.message}`);
    for (const t of r.stale) console.log(`    ${t} is allowed to fail but did not`);
    if (r.error) console.log([`    ${r.error}`, ...r.log].join('\n'));
  });
  return !shard.entries.some((r) => r.red);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = (await main(process.argv.slice(2))) ? 0 : 1;
  } catch (e) {
    console.error(`[template-sweep] ${e.message}`);
    process.exitCode = 1;
  }
}

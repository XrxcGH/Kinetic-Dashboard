#!/usr/bin/env node
// Copy lint CLI (item 6 S2; plan .claude/handoff/plans/item6-copy.md §2 and §3 S2). Walks the user-visible sources of
// §2.1, extracts their text (extract.mjs), checks it (rules.mjs), and reports every finding that is not frozen in an
// area baseline (baseline/<area>.json, today's findings) or excused by an allow entry (allow/<area>.json, with a
// reason). README.md next to this file explains the rules, the files, and the lane workflow.
//
//   node scripts/copy-lint/lint.mjs                    every area; exit 1 on a new finding or a stale entry
//   node scripts/copy-lint/lint.mjs --area ui-ab       one area (ids in areas.json)
//   node scripts/copy-lint/lint.mjs --strict           ignore the baselines (allow entries still apply)
//   node scripts/copy-lint/lint.mjs --json             machine-readable result on stdout
//   node scripts/copy-lint/lint.mjs --write-baseline   rewrite baseline/<area>.json from today's findings
//   (npm run lint:copy -- <flags> from app/)
//
// Exit codes: 0 clean; 1 new findings, stale entries, unassigned files, or allow entries without a reason; 2 bad
// arguments, an unknown area, or a JSON file that does not parse.
// Speed: no type checking (ts.createSourceFile only); the whole repo runs in about 2 s (C10: under 5 s).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { extractFile, positionAt, symbolMatches } from './extract.mjs';
import { RULES, checkText } from './rules.mjs';

export const LINT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO = join(LINT_DIR, '..', '..', '..');
export const BASELINE_DIR = join(LINT_DIR, 'baseline');
export const ALLOW_DIR = join(LINT_DIR, 'allow');

// ------------------------------------------------------------------------------------------------ sources (§2.1)

/** Folders walked for code (with the extensions read) and single files read, repo-relative. */
export const SOURCE_ROOTS = [
  { dir: 'app/src', ext: /\.(?:tsx?|jsx?|mjs)$/i },
  { dir: 'app/electron', ext: /\.(?:tsx?|jsx?|mjs)$/i },
  { dir: 'app/shared', ext: /\.(?:tsx?|jsx?|mjs)$/i },
  { dir: 'robot/src', ext: /\.java$/i },
  { dir: 'robot/sim/src', ext: /\.java$/i },
  { dir: 'docs', ext: /\.md$/i },
];
export const SOURCE_FILES = ['README.md', 'DESIGN.md', 'robot/README.md', 'robot/sdkstubs/README.md', 'app/index.html', 'app/package.json'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'release', 'build', '.git']);

const toPosix = (p) => p.split('\\').join('/');

function walk(repo, dir, ext, out) {
  const abs = join(repo, dir);
  if (!existsSync(abs)) return;
  for (const name of readdirSync(abs)) {
    if (SKIP_DIRS.has(name)) continue;
    const rel = `${dir}/${name}`;
    const st = statSync(join(abs, name));
    if (st.isDirectory()) walk(repo, rel, ext, out);
    else if (ext.test(name) && !/\.d\.ts$/i.test(name)) out.push(rel);
  }
}

/** Every file the lint reads, repo-relative with forward slashes, sorted. */
export function sourceFiles(repo = REPO) {
  const out = [];
  for (const r of SOURCE_ROOTS) walk(repo, r.dir, r.ext, out);
  for (const f of SOURCE_FILES) if (existsSync(join(repo, f))) out.push(f);
  return [...new Set(out)].sort();
}

// ------------------------------------------------------------------------------------------------ areas

/** A glob (** any folders, * any name part, ? one character, {a,b} either) as an anchored RegExp. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) throw new Error(`Unclosed { in glob ${glob}`);
      re += `(?:${glob
        .slice(i + 1, end)
        .split(',')
        .map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'))
        .join('|')})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** areas.json, with each area's globs compiled. */
export function loadAreas(file = join(LINT_DIR, 'areas.json')) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const areas = data.areas.map((a) => ({ ...a, globs: a.globs ?? [], res: (a.globs ?? []).map(globToRegExp), twins: a.twins ?? [] }));
  const twins = areas.flatMap((a) => a.twins.map((t) => ({ ...t, area: a.id })));
  return { areas, twins, byId: new Map(areas.map((a) => [a.id, a])) };
}

/** The ids of the areas whose globs match a repo-relative file (exactly one for every file the lint reads). */
export function areasOfFile(areaData, file) {
  return areaData.areas.filter((a) => a.res.some((re) => re.test(file))).map((a) => a.id);
}

/** The twin entry an item belongs to, or null. */
export function twinOf(areaData, item) {
  for (const t of areaData.twins) {
    if (t.file !== item.file || !symbolMatches(item.symbol, t.symbol)) continue;
    if (t.startsWith && !item.text.startsWith(t.startsWith)) continue;
    return t;
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ proper nouns (C3)

/**
 * The proper nouns passed to the sentence-case rule on top of terms.json (which rules.mjs reads itself): the nav page
 * labels of app/src/pages/index.ts, product names from app/shared (motor vendors and models, season names, the
 * product name), and the theme preset names of app/src/lib/themePresets.ts. Read from the sources, so a new page,
 * motor, or season needs no list edit.
 */
export function properNouns(repo = REPO) {
  const out = new Set();
  const read = (rel) => (existsSync(join(repo, rel)) ? readFileSync(join(repo, rel), 'utf8') : '');
  const pages = read('app/src/pages/index.ts');
  const list = /export const pages[\s\S]*?\n\];/.exec(pages)?.[0] ?? pages;
  for (const m of list.matchAll(/\blabel:\s*'([^']+)'/g)) out.add(m[1]);
  const product = /export const PRODUCT = '([^']+)'/.exec(read('app/shared/names.ts'));
  if (product) out.add(product[1]);
  try {
    for (const row of JSON.parse(read('app/shared/motorCatalog.json') || '[]')) {
      if (typeof row.vendor === 'string') out.add(row.vendor);
      if (typeof row.model === 'string') out.add(row.model.split(',')[0].trim());
    }
  } catch {
    /* a broken catalog is motorCatalog.test.mjs's finding, not the lint's */
  }
  const seasons = join(repo, 'app/shared/seasons');
  if (existsSync(seasons)) {
    for (const f of readdirSync(seasons).filter((n) => n.endsWith('.json')).sort()) {
      try {
        const s = JSON.parse(readFileSync(join(seasons, f), 'utf8'));
        if (typeof s.name === 'string') out.add(s.name);
      } catch {
        /* season.test.mjs reports it */
      }
    }
  }
  for (const m of read('app/src/lib/themePresets.ts').matchAll(/\bname:\s*'([^']+)'/g)) out.add(m[1]);
  return [...out].filter((s) => /\p{Lu}/u.test(s)).sort();
}

// ------------------------------------------------------------------------------------------------ the run

/**
 * Lints a list of repo-relative files (synchronously, in this thread) and returns every finding, before baselines
 * and allow entries. Finding = {area, file, line, col, level, rule, match, suggestion, text, kind, symbol}: `text` is
 * the whole visible string (the key of baseline and allow entries) and `match` the part that broke the rule. With
 * `area`, only that area's strings are checked (a twin string belongs to twins, not to its file's area).
 */
export function lintFiles(files, { repo = REPO, area = null, areaData = loadAreas(), nouns = properNouns(repo) } = {}) {
  const findings = [];
  const unassigned = [];
  let items = 0;
  for (const file of files) {
    const fileAreas = areasOfFile(areaData, file);
    if (fileAreas.length !== 1) unassigned.push({ file, areas: fileAreas });
    const fileArea = fileAreas[0] ?? '(none)';
    const source = readFileSync(join(repo, file), 'utf8');
    for (const item of extractFile(file, source)) {
      const itemArea = twinOf(areaData, item)?.area ?? fileArea;
      if (area && itemArea !== area) continue;
      items++;
      for (const f of checkText(item.text, { kind: item.kind, file, line: item.line, properNouns: nouns })) {
        const pos = positionAt(item, f.index);
        findings.push({
          area: itemArea,
          file,
          line: pos.line,
          col: pos.col,
          level: f.level,
          rule: f.rule,
          match: f.text,
          suggestion: f.suggestion,
          text: item.text,
          kind: item.kind,
          symbol: item.symbol,
        });
      }
    }
  }
  return { items, findings, unassigned };
}

/** The files a run reads: every source, or the files of one area (for twins, the files that hold twin strings). */
export function filesFor(area, { repo = REPO, areaData = loadAreas() } = {}) {
  const list = sourceFiles(repo);
  if (!area) return list;
  if (area === 'twins') return list.filter((f) => areaData.twins.some((t) => t.file === f));
  return list.filter((f) => areasOfFile(areaData, f).includes(area));
}

/** How many worker threads a run uses: up to 4, never more than the machine has spare cores, 1 for a small run. */
export function workerCount(nFiles) {
  if (nFiles < 120 || process.env.COPY_LINT_WORKERS === '1') return 1;
  const want = Number(process.env.COPY_LINT_WORKERS) || 4;
  return Math.max(1, Math.min(want, availableParallelism() - 1, Math.ceil(nFiles / 120)));
}

/** Spreads files over n shares of about equal size (largest first, each to the lightest share). */
function shares(repo, files, n) {
  const out = Array.from({ length: n }, () => ({ files: [], bytes: 0 }));
  const sized = files.map((f) => ({ f, size: statSync(join(repo, f)).size })).sort((a, b) => b.size - a.size || (a.f < b.f ? -1 : 1));
  for (const { f, size } of sized) {
    const s = out.reduce((a, b) => (b.bytes < a.bytes ? b : a));
    s.files.push(f);
    s.bytes += size;
  }
  return out.map((s) => s.files);
}

const cmpFinding = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.col - b.col || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));

/**
 * Lints the repo (or one area) and returns {files, items, findings, unassigned, ms}. Large runs are split over worker
 * threads (each parses its share of the files; workerCount), so the whole repo stays near 2 s on a laptop. Findings come
 * back sorted by file, line, column, and rule, whatever the split.
 */
export async function lintRepo({ repo = REPO, area = null, areaData = loadAreas(), files = null, workers = null } = {}) {
  const t0 = performance.now();
  const nouns = properNouns(repo);
  const list = files ?? filesFor(area, { repo, areaData });
  const n = workers ?? workerCount(list.length);
  let parts;
  if (n <= 1) parts = [lintFiles(list, { repo, area, areaData, nouns })];
  else {
    parts = await Promise.all(
      shares(repo, list, n).map(
        (share) =>
          new Promise((ok, fail) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { copyLintWorker: true, repo, area, nouns, files: share } });
            w.once('message', ok);
            w.once('error', fail);
            w.once('exit', (code) => code && fail(new Error(`copy lint worker exited with code ${code}`)));
          }),
      ),
    );
  }
  const findings = parts.flatMap((p) => p.findings).sort(cmpFinding);
  const unassigned = parts.flatMap((p) => p.unassigned).sort((a, b) => (a.file < b.file ? -1 : 1));
  const items = parts.reduce((s, p) => s + p.items, 0);
  return { files: list.length, items, findings, unassigned, ms: Math.round(performance.now() - t0) };
}

// ------------------------------------------------------------------------------------------------ baselines and allow entries

const readJsonArray = (file) => {
  if (!existsSync(file)) return [];
  const v = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(v)) throw new Error(`${toPosix(relative(REPO, file))} must hold a JSON array`);
  return v;
};

/** baseline/<area>.json entries ({file, rule, match, text, count?}); [] when the area has none. */
export const loadBaseline = (areaId, dir = BASELINE_DIR) => readJsonArray(join(dir, `${areaId}.json`)).map((e) => ({ ...e, area: areaId }));
/** allow/<area>.json entries ({file, rule, text, reason, match?}); [] when the area has none. */
export const loadAllow = (areaId, dir = ALLOW_DIR) => readJsonArray(join(dir, `${areaId}.json`)).map((e) => ({ ...e, area: areaId }));

/** Problems with allow entries themselves: a missing field or reason, or an unknown rule. */
export function allowProblems(entries) {
  const out = [];
  for (const e of entries) {
    const where = `allow/${e.area}.json ${JSON.stringify({ file: e.file, rule: e.rule, text: e.text })}`;
    for (const k of ['file', 'rule', 'text', 'reason']) if (typeof e[k] !== 'string' || !e[k].trim()) out.push(`${where}: needs a "${k}"`);
    if (typeof e.rule === 'string' && !RULES[e.rule]) out.push(`${where}: unknown rule "${e.rule}"`);
    if (typeof e.reason === 'string' && e.reason.trim().split(/\s+/).length < 3) out.push(`${where}: the reason must say why in a few words`);
  }
  return out;
}

// An allow entry excuses findings of its own area only (a twin string's entry goes in allow/twins.json), so a run of one
// area and a run of every area agree.
const allowMatches = (e, f) =>
  (!e.area || !f.area || e.area === f.area) && e.file === f.file && e.rule === f.rule && (e.text === f.text || e.text === f.match) && (!e.match || e.match === f.match);
const baseKey = (x) => JSON.stringify([x.file, x.rule, x.match, x.text]);

/**
 * Splits findings into fresh ones (neither baselined nor allowed) and reports entries that no longer match anything.
 * A baseline entry covers `count` (default 1) findings with the same file, rule, match, and text; an allow entry covers
 * every finding of its file and rule whose text (or match) is its text.
 */
export function applyExceptions(findings, { baseline = [], allow = [] } = {}) {
  const budget = new Map();
  for (const e of baseline) budget.set(baseKey(e), (budget.get(baseKey(e)) ?? 0) + (e.count ?? 1));
  const used = new Map();
  const allowUsed = new Set();
  const fresh = [];
  let baselined = 0;
  let allowed = 0;
  for (const f of findings) {
    const a = allow.find((e) => allowMatches(e, f));
    if (a) {
      allowUsed.add(a);
      allowed++;
      continue;
    }
    const k = baseKey(f);
    const u = used.get(k) ?? 0;
    if (u < (budget.get(k) ?? 0)) {
      used.set(k, u + 1);
      baselined++;
      continue;
    }
    fresh.push(f);
  }
  const staleBaseline = [];
  const seen = new Set();
  for (const e of baseline) {
    const k = baseKey(e);
    if (seen.has(k)) continue;
    seen.add(k);
    const left = (budget.get(k) ?? 0) - (used.get(k) ?? 0);
    if (left > 0) staleBaseline.push({ ...e, count: left });
  }
  const staleAllow = allow.filter((e) => !allowUsed.has(e));
  return { fresh, baselined, allowed, staleBaseline, staleAllow };
}

/** Baseline entries for a list of findings: grouped, counted, sorted, with stable keys (a reviewable diff). */
export function baselineEntries(findings) {
  const groups = new Map();
  for (const f of findings) {
    const k = baseKey(f);
    const g = groups.get(k);
    if (g) g.count++;
    else groups.set(k, { file: f.file, rule: f.rule, match: f.match, text: f.text, count: 1 });
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()]
    .sort((a, b) => cmp(a.file, b.file) || cmp(a.rule, b.rule) || cmp(a.text, b.text) || cmp(a.match, b.match))
    .map(({ file, rule, match, text, count }) => (count > 1 ? { file, rule, match, text, count } : { file, rule, match, text }));
}

/** The JSON text of a baseline file: one entry per line, so a rebase diff shows whole entries. */
export function baselineJson(entries) {
  if (!entries.length) return '[]\n';
  return `[\n${entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n`;
}

/** Everything the CLI and copyLint.test.mjs need: the run, the exceptions, and the per-area counts. */
export async function runLint({ repo = REPO, area = null, strict = false, baselineDir = BASELINE_DIR, allowDir = ALLOW_DIR, workers = null } = {}) {
  const areaData = loadAreas();
  if (area && !areaData.byId.has(area)) throw new UsageError(`Unknown area "${area}". Areas: ${[...areaData.byId.keys()].join(', ')}`);
  const ids = area ? [area] : [...areaData.byId.keys()];
  const run = await lintRepo({ repo, area, areaData, workers });
  const baseline = strict ? [] : ids.flatMap((id) => loadBaseline(id, baselineDir));
  const allow = ids.flatMap((id) => loadAllow(id, allowDir));
  const ex = applyExceptions(run.findings, { baseline, allow });
  const perArea = {};
  for (const id of ids) perArea[id] = { findings: 0, errors: 0, warnings: 0, fresh: 0 };
  for (const f of run.findings) {
    const a = (perArea[f.area] ??= { findings: 0, errors: 0, warnings: 0, fresh: 0 });
    a.findings++;
    if (f.level === 'error') a.errors++;
    else a.warnings++;
  }
  for (const f of ex.fresh) perArea[f.area].fresh++;
  return { ...run, ...ex, perArea, areaIds: ids, allowProblems: allowProblems(allow), strict };
}

export class UsageError extends Error {}

// ------------------------------------------------------------------------------------------------ CLI

function parseArgs(argv) {
  const o = { area: null, strict: false, json: false, write: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--area') {
      o.area = argv[++i];
      if (!o.area) throw new UsageError('--area needs an area id');
    } else if (a.startsWith('--area=')) o.area = a.slice(7);
    else if (a === '--strict') o.strict = true;
    else if (a === '--json') o.json = true;
    else if (a === '--write-baseline') o.write = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new UsageError(`Unknown option ${a}`);
  }
  if (o.write && o.strict) throw new UsageError('--write-baseline and --strict do not go together');
  return o;
}

const HELP = `Usage: node scripts/copy-lint/lint.mjs [--area <id>] [--strict] [--json] [--write-baseline]
  --area <id>        lint one area (areas.json)
  --strict           ignore the baselines; only allow entries excuse a finding
  --json             print the result as JSON
  --write-baseline   rewrite baseline/<area>.json from today's findings (allow entries are left out)
  --help             show this help`;

function line(f) {
  const s = `${f.file}:${f.line}:${f.col} ${f.level} ${f.rule} ${f.match} → ${f.suggestion}`;
  return f.text !== f.match ? `${s}\n    in: ${f.text.length > 200 ? `${f.text.slice(0, 200)}…` : f.text}` : s;
}

/**
 * Writes the baselines of a strict run's areas from its fresh findings (allow entries already left out); an area with
 * no findings has no baseline file (a wave B area is done when its file is gone).
 */
export function writeBaselines(result, dir = BASELINE_DIR) {
  mkdirSync(dir, { recursive: true });
  const written = {};
  for (const id of result.areaIds) {
    const entries = baselineEntries(result.fresh.filter((f) => f.area === id));
    const file = join(dir, `${id}.json`);
    if (entries.length) writeFileSync(file, baselineJson(entries));
    else if (existsSync(file)) rmSync(file);
    written[id] = entries.reduce((n, e) => n + (e.count ?? 1), 0);
  }
  return written;
}

async function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    console.error(HELP);
    return 2;
  }
  if (o.help) {
    console.log(HELP);
    return 0;
  }
  let r;
  try {
    // --write-baseline reads no baseline: every finding not excused by an allow entry goes into the new files
    r = await runLint({ area: o.area, strict: o.strict || o.write });
  } catch (e) {
    console.error(e instanceof UsageError ? e.message : `copy lint: ${e.message}`);
    return 2;
  }
  if (o.write) {
    const written = writeBaselines(r);
    if (o.json) console.log(JSON.stringify({ written, ms: r.ms }, null, 2));
    else {
      for (const [id, n] of Object.entries(written)) console.log(`${id.padEnd(11)} ${String(n).padStart(5)} finding${n === 1 ? '' : 's'} baselined`);
      console.log(`Wrote baseline/ for ${Object.keys(written).length} area(s) in ${r.ms} ms.`);
    }
    if (r.unassigned.length || r.allowProblems.length) {
      for (const u of r.unassigned) console.error(`${u.file}: in ${u.areas.length ? u.areas.join(' and ') : 'no area'} (areas.json)`);
      for (const p of r.allowProblems) console.error(p);
      return 1;
    }
    return 0;
  }
  const bad = r.fresh.length + r.staleBaseline.length + r.staleAllow.length + r.unassigned.length + r.allowProblems.length;
  if (o.json) {
    console.log(
      JSON.stringify(
        {
          ok: bad === 0,
          strict: r.strict,
          files: r.files,
          items: r.items,
          ms: r.ms,
          perArea: r.perArea,
          findings: r.fresh,
          baselined: r.baselined,
          allowed: r.allowed,
          staleBaseline: r.staleBaseline,
          staleAllow: r.staleAllow,
          unassigned: r.unassigned,
          allowProblems: r.allowProblems,
        },
        null,
        2,
      ),
    );
    return bad ? 1 : 0;
  }
  for (const f of r.fresh) console.log(line(f));
  for (const e of r.staleBaseline)
    console.log(`stale baseline/${e.area}.json entry (the string changed or the finding is fixed; remove it): ${e.file} ${e.rule} ${JSON.stringify(e.match)}${e.count > 1 ? ` x${e.count}` : ''}`);
  for (const e of r.staleAllow) console.log(`stale allow/${e.area}.json entry (matches nothing; remove it): ${e.file} ${e.rule} ${JSON.stringify(e.text)}`);
  for (const u of r.unassigned) console.log(`${u.file}: in ${u.areas.length ? u.areas.join(' and ') : 'no area'}; every file needs exactly one area glob in areas.json`);
  for (const p of r.allowProblems) console.log(p);
  const errors = r.fresh.filter((f) => f.level === 'error').length;
  console.log(
    `${r.fresh.length} new finding${r.fresh.length === 1 ? '' : 's'} (${errors} error${errors === 1 ? '' : 's'}, ${r.fresh.length - errors} warning${r.fresh.length - errors === 1 ? '' : 's'})` +
      `${r.strict ? ' in strict mode' : `, ${r.baselined} baselined`}, ${r.allowed} allowed; ${r.files} files, ${r.items} strings, ${r.ms} ms.`,
  );
  return bad ? 1 : 0;
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (isMainThread && invoked && invoked.toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  process.exitCode = await main(process.argv.slice(2));
}

// A worker thread of lintRepo: lint its share of the files and post the result back.
if (!isMainThread && workerData?.copyLintWorker) {
  const { repo, area, nouns, files } = workerData;
  parentPort.postMessage(lintFiles(files, { repo, area, nouns }));
}

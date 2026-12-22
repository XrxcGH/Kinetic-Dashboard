#!/usr/bin/env node
// SDK-free guard over the Kinetic library's shared core (FRC plan prerequisite P23; FRC-SPEC C5).  The FTC library's
// com.kinetic.core, com.kinetic.tuning, and com.kinetic.auto packages are shared with the FRC library (robot-frc/, a
// second source set), so they must never depend on a robot SDK: not the FTC SDK (com.qualcomm, org.firstinspires,
// android), not WPILib or a vendor library (edu.wpi, com.ctre, com.revrobotics), and not Kinetic's own FTC glue
// (com.kinetic.ftc, com.kinetic.adapt).  The only other Kinetic classes they may use are the root com.kinetic classes in
// ROOT_ALLOW, which are checked by the same rules.
//
//   node tools/check-sdk-free.mjs              static check (imports and qualified names, comments and strings skipped)
//   node tools/check-sdk-free.mjs --compile    also compiles exactly those files with javac --release 25 (JDK 25 or
//                                              newer, the WPILib 2027 toolchain's Java): anything else they need fails
//   options: --root <repo>  --javac <path to javac>  --json
//
// Exit codes: 0 clean; 1 a violation, a stale allowlist entry, or a compile error; 2 a bad option, or --compile with no
// JDK 25 found.  Node only, no dependencies.  Tests: app/tests/sdkFree.test.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The library source root, repo-relative. */
export const LIB_SRC = 'robot/src';
/** The shared packages (folders under LIB_SRC/com/kinetic). */
export const GUARDED = ['core', 'tuning', 'auto'];

/**
 * Root com.kinetic classes the shared packages may use (directly or through each other), each SDK-free itself.  The list
 * is what javac --release 25 reaches from the shared packages today; a new one is added only after checking that it
 * uses no SDK.  It is not FRC-SPEC's shrinking allowlist of today's SDK violations: there are none, so that list is
 * empty and S27 may build; S27's source set must compile these root classes along with core, tuning, and auto.
 */
export const ROOT_ALLOW = [
  'FieldDraw', 'FieldPose', 'Kinetic', 'KineticControls', 'KineticDoubleGetter', 'KineticDoubleSetter', 'KineticDrive',
  'KineticGains', 'KineticGroup', 'KineticInput', 'KineticMechanism', 'KineticMechanismControl', 'KineticMechanismView',
  'KineticMotors', 'KineticOdometry', 'KineticPidf', 'KineticProfile', 'KineticRoles', 'KineticTestGuard', 'KineticTopic', 'KineticTunable',
  'KineticVision', 'RoutePlan', 'RouteTopics', 'TunableListener',
];

/** Package prefixes no shared file may name: robot SDKs, Android, WPILib, vendor and FTC drive libraries. */
export const FORBIDDEN = [
  'android', 'androidx', 'dalvik', 'com.android', 'com.qualcomm', 'org.firstinspires', 'org.openftc', 'org.opencv',
  'com.acmerobotics', 'com.pedropathing', 'com.bylazar', 'dev.nextftc', 'com.arcrobotics', 'com.seattlesolvers',
  'edu.wpi', 'com.ctre', 'com.revrobotics', 'org.photonvision', 'com.pathplanner', 'choreo',
];

/** Java source with comments, string and char literals, and text blocks blanked (newlines kept, so lines stay right). */
export function stripJava(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '"' && src.startsWith('"""', i)) {
      const e = src.indexOf('"""', i + 3);
      const end = e < 0 ? n : e + 3;
      out += '"' + blank(src.slice(i + 1, end - 1)) + '"';
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + (src[end - 1] === c ? c : '');
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FORBIDDEN_RE = new RegExp(`(?<![\\w.])(${FORBIDDEN.map(esc).join('|')})\\.[A-Za-z_*]`, 'g');
const KINETIC_RE = /(?<![\w.])com\.kinetic\.([A-Za-z_]\w*)/g;

function javaFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) javaFiles(p, out);
    else if (name.endsWith('.java')) out.push(p);
  }
  return out;
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/**
 * The static check.  Returns {files, violations, stale}: files are the repo-relative files it read (the shared packages
 * and the allowed root classes), violations are {file, line, rule, name, message}, and stale lists allowlist entries
 * with no file.
 */
export function checkSdkFree({ root = REPO, allow = ROOT_ALLOW } = {}) {
  const kin = join(root, LIB_SRC, 'com', 'kinetic');
  const rel = (p) => relative(root, p).split('\\').join('/');
  const rootClasses = new Set(existsSync(kin) ? readdirSync(kin).filter((f) => f.endsWith('.java')).map((f) => f.slice(0, -5)) : []);
  const allowSet = new Set(allow);
  const stale = allow.filter((c) => !rootClasses.has(c));
  const guarded = GUARDED.flatMap((g) => javaFiles(join(kin, g)));
  const allowedRoot = allow.filter((c) => rootClasses.has(c)).map((c) => join(kin, `${c}.java`));
  const violations = [];
  const add = (file, text, index, rule, name, message) => violations.push({ file: rel(file), line: lineAt(text, index), rule, name, message });

  for (const file of [...guarded, ...allowedRoot]) {
    const code = stripJava(readFileSync(file, 'utf8'));
    for (const m of code.matchAll(FORBIDDEN_RE)) {
      add(file, code, m.index, 'sdk', m[1], `names ${m[1]}.*, which the shared library code must not use (it builds for FTC and FRC).`);
    }
    for (const m of code.matchAll(KINETIC_RE)) {
      const part = m[1];
      if (GUARDED.includes(part)) continue;
      if (/^[A-Z]/.test(part)) {
        if (!allowSet.has(part)) {
          add(file, code, m.index, 'root-class', `com.kinetic.${part}`, `uses com.kinetic.${part}, which is not on the SDK-free allowlist (ROOT_ALLOW in tools/check-sdk-free.mjs); add it only after checking it uses no SDK.`);
        }
      } else {
        add(file, code, m.index, 'kinetic-package', `com.kinetic.${part}`, `uses com.kinetic.${part}, a platform package the shared library code must not use.`);
      }
    }
    // A root class reaches other root classes without an import (same package): each one it names must be allowed too.
    if (dirname(file) === kin) {
      const seen = new Set();
      for (const m of code.matchAll(/(?<![\w.])([A-Z]\w*)/g)) {
        const name = m[1];
        if (seen.has(name) || !rootClasses.has(name) || allowSet.has(name)) continue;
        seen.add(name);
        add(file, code, m.index, 'root-class', `com.kinetic.${name}`, `uses com.kinetic.${name}, which is not on the SDK-free allowlist (ROOT_ALLOW in tools/check-sdk-free.mjs); add it only after checking it uses no SDK.`);
      }
    }
  }
  return { files: [...guarded, ...allowedRoot].map(rel), violations, stale };
}

// ------------------------------------------------------------------------------------------------ the compile check

/** The major version of a javac (from `javac -version`), or null when it does not run. */
export function javacMajor(javac) {
  try {
    const out = execFileSync(javac, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const m = /javac\s+(\d+)/.exec(out);
    return m ? Number(m[1]) : null;
  } catch (e) {
    const m = /javac\s+(\d+)/.exec(String(e?.stdout ?? '') + String(e?.stderr ?? ''));
    return m ? Number(m[1]) : null;
  }
}

/** A javac of JDK 25 or newer: --javac, JAVA25_HOME, JAVA_HOME, then the usual install folders; null when none. */
export function findJavac25(explicit = null) {
  const exe = process.platform === 'win32' ? 'javac.exe' : 'javac';
  const homes = [];
  if (process.env.JAVA25_HOME) homes.push(process.env.JAVA25_HOME);
  if (process.env.JAVA_HOME) homes.push(process.env.JAVA_HOME);
  const parents =
    process.platform === 'win32'
      ? ['C:/Program Files/Eclipse Adoptium', 'C:/Program Files/Java', 'C:/Program Files/Microsoft', 'C:/Users/Public/wpilib/2027/jdk']
      : process.platform === 'darwin'
        ? ['/Library/Java/JavaVirtualMachines']
        : ['/usr/lib/jvm'];
  for (const p of parents) {
    if (!existsSync(p)) continue;
    if (existsSync(join(p, 'bin', exe))) homes.push(p);
    for (const d of readdirSync(p).sort().reverse()) homes.push(join(p, d), join(p, d, 'Contents', 'Home'));
  }
  const candidates = [...(explicit ? [explicit] : []), ...homes.map((h) => join(h, 'bin', exe))];
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    const major = javacMajor(c);
    if (major !== null && major >= 25) return { javac: c, major };
  }
  return null;
}

/** Compiles exactly the checked files with --release 25 and nothing else on the class or source path. */
export function compileRelease25(files, { root = REPO, javac }) {
  const tmp = mkdtempSync(join(tmpdir(), 'kinetic-sdk-free-'));
  try {
    const list = join(tmp, 'files.txt');
    writeFileSync(list, files.map((f) => `"${join(root, f).split('\\').join('/')}"`).join('\n'));
    const empty = join(tmp, 'empty');
    const r = spawnSync(
      javac,
      ['--release', '25', '-proc:none', '-implicit:none', '-nowarn', '-Xlint:none', '-encoding', 'UTF-8', '-sourcepath', empty, '-classpath', empty, '-d', join(tmp, 'out'), `@${list}`],
      { encoding: 'utf8' },
    );
    return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------------------------------------ CLI

function parseArgs(argv) {
  const o = { root: REPO, compile: false, javac: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') o.root = resolve(argv[++i] ?? '');
    else if (a === '--javac') o.javac = argv[++i] ?? null;
    else if (a === '--compile') o.compile = true;
    else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`Unknown option ${a}`);
  }
  return o;
}

function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  if (o.help) {
    console.log('Usage: node tools/check-sdk-free.mjs [--compile] [--javac <path>] [--root <repo>] [--json]');
    return 0;
  }
  const r = checkSdkFree({ root: o.root });
  let compile = null;
  if (o.compile) {
    const found = findJavac25(o.javac);
    if (!found) {
      console.error('The --release 25 check needs JDK 25 or newer: pass --javac, or set JAVA25_HOME.');
      return 2;
    }
    compile = { javac: found.javac, major: found.major, ...compileRelease25(r.files, { root: o.root, javac: found.javac }) };
  }
  const ok = r.violations.length === 0 && r.stale.length === 0 && (!compile || compile.ok);
  if (o.json) {
    console.log(JSON.stringify({ ok, ...r, compile }, null, 2));
    return ok ? 0 : 1;
  }
  for (const v of r.violations) console.log(`${v.file}:${v.line} ${v.rule} ${v.message}`);
  for (const s of r.stale) console.log(`stale allowlist entry ${s}: robot/src/com/kinetic/${s}.java does not exist; remove it from ROOT_ALLOW.`);
  if (compile && !compile.ok) console.log(`javac --release 25 failed (${compile.javac}):\n${compile.output}`);
  console.log(
    `${ok ? 'SDK-free' : 'Not SDK-free'}: ${r.files.length} files, ${r.violations.length} violation${r.violations.length === 1 ? '' : 's'}` +
      `${r.stale.length ? `, ${r.stale.length} stale allowlist entr${r.stale.length === 1 ? 'y' : 'ies'}` : ''}` +
      `${compile ? `; javac ${compile.major} --release 25 ${compile.ok ? 'compiled them' : 'failed'}` : ''}.`,
  );
  return ok ? 0 : 1;
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked && invoked.toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  process.exitCode = main(process.argv.slice(2));
}

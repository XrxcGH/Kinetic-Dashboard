// npm run template:pack [-- --commit <hash>] [--repo <template repo folder>]
//
// Builds the robot template the app bundles for New project (item 9 S13, TEMPLATE-SPEC C5, C6, C14, and D1) from one
// pinned commit of the Kinetic FTC Template repo.  It only reads that repo (git archive, git show, git rev-parse): it
// never reads or changes its working tree.
//   app/resources/template/kinetic-ftc-template.zip   git archive of the commit, minus the library (C5):
//                                                      TeamCode/src/main/java/com/kinetic/ and TeamCode/kinetic.gradle,
//                                                      and the repository's contributor files (EXCLUDED)
//   app/resources/template/templateInfo.json           {name, version, commit, kineticVersion, sha256}; packaged builds
//   app/shared/templateInfo.json                       read it next to the zip, development reads app/shared/ (same bytes)
//   robot/sim/assets/template/kinetic/**               fixtures: the template's kinetic.project.json, layout.json,
//                                                      kinetic.template.json, paths/, and autos/
//   app/tests/fixtures/template/RobotConstants.java    fixture: the file the placeholders name
// The same commit gives the same zip bytes (git archive stamps every entry with the commit time).  It stops, writing
// nothing, when the zip would be over 5 MB, holds a CAD file or any com/kinetic file, or misses a placeholder's file.
//
// The template repo: --repo, else KINETIC_TEMPLATE_REPO, else Kinetic-FTC-Template next to this repository's main
// checkout (found through git, so it also works from a worktree).  The commit: --commit, else PINNED_COMMIT below.
// Re-pin for a template release (item 9 S22): npm run template:pack -- --commit <hash>, then set PINNED_COMMIT to it.
// It does not commit, tag, or push.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readZip } from '../electron/lib/zip.ts';

/** The template commit the app ships (Kinetic-FTC-Template v1.0.0, B1 competition defaults; item 9 S13). */
export const PINNED_COMMIT = 'f79077c6ab1197e6df1aab822119a18b7ffe5e75';
export const TEMPLATE_REPO_NAME = 'Kinetic-FTC-Template';
export const TEMPLATE_ZIP = 'kinetic-ftc-template.zip';
export const TEMPLATE_INFO_FILE = 'templateInfo.json';
export const MAX_ZIP_BYTES = 5 * 1024 * 1024;
/**
 * Left out of the zip.  The library (C5): New project runs installLib, so the library always equals the app's.  The
 * template repository's contributor files and its DCO check: they are about contributing to Kinetic, not a team's robot.
 */
export const EXCLUDED = [
  'TeamCode/src/main/java/com/kinetic',
  'TeamCode/kinetic.gradle',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  '.github/workflows/dco.yml',
];
/** CAD files never go in the template (field and robot models are large, and the field CAD has no license). */
export const CAD_EXTENSIONS = ['.step', '.stp', '.glb', '.gltf', '.stl', '.igs', '.iges'];
/** The template's asset folder (TA/ in TEMPLATE-SPEC) and its manifest. */
export const TEMPLATE_ASSETS = 'TeamCode/src/main/assets/kinetic/';
export const MANIFEST = `${TEMPLATE_ASSETS}kinetic.template.json`;
/** The TA/ files copied to robot/sim/assets/template/kinetic/ (folders end in /). */
export const ASSET_FIXTURES = ['kinetic.project.json', 'layout.json', 'kinetic.template.json', 'paths/', 'autos/'];

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.join(app, '..');
export const OUT = {
  zip: path.join(app, 'resources', 'template', TEMPLATE_ZIP),
  info: path.join(app, 'resources', 'template', TEMPLATE_INFO_FILE),
  sharedInfo: path.join(app, 'shared', TEMPLATE_INFO_FILE),
  simFixtures: path.join(repo, 'robot', 'sim', 'assets', 'template', 'kinetic'),
  constantsFixture: path.join(app, 'tests', 'fixtures', 'template', 'RobotConstants.java'),
};

const USAGE = 'Usage: npm run template:pack [-- --commit <hash>] [--repo <folder of the Kinetic FTC Template repo>]';

class PackError extends Error {}

function args(argv) {
  const out = { commit: PINNED_COMMIT, repo: process.env.KINETIC_TEMPLATE_REPO || '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--commit' || a === '--repo') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new PackError(`${a} needs a value. ${USAGE}`);
      out[a.slice(2)] = argv[++i];
    }
    else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else throw new PackError(`Unknown argument ${a}. ${USAGE}`);
  }
  return out;
}

const run = (cwd, gitArgs, opts = {}) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', '-C', cwd, ...gitArgs], { maxBuffer: 64 * 1024 * 1024, ...opts });

/** The template repo folder: the one given, else Kinetic-FTC-Template beside this repository's main checkout. */
function templateRepo(given) {
  if (given) {
    if (!fs.existsSync(given)) throw new PackError(`The template repo folder ${given} was not found.`);
    return path.resolve(given);
  }
  let main = repo;
  try {
    // From a worktree this is the main checkout's .git folder.
    const common = run(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
    main = path.dirname(common);
  } catch {
    /* not a git checkout: look beside this folder */
  }
  const guess = path.join(path.dirname(main), TEMPLATE_REPO_NAME);
  if (fs.existsSync(path.join(guess, '.git'))) return guess;
  throw new PackError(
    `The template repo was not found at ${guess}. Pass --repo <folder> or set KINETIC_TEMPLATE_REPO to the Kinetic FTC Template repo.`,
  );
}

/** The full hash of a commit in the template repo; stops on an unknown one. */
function fullCommit(tplRepo, commit) {
  try {
    return run(tplRepo, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new PackError(`The template repo at ${tplRepo} has no commit ${commit}.`);
  }
}

export const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** Problems with a template zip's entries (empty when it may ship): the library, CAD files, and missing placeholder files. */
export function zipProblems(entries, size) {
  const problems = [];
  if (size > MAX_ZIP_BYTES) problems.push(`The zip is ${(size / 1024 / 1024).toFixed(1)} MB; the limit is 5 MB.`);
  const names = new Set(entries.filter((e) => !e.dir).map((e) => e.name));
  for (const e of entries) {
    if (/(^|\/)com\/kinetic(\/|$)/.test(e.name)) problems.push(`${e.name} is part of the library, which the zip leaves out.`);
    else if (e.name === 'TeamCode/kinetic.gradle') problems.push(`${e.name} belongs to the library, which the zip leaves out.`);
    else if (!e.dir && CAD_EXTENSIONS.some((x) => e.name.toLowerCase().endsWith(x))) problems.push(`${e.name} is a CAD file, which the template never holds.`);
  }
  const manifest = entries.find((e) => e.name === MANIFEST);
  if (!manifest) return [...problems, `The zip has no ${MANIFEST}.`];
  let m;
  try {
    m = JSON.parse(manifest.read().toString('utf8'));
  } catch {
    return [...problems, `${MANIFEST} is not valid JSON.`];
  }
  if (m?.format !== 'kinetic.template/1') problems.push(`${MANIFEST} is not format kinetic.template/1.`);
  for (const ph of Array.isArray(m?.placeholders) ? m.placeholders : []) {
    if (!names.has(ph?.file)) problems.push(`The placeholder ${ph?.token} names ${ph?.file}, which is not in the zip.`);
  }
  return problems;
}

/** Writes a file's bytes as they came from the zip, making its folder first. */
function put(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

export function pack(argv = process.argv.slice(2)) {
  const opts = args(argv);
  const tplRepo = templateRepo(opts.repo);
  const commit = fullCommit(tplRepo, opts.commit);

  // git archive of the commit (never the working tree), minus the library; -9 so the bytes do not depend on core.compression.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-template-pack-'));
  let zip;
  try {
    const tmpZip = path.join(tmp, TEMPLATE_ZIP);
    run(tplRepo, ['archive', '--format=zip', '-9', '-o', tmpZip, commit, '--', '.', ...EXCLUDED.map((p) => `:(exclude)${p}`)]);
    zip = fs.readFileSync(tmpZip);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const entries = readZip(zip);
  const problems = zipProblems(entries, zip.length);
  if (problems.length) throw new PackError(`The template at ${commit.slice(0, 7)} cannot ship:\n  - ${problems.join('\n  - ')}`);
  const byName = new Map(entries.filter((e) => !e.dir).map((e) => [e.name, e]));
  const manifest = JSON.parse(byName.get(MANIFEST).read().toString('utf8'));
  const t = manifest.template ?? {};
  const info = {
    name: String(t.name ?? ''),
    version: String(t.version ?? ''),
    commit,
    kineticVersion: String(t.kineticVersion ?? ''),
    sha256: sha256(zip),
  };
  const infoText = `${JSON.stringify(info, null, 2)}\n`;

  put(OUT.zip, zip);
  put(OUT.info, infoText);
  put(OUT.sharedInfo, infoText);

  // Fixtures, from the zip's own bytes, so the tests compare like with like.
  fs.rmSync(OUT.simFixtures, { recursive: true, force: true });
  let fixtures = 0;
  for (const [name, e] of byName) {
    if (!name.startsWith(TEMPLATE_ASSETS)) continue;
    const rel = name.slice(TEMPLATE_ASSETS.length);
    if (!ASSET_FIXTURES.some((f) => (f.endsWith('/') ? rel.startsWith(f) : rel === f))) continue;
    put(path.join(OUT.simFixtures, ...rel.split('/')), e.read());
    fixtures++;
  }
  const constants = (manifest.placeholders ?? []).map((p) => p?.file).find((f) => typeof f === 'string' && f.endsWith('/RobotConstants.java'));
  if (constants && byName.has(constants)) {
    put(OUT.constantsFixture, byName.get(constants).read());
    fixtures++;
  }

  const rel = (f) => path.relative(repo, f).split(path.sep).join('/');
  console.log(`[template:pack] ${info.name} ${info.version} at ${commit.slice(0, 7)} (built against Kinetic ${info.kineticVersion})`);
  console.log(`[template:pack] ${rel(OUT.zip)}: ${byName.size} files, ${(zip.length / 1024).toFixed(0)} KB, sha256 ${info.sha256}`);
  console.log(`[template:pack] wrote ${rel(OUT.info)}, ${rel(OUT.sharedInfo)}, and ${fixtures} fixture files`);
  return info;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    pack();
  } catch (e) {
    console.error(`[template:pack] ${e instanceof PackError ? e.message : e?.stderr?.toString().trim() || e?.message || e}`);
    process.exit(1);
  }
}

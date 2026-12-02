// npm run version:set 1.2.0  [--no-changelog]
//
// Sets the one version number Kinetic ships under, everywhere it is written:
//   app/package.json "version"             the desktop app (electron-builder names the installer and latest.yml after it)
//   app/package-lock.json                  the same number, so `npm ci` sees a lock file in step
//   robot/src/com/kinetic/core/KineticCore.java  VERSION, the robot library (hello.server "kinetic-robot/1.2.0")
//   docs/changelog.md                      a "## 1.2.0 (unreleased)" section to fill in (skipped with --no-changelog)
// It does not commit, tag, or push.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.join(app, '..');
const args = process.argv.slice(2);
const version = args.find((a) => !a.startsWith('--'));
const noChangelog = args.includes('--no-changelog');

if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('Usage: npm run version:set <major.minor.patch[-prerelease]> [--no-changelog]   e.g. npm run version:set 1.2.0');
  process.exit(1);
}

const changed = [];
function rewrite(file, fn) {
  if (!fs.existsSync(file)) {
    console.warn(`[version:set] skipped (missing): ${path.relative(repo, file)}`);
    return;
  }
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after == null) throw new Error(`Could not find the version in ${path.relative(repo, file)}`);
  if (after !== before) {
    fs.writeFileSync(file, after, 'utf8');
    changed.push(path.relative(repo, file).replace(/\\/g, '/'));
  }
}

// package.json: only the top-level "version" line, so the file keeps its formatting.
rewrite(path.join(app, 'package.json'), (t) => {
  const re = /^(\s{2}"version":\s*")[^"]*(")/m;
  return re.test(t) ? t.replace(re, `$1${version}$2`) : null;
});

// package-lock.json: the root package's version (npm writes it as 2-space JSON with a trailing newline).
rewrite(path.join(app, 'package-lock.json'), (t) => {
  const lock = JSON.parse(t);
  lock.version = version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = version;
  const eol = t.includes('\r\n') ? '\r\n' : '\n'; // keep the checkout's line endings
  return (JSON.stringify(lock, null, 2) + '\n').replace(/\n/g, eol);
});

// The robot library's version constant.
rewrite(path.join(repo, 'robot', 'src', 'com', 'kinetic', 'core', 'KineticCore.java'), (t) => {
  const re = /(public\s+static\s+final\s+String\s+VERSION\s*=\s*")[^"]*(")/;
  return re.test(t) ? t.replace(re, `$1${version}$2`) : null;
});

// The changelog: a section for this version, unless it already has one.
if (!noChangelog) {
  const file = path.join(repo, 'docs', 'changelog.md');
  rewrite(file, (t) => {
    const esc = version.replace(/[.]/g, '\\.');
    if (new RegExp(`^##\\s+${esc}(\\s|$)`, 'm').test(t)) return t;
    const section = `## ${version} (unreleased)\n\n- Describe what changed for teams (new pages, fixes, robot library changes).\n\n`;
    const at = t.search(/^##\s/m);
    return at < 0 ? `${t.trimEnd()}\n\n${section}` : t.slice(0, at) + section + t.slice(at);
  });
}

console.log(changed.length ? `[version:set] ${version}: updated ${changed.join(', ')}` : `[version:set] everything already says ${version}`);
console.log(`[version:set] next: fill in docs/changelog.md, commit, then "git tag v${version}" and "git push origin v${version}".`);
console.log('[version:set] teams get the new robot library with "Update Kinetic in this project" (Code & Deploy or Settings > About).');

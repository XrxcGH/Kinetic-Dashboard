// Link rule check for the shipped docs and sources: no web links to the retired FTCLib docs hosts.
// FTCLib's old documentation sites (docs.ftclib.org, ftclib.gitbook.io, and ftclib.org) are gone, so Kinetic links to
// the FTCLib and SolversLib GitHub repositories instead. A bare mention without http:// or https:// is allowed; this
// test does not check that any link resolves.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** Folders and files the check walks, relative to the repository root. */
const ROOTS = ['docs', 'app/src', 'robot', 'README.md', 'DESIGN.md'];
/** Text files only. */
const TEXT_EXT = new Set(['.md', '.ts', '.tsx', '.mjs', '.js', '.json', '.css', '.html', '.java', '.kt', '.gradle']);
/** Generated or bulky folders. Hidden folders (a leading dot) and Gradle `build` output are skipped too. */
const SKIP_DIRS = new Set(['node_modules', 'out', 'data', 'release', 'dist', 'build']);
/** Hosts that must not appear in a web link. */
const BANNED_HOSTS = new Set(['docs.ftclib.org', 'ftclib.gitbook.io', 'ftclib.org', 'www.ftclib.org']);

// Optional user info, then the host name. The host stops at the first character a host name cannot hold, so a port,
// path, or trailing comma, pipe, asterisk, or bracket from the surrounding prose or Markdown is not part of it.
const URL_RE = /\bhttps?:\/\/(?:[^\s/?#@"'`<>()[\]{}\\|,;*]*@)?([a-z0-9.-]+)/gi;

/** The host of each http(s) URL in `text`, lowercased, without user info or port, with the line it is on. */
function urlHosts(text) {
  const found = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const m of line.matchAll(URL_RE)) {
      const host = m[1].toLowerCase().replace(/\.+$/, '');
      found.push({ host, line: i + 1, url: m[0] });
    }
  });
  return found;
}

/** Web links in `text` whose host is one of the retired FTCLib docs hosts. */
function bannedLinks(text) {
  return urlHosts(text).filter((u) => BANNED_HOSTS.has(u.host));
}

function walk(abs, out) {
  const st = statSync(abs);
  if (st.isFile()) {
    if (TEXT_EXT.has(extname(abs).toLowerCase())) out.push(abs);
    return;
  }
  if (!st.isDirectory()) return;
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      walk(join(abs, entry.name), out);
    } else if (entry.isFile()) {
      if (TEXT_EXT.has(extname(entry.name).toLowerCase())) out.push(join(abs, entry.name));
    }
  }
}

test('bannedLinks: flags the retired FTCLib docs hosts in http and https links only', () => {
  assert.equal(bannedLinks('See https://docs.ftclib.org/ftclib/v/v2.0.0/').length, 1);
  assert.equal(bannedLinks('See http://ftclib.gitbook.io/x and HTTPS://FTCLib.org/.').length, 2);
  assert.equal(bannedLinks('<a href="https://www.ftclib.org">FTCLib</a>').length, 1);
  assert.equal(bannedLinks('[docs](https://ftclib.org:443/path)').length, 1);
  assert.equal(bannedLinks('https://user@docs.ftclib.org/x').length, 1);
  // Punctuation from prose, Markdown tables, and bold text right after the host.
  assert.equal(bannedLinks('See https://ftclib.org, or | https://docs.ftclib.org| and **https://ftclib.gitbook.io**.').length, 3);
  assert.equal(bannedLinks('Old site: https://www.ftclib.org.').length, 1);
  // Bare mentions, the GitHub repositories, and look-alike hosts are allowed.
  assert.equal(bannedLinks('FTCLib used to document itself at docs.ftclib.org.').length, 0);
  assert.equal(bannedLinks('https://github.com/FTCLib/FTCLib and https://github.com/FTC-23511/SolversLib').length, 0);
  assert.equal(bannedLinks('https://notftclib.org/ https://ftclib.org.example.com/').length, 0);
  assert.deepEqual(bannedLinks('a\nb https://docs.ftclib.org/x').map((u) => u.line), [2]);
});

test('docs and sources link to the FTCLib GitHub repository, not the retired docs hosts', () => {
  const files = [];
  for (const root of ROOTS) {
    const abs = join(REPO, root);
    // A renamed or moved root would silently shrink the check, so a missing one fails: update ROOTS to match.
    assert.ok(existsSync(abs), `${root} is missing; update ROOTS in docsLinks.test.mjs`);
    walk(abs, files);
  }
  assert.ok(files.includes(join(REPO, 'README.md')), 'the walk found the top-level README.md');
  assert.ok(files.includes(join(REPO, 'robot', 'README.md')), 'the walk found robot/README.md');
  assert.ok(files.length > 50, `the walk found only ${files.length} files`);

  const problems = [];
  for (const file of files) {
    for (const u of bannedLinks(readFileSync(file, 'utf8'))) {
      problems.push(`${relative(REPO, file).replaceAll('\\', '/')}:${u.line}  ${u.url}`);
    }
  }
  assert.deepEqual(
    problems,
    [],
    `Links to retired FTCLib docs hosts (link to https://github.com/FTCLib/FTCLib instead):\n${problems.join('\n')}`,
  );
});

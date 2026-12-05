// Unit tests for the packaged renderer's Content-Security-Policy (scripts/csp.mjs, applied by `vite build`): the
// strict script-src must hold exactly the hashes of index.html's inline pre-paint scripts, allow no inline or remote
// script and no eval, refuse plugins, <base>, and forms, and keep the rest of the policy.  index.html itself keeps the
// loose policy, because the dev server's React refresh needs inline scripts.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyStrictCsp, inlineScripts, parsePolicy, readPolicy, scriptHash, strictCspPlugin } from '../scripts/csp.mjs';

const SOURCE = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/** The inline scripts of a page, found independently of csp.mjs (every <script> with no src). */
function inlineTexts(html) {
  return [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc=/.test(m[1] ?? '')).map((m) => m[2]);
}
const sha = (text) => `'sha256-${createHash('sha256').update(text.replace(/\r\n?/g, '\n')).digest('base64')}'`;

test('index.html keeps the loose dev policy (no script-src, so React refresh may run inline scripts)', () => {
  const dev = parsePolicy(readPolicy(SOURCE));
  assert.equal(dev.has('script-src'), false);
  assert.ok(dev.get('default-src').includes("'unsafe-inline'"));
});

test('index.html has the two inline pre-paint scripts, and csp.mjs finds exactly those', () => {
  const texts = inlineTexts(SOURCE);
  assert.equal(texts.length, 2);
  assert.match(texts[0], /kinetic\.theme/);
  assert.match(texts[1], /kinetic\.themePaint/);
  assert.deepEqual(inlineScripts(SOURCE), texts);
});

test('the build policy allows only self and the hashes of the inline scripts', () => {
  const built = applyStrictCsp(SOURCE);
  const policy = parsePolicy(readPolicy(built));
  const scriptSrc = policy.get('script-src');
  assert.deepEqual(scriptSrc, ["'self'", ...inlineTexts(SOURCE).map(sha)]);
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'", 'http:', 'https:', '*', 'data:', 'blob:'])
    assert.equal(scriptSrc.includes(bad), false, `script-src must not allow ${bad}`);
  assert.deepEqual(policy.get('script-src-attr'), ["'none'"]);
  assert.equal(policy.has('script-src-elem'), false, 'script-src-elem would override script-src for <script> elements');
  // The inline scripts themselves are unchanged by the rewrite, so the hashes still match the page that ships.
  assert.deepEqual(inlineTexts(built), inlineTexts(SOURCE));
});

test('the build policy refuses plugins, <base>, and form submissions, and keeps every other directive', () => {
  const dev = parsePolicy(readPolicy(SOURCE));
  const policy = parsePolicy(readPolicy(applyStrictCsp(SOURCE)));
  for (const d of ['object-src', 'base-uri', 'form-action']) assert.deepEqual(policy.get(d), ["'none'"], d);
  for (const [name, sources] of dev) assert.deepEqual(policy.get(name), sources, `${name} is kept`);
  // Inline style attributes are used widely: styles still fall back to default-src with 'unsafe-inline'.
  assert.equal(policy.has('style-src'), false);
  assert.ok(policy.get('default-src').includes("'unsafe-inline'"));
});

test('only the CSP meta tag changes', () => {
  const built = applyStrictCsp(SOURCE);
  const strip = (h) => h.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/, '');
  assert.equal(strip(built), strip(SOURCE));
});

test('a CRLF checkout gets the same hashes (the HTML parser turns CR LF into LF before hashing)', () => {
  const crlf = SOURCE.replace(/\n/g, '\r\n');
  assert.equal(parsePolicy(readPolicy(applyStrictCsp(crlf))).get('script-src').join(' '), parsePolicy(readPolicy(applyStrictCsp(SOURCE))).get('script-src').join(' '));
  assert.equal(scriptHash('a\r\nb'), scriptHash('a\nb'));
});

test('Vite-injected tags: a bundled script with src gets no hash, an inline one does', () => {
  const page = SOURCE.replace('</head>', '<script type="module" crossorigin src="./assets/index-abc.js"></script><script type="module">console.log(1)</script></head>');
  const scriptSrc = parsePolicy(readPolicy(applyStrictCsp(page))).get('script-src');
  assert.equal(scriptSrc.length, 1 + 3);
  assert.ok(scriptSrc.includes(sha('console.log(1)')));
});

test('a page with no CSP meta tag, or an inline script ahead of it, fails the build', () => {
  assert.throws(() => applyStrictCsp('<html><head></head></html>'), /no Content-Security-Policy meta tag/);
  const early = SOURCE.replace('<meta charset="UTF-8" />', '<meta charset="UTF-8" /><script>1</script>');
  assert.throws(() => applyStrictCsp(early), /before the Content-Security-Policy meta tag/);
});

test('the plugin runs for vite build only, after Vite injects its tags', () => {
  const p = strictCspPlugin();
  assert.equal(p.apply, 'build');
  assert.equal(p.transformIndexHtml.order, 'post');
  assert.equal(p.transformIndexHtml.handler(SOURCE), applyStrictCsp(SOURCE));
});

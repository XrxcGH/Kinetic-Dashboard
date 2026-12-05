// The renderer's Content-Security-Policy for packaged builds.
//
// index.html carries a loose policy (inline scripts and any http(s) host) because the Vite dev server needs it: React
// refresh injects an inline module script, and the page loads from http://localhost.  `vite build` rewrites that meta
// tag through strictCspPlugin() below, so the packaged app (dist/index.html, loaded from file://) runs only its own
// bundled scripts and the inline pre-paint scripts whose SHA-256 hashes are computed here at build time.  The renderer
// has a preload bridge to every IPC channel, so this policy is the last line of defense if the Markdown sanitizer ever
// misses something: no inline event handlers, no javascript: URLs, no eval, and no script from another host.
//
// The rest of the dev policy is kept: default-src (styles with inline style attributes, fonts, and media), img-src,
// connect-src (robot http and ws on any host), and frame-src.  Plugins, <base>, and form submissions are refused.
// Workers fall back to script-src once it is set; the renderer starts none, so worker-src is left to that fallback.
//
// 'self' covers the bundled module scripts under file:// as well: Chromium matches 'self' in a file: document against
// any file: URL (a file: origin is opaque, so this is a special case in Blink's CSP source matching).  That includes
// local files outside dist/, but only a script that is already running can add such a <script>, and main.ts cancels
// file: URLs with a host (UNC shares).
//
// tests/cspBuild.test.mjs runs applyStrictCsp() on the source index.html.  No imports beyond node:crypto, so the Vite
// config and the node tests share it.
import { createHash } from 'node:crypto';

/** The CSP meta tag of index.html: its attributes up to content="…", the policy, and the rest of the tag. */
const CSP_META = /(<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=")([^"]*)("[^>]*>)/i;

/** Every <script>…</script> element: its attributes and its text. */
const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

/**
 * The SHA-256 source expression of an inline script's text.  The HTML parser turns CR LF and lone CR into LF before
 * the browser hashes the text, so this does the same (a checkout with CRLF line ends still gets the right hash).
 */
export function scriptHash(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  return `'sha256-${createHash('sha256').update(normalized, 'utf8').digest('base64')}'`;
}

/** The text of every inline <script> (one with no src attribute) in the page, in document order. */
export function inlineScripts(html) {
  const out = [];
  for (const m of html.matchAll(SCRIPT)) {
    if (/\ssrc\s*=/i.test(` ${m[1]}`)) continue;
    out.push(m[2]);
  }
  return out;
}

/** The hash source expressions of every inline script in the page (no duplicates). */
export function inlineScriptHashes(html) {
  return [...new Set(inlineScripts(html).map(scriptHash))];
}

/** A policy string as an ordered map of directive name → source list. */
export function parsePolicy(policy) {
  const map = new Map();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = tokens[0].toLowerCase();
    if (!map.has(name)) map.set(name, tokens.slice(1)); // the first occurrence wins, as in the browser
  }
  return map;
}

/** An ordered map of directives back to a policy string. */
export function formatPolicy(map) {
  return [...map].map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
}

/**
 * The packaged-build policy: the given (dev) policy with a strict script-src ('self' and the inline scripts' hashes,
 * nothing else), no inline event handlers (script-src-attr 'none'), and object-src, base-uri, and form-action 'none'.
 * Every other directive is kept as it is.
 */
export function strictPolicy(policy, hashes) {
  const map = parsePolicy(policy);
  map.set('script-src', ["'self'", ...hashes]);
  map.set('script-src-attr', ["'none'"]);
  map.set('object-src', ["'none'"]);
  map.set('base-uri', ["'none'"]);
  map.set('form-action', ["'none'"]);
  return formatPolicy(map);
}

/** index.html with its CSP meta tag rewritten to strictPolicy(); throws when the page has no CSP meta tag. */
export function applyStrictCsp(html) {
  const m = CSP_META.exec(html);
  if (!m) throw new Error('index.html has no Content-Security-Policy meta tag to make strict');
  if (inlineScripts(html.slice(0, m.index)).length) throw new Error('an inline script comes before the Content-Security-Policy meta tag');
  const policy = strictPolicy(m[2], inlineScriptHashes(html));
  return html.slice(0, m.index) + m[1] + policy + m[3] + html.slice(m.index + m[0].length);
}

/** The policy in a page's CSP meta tag, or null. */
export function readPolicy(html) {
  const m = CSP_META.exec(html);
  return m ? m[2] : null;
}

/**
 * Vite plugin: `vite build` only (the dev server keeps index.html's loose policy for React refresh).  It runs after
 * Vite has injected the bundled script and style tags, so the hashes are those of the page that ships.
 */
export function strictCspPlugin() {
  return {
    name: 'kinetic-strict-csp',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html) => applyStrictCsp(html) },
  };
}

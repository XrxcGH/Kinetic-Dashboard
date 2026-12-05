// End-to-end tests of the Help page's Markdown renderer in a real DOM (jsdom): src/pages/docs/markdown.ts renderMarkdown
// (the Help page and the Code Editor's Markdown preview) and sanitizeHtml (Test Day) run DOMPurify, then sanitizeTree,
// then the round-trip check.  The Markdown can come from an untrusted cloned repository and the renderer has a preload
// bridge to every IPC channel, so every hostile case the earlier reviews found is rendered here and the output is
// checked by an independent rule set (tests/helpers/markdownCorpus.mjs, also run in Chromium), and every shipped guide
// under docs/ must still render with its headings and pictures.  jsdom runs once with scripting on (like the app's
// page, which changes how noscript parses) and once with it off.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { marked } from 'marked';
import { DOC_PATH, LEGIT, PAYLOADS, findUnsafe, parsed, rawCounts } from './helpers/markdownCorpus.mjs';

// markdown.ts imports "@shared/names" (a Vite alias): resolve it to app/shared.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = pathToFileURL(path.resolve(HERE, '..', 'shared') + path.sep).href;
const hook = [
  `const SHARED = ${JSON.stringify(SHARED)};`,
  'export async function resolve(spec, ctx, next) {',
  "  if (spec.startsWith('@shared/')) return { url: new URL(spec.slice(8) + '.ts', SHARED).href, shortCircuit: true };",
  '  return next(spec, ctx);',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const { renderMarkdown, sanitizeHtml, setDomWindow, UNSAFE_DOC, PURIFY_URI, isSafeUrl } = await import('../src/pages/docs/markdown.ts');

const DOCS = path.resolve(HERE, '..', '..', 'docs');
function mdFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) mdFiles(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

/** A jsdom window; scripting on is what the app's page has (and what changes how noscript content parses). */
function makeWindow(scripting) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', scripting ? { runScripts: 'dangerously' } : {});
  return dom.window;
}

test('renderMarkdown fails closed when there is no DOM to sanitize with', () => {
  // No window at all in node: the renderer must throw or refuse, never pass the HTML through.
  setDomWindow(null);
  let out;
  try {
    out = renderMarkdown('<img src=x onerror=alert(1)>', DOC_PATH).html;
  } catch {
    out = UNSAFE_DOC;
  }
  assert.equal(out, UNSAFE_DOC);
});

test('PURIFY_URI (DOMPurify) agrees with isSafeUrl on URLs and passes plain attribute values', () => {
  const compact = (v) => v.replace(/[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g, '');
  for (const v of ['docs/a.md', '#top', '/abs.md', 'C:\\docs\\a.png', 'https://x.example/', 'mailto:a@b.c', 'data:image/png;base64,AA', '50%', 'M0 0 L1 1', 'url(#g)', 'rotate(45)', '2024-01-01T10:00'])
    assert.ok(PURIFY_URI.test(compact(v)) && isSafeUrl(v), v);
  for (const v of ['javascript:alert(1)', 'java\tscript:x', ' vbscript:x', 'data:text/html,x', 'data:image/svg+xml,x', 'file:///C:/x', '//host/s', '\\\\host\\s', 'ms-msdt:x', 'a1b:x', 'kinetic-file://local/C:/x'])
    assert.ok(!PURIFY_URI.test(compact(v)) && !isSafeUrl(v), JSON.stringify(v));
});

for (const scripting of [true, false]) {
  const label = scripting ? 'scripting on' : 'scripting off';
  const win = makeWindow(scripting);
  const doc = win.document;
  const use = () => setDomWindow(win);

  test(`renderMarkdown neutralizes every known payload (${label})`, () => {
    use();
    for (const p of PAYLOADS) {
      const { html } = renderMarkdown(p.md, DOC_PATH);
      assert.deepEqual(findUnsafe(html, doc), [], `${p.name}: ${html.slice(0, 300)}`);
      if (html === UNSAFE_DOC) {
        assert.ok(p.unsafeOk, `${p.name}: refused as unsafe`);
        continue;
      }
      assert.equal(p.check(parsed(html, doc)), '', `${p.name}: ${html.slice(0, 400)}`);
    }
  });

  test(`sanitizeHtml (Test Day) neutralizes every known payload (${label})`, () => {
    use();
    for (const p of PAYLOADS) {
      for (const raw of [marked.parse(p.md, { async: false }), marked.parseInline(p.md, { async: false })]) {
        const html = sanitizeHtml(raw);
        assert.deepEqual(findUnsafe(html, doc), [], `${p.name}: ${html.slice(0, 300)}`);
        const r = parsed(html, doc);
        // Test Day keeps the author's href (its click handler checks it); none may be a script, unknown scheme, or share.
        for (const a of r.querySelectorAll('a[href]')) assert.ok(isSafeUrl(a.getAttribute('href')), `${p.name}: href ${a.getAttribute('href')}`);
        for (const sel of ['script', 'iframe', 'object', 'embed', 'style', 'form', 'noscript', 'template', 'map', 'area', 'set', 'animate', 'foreignObject', 'math'])
          assert.equal(r.querySelector(sel), null, `${p.name}: ${sel}`);
      }
    }
  });

  test(`renderMarkdown keeps legitimate content (${label})`, () => {
    use();
    for (const l of LEGIT) {
      const { html, headings } = renderMarkdown(l.md, DOC_PATH);
      assert.notEqual(html, UNSAFE_DOC, l.name);
      assert.deepEqual(findUnsafe(html, doc), [], `${l.name}: ${html.slice(0, 300)}`);
      assert.equal(l.check(parsed(html, doc)), '', `${l.name}: ${html}`);
      for (const h of headings) assert.ok(parsed(html, doc).querySelector(`[id="${h.id}"]`), `${l.name}: heading ${h.id}`);
    }
  });

  test(`sanitizeHtml keeps a Test Day checklist's Markdown (${label})`, () => {
    use();
    const html = sanitizeHtml(marked.parseInline('**Check** the [wiring guide](wiring.md#motors), `code`, and <kbd>Esc</kbd>', { async: false }));
    const r = parsed(html, doc);
    assert.equal(r.querySelector('strong')?.textContent, 'Check');
    assert.equal(r.querySelector('a')?.getAttribute('href'), 'wiring.md#motors');
    assert.equal(r.querySelector('code')?.textContent, 'code');
    assert.equal(r.querySelector('kbd')?.textContent, 'Esc');
    const block = sanitizeHtml(marked.parse('- [ ] Battery charged\n- [x] Hub updated\n\n![hub](hub.png)', { async: false }));
    const b = parsed(block, doc);
    assert.equal(b.querySelectorAll('input[type="checkbox"][disabled]').length, 2);
    assert.equal(b.querySelector('img')?.getAttribute('src'), 'hub.png');
  });

  test(`README anchors and author ids named like document properties keep their ids (${label})`, () => {
    use();
    // An id on an <a>, <span>, or <div> cannot clobber document, so "scripts", "hidden", and "title" are kept.
    const r = parsed(renderMarkdown('<a name="scripts"></a>\n\nSee below.\n\n[go](#scripts)', DOC_PATH).html, doc);
    assert.ok(r.querySelector('a[id="scripts"]'), 'anchor id kept');
    assert.ok(r.querySelector('[data-anchor="scripts"]'), 'link still points at it');
    const ids = parsed(renderMarkdown('<div id="hidden">x</div>\n\n<span id="title">y</span>', DOC_PATH).html, doc);
    assert.ok(ids.querySelector('div[id="hidden"]') && ids.querySelector('span[id="title"]'), 'author ids kept');
    assert.match(sanitizeHtml('<div id="hidden">x</div>'), /id="hidden"/);
  });

  test(`every shipped guide under docs/ renders with its headings and pictures (${label})`, () => {
    use();
    const files = mdFiles(DOCS);
    assert.ok(files.length > 10, `found ${files.length} guides`);
    for (const f of files) {
      const md = readFileSync(f, 'utf8');
      const name = path.relative(DOCS, f);
      const { html, headings } = renderMarkdown(md, f);
      assert.notEqual(html, UNSAFE_DOC, `${name} refused as unsafe`);
      assert.deepEqual(findUnsafe(html, doc), [], name);
      const want = rawCounts(marked.parse(md, { async: false, gfm: true }), doc);
      const r = parsed(html, doc);
      assert.equal(headings.length, want.headings, `${name}: headings`);
      assert.equal(r.querySelectorAll('h1,h2,h3,h4,h5,h6').length, want.headings, `${name}: heading elements`);
      assert.equal(r.querySelectorAll('img[src]').length, want.images, `${name}: pictures`);
      for (const h of headings) assert.ok(h.id && r.querySelector(`[id="${h.id}"]`), `${name}: heading id ${h.id}`);
    }
  });
}

test('renderMarkdown output inserted into a live document leaves document and window intact', () => {
  const win = makeWindow(true);
  setDomWindow(win);
  const doc = win.document;
  const box = doc.createElement('div');
  doc.body.appendChild(box);
  const before = { body: doc.body, createElement: doc.createElement, getElementById: doc.getElementById, cookie: typeof doc.cookie };
  const props = ['images', 'defaultView', 'querySelector', 'getElementsByTagName', 'write', 'open', 'location', 'attributes', 'scripts', 'title'];
  const was = Object.fromEntries(props.map((k) => [k, doc[k]]));
  for (const p of PAYLOADS) box.innerHTML += renderMarkdown(p.md, DOC_PATH).html;
  assert.equal(doc.body, before.body);
  assert.equal(doc.createElement, before.createElement);
  assert.equal(doc.getElementById, before.getElementById);
  assert.equal(typeof doc.cookie, before.cookie);
  // The ids SANITIZE_DOM would have dropped (id="images", id="cookie", ...) stay, and still clobber nothing.
  for (const k of props) assert.ok(doc[k] === was[k] || (k === 'images' && doc[k] instanceof win.HTMLCollection), `document.${k}`);
  assert.ok(!(doc.cookie instanceof win.Element), 'document.cookie');
  assert.equal(box.querySelector('script, [onerror], [onload], [ontoggle], iframe, object, embed, form'), null);
  setDomWindow(null);
});

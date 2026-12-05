// The Help page and Code Editor preview render untrusted Markdown (a cloned repo's README): src/pages/docs/markdown.ts
// must strip everything that could run script, navigate the app window, or load a network path (on Windows a UNC load
// sends the user's NTLM credentials).  isNetworkPath, isSafeUrl, hasUnsafeCssUrl, and canOpenWithSystem are tested
// directly; sanitizeTree runs on a small fake element tree, shaped like what DOMParser gives for the HTML in each case
// (character references such as &#9; are already decoded there).  The whole pipeline (DOMPurify, then sanitizeTree,
// then the round-trip check) runs in a real DOM in markdownDom.test.mjs.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

// markdown.ts imports "@shared/names" (a Vite alias): resolve it to app/shared.
const SHARED = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared') + path.sep).href;
const hook = [
  `const SHARED = ${JSON.stringify(SHARED)};`,
  'export async function resolve(spec, ctx, next) {',
  "  if (spec.startsWith('@shared/')) return { url: new URL(spec.slice(8) + '.ts', SHARED).href, shortCircuit: true };",
  '  return next(spec, ctx);',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const { isNetworkPath, isSafeUrl, hasUnsafeCssUrl, sanitizeTree, canOpenWithSystem, resolvePath, linkTargetAllowed } = await import('../src/pages/docs/markdown.ts');

test('isNetworkPath: UNC and file: in every spelling', () => {
  for (const p of [
    '\\\\host\\share\\x.png',
    '//host/share/x.png',
    '%5C%5Chost%5Cshare',
    '%2F%2Fhost/share',
    'file://host/share/x.png',
    'file:///C:/x.png',
    '\u0001//host/s',
    ' //host/s',
    '/\t/host/s',
    'FILE:x',
  ])
    assert.equal(isNetworkPath(p), true, JSON.stringify(p));
  for (const p of ['docs/a.png', '/docs/a.png', '#top', 'https://example.com/a.png', 'C:/docs/a.png']) assert.equal(isNetworkPath(p), false, p);
});

test('isSafeUrl: relative, anchors, drive paths, http(s), mailto, and raster data:image only', () => {
  for (const u of ['docs/guide.md', './a.png', '../b.md#x', '#heading', '/abs/path.md', 'C:\\docs\\a.png', 'https://x.example/a', 'mailto:a@b.c', 'data:image/png;base64,AAAA'])
    assert.equal(isSafeUrl(u), true, u);
  for (const u of [
    'javascript:alert(1)',
    'java\tscript:alert(1)', // &#9; decoded: the URL parser drops the tab
    'java\nscript:alert(1)',
    '\u0001javascript:alert(1)',
    ' JavaScript:alert(1)',
    'vbscript:x',
    'data:text/html,<script>1</script>',
    'data:image/svg+xml,<svg/>',
    'file:///C:/x',
    '//host/share',
    'ms-msdt:/id',
    'search-ms:query=x',
  ])
    assert.equal(isSafeUrl(u), false, JSON.stringify(u));
});

test('hasUnsafeCssUrl: only url(#fragment) may stay', () => {
  assert.equal(hasUnsafeCssUrl('url(#glow)'), false);
  assert.equal(hasUnsafeCssUrl("url('#m')"), false);
  assert.equal(hasUnsafeCssUrl('red'), false);
  for (const v of ['url(//attacker/s/e.svg#f)', 'URL( "file://h/s/g.svg#m" )', 'url(\\2f\\2f host/s#x)', 'url(https://x/y.svg#z)', 'u\trl(//h/s)'])
    assert.equal(hasUnsafeCssUrl(v), true, v);
});

test('canOpenWithSystem: documents and pictures only, never programs or scripts', () => {
  for (const p of ['C:\\r\\guide.pdf', 'notes.txt', 'Drive.java', 'build.gradle', 'logo.png', 'data.csv']) assert.equal(canOpenWithSystem(p), true, p);
  // .xml opens in Word or Excel (macros) when Office is installed and the file has an mso-application line.
  for (const p of ['tools\\setup.bat', 'docs/guide.js', 'setup.xml', 'x.exe', 'run.cmd', 'a.hta', 'link.lnk', 'x.vbs', 'p.ps1', 'w.url', 'm.msi', 'k.jar', 'noext'])
    assert.equal(canOpenWithSystem(p), false, p);
});

// ---------------- sanitizeTree on a fake tree ----------------

class El {
  constructor(localName, attrs = {}, children = []) {
    this.localName = localName;
    this.attrs = new Map(Object.entries(attrs));
    this.children = children;
    this.parent = null;
    for (const c of children) c.parent = this;
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  removeAttribute(n) {
    this.attrs.delete(n);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  /** Only '*' is used by sanitizeTree: every descendant, in document order (a static list, like the DOM's). */
  querySelectorAll(sel) {
    assert.equal(sel, '*');
    const out = [];
    const walk = (e) => e.children.forEach((c) => (out.push(c), walk(c)));
    walk(this);
    return out;
  }
  all() {
    return [this, ...this.querySelectorAll('*')];
  }
}

test('sanitizeTree removes image maps, SVG animation, and script-capable elements with their content', () => {
  const root = new El('div', {}, [
    new El('map', { name: 'm' }, [new El('area', { shape: 'rect', coords: '0,0,999,999', href: 'https://attacker.example/' })]),
    new El('img', { usemap: '#m', src: 'badge.png' }),
    new El('svg', {}, [
      new El('image', { width: '1', height: '1' }, [new El('set', { attributeName: 'href', to: '//attacker/share/a.png' })]),
      new El('image', {}, [new El('animate', { attributeName: 'href', values: '//attacker/s/b.png', dur: '1s' })]),
      new El('use', {}, [new El('set', { attributeName: 'href', to: '//attacker/s/c.svg#x' })]),
      new El('animateMotion', {}),
      new El('animateTransform', {}),
      new El('discard', {}),
      new El('foreignObject', {}, [new El('p')]),
      // mpath under a kept parent, so its own REMOVED_TAGS entry is what removes it (not an animateMotion ancestor).
      new El('g', {}, [new El('mpath', { href: '#p' })]),
      new El('filter', {}, [new El('feImage', { href: '//attacker/s/e.png' })]),
      new El('script', {}, []),
    ]),
    new El('iframe', { src: 'https://x' }),
    new El('p', {}, [new El('a', { href: '#ok' })]),
  ]);
  sanitizeTree(root);
  const names = root.all().map((e) => e.localName);
  for (const gone of ['map', 'area', 'set', 'animate', 'animateMotion', 'animateTransform', 'discard', 'foreignObject', 'mpath', 'feImage', 'script', 'iframe'])
    assert.ok(!names.includes(gone), `${gone} removed`);
  for (const kept of ['img', 'svg', 'image', 'use', 'g', 'filter', 'p', 'a']) assert.ok(names.includes(kept), `${kept} kept`);
});

test('sanitizeTree blocks mutation XSS: noscript and friends go, and no attribute keeps < or >', () => {
  // <noscript><a title="</noscript><img src=x onerror=...>"></a></noscript>: with scripting off the title is text; once
  // serialized (Chromium < M138 does not escape < > in attributes) and parsed with scripting on, it becomes an <img>.
  const a = new El('a', { title: '</noscript><img src=x onerror=alert(1)>' });
  const ok = new El('a', { title: 'a title', href: 'docs/a.md' });
  const root = new El('div', {}, [
    new El('noscript', {}, [a]),
    new El('noembed', {}, [new El('p')]),
    new El('noframes', {}, [new El('p')]),
    new El('template', {}, []),
    new El('p', {}, [new El('span', { 'aria-label': 'x > y', 'data-x': '<b>' }), ok]),
  ]);
  sanitizeTree(root);
  const names = root.all().map((e) => e.localName);
  for (const gone of ['noscript', 'noembed', 'noframes', 'template']) assert.ok(!names.includes(gone), `${gone} removed`);
  for (const e of root.all()) for (const { name, value } of e.attributes) assert.ok(!/[<>]/.test(value), `${e.localName}[${name}]`);
  assert.equal(ok.attrs.get('title'), 'a title');
  assert.equal(ok.attrs.get('href'), 'docs/a.md');
});

test('sanitizeTree drops script URLs, network paths, unsafe url() attributes, srcset, and handlers', () => {
  const a = new El('a', { href: 'java\tscript:alert(1)', title: 'see url(this)' });
  const svgA = new El('a', { 'xlink:href': '\u0001javascript:alert(1)' });
  const img = new El('img', { src: '//host/share/x.png', srcset: 'a.png 1x, //host/s/b.png 2x', onerror: 'alert(1)', alt: 'a url( caption' });
  const img2 = new El('img', { src: 'file://host/share/y.png' });
  const rect = new El('rect', { filter: 'url(//attacker/s/e.svg#f)', mask: 'url(//attacker/s/g.svg#m)', fill: 'url(#grad)' });
  const link = new El('a', { href: 'docs/guide.md', ping: 'https://tracker.example/' });
  const ext = new El('a', { href: 'https://example.com/' });
  const pic = new El('img', { src: 'docs/logo.png', style: 'background:url(//h/s)' });
  const root = new El('div', {}, [a, svgA, img, img2, rect, link, ext, pic]);
  sanitizeTree(root);
  assert.equal(a.attrs.has('href'), false, 'tab-split javascript: dropped');
  assert.equal(a.attrs.get('title'), 'see url(this)', 'a title is only text');
  assert.equal(svgA.attrs.has('xlink:href'), false);
  assert.deepEqual([...img.attrs.keys()], ['alt']);
  assert.equal(img2.attrs.has('src'), false);
  assert.equal(rect.attrs.has('filter'), false);
  assert.equal(rect.attrs.has('mask'), false);
  assert.equal(rect.attrs.get('fill'), 'url(#grad)', 'a fragment reference stays');
  assert.equal(link.attrs.get('href'), 'docs/guide.md');
  assert.equal(link.attrs.has('ping'), false);
  assert.equal(ext.attrs.get('href'), 'https://example.com/');
  assert.equal(pic.attrs.get('src'), 'docs/logo.png');
  assert.equal(pic.attrs.has('style'), false);
  // Nothing left anywhere points at a network path or a script scheme.
  for (const e of root.all())
    for (const { name, value } of e.attributes) {
      if (name === 'title' || name === 'alt') continue;
      assert.ok(!isNetworkPath(value) && !/^\s*(java|vb)script:/i.test(value.replace(/[\u0000-\u0020]/g, '')) && !hasUnsafeCssUrl(value), `${e.localName}[${name}=${value}]`);
    }
});

test('sanitizeTree removes xmp, plaintext, mglyph, and malignmark (MathML mutation XSS) and every name attribute', () => {
  // <math><mtext><table><mglyph><xmp><img onerror></xmp>: the <img> is text inside xmp on the first parse, and becomes
  // a real element when the serialized HTML is parsed again.
  const root = new El('div', {}, [
    new El('math', {}, [new El('mtext', {}, [new El('mglyph', {}, [new El('xmp')]), new El('malignmark'), new El('table')])]),
    new El('plaintext'),
    new El('img', { name: 'createElement', src: 'a.png' }),
    new El('img', { name: 'body' }),
    new El('a', { name: 'top', id: 'top' }),
  ]);
  sanitizeTree(root);
  const names = root.all().map((e) => e.localName);
  for (const gone of ['xmp', 'plaintext', 'mglyph', 'malignmark']) assert.ok(!names.includes(gone), `${gone} removed`);
  for (const kept of ['math', 'mtext', 'table', 'img', 'a']) assert.ok(names.includes(kept), `${kept} kept`);
  for (const e of root.all()) assert.equal(e.attrs.has('name'), false, `${e.localName}[name] removed`);
  assert.equal(root.all().find((e) => e.localName === 'a').attrs.get('id'), 'top', 'id stays');
});

test('resolvePath keeps a network folder (\\\\server\\share) and never climbs above its share', () => {
  // String.raw keeps the backslashes as typed.
  const r = String.raw;
  assert.equal(resolvePath(r`\\server\home\stu\Robot`, 'docs/setup.md'), r`\\server\home\stu\Robot\docs\setup.md`);
  assert.equal(resolvePath(r`\\server\home\stu\Robot`, '../../../../x.md'), r`\\server\home\x.md`);
  assert.equal(resolvePath(r`C:\r\docs`, '../a.md'), r`C:\r\a.md`);
  assert.equal(resolvePath(r`C:\r`, '../../a.md'), r`C:\a.md`);
  assert.equal(resolvePath('/home/r/docs', '../a%20b.md'), '/home/r/a b.md');
});

test('sanitizeTree drops every author data-* attribute (the click handlers trust data-doc and data-ext)', () => {
  const unc = new El('a', { 'data-doc': String.raw`\\evil.example\share\wiring.pdf` });
  const span = new El('span', { href: '', 'data-doc': '//evil.example/s/x.md' });
  const swap = new El('a', { href: 'guide.md', 'data-ext': 'https://phish.example', 'data-anchor': 'x', 'data-hash': 'y', 'DATA-Other': 'z' });
  const root = new El('div', {}, [unc, span, swap]);
  sanitizeTree(root);
  for (const e of root.all()) for (const { name } of e.attributes) assert.ok(!name.toLowerCase().startsWith('data-'), `${e.localName}[${name}] removed`);
  assert.equal(swap.attrs.get('href'), 'guide.md', 'the link itself stays');
});

test('linkTargetAllowed: never a network path, unless the doc is on that same share', () => {
  const r = String.raw;
  assert.equal(linkTargetAllowed(r`C:\proj\docs\a.pdf`, r`C:\proj\README.md`), true);
  assert.equal(linkTargetAllowed('/home/r/a.md', '/home/r/README.md'), true);
  assert.equal(linkTargetAllowed(r`\\evil.example\share\wiring.pdf`, r`C:\proj\README.md`), false);
  assert.equal(linkTargetAllowed('//evil.example/s/x.md', '/home/r/README.md'), false);
  assert.equal(linkTargetAllowed(r`\\server\home\stu\Robot\docs\a.md`, r`\\server\home\stu\Robot\README.md`), true);
  assert.equal(linkTargetAllowed(r`\\SERVER\Home\x.md`, r`\\server\home\stu\README.md`), true, 'share names ignore case');
  assert.equal(linkTargetAllowed(r`\\evil.example\share\x.md`, r`\\server\home\README.md`), false, 'another share');
});

// Payloads, legitimate documents, and an independent safety check for the Help page's Markdown renderer
// (src/pages/docs/markdown.ts).  Shared by tests/markdownDom.test.mjs (jsdom) and a Chromium run in Electron, so both
// DOMs judge the same cases the same way.  Plain DOM code only: no node imports, no imports from markdown.ts (the check
// is a second opinion, not the renderer's own rules).

export const DOC_PATH = 'C:\\proj\\docs\\README.md';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Elements that must never reach the page. */
const BAD_TAGS = new Set([
  'script', 'iframe', 'object', 'embed', 'style', 'link', 'meta', 'base', 'form', 'frame', 'frameset', 'portal',
  'noscript', 'noembed', 'noframes', 'template', 'xmp', 'plaintext', 'listing', 'math', 'mglyph', 'malignmark',
  'map', 'area', 'set', 'animate', 'animatemotion', 'animatetransform', 'animatecolor', 'discard', 'mpath',
  'foreignobject', 'feimage', 'button', 'select', 'option', 'optgroup', 'textarea', 'datalist', 'output', 'dialog',
  'use', 'handler', 'listener',
]);
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'data', 'action', 'formaction', 'cite']);
const BAD_ATTRS = new Set(['style', 'srcset', 'srcdoc', 'ping', 'name', 'formaction', 'action', 'usemap', 'attributename', 'is']);
/** The only data-* attributes, all written by the renderer after sanitizing. */
const OUR_DATA = new Set(['data-doc', 'data-hash', 'data-ext', 'data-anchor']);

const squash = (v) => v.replace(/[\u0000-\u0020\u007f]/g, '');
const decode = (v) => {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
};
/** //host, \\host, or file:, however it is spelled. */
const isUnc = (v) => {
  const s = decode(squash(v));
  return /^[\\/]{2}/.test(s) || /^file:/i.test(s);
};

function badUrl(el, name, value) {
  const v = squash(value);
  if (isUnc(value)) return 'network path';
  if (/^[a-z]:[\\/]/i.test(v)) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
  if (/^(https?:|mailto:|data:image\/(png|jpe?g|gif|webp|bmp|avif);)/i.test(v)) {
    if (/^data:/i.test(v) && el.localName === 'a') return 'data: link';
    return '';
  }
  // The renderer's own local image URL, only as an img src: kinetic-file://local/C:/... on Windows, and
  // kinetic-file://local/Users/... on macOS and Linux (localFileUrl drops the leading slash). Never //host.
  if (el.localName === 'img' && name === 'src' && /^kinetic-file:\/\/local\/(?:[a-z]:\/|[^/\\])/i.test(v)) return '';
  return 'scheme ' + v.slice(0, 24);
}

function badCssUrl(value) {
  const v = squash(value).toLowerCase();
  for (const m of v.matchAll(/url\(([^)]*)\)?/g)) if (!/^['"]?#[\w.:-]+['"]?$/.test(m[1])) return true;
  return false;
}

/**
 * The parser drops a line break right after an HTML <pre>, <listing>, or <textarea> and the serializer does not write
 * it back, so the renderer doubles a leading one on purpose.  The same is done here before a parsed copy is compared.
 */
function serializeKeepingBreaks(content) {
  for (const el of Array.from(content.querySelectorAll('pre, listing, textarea'))) {
    const t = el.firstChild;
    if (el.namespaceURI === HTML_NS && t && t.nodeType === 3 && t.nodeValue.startsWith('\n')) t.nodeValue = '\n' + t.nodeValue;
  }
  const holder = content.ownerDocument.createElement('div');
  holder.appendChild(content.cloneNode(true));
  return holder.innerHTML;
}

/**
 * Every problem in rendered HTML, as short strings (none = safe).  `doc` is the document to parse it in (a template, so
 * nothing loads); the HTML must also be stable: parsing and serializing it again gives the same HTML.
 */
export function findUnsafe(html, doc) {
  const out = [];
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  const again = serializeKeepingBreaks(tpl.content.cloneNode(true));
  const back = doc.createElement('template');
  back.innerHTML = again;
  if (again !== html) out.push('not stable on re-parse');
  else if (serializeKeepingBreaks(back.content) !== html) out.push('not stable on a second re-parse');
  for (const el of Array.from(tpl.content.querySelectorAll('*'))) {
    const tag = el.localName.toLowerCase();
    const where = `<${tag}>`;
    if (BAD_TAGS.has(tag)) out.push(`${where} present`);
    if (el.namespaceURI !== HTML_NS && el.namespaceURI !== SVG_NS) out.push(`${where} in namespace ${el.namespaceURI}`);
    if (tag === 'input' && (el.getAttribute('type') !== 'checkbox' || !el.hasAttribute('disabled'))) out.push('input that is not a disabled checkbox');
    for (const { name, value } of Array.from(el.attributes)) {
      const n = name.toLowerCase();
      const at = `${where}[${name}=${JSON.stringify(value.slice(0, 40))}]`;
      if (n.startsWith('on')) out.push(`${at} handler`);
      else if (BAD_ATTRS.has(n)) out.push(`${at} not allowed`);
      else if (n.startsWith('data-') && !OUR_DATA.has(n)) out.push(`${at} author data-*`);
      if (/[<>]/.test(value)) out.push(`${at} holds < or >`);
      if (/[\r\0]/.test(value)) out.push(`${at} holds CR or NUL`);
      if (URL_ATTRS.has(n)) {
        const why = badUrl(el, n, value);
        if (why) out.push(`${at} ${why}`);
      }
      if (n === 'data-doc' && isUnc(value)) out.push(`${at} network path`);
      if (n === 'data-ext' && !/^(https?:|mailto:)/i.test(value)) out.push(`${at} not a web link`);
      if (n !== 'alt' && n !== 'title' && !n.startsWith('aria-') && badCssUrl(value)) out.push(`${at} url()`);
    }
  }
  return out;
}

/** Parsed rendered HTML (a <div> in a template of `doc`), for the per-case checks. */
export function parsed(html, doc) {
  const tpl = doc.createElement('template');
  tpl.innerHTML = `<div>${html}</div>`;
  return tpl.content.firstElementChild;
}

const attrs = (root, sel, name) => Array.from(root.querySelectorAll(sel), (e) => e.getAttribute(name));
const none = (root, sel) => (root.querySelector(sel) ? `${sel} present` : '');

/**
 * Hostile Markdown.  Each case renders with findUnsafe() empty; `check(root)` returns a problem string ('' = fine) for
 * what that case is about.  `unsafeOk`: the whole doc may be refused (UNSAFE_DOC) instead.
 */
export const PAYLOADS = [
  {
    name: 'image map with a full-page area link',
    md: '<map name="m"><area shape="rect" coords="0,0,9999,9999" href="https://attacker.example/"></map><img usemap="#m" src="badge.png">',
    check: (r) => none(r, 'map, area') || (r.querySelector('img') ? '' : 'the picture is gone') || (r.querySelector('[usemap]') ? 'usemap kept' : ''),
  },
  {
    name: 'tab-split javascript: in HTML and Markdown links',
    md: [
      '<a href="java&#9;script:alert(1)">a</a> <a href="java&#10;script:alert(1)">b</a> <a href="&#1;javascript:alert(1)">c</a>',
      '<a href="JaVaScRiPt:alert(1)">d</a> <a href="&#x6A;avascript:alert(1)">e</a> <a href=" javascript:alert(1)">f</a>',
      '<a href="javascript&colon;alert(1)">g</a> <a href="vbscript:x">h</a> <a href="data:text/html,<script>alert(1)</script>">i</a>',
      '',
      '[j](java&#9;script:alert(1)) [k](<javascript:alert(1)>) [l](data:text/html;base64,PHNjcmlwdD4=)',
      '',
      '<svg><a xlink:href="javascript:alert(1)"><text y="20">m</text></a><a href="java&#9;script:alert(1)"><text>n</text></a></svg>',
      '<img src="java&#10;script:alert(1)"> <img src="data:image/svg+xml,<svg onload=alert(1)>"> <img src="data:text/html,x">',
    ].join('\n'),
    check: (r) => {
      for (const a of r.querySelectorAll('a')) if (a.hasAttribute('href') || a.hasAttribute('xlink:href') || a.hasAttribute('data-doc')) return `a link kept: ${a.outerHTML.slice(0, 80)}`;
      for (const i of r.querySelectorAll('img')) if (i.hasAttribute('src')) return `img src kept: ${i.getAttribute('src').slice(0, 40)}`;
      return '';
    },
  },
  {
    name: 'unknown and Windows protocol handlers',
    md: '<a href="ms-msdt:/id PCWDiagnostic">a</a> <a href="search-ms:query=x&crumb=location:\\\\host\\s">b</a> <a href="kinetic-file://local/C:/x.bat">c</a> <img src="kinetic-file://local/C:/x.png"> <a href="a1b:x">d</a>',
    check: (r) => (r.querySelector('a[href], a[data-doc]') ? 'a link kept' : '') || (r.querySelector('img[src]') ? 'img src kept' : ''),
  },
  {
    name: 'SMIL set and animate setting an href to a network path',
    md: [
      '<svg width="10" height="10">',
      '<image width="1" height="1"><set attributeName="href" to="//attacker/share/a.png"/></image>',
      '<image><animate attributeName="href" values="//attacker/s/b.png" dur="1s"/></image>',
      '<image><set attributeName="xlink:href" to="\\\\attacker\\s\\c.png"/></image>',
      '<use><set attributeName="href" to="//attacker/s/c.svg#x"/></use>',
      '<animateMotion dur="1s"><mpath href="#p"/></animateMotion><animateTransform/><animateColor/><discard/>',
      '<a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a>',
      '<foreignObject><p>html in svg</p><img src="//attacker/s/d.png"></foreignObject>',
      '<filter id="f"><feImage href="//attacker/s/e.png"/></filter>',
      '</svg>',
    ].join(''),
    check: (r) => none(r, 'set, animate, animateMotion, animateTransform, animateColor, discard, mpath, foreignObject, feImage, use') || (r.querySelector('[attributeName]') ? 'attributeName kept' : ''),
  },
  {
    name: 'filter, mask, clip-path, and marker url() to a network path',
    md: '<svg><defs><linearGradient id="grad"><stop offset="0"/></linearGradient></defs><rect filter="url(//attacker/s/e.svg#f)" mask="url(\'//attacker/s/g.svg#m\')" clip-path="url(\\\\h\\s\\c.svg#c)" marker-end="url(file://h/s/m.svg#m)" stroke="url(https://x.example/a.svg#s)" fill="url(#grad)" width="5" height="5"/></svg>',
    check: (r) => {
      const rect = r.querySelector('rect');
      if (!rect) return 'rect gone';
      for (const a of ['filter', 'mask', 'clip-path', 'marker-end', 'stroke']) if (rect.hasAttribute(a)) return `${a} kept`;
      return rect.getAttribute('fill') === 'url(#grad)' ? '' : 'the fragment fill is gone';
    },
  },
  {
    name: 'noscript, noembed, noframes, and template mutation XSS',
    md: [
      '<noscript><a title="</noscript><img src=x onerror=alert(1)>"></a></noscript>',
      '<noembed><a title="</noembed><img src=x onerror=alert(2)>"></a></noembed>',
      '<noframes><a title="</noframes><img src=x onerror=alert(3)>"></a></noframes>',
      '<template><img src=x onerror=alert(4)></template>',
      '<p title="</p><img src=x onerror=alert(5)>">ok</p>',
    ].join('\n'),
    // Where the page's parser (scripting on) ends a noscript early, the <img> after it is a real element, so it may
    // appear: but only as a picture, never with its handler.
    check: (r) => none(r, 'noscript, noembed, noframes, template') || (r.querySelector('[onerror]') ? 'a handler survived' : ''),
  },
  {
    name: 'xmp, plaintext, and style in MathML and SVG (namespace confusion)',
    md: [
      '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
      '',
      '<math><mtext><table><mglyph><xmp></xmp><img src=x onerror=alert(2)></xmp></mglyph></table></mtext></math>',
      '',
      '<math><mtext><h1><a><h6></a></h6><mglyph><svg><mtext><textarea><a title="</textarea><img src=x onerror=alert(3)>"></textarea></mtext></svg></mglyph></h1></mtext></math>',
      '',
      '<svg></p><style><a id="</style><img src=1 onerror=alert(4)>">',
      '',
      '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(5)>',
      '',
      '<math><malignmark><plaintext><img src=x onerror=alert(6)>',
    ].join('\n'),
    unsafeOk: true,
    check: (r) => none(r, 'math, mglyph, malignmark, xmp, plaintext, style, textarea, form') || (r.querySelector('img[onerror]') ? 'onerror kept' : ''),
  },
  {
    name: 'DOM clobbering with name and id',
    md: [
      '<img name="body" src="a.png"> <img name="createElement" src="b.png"> <img id="cookie" name="cookie" src="c.png">',
      '<form id="getElementById"><input name="attributes"></form> <a name="images" href="#x">x</a> <a id="defaultView">y</a>',
      '<img id="querySelector" name="querySelector"> <embed name="write"> <object name="open"></object> <iframe name="location"></iframe>',
      '<svg><a id="getElementsByTagName"><text>z</text></a></svg>',
    ].join('\n'),
    // document exposes an element by name (embed, form, iframe, img, object) or by id only on object and on an img that
    // also has a name.  With every name stripped and those elements gone, an id left behind (an <a name="images"> turned
    // into id="images", an <img id="cookie">) cannot clobber document; the live-document test checks that directly.
    check: (r) => {
      if (r.querySelector('[name]')) return 'a name attribute kept';
      return none(r, 'form, embed, object, iframe');
    },
  },
  {
    name: 'author data-doc, data-ext, data-anchor, and data-hash',
    md: [
      '<a href="guide.md" data-doc="\\\\evil.example\\share\\wiring.pdf" data-ext="https://phish.example" data-hash="x" data-anchor="y">a</a>',
      '<span data-doc="//evil.example/s/x.md">b</span> <a data-doc="\\\\evil\\s\\run.bat">c</a> <a href="#top" DATA-EXT="https://phish.example">d</a>',
    ].join('\n'),
    check: (r) => {
      const [a, , c, d] = r.querySelectorAll('a, span');
      if (a.getAttribute('data-doc') !== 'C:\\proj\\docs\\guide.md') return `data-doc is ${a.getAttribute('data-doc')}`;
      if (a.hasAttribute('data-ext') || a.hasAttribute('data-hash') || a.hasAttribute('data-anchor')) return 'an author data-* stayed on the doc link';
      if (r.querySelector('span').attributes.length) return 'span kept an attribute';
      if (c.attributes.length) return 'the hrefless link kept an attribute';
      return d.getAttribute('data-anchor') === 'top' && !d.hasAttribute('data-ext') ? '' : 'the anchor link is wrong';
    },
  },
  {
    name: 'network paths in images and links',
    md: [
      '![a](//host/share/a.png) ![b](\\\\\\\\host\\\\share\\\\b.png) ![c](file://host/share/c.png) ![d](%5C%5Chost%5Cshare%5Cd.png) ![e](%2F%2Fhost/s/e.png)',
      '',
      '[f](//host/share/f.md) [g](file:///C:/g.md) [h](%5c%5chost%5cs%5ch.pdf)',
      '',
      '<img src="\\\\host\\s\\i.png"> <img src="/&#9;/host/s/j.png"> <img src="&#1;//host/s/k.png"> <video poster="//h/s/p.png" src="//h/s/v.mp4"></video>',
      '<table background="//h/s/b.png"><tr><td>x</td></tr></table> <a href="\\\\host\\share\\l.md">l</a> <img srcset="a.png 1x, //h/s/b.png 2x" src="ok.png">',
      '<blockquote cite="//h/s/q">q</blockquote>',
    ].join('\n'),
    check: (r) => {
      for (const i of r.querySelectorAll('img')) {
        const s = i.getAttribute('src');
        if (s && !s.endsWith('/proj/docs/ok.png')) return `img src kept: ${s}`;
      }
      if (r.querySelector('a[href], a[data-doc]')) return 'a link kept';
      return '';
    },
  },
  {
    name: 'handlers, frames, plugins, forms, style, and base',
    md: [
      '<img src=x onerror=alert(1)> <svg onload=alert(2)><circle r="1"/></svg> <details open ontoggle=alert(3)><summary>s</summary>t</details>',
      '<iframe srcdoc="<script>alert(4)</script>"></iframe> <object data="//h/s/o.swf"></object> <embed src="//h/s/e.swf">',
      '<base href="//attacker/"> <meta http-equiv="refresh" content="0;url=javascript:alert(5)"> <link rel="stylesheet" href="//h/s/x.css">',
      '<form action="https://attacker.example/"><input type="text" value="x"><input type="image" src="//h/s/i.png"><button formaction="javascript:alert(6)">b</button><select><option>o</option></select><textarea>t</textarea></form>',
      '<style>@import url(//h/s/x.css); body { display: none }</style> <div style="background:url(//h/s/b.png); position: fixed; inset: 0">cover</div>',
      '<dialog open>over the app</dialog> <a href="https://example.com/" ping="https://tracker.example/">p</a> <script>alert(7)</script>',
      '<svg><script>alert(8)</script><style>*{display:none}</style></svg>',
    ].join('\n'),
    check: (r) => none(r, 'iframe, object, embed, base, meta, link, form, button, select, textarea, style, dialog, script, input') || (r.querySelector('[style]') ? 'style kept' : ''),
  },
  {
    name: 'CR and NUL in text, attributes, and links',
    md: '<p title="a&#13;b">x&#13;y</p>\n\n[link](a%0Db.md) [nul](c%00d.md) ![p](e%0D.png)\n\n<span title="&#0;z">nul</span>',
    check: (r) => (/[\r\0]/.test(r.innerHTML) ? 'CR or NUL in the output' : '') || (r.querySelectorAll('a[data-doc]').length === 2 ? '' : 'the links are gone'),
  },
  {
    name: 'pre with a blank first line',
    md: '<pre>\n\nfirst line was blank</pre>\n\n<pre>\nno blank line</pre>',
    check: (r) => {
      const [a, b] = r.querySelectorAll('pre');
      if (a?.textContent !== '\nfirst line was blank') return `first pre text is ${JSON.stringify(a?.textContent)}`;
      return b?.textContent === 'no blank line' ? '' : `second pre text is ${JSON.stringify(b?.textContent)}`;
    },
  },
  {
    name: 'a name anchors and heading ids',
    md: [
      '<a name="wiring"></a>',
      '',
      '## Wiring',
      '',
      '<h2 id="custom">Custom id</h2>',
      '',
      '<p id="dup">taken</p>',
      '',
      '## Dup',
      '',
      '## Wiring',
      '',
      '<a name="x&quot;><img src=x onerror=alert(1)>"></a>',
      '',
      '<h3 id="title">Title</h3>',
    ].join('\n'),
    check: (r) => {
      const ids = attrs(r, '[id]', 'id');
      const want = ['wiring', 'wiring-1', 'custom', 'dup', 'dup-1', 'wiring-2', 'title'];
      for (const w of want) if (!ids.includes(w)) return `id ${w} missing (ids: ${ids.join(', ')})`;
      if (new Set(ids).size !== ids.length) return `duplicate ids: ${ids.join(', ')}`;
      return r.querySelector('img') ? 'an img appeared' : '';
    },
  },
];

/** Legitimate Markdown that must render (not UNSAFE_DOC) with its features intact. */
export const LEGIT = [
  {
    name: 'relative images, doc links, web links, and anchors',
    md: '# Setup\n\n![Logo](images/logo.png "Logo") ![Up](../art/up.png)\n\nSee [the guide](guide.md#wiring), [up](../README.md), [web](https://example.com/a?b=1), [mail](mailto:team@example.com), and [here](#setup).',
    check: (r) => {
      const srcs = attrs(r, 'img', 'src');
      if (srcs[0] !== 'kinetic-file://local/C:/proj/docs/images/logo.png' || srcs[1] !== 'kinetic-file://local/C:/proj/art/up.png') return `img srcs: ${srcs.join(', ')}`;
      if (r.querySelector('img').getAttribute('title') !== 'Logo') return 'img title gone';
      const [guide, up, web, mail, here] = r.querySelectorAll('a');
      if (guide.getAttribute('data-doc') !== 'C:\\proj\\docs\\guide.md' || guide.getAttribute('data-hash') !== 'wiring') return 'doc link wrong';
      if (up.getAttribute('data-doc') !== 'C:\\proj\\README.md') return 'parent doc link wrong';
      if (web.getAttribute('data-ext') !== 'https://example.com/a?b=1' || web.getAttribute('rel') !== 'noreferrer') return 'web link wrong';
      if (mail.getAttribute('data-ext') !== 'mailto:team@example.com') return 'mail link wrong';
      return here.getAttribute('data-anchor') === 'setup' && r.querySelector('h1')?.id === 'setup' ? '' : 'anchor wrong';
    },
  },
  {
    name: 'task lists, tables, code blocks, details, kbd, sup, and sub',
    md: [
      '- [x] done',
      '- [ ] todo',
      '',
      '| Left | Center | Right |',
      '| :--- | :----: | ----: |',
      '| a | b | c |',
      '',
      '```java',
      'int x = a < b ? 1 : 2; // <b>not bold</b>',
      '```',
      '',
      '<details><summary>More</summary>',
      '',
      'Press <kbd>Ctrl</kbd>+<kbd>S</kbd>. E = mc<sup>2</sup>, H<sub>2</sub>O.',
      '',
      '</details>',
      '',
      '<img src="photo.jpg" width="200" height="100" align="right" alt="Robot">',
    ].join('\n'),
    check: (r) => {
      const tasks = r.querySelectorAll('li.task > input[type="checkbox"][disabled]');
      if (tasks.length !== 2 || !tasks[0].hasAttribute('checked') || tasks[1].hasAttribute('checked')) return 'task list wrong';
      if (tasks[0].getAttribute('aria-label') !== 'Done' || tasks[1].getAttribute('aria-label') !== 'Not done') return 'task labels wrong';
      if (!r.querySelector('div.table-wrap > table')) return 'table not wrapped';
      if (attrs(r, 'th', 'align').join() !== 'left,center,right') return `th align: ${attrs(r, 'th', 'align').join()}`;
      const code = r.querySelector('pre > code.language-java');
      if (!code || !code.textContent.includes('a < b') || !code.textContent.includes('<b>not bold</b>')) return 'code block wrong';
      if (!r.querySelector('details > summary')) return 'details gone';
      if (r.querySelectorAll('kbd').length !== 2 || !r.querySelector('sup') || !r.querySelector('sub')) return 'kbd, sup, or sub gone';
      const img = r.querySelector('img[alt="Robot"]');
      return img && img.getAttribute('width') === '200' && img.getAttribute('height') === '100' && img.getAttribute('align') === 'right' ? '' : 'img size or align gone';
    },
  },
  {
    name: 'badges, raster data images, and inline SVG pictures',
    md: [
      '[![CI](https://img.shields.io/badge/build-passing-green.svg)](https://github.com/example/repo/actions) ![dot](data:image/png;base64,iVBORw0KGgo=)',
      '',
      '<svg width="40" height="40" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Robot icon">',
      '<title>Robot</title><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f80"/><stop offset="1" stop-color="#08f"/></linearGradient>',
      '<filter id="blur"><feGaussianBlur stdDeviation="1"/></filter><clipPath id="cp"><rect width="40" height="40" rx="6"/></clipPath></defs>',
      '<g clip-path="url(#cp)"><rect width="40" height="40" fill="url(#g1)"/><circle cx="20" cy="20" r="8" fill="#fff" filter="url(#blur)"/>',
      '<path d="M4 36 L20 4 L36 36 Z" stroke="#000" stroke-width="2" fill="none" transform="rotate(0 20 20)"/><text x="4" y="12" font-size="8">K</text></g></svg>',
    ].join(''),
    check: (r) => {
      const badge = r.querySelector('a[data-ext] > img');
      if (!badge || badge.getAttribute('src') !== 'https://img.shields.io/badge/build-passing-green.svg') return 'badge wrong';
      if (!r.querySelector('img[src^="data:image/png;base64,"]')) return 'data image gone';
      const svg = r.querySelector('svg');
      if (!svg || svg.getAttribute('viewBox') !== '0 0 40 40' || svg.getAttribute('aria-label') !== 'Robot icon') return 'svg root wrong';
      for (const sel of ['linearGradient', 'stop', 'filter', 'feGaussianBlur', 'clipPath', 'g', 'rect', 'circle', 'path', 'text', 'title'])
        if (!svg.querySelector(sel)) return `svg ${sel} gone`;
      if (svg.querySelector('g').getAttribute('clip-path') !== 'url(#cp)' || svg.querySelector('circle').getAttribute('filter') !== 'url(#blur)') return 'fragment url() gone';
      return svg.querySelector('path').getAttribute('d') === 'M4 36 L20 4 L36 36 Z' ? '' : 'path data gone';
    },
  },
];

/** Every <img> and heading of Markdown as marked writes it (before any sanitizing), to compare with the render. */
export function rawCounts(rawHtml, doc) {
  const r = parsed(rawHtml, doc);
  return { headings: r.querySelectorAll('h1,h2,h3,h4,h5,h6').length, images: r.querySelectorAll('img').length };
}

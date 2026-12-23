// Which parts of a card have more below their edge (src/dashboard/moreBelow.ts): any part that scrolls, not only the
// card's root, except the lists that scroll at any size.  jsdom has no layout, so each part's heights are set by hand.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setupDom } from './solo/dom.mjs';

let D;
let resized;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  D = await setupDom('morebelow', [`export { watchMoreBelow } from './src/dashboard/moreBelow.ts';`]);
  globalThis.MutationObserver = D.win.MutationObserver;
  globalThis.ResizeObserver = class {
    constructor(cb) {
      resized = (el) => cb([{ target: el }]);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
after(() => D?.cleanup());

/** A card with this HTML; an element's data-h is "height of its content/height it shows". */
function card(html) {
  const el = D.win.document.createElement('div');
  el.innerHTML = html;
  D.win.document.body.appendChild(el);
  size(el);
  return el;
}
function size(el) {
  for (const p of el.querySelectorAll('[data-h]')) {
    const [scroll, client] = p.dataset.h.split('/').map(Number);
    Object.defineProperty(p, 'scrollHeight', { value: scroll, configurable: true });
    Object.defineProperty(p, 'clientHeight', { value: client, configurable: true });
  }
}
function watch(el) {
  const seen = { more: null };
  seen.stop = D.M.watchMoreBelow(el, (m) => (seen.more = m));
  return seen;
}
const marked = (el) => [...el.querySelectorAll('[data-more-below]')].map((e) => e.id);

test('a part inside the card that scrolls counts, and only that part is marked', () => {
  const el = card('<div id="root" style="overflow:auto" data-h="334/334"><div id="graph" data-h="900/300"></div><div id="gains" style="overflow:auto" data-h="723/334"></div></div>');
  const w = watch(el);
  assert.equal(w.more, true);
  assert.deepEqual(marked(el), ['gains'], 'the graph does not scroll');
  w.stop();
});

test('scrolled to the end, and a card that fits, have no more below', () => {
  const el = card('<div id="part" style="overflow-y:auto" data-h="400/192"></div>');
  const w = watch(el);
  assert.equal(w.more, true);
  const part = el.querySelector('#part');
  part.scrollTop = 206;
  part.dispatchEvent(new D.win.Event('scroll'));
  assert.equal(w.more, false);
  assert.deepEqual(marked(el), []);
  w.stop();
  assert.equal(watch(card('<div style="overflow:auto" data-h="196/192"></div>')).more, false);
});

test('lists that scroll at any size, text boxes, and short parts do not count', () => {
  for (const html of [
    '<div class="bw-log" style="overflow:auto" data-h="4000/200"></div>',
    '<div data-scroll-list style="overflow:auto" data-h="2723/712"><div style="overflow:auto" data-h="300/60"></div></div>',
    '<textarea style="overflow:auto" data-h="400/80"></textarea>',
    '<div style="overflow:auto" data-h="60/20"></div>',
  ])
    assert.equal(watch(card(html)).more, false, html);
});

test('a part that appears later, or starts to scroll when the card gets wider, is found', async () => {
  const el = card('<div id="late" data-h="723/334"></div>');
  const w = watch(el);
  assert.equal(w.more, false);
  el.querySelector('#late').style.overflow = 'auto';
  resized(el);
  await wait(300);
  assert.equal(w.more, true);
  const more = D.win.document.createElement('p');
  more.innerHTML = '<span id="new" style="overflow:auto" data-h="500/100"></span>';
  size(more);
  el.appendChild(more);
  await wait(300);
  assert.deepEqual(marked(el), ['late', 'new']);
  w.stop();
});

test('unlocked, the words have a strip of their own under the card body, never over its content', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  const frame = read('dashboard/WidgetFrame.tsx');
  assert.match(frame, /<\/div>\n {6}\{showMore && \(\n\s+<div className="wf-more-hint">/, 'after the body, not in it');
  const rule = (css, sel) => css.slice(css.indexOf(`\n${sel} {`), css.indexOf('}', css.indexOf(`\n${sel} {`)));
  const hint = rule(read('components/panelKit.css'), '.wf-more-hint');
  assert.doesNotMatch(hint, /position: absolute/);
  assert.match(hint, /height: var\(--wf-more-h\);/);
  // the body gives up the strip's height, and the content keeps its size, so the words never change what they are about
  assert.match(read('dashboard/dashboard.css'), /\.wf-more > \.wf-body \{\s*overflow: hidden;\s*\}\s*\.wf-more > \.wf-body > \.wf-content \{\s*height: calc\(100% \+ var\(--wf-more-h\)\);/);
});

test('a locked card fades each marked part, and the Tunables card is a list', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  assert.match(read('components/panelKit.css'), /\.wf\.locked \[data-more-below\] \{\s*-webkit-mask-image/);
  assert.match(read('widgets/special/TunablesWidget.tsx'), /<div style=\{S\.list\} data-scroll-list>/);
  assert.match(read('dashboard/WidgetFrame.tsx'), /watchMoreBelow\(card, setMore\)/);
});

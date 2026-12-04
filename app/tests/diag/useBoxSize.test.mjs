// useBoxSize (src/components/diag/useBoxSize.ts) returns a callback ref: the size observer attaches whenever the
// element mounts, also after the first render (a component that shows a state first and its box later, as HubTable
// does), moves to a new element when the element is replaced, and the size goes back to 0x0 while there is none.  The
// old hook kept the element in a useRef read by a layout effect with [] deps, so an element that mounted later was
// never observed.
// The hook is bundled with esbuild into a fresh OS temp folder with a tiny stand-in for React's useState and
// useLayoutEffect (deps compared as React does) and a fake ResizeObserver.  Nothing is written inside the repository.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// One component instance: hooks by call order, state setters that mark it dirty, layout effects run after each render
// when their deps changed (cleanup first).
const REACT_STUB = `
let slots = [];
let i = 0;
let dirty = false;
let pending = [];
export function useState(init) {
  const at = i++;
  if (!(at in slots)) slots[at] = { v: typeof init === 'function' ? init() : init };
  const s = slots[at];
  const set = (next) => {
    const v = typeof next === 'function' ? next(s.v) : next;
    if (!Object.is(v, s.v)) { s.v = v; dirty = true; }
  };
  return [s.v, set];
}
export function useLayoutEffect(fn, deps) {
  const at = i++;
  const old = slots[at];
  const changed = !old || !deps || deps.length !== old.deps.length || deps.some((d, k) => !Object.is(d, old.deps[k]));
  if (!changed) return;
  slots[at] = { deps, cleanup: old?.cleanup };
  pending.push(() => {
    if (slots[at].cleanup) slots[at].cleanup();
    slots[at].cleanup = fn() || undefined;
  });
}
/** Renders until no state changes (as React re-renders after a layout effect sets state); returns the last result. */
export function __render(component) {
  let out;
  let rounds = 0;
  do {
    dirty = false;
    i = 0;
    pending = [];
    out = component();
    for (const run of pending) run();
    if (++rounds > 20) throw new Error('render loop');
  } while (dirty);
  return out;
}
export function __reset() { slots = []; }
export default { useState, useLayoutEffect };
`;

let M;
let tmp;
/** Every fake ResizeObserver made: its callback, the elements it observes, and whether it was disconnected. */
const observers = [];

class FakeResizeObserver {
  constructor(cb) {
    this.cb = cb;
    this.els = [];
    this.off = false;
    observers.push(this);
  }
  observe(el) {
    this.els.push(el);
  }
  disconnect() {
    this.off = true;
  }
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-useboxsize-'));
  const out = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: {
      contents: [
        `export { useBoxSize } from ${JSON.stringify(path.join(APP, 'src/components/diag/useBoxSize.ts').replace(/\\/g, '/'))};`,
        `export { __render, __reset } from 'react';`,
      ].join('\n'),
      resolveDir: APP,
      loader: 'ts',
      sourcefile: 'useboxsize.entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'error',
    absWorkingDir: APP,
    plugins: [
      {
        name: 'stand-ins',
        setup(b) {
          b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: REACT_STUB, loader: 'js' }));
        },
      },
    ],
  });
  globalThis.ResizeObserver = FakeResizeObserver;
  M = createRequire(import.meta.url)(out);
});

after(() => {
  delete globalThis.ResizeObserver;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const el = (w, h) => ({ clientWidth: w, clientHeight: h });

/**
 * A component that mounts the hook's box only when `box()` returns an element (as React calls a callback ref with the
 * element on mount and null on unmount, after the render that made the change).
 */
function harness() {
  M.__reset();
  observers.length = 0;
  let attached = null;
  let last;
  const render = (box) => {
    // React calls the ref after the render commits: with null for the old element, then with the new one
    const component = () => M.useBoxSize();
    last = M.__render(component);
    const [ref] = last;
    if (attached !== box) {
      if (attached) ref(null);
      if (box) ref(box);
      attached = box;
      last = M.__render(component);
    }
    return last[1];
  };
  return { render };
}

test('a box that mounts after the first render is measured (a state first, the box later)', () => {
  const h = harness();
  assert.deepEqual(h.render(null), { width: 0, height: 0 }, 'no box yet');
  assert.equal(observers.length, 0, 'nothing to observe');
  const box = el(820, 300);
  assert.deepEqual(h.render(box), { width: 820, height: 300 }, 'measured as soon as it mounts');
  assert.equal(observers.length, 1);
  assert.deepEqual(observers[0].els, [box]);
});

test('a resize updates the size; a new element moves the observer; no element is 0x0', () => {
  const h = harness();
  const a = el(400, 200);
  assert.deepEqual(h.render(a), { width: 400, height: 200 });
  a.clientWidth = 700;
  observers[0].cb();
  assert.deepEqual(h.render(a), { width: 700, height: 200 }, 'the observer reports the new width');
  const b = el(300, 120);
  assert.deepEqual(h.render(b), { width: 300, height: 120 }, 'the new element is measured');
  assert.ok(observers[0].off, 'the old observer is disconnected');
  assert.deepEqual(observers.at(-1).els, [b]);
  assert.deepEqual(h.render(null), { width: 0, height: 0 }, 'unmounted: back to 0x0');
  assert.ok(observers.at(-1).off, 'and its observer is disconnected');
});

test('the hook returns a callback ref, not a ref object', () => {
  const src = fs.readFileSync(path.join(APP, 'src/components/diag/useBoxSize.ts'), 'utf8');
  assert.match(src, /\): \[\(el: T \| null\) => void, BoxSize\]/);
  assert.doesNotMatch(src, /useRef/);
  assert.match(src, /\}, \[el\]\);/, 'the effect follows the element');
});

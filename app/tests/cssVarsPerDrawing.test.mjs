// lib/theme.ts's withCssVars: one drawing reads each CSS variable once, and the next drawing sees a changed theme.
// theme.ts touches the document when it loads, so its two functions are cut out of the source and run on a stand-in.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(APP, 'src/lib/theme.ts'), 'utf8');
const code = transformSync(source.slice(source.indexOf('/** The variables read so far')), { loader: 'ts', format: 'cjs' }).code;

function load() {
  const page = { value: ' #111111 ', reads: 0 };
  const module = { exports: {} };
  const getComputedStyle = () => ({ getPropertyValue: () => (page.reads++, page.value) });
  new Function('module', 'exports', 'getComputedStyle', 'document', code)(module, module.exports, getComputedStyle, {});
  return { page, ...module.exports };
}

test('a drawing reads a variable once, and the next one sees the new theme', () => {
  const { page, cssVar, withCssVars } = load();
  assert.deepEqual(withCssVars(() => [cssVar('--accent'), cssVar('--accent')]), ['#111111', '#111111']);
  assert.equal(page.reads, 1);
  page.value = '#222222';
  assert.equal(withCssVars(() => cssVar('--accent')), '#222222');
});

test('outside a drawing, and after one that threw, every read is fresh', () => {
  const { page, cssVar, withCssVars } = load();
  assert.throws(() => withCssVars(() => {
    cssVar('--accent');
    throw new Error('drawing failed');
  }), /drawing failed/);
  page.value = '#222222';
  assert.equal(cssVar('--accent'), '#222222');
  page.value = '#333333';
  assert.equal(cssVar('--accent'), '#333333');
});

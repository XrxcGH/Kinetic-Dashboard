// Text sizes are whole pixels: 11, 12, 13, 14, and 18 px come from the --t- tokens (brand.css), and a half pixel such as
// 12.5 or 13.5 px, which looked like a mistake beside its neighbor, is refused in every stylesheet and inline style.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const files = fs.readdirSync(SRC, { recursive: true }).map((f) => String(f).replace(/\\/g, '/'));
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

test('stylesheets: no text size with a part of a pixel', () => {
  const bad = [];
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(?:font(?:-size)?|--t-[\w-]+):\s*([^;}]+)/g)) if (/\b\d+\.\d+px/.test(m[1])) bad.push(`${f}: ${m[0].trim()}`);
  }
  assert.deepEqual(bad, [], 'use a --t- size (brand.css)');
});

test('inline styles: no fontSize with a part of a pixel', () => {
  const bad = [];
  for (const f of files.filter((x) => x.endsWith('.tsx'))) for (const m of read(f).matchAll(/fontSize:\s*'?(\d+\.\d+)(?:px)?'?\s*[,}]/g)) bad.push(`${f}: ${m[0]}`);
  assert.deepEqual(bad, []);
});

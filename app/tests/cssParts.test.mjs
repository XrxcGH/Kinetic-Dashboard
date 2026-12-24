// The stylesheets that are split into parts: every part is imported once by its index, the index holds no rules of its
// own, and the reader the other tests use (tests/helpers/css.mjs) fails on a missing part instead of skipping it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cssParts, readCss } from './helpers/css.mjs';

const SPLIT = {
  'styles/theme.css': 'styles/theme',
  'dashboard/dashboard.css': 'dashboard/styles',
  'widgets/basic/basic.css': 'widgets/basic/styles',
  'autobuilder/panels/panels.css': 'autobuilder/panels/styles',
  'pages/drivetuning/drivetuning.css': 'pages/drivetuning/styles',
  'pages/mechanisms/mechanisms.css': 'pages/mechanisms/styles',
  'components/tunables/tunables.css': 'components/tunables/styles',
  'components/panelKit.css': 'components/styles',
  'pages/driver/driver.css': 'pages/driver/styles',
  'pages/logs/logs.css': 'pages/logs/styles',
  'pages/testday/testday.css': 'pages/testday/styles',
  'autobuilder/shell.css': 'autobuilder/styles',
  'practice/practice.css': 'practice/styles',
};
const src = new URL('../src/', import.meta.url);

test('every part of a split stylesheet is imported once, and the index has only imports', () => {
  for (const [index, dir] of Object.entries(SPLIT)) {
    const files = readdirSync(new URL(`${dir}/`, src)).map((f) => `${dir}/${f}`);
    assert.deepEqual(cssParts(index).sort(), files.sort(), index);
    const rest = readFileSync(new URL(index, src), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^@import '[^']+';\r?$/gm, '');
    assert.equal(rest.trim(), '', `${index} has only imports`);
    assert.doesNotMatch(readCss(index), /@import/, index);
  }
});

test('readCss throws on a missing part, a late import, and an import form it does not read', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kinetic-css-'));
  try {
    const read = (css) => {
      writeFileSync(path.join(dir, 'a.css'), css);
      return () => readCss(path.join(dir, 'a.css'));
    };
    writeFileSync(path.join(dir, 'b.css'), '.b {\n}\n');
    assert.equal(read("@import './b.css';\n.a {\n}\n")(), '.b {\n}\n\n.a {\n}\n');
    assert.throws(read("@import './gone.css';\n"), /gone\.css cannot be read \(imported by .*a\.css\)/);
    assert.throws(read(".a {\n}\n@import './b.css';\n"), /after a rule/);
    assert.throws(read("@import url('./b.css');\n"), /does not read/);
    assert.throws(read("@import './a.css';\n"), /imports itself/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

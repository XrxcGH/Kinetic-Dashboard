// scripts/template-sweep.mjs and template-sweep/java.mjs on a small made-up template: finding constants by name, what
// --check refuses, and how --run and --summary judge the results.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { check, run, select, summarize } from '../../scripts/template-sweep.mjs';
import { listConstants, readConstant, setConstant } from '../../scripts/template-sweep/java.mjs';

const SOURCE = `// class Fake { double MAX = 1; }
package x;
public final class C {
    private C() {
        int local = 3;
    }
    public record R(int a) {
        public R {
        }
    }
    /** MAX = 9; { */
    public static final class Lift {
        @KineticTunable(label = "a } ; = b", min = 0, max = 100)
        public static double MAX = 25.0; // { ;
        public static String NAME = "a;{b}";
    }
    public static final class Arm {
        public static double MAX = 180.0;
        public static final double[][] TABLE = {
            {1, 2}, // ;
            {3, 4},
        };
        public static int ID = 7;
    }
}
`;

test('constants are found by name through the nested classes', () => {
  assert.equal(readConstant(SOURCE, 'Lift.MAX'), '25.0');
  assert.equal(readConstant(SOURCE, 'Arm.MAX'), '180.0');
  assert.equal(readConstant(SOURCE, 'Lift.NAME'), '"a;{b}"');
  assert.match(readConstant(SOURCE, 'Arm.TABLE'), /^\{\s+\{1, 2\}[\s\S]*\}$/);
  assert.equal(setConstant(SOURCE, 'Arm.TABLE', '{ {5, 6} }').includes('TABLE = { {5, 6} };\n        public static int ID = 7;'), true);
  assert.equal(setConstant(SOURCE, 'Arm.MAX', '90.0'), SOURCE.replace('MAX = 180.0', 'MAX = 90.0'));
  assert.throws(() => readConstant(SOURCE, 'Arm.local'), /no constant/);
  const list = listConstants(SOURCE, 'C');
  assert.deepEqual(list.map((c) => c.path), ['Lift.MAX', 'Lift.NAME', 'Arm.MAX', 'Arm.TABLE', 'Arm.ID']);
  assert.match(list[0].annotation, /^@KineticTunable\(.*max = 100\)$/);
  assert.equal(list[3].type, 'double[][]');
});

// The "Gradle run" is a script that fails one test when Lift.MAX is 10 and writes no report when Arm.MAX is 1.
const FAKE_TEST = `const fs = require('fs');
const s = fs.readFileSync('C.java', 'utf8');
if (s.includes('MAX = 1.0;')) { console.error('error: does not compile'); process.exit(1); }
fs.mkdirSync('build/r', { recursive: true });
const bad = s.includes('MAX = 10.0;');
fs.writeFileSync('build/r/TEST-x.CTest.xml', '<testsuite><testcase name="fits" classname="x.CTest" time="0"' +
  (bad ? '><failure message="1 &gt; 0&#10;at x" type="E">trace</failure></testcase>' : '/>') + '</testsuite>');
process.exit(bad ? 1 : 0);
`;

function fakeTemplate(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'C.java'), SOURCE);
  fs.writeFileSync(path.join(dir, 'p.json'), '{ "a": 1 }\n');
  fs.writeFileSync(path.join(dir, 'fake.js'), FAKE_TEST);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'build/\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'x');
  return { dir, template: { constants: 'C.java', test: [process.execPath, 'fake.js'], results: 'build/r', base: { 'Arm.ID': '8' } } };
}

const entry = (name, set, extra) => ({ name, group: 'single', set, ...extra });

test('--check refuses a missing constant, a setting that changes nothing, a duplicate name, and an entry that throws', (t) => {
  const { dir, template } = fakeTemplate(t);
  const good = [entry('value', { 'Lift.MAX': '10.0' }), entry('file', {}, { edit: (d) => fs.writeFileSync(path.join(d, 'new.txt'), 'x') })];
  assert.deepEqual(check(template, dir, good), []);
  const problems = check(template, dir, [
    entry('missing', { 'Lift.MIN': '1.0' }),
    entry('shipped', { 'Lift.MAX': '25' }),
    entry('base', { 'Arm.ID': '8' }),
    entry('same json', {}, { jsonFile: 'p.json', json: (v) => (v.a = 1) }),
    entry('throws', {}, { edit: () => assert.fail('boom') }),
  ]);
  assert.equal(problems.length, 5, problems.join('\n'));
  assert.throws(() => select([good[0], good[0]]), /Two entries/);
  assert.deepEqual(select(good, 'VAL'), [good[0]]);
  assert.equal(fs.readFileSync(path.join(dir, 'C.java'), 'utf8'), SOURCE, 'the template is not touched');
});

test('--run goes on after a failure, restores the files, and --summary reports what is red or missing', (t) => {
  const { dir, template } = fakeTemplate(t);
  const entries = [
    entry('red', { 'Lift.MAX': '10.0' }),
    entry('broken', { 'Arm.MAX': '1.0' }),
    entry('green', { 'Arm.MAX': '90.0' }),
    entry('allowed', { 'Lift.MAX': '10.0' }, { allowed: { 'CTest.fits': 'refused' } }),
    entry('stale', { 'Lift.MAX': '11.0' }, { allowed: { 'CTest.fits': 'refused' } }),
  ];
  const results = [];
  run(template, dir, entries, (r) => results.push(r));
  assert.deepEqual(results.map((r) => r.red), [true, true, false, false, true]);
  assert.deepEqual(results[0].failed, [{ test: 'CTest.fits', message: '1 > 0' }]);
  assert.match(results[1].error, /no test results/);
  assert.match(results[1].log.join('\n'), /does not compile/);
  assert.deepEqual(results[4].stale, ['CTest.fits']);
  assert.equal(fs.readFileSync(path.join(dir, 'C.java'), 'utf8'), SOURCE);

  const shard = { expected: [...entries.map((e) => e.name), 'never ran'], leftOut: [{ setting: 's', reason: 'r' }], entries: results };
  const report = summarize([shard]);
  assert.equal(report.ok, false);
  assert.match(report.markdown, /5 settings ran, 3 red, 1 without a result/);
  assert.match(report.markdown, /\| RED \| single: red \| Lift\.MAX = 10\.0 \| CTest\.fits \|/);
  assert.ok(report.markdown.indexOf('single: stale') < report.markdown.indexOf('single: green'), 'red rows come first');
  assert.equal(summarize([{ expected: ['green'], entries: [results[2]] }]).ok, true);
  assert.equal(summarize([{ expected: ['green', 'x'], entries: [results[2]] }]).ok, false);
  assert.equal(summarize([]).ok, false);

  fs.writeFileSync(path.join(dir, 'p.json'), '{}');
  assert.throws(() => run(template, dir, entries, () => {}), /clean checkout/);
});

// Code Editor: javac (and Kotlin) console output -> Problems-panel diagnostics.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caretColumn, parseJavacOutput } from '../../src/pages/editor/lang/javacOutput.ts';

const WIN = 'C:\\Users\\team\\FtcRobotController\\TeamCode\\src\\main\\java\\org\\firstinspires\\ftc\\teamcode\\Drive.java';

test('a Windows error with source, caret, symbol, and location', () => {
  const out = parseJavacOutput([
    '> Task :TeamCode:compileDebugJavaWithJavac FAILED',
    `${WIN}:42: error: cannot find symbol`,
    '        leftFrnt.setPower(1);',
    '        ^',
    '  symbol:   variable leftFrnt',
    '  location: class Drive',
    '1 error',
    '',
    'FAILURE: Build failed with an exception.',
  ]);
  assert.deepEqual(out, [{
    file: WIN, line: 42, column: 9, severity: 'error',
    message: 'cannot find symbol\nsymbol: variable leftFrnt\nlocation: class Drive',
  }]);
});

test('a Unix warning keeps its [lint] tag; required, found, and reason details fold in', () => {
  const out = parseJavacOutput([
    '/home/x/TeamCode/Foo.java:7: warning: [deprecation] setPower(double) in Old has been deprecated',
    '    old.setPower(0.5);',
    '       ^',
    '/home/x/TeamCode/Foo.java:12: error: method drive in class Foo cannot be applied to given types;',
    '    drive("fast");',
    '    ^',
    '  required: int',
    '  found:    String',
    '  reason: argument mismatch; String cannot be converted to int',
    '1 error',
    '1 warning',
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    file: '/home/x/TeamCode/Foo.java', line: 7, column: 8, severity: 'warning',
    message: '[deprecation] setPower(double) in Old has been deprecated',
  });
  assert.equal(out[1].severity, 'error');
  assert.equal(out[1].line, 12);
  assert.equal(out[1].column, 5);
  assert.equal(out[1].message,
    'method drive in class Foo cannot be applied to given types;\nrequired: int\nfound: String\nreason: argument mismatch; String cannot be converted to int');
});

test('trailing carriage returns, Note lines, and counts are ignored', () => {
  const out = parseJavacOutput([
    `${WIN}:3: error: ';' expected\r`,
    '        int x = 1\r',
    '                 ^\r',
    'Note: Some input files use unchecked or unsafe operations.\r',
    'Note: Recompile with -Xlint:unchecked for details.\r',
    '1 error\r',
  ]);
  assert.deepEqual(out, [{ file: WIN, line: 3, column: 18, severity: 'error', message: "';' expected" }]);
});

test('duplicates Gradle prints twice are kept once; distinct ones stay in order', () => {
  const block = [`${WIN}:5: error: cannot find symbol`, '    foo();', '    ^', '  symbol:   method foo()', '  location: class Drive'];
  const out = parseJavacOutput([
    ...block, '1 error', '', '* What went wrong:', 'Execution failed for task.', ...block,
    `${WIN}:9: error: missing return statement`, '    }', '    ^',
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].line, 5);
  assert.equal(out[1].line, 9);
  assert.equal(out[1].message, 'missing return statement');
});

test('Gradle 9 repeats the compiler output indented under "What went wrong": one diagnostic, same column', () => {
  const block = (pad) => [
    `${pad}${WIN}:7: error: ';' expected`,
    `${pad}    private int x = twice(1)`,
    `${pad}                            ^`,
    `${pad}1 error`,
  ];
  const out = parseJavacOutput([
    '> Task :TeamCode:compileDebugJavaWithJavac FAILED', ...block(''), '', 'FAILURE: Build failed with an exception.', '',
    '* What went wrong:', "Execution failed for task ':TeamCode:compileDebugJavaWithJavac'.",
    '> Compilation failed; see the compiler output below.', ...block('  '), '', '* Try:',
  ]);
  assert.deepEqual(out, [{ file: WIN, line: 7, column: 29, severity: 'error', message: "';' expected" }]);
  // Only the indented copy (a log that starts at the summary): the same diagnostic, without "1 error" in it.
  assert.deepEqual(parseJavacOutput(block('  ')), out);
});

test('tabs: javac copies them into the caret line, and expanded tabs map back to the character', () => {
  const out = parseJavacOutput([
    '/t/Tabs.java:4: error: not a statement',
    '\t\tx + 1;',
    '\t\t  ^',
  ]);
  assert.equal(out[0].column, 5);
  assert.equal(caretColumn('\t\tx + 1;', '\t\t  ^'), 5, 'copied tabs: index + 1');
  assert.equal(caretColumn('\t\tx + 1;', `${' '.repeat(18)}^`), 5, 'tabs expanded to 8 columns');
  assert.equal(caretColumn('\tab', '\t ^'), 3);
  assert.equal(caretColumn('    abc', '    ^'), 5);
  assert.equal(caretColumn('ab', '    ^'), 5, 'past the end of the line');
});

test('Gradle prefixes and lines that are not diagnostics are skipped', () => {
  const out = parseJavacOutput([
    '> Task :TeamCode:preBuild UP-TO-DATE',
    'warning: [options] source value 8 is obsolete and will be removed in a future release',
    `e: ${WIN}:11: error: incompatible types: possible lossy conversion from double to int`,
    '        int p = 0.5;',
    '                ^',
    '[javac] /u/A.java:2: warning: [unchecked] unchecked call',
    'BUILD FAILED in 3s',
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].file, WIN);
  assert.equal(out[0].column, 17);
  assert.equal(out[1].file, '/u/A.java');
  assert.equal(out[1].severity, 'warning');
  assert.equal(out[1].column, undefined, 'no caret line, no column');
});

test('a diagnostic without a source echo still reads its details', () => {
  const out = parseJavacOutput([
    '/u/B.java:20: error: cannot find symbol',
    '  symbol:   class Foo',
    '  location: package org.example',
    'Note: done',
  ]);
  assert.deepEqual(out, [{ file: '/u/B.java', line: 20, severity: 'error', message: 'cannot find symbol\nsymbol: class Foo\nlocation: package org.example' }]);
});

test('continuation lines after the caret (no suitable method) are kept', () => {
  const out = parseJavacOutput([
    '/u/C.java:10: error: no suitable method found for foo(String)',
    '        foo("x");',
    '        ^',
    '    method C.foo(int) is not applicable',
    '      (argument mismatch; String cannot be converted to int)',
    '1 error',
  ]);
  assert.equal(out[0].message,
    'no suitable method found for foo(String)\nmethod C.foo(int) is not applicable\n(argument mismatch; String cannot be converted to int)');
});

test('Kotlin messages: file URIs and the older (line, column) form', () => {
  const out = parseJavacOutput([
    'e: file:///C:/Users/team/TeamCode/Foo%20Bar.kt:10:5 Unresolved reference: drive',
    'w: file:///home/x/Lib.kt:3:1 Parameter "a" is never used',
    'e: C:\\Users\\team\\Old.kt: (7, 12): Expecting a top level declaration',
  ]);
  assert.deepEqual(out, [
    { file: 'C:/Users/team/TeamCode/Foo Bar.kt', line: 10, column: 5, severity: 'error', message: 'Unresolved reference: drive' },
    { file: '/home/x/Lib.kt', line: 3, column: 1, severity: 'warning', message: 'Parameter "a" is never used' },
    { file: 'C:\\Users\\team\\Old.kt', line: 7, column: 12, severity: 'error', message: 'Expecting a top level declaration' },
  ]);
});

test('empty and unrelated output gives nothing', () => {
  assert.deepEqual(parseJavacOutput([]), []);
  assert.deepEqual(parseJavacOutput(['BUILD SUCCESSFUL in 2s', '12 actionable tasks: 1 executed, 11 up-to-date']), []);
});

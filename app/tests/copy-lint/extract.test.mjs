// Copy lint text extractors (item 6 S1): scripts/copy-lint/extract.mjs turns TypeScript, Java, Markdown, and HTML into
// the visible-text items of item 6 §2.1, and never the code a raw grep confuses with copy (C2: aria-labelledby, a
// `cancelled` variable, a union value, className, a topic name, a code fence with '!').  The fixtures under
// fixtures/real/ are verbatim excerpts of the representative sources on main (eb87cf9), so the cases do not move when
// wave B edits the live copy; the last test runs a sample of the real sources the lint will read.
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KINDS,
  classify,
  extractFile,
  extractHtml,
  extractJava,
  extractMarkdown,
  extractPackageJson,
  extractTs,
  positionAt,
  symbolMatches,
} from '../../scripts/copy-lint/extract.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = (name) => readFileSync(join(FIX, name), 'utf8');
const texts = (items) => items.map((i) => i.text);
const find = (items, text) => items.find((i) => i.text === text);

/** Every item has exactly the six fields, a known kind, a 1-based position, and trimmed text. */
function assertShape(items) {
  for (const it of items) {
    assert.deepEqual(Object.keys(it), ['file', 'line', 'col', 'kind', 'text', 'symbol'], JSON.stringify(it));
    assert.ok(KINDS.includes(it.kind), `kind ${it.kind}`);
    assert.ok(Number.isInteger(it.line) && it.line >= 1 && Number.isInteger(it.col) && it.col >= 1, `position of ${it.text}`);
    assert.equal(it.text, it.text.trim());
    assert.ok(it.text.length > 0);
    assert.ok(it.symbol === null || typeof it.symbol === 'string');
    assert.ok(!it.file.includes('\\'));
  }
}

/** None of the texts matches any of the patterns (the C2 false positives). */
function assertNone(items, patterns) {
  for (const re of patterns) {
    const hit = items.find((i) => re.test(i.text));
    assert.equal(hit, undefined, `${re} must not be extracted, got ${JSON.stringify(hit?.text)}`);
  }
}

// ------------------------------------------------------------------------------------------------ TypeScript

test('extractTs: the visible strings of sample.tsx, with kind and symbol', () => {
  const items = extractTs('app/tests/copy-lint/fixtures/sample.tsx', fixture('sample.tsx'));
  assertShape(items);
  const got = items.map((i) => [i.text, i.kind, i.symbol]);
  assert.deepEqual(got, [
    ['Save layout', 'label', 'SAVE_LABEL'],
    ['The file changed since this preview. Review it again.', 'sentence', 'STALE_NOTE'],
    ['The points are too close together', 'label', 'ERRORS.close'],
    ['A number is missing', 'label', 'ERRORS.nan'],
    ['Default title', 'label', 'Sample'],
    ['The colour job stopped!', 'sentence', 'Sample'],
    ['Sample heading', 'heading', 'Sample'],
    ['The colour of the centre line is grey, and X stays code.', 'sentence', 'Sample'],
    ['Save the layout to the robot', 'sentence', 'Sample'],
    ['Save layout', 'label', 'Sample'],
    ['Save now', 'label', 'Sample'],
    ['Search topics', 'label', 'Sample'],
    ['Field drawing', 'label', 'Sample'],
    ['Stopped', 'label', 'Sample'],
    ['Running for X s', 'label', 'Sample'],
    ['Panel text', 'label', 'Sample'],
    ['Still running', 'label', 'Sample'],
    ['Pick a X', 'label', 'Sample'],
    ['colour', 'label', 'Sample'],
    ['Clear layout…', 'label', 'MENU'],
    ['Removes every widget', 'sentence', 'MENU'],
    ['Opens the menu for X', 'sentence', 'MENU'],
    ['Clear the layout?', 'sentence', 'confirmClear'],
    ['This removes every widget.', 'sentence', 'confirmClear'],
    ['Clear', 'label', 'confirmClear'],
  ]);
});

test('extractTs: the C2 false positives are never extracted', () => {
  const items = extractTs('app/tests/copy-lint/fixtures/sample.tsx', fixture('sample.tsx'));
  assertNone(items, [
    /aria-labelledby|sample-title|sample-desc/, // aria-labelledby and id values
    /cancelled/, // the variable, the union value, the `kind`, `name`, and <code> uses
    /queued|^done$/, // union values
    /colour-grey|colour menu|^sample/, // className
    /Arm\//, // topic names (a label slot holding one, and a const)
    /Saved!/, // comments, a type literal, and <pre>
    /colour picker|^react$/, // import paths
    /Grey colour mode/, // an enum value
    /^M12 /, // SVG path data in a SCREAMING const
    /SCREAMING constant/, // a lowercase const is not a copy constant
    /^search topics$/, // key
    /data colour/, // data-*
    /^Ctrl\+L$|^clear$|^grey$/, // shortcut, id, and a <Colour name> without a space
  ]);
});

test('extractTs: positions are 1-based and positionAt maps into a multi-line JSX run', () => {
  const items = extractTs('app/tests/copy-lint/fixtures/sample.tsx', fixture('sample.tsx'));
  const run = find(items, 'The colour of the centre line is grey, and X stays code.');
  assert.equal(run.line, 35);
  assert.equal(run.col, 9);
  assert.deepEqual(positionAt(run, run.text.indexOf('centre')), { line: 35, col: 9 + 'The colour of the '.length });
  assert.deepEqual(positionAt(run, run.text.indexOf('grey')), { line: 36, col: 15 });
  const note = find(items, 'The file changed since this preview. Review it again.');
  assert.deepEqual([note.line, note.col], [21, 28]);
  // the items are plain data: JSON has exactly the six fields
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(note))), ['file', 'line', 'col', 'kind', 'text', 'symbol']);
});

test('extractTs: template literals, + chains, branches, defaults, and the slot rules', () => {
  const src = [
    "const a = { label: `Saved ${n} of ${total} paths`, hint: 'Pick ' + count + ' paths' };",
    "const b = { title: ok ? 'Connected' : err ?? 'Not connected', name: 'drive', text: x && 'Shown when x' };",
    "const c = { name: 'Kinetic Device Tester', kind: 'Not a slot key', id: 'not text' };",
    "function F({ emptyText = 'No topics yet', placeholder = 'Search' }) { return <p>{`${count} files`}</p>; }",
    "notify(`Could not open ${file}: ${errText(e)}`, 'err');",
    "toastError('Lost the robot');",
    "setError(null);",
    "fail(PATHFIND_ERRORS.nan);",
    "console.log('Not visible text');",
    "useTopic('Drive/Pose');",
  ].join('\n');
  const items = extractTs('app/src/sample.tsx', src);
  assertShape(items);
  assert.deepEqual(texts(items), [
    'Saved X of X paths',
    'Pick X paths',
    'Connected',
    'Not connected',
    'Shown when x',
    'Kinetic Device Tester',
    'No topics yet',
    'Search',
    'X files',
    'Could not open X: X',
    'Lost the robot',
  ]);
  assert.equal(find(items, 'Saved X of X paths').col, 21);
  assert.equal(find(items, 'No topics yet').symbol, 'F');
});

test('extractTs: JSX whitespace, inline children, aria-hidden glyphs, and DOM title tooltips', () => {
  const src = [
    'export const A = () => (',
    '  <div title="Opens the guide">',
    '    <span aria-hidden>●</span> Unsaved',
    '    <Section title="Robot and limits">',
    '      Line one',
    '      and <a href="x">line two</a>.',
    '    </Section>',
    '    <button aria-label={`Close ${name}`}>Close</button>',
    '    {list.length === 0 ? <Empty /> : <List />}',
    '  </div>',
    ');',
  ].join('\n');
  const items = extractTs('app/src/a.tsx', src);
  assert.deepEqual(
    items.map((i) => [i.text, i.kind]),
    [
      ['Opens the guide', 'sentence'],
      ['Unsaved', 'label'],
      ['Robot and limits', 'label'],
      ['Line one and line two.', 'sentence'],
      ['Close X', 'label'],
      ['Close', 'label'],
    ],
  );
});

test('extractTs: aria-hidden words are still on screen (an item of their own); glyphs are left out', () => {
  const src = [
    'export const B = () => (',
    '  <button>',
    "    <span className=\"icon\" aria-hidden>{open ? '»' : '«'}</span>",
    '    <span className="text" aria-hidden>',
    '      Collapse',
    '    </span>',
    '  </button>',
    ');',
    "export const C = () => <label>Rate <span aria-hidden=\"true\">{'ms'}</span></label>;",
    'export const D = () => <span><span aria-hidden>R</span><span className="sr-only">right axis</span></span>;',
  ].join('\n');
  assert.deepEqual(texts(extractTs('app/src/b.tsx', src)), ['Collapse', 'Rate', 'ms', 'R', 'right axis']);
});

test('extractTs: throw new Error is text in IPC handlers only', () => {
  const src = "export function h() { throw new Error('No project folder is open'); }";
  assert.deepEqual(texts(extractTs('app/electron/ipc/project.ts', src)), ['No project folder is open']);
  assert.deepEqual(texts(extractTs('app/src/lib/project.ts', src)), []);
});

test('extractTs: card subtitles (sub), detail and info texts, and every string argument of fail() (item 6 D-J)', () => {
  const src = [
    'export const P = () => <PanelCard title="Device Tester" sub="Run one motor or servo at a time" />;',
    "const step = { id: 'build', label: 'Build', detail: 'Runs the Gradle wrapper of the project' };",
    "const note = { from: 0, to: 4, info: 'Starts a TeleOp class' };",
    "return fail('wait', `No ${PRODUCT} connection after 90 s.`);",
    "const t = { sub: cond && 'Shown under the title', detail: 42, info: undefined };",
  ].join('\n');
  const items = extractTs('app/src/sample.tsx', src);
  assertShape(items);
  assert.deepEqual(
    items.map((i) => [i.text, i.kind]),
    [
      ['Device Tester', 'label'],
      ['Run one motor or servo at a time', 'sentence'],
      ['Build', 'label'],
      ['Runs the Gradle wrapper of the project', 'sentence'],
      ['Starts a TeleOp class', 'sentence'],
      ['wait', 'sentence'],
      ['No X connection after 90 s.', 'sentence'],
      ['Shown under the title', 'sentence'],
    ],
  );
  // icon maps and tone tables share the keys: a lowercase identifier or SVG path data there is not text
  assert.deepEqual(texts(extractTs('app/src/c.ts', "const ICON = { info: 'info', ok: 'check' };\nconst D = { info: 'M12 3a9 9 0 1 0 0 18z' };\nconst W = { info: 'Note' };")), ['Note']);
  // toast and the other calls still read only their first argument (the second is a tone or an options object)
  assert.deepEqual(texts(extractTs('app/src/b.tsx', "notify('Saved the layout', 'not text either');")), ['Saved the layout']);
});

test('extractTs: elements on lines of their own join with a space; text that touches an element does not (item 6 D-J)', () => {
  const src = [
    'export const A = () => (',
    '  <div className="count">',
    '    <span className="num">{done}</span>',
    '    <span className="of">/ {total}</span>',
    '    <span className="label">steps done ({pct}%)</span>',
    '  </div>',
    ');',
    'export const B = () => (',
    '  <span>',
    '    <strong>Not connected</strong>',
    "    Join the robot's Wi-Fi.",
    '  </span>',
    ');',
    'export const C = () => (',
    '  <p>',
    '    Press <b>Save</b>. Then',
    '    <a href="x">open the guide</a>',
    '    for more.',
    '  </p>',
    ');',
    'export const D = () => (',
    '  <span>',
    '    <span className="name">Differs</span>',
    '    <span className="sr-only"> from the robot copy</span>',
    '  </span>',
    ');',
    // text that attaches gets no joining space: closing punctuation after it, or a slash before it
    'export const E = () => (',
    '  <span>',
    '    Locked',
    '    <span className="sr-only">: {reason}</span>',
    '  </span>',
    ');',
    'export const F = () => (',
    '  <p>',
    '    <span className="kbd">Alt</span>/',
    '    <span className="kbd">←</span> back',
    '  </p>',
    ');',
  ].join('\n');
  assert.deepEqual(texts(extractTs('app/src/a.tsx', src)), [
    'X / X steps done (X%)',
    "Not connected Join the robot's Wi-Fi.",
    'Press Save. Then open the guide for more.',
    'Differs from the robot copy',
    'Locked: X',
    'Alt/← back',
  ]);
});

test('extractTs: Inspector.tsx (Auto Builder panel) excerpt', () => {
  const items = extractTs('app/src/autobuilder/panels/Inspector.tsx', fixture('real/Inspector.excerpt.tsx'));
  assertShape(items);
  const hint = find(items, 'Open a path or an auto from the list, or create one, to edit it here.');
  assert.deepEqual([hint.kind, hint.symbol], ['sentence', 'ProjectInspector']);
  assert.equal(find(items, 'Auto Builder').kind, 'heading');
  assert.equal(find(items, 'Clear the selection').kind, 'sentence'); // a DOM title is a tooltip
  assert.ok(find(items, 'No issues'), 'an aria-hidden ✓ is not part of the text');
  assert.ok(find(items, 'X in/s'));
  assertNone(items, [/ab-inspector|ab-sel|^badge|startingPose|keepOut|^project$|^robot$|^none$|^warn$|^err$/]);
  assert.ok(!texts(items).some((t) => /^[✓✕⚠]/.test(t)));
});

test('extractTs: dashMenus.tsx (title bar menus) excerpt', () => {
  const items = extractTs('app/src/dashboard/dashMenus.tsx', fixture('real/dashMenus.excerpt.tsx'));
  assertShape(items);
  const open = find(items, 'Open from a file…');
  assert.deepEqual([open.kind, open.symbol], ['label', 'buildDashMenus.items']);
  assert.equal(find(items, 'File').symbol, 'buildDashMenus');
  assert.equal(find(items, 'A layout JSON file on this laptop').kind, 'sentence');
  assertNone(items, [/^Ctrl\+/, /^sep$/, /^file$/, /^folder$/, /layoutStore|layoutFiles/]);
});

test('extractTs: notConnected.tsx (shared empty state) excerpt', () => {
  const items = extractTs('app/src/components/notConnected.tsx', fixture('real/notConnected.excerpt.tsx'));
  assertShape(items);
  const hint = find(items, "Connect to the robot from the bar above to see X. The robot's code needs the X robot library.");
  assert.deepEqual([hint.kind, hint.symbol], ['sentence', 'useNotConnectedText']);
  assert.equal(find(items, 'COMPETITION_ROBOT_LINE'), undefined);
  assert.equal(find(items, 'The robot has competition mode on').symbol, 'COMPETITION_ROBOT_LINE');
  assert.equal(find(items, 'Install X').symbol, 'SetupActions');
  assertNone(items, [/^btn|ghost|primary/, /^local$|^robot$|^replay$|^connected$/, /^settings$|^competition$|^integrations$/]);
});

// ------------------------------------------------------------------------------------------------ Java

test('extractJava: the visible strings and public Javadoc of Sample.java', () => {
  const items = extractJava('app/tests/copy-lint/fixtures/Sample.java', fixture('Sample.java'));
  assertShape(items);
  assert.deepEqual(
    items.map((i) => [i.text, i.kind, i.symbol]),
    [
      ['A sample OpMode for the X extractor. It shows the colour of the centre line on the Driver Station.', 'javadoc', 'Sample'],
      ['Second paragraph: X stays code.', 'javadoc', 'Sample'],
      ['Public constant: the line telemetry shows while idle.', 'javadoc', 'Sample.IDLE'],
      ['Waiting for the colour sensor', 'sentence', 'Sample.IDLE'],
      ['no encoder change', 'sentence', 'Sample.NO_CHANGE'],
      ['The run states.', 'javadoc', 'Sample.State'],
      ['Waiting for START.', 'javadoc', 'Sample.State.IDLE'],
      ['Waiting for START', 'sentence', 'Sample.State.IDLE'],
      ['Stopped by the driver.', 'javadoc', 'Sample.State.CANCELLED'],
      ['Returns the message for a power.', 'javadoc', 'Sample.message'],
      ['the motor power, -1 to 1', 'javadoc', 'Sample.message'],
      ['the line to show on the Driver Station', 'javadoc', 'Sample.message'],
      ['when the power is not finite', 'javadoc', 'Sample.message'],
      ['Power must be finite (got X)', 'sentence', 'Sample.message'],
      ['Motor X at power X for the colour check', 'sentence', 'Sample.message'],
      ['Robot is ready.', 'sentence', 'Sample.page'],
    ],
  );
  const motor = find(items, 'Motor X at power X for the colour check');
  assert.deepEqual([motor.line, motor.col], [53, 17]);
  assert.deepEqual(positionAt(motor, motor.text.indexOf('at power')), { line: 53, col: 36 });
});

test('extractJava: the C2 false positives are never extracted', () => {
  const items = extractJava('app/tests/copy-lint/fixtures/Sample.java', fixture('Sample.java'));
  assertNone(items, [
    /Kinetic Colour Tester|unused cancelled warning/, // annotations
    /cancelled/i, // a field, an enum constant's string, a return value, and {@code}
    /Arm\/|Drive\//, // topic names, also built with +
    /%\.2f|%d/, // format-only strings
    /text\/html|charset/, // a MIME type
    /hello world|"t"/, // JSON
    /body\{|margin|padding/, // CSS in a string
    /Package-private|Private: not public API/, // Javadoc that is not public API
    /nobody|#IDLE/, // @author and @see
    /Saved!/, // comments
  ]);
});

test('extractJava: an inline tag split across lines, generics in a field, and a package-private class', () => {
  const src = [
    'public class A {',
    '  /**',
    '   * Reads {@code {left: [...],',
    '   * right: [...]}} from the file.',
    '   */',
    '  public Map<String, List<String>> names;',
    '  /** Kept: {@link #names the names}. */',
    '  public static <T> T pick(List<T> list) { return null; }',
    '}',
    '/** Not public API. */',
    'class B {',
    '  /** Not public API either. */',
    '  public String b = "Text in B is still text";',
    '}',
  ].join('\n');
  const items = extractJava('robot/src/A.java', src);
  assert.deepEqual(
    items.map((i) => [i.text, i.kind, i.symbol]),
    [
      ['Reads X from the file.', 'javadoc', 'A.names'],
      ['Kept: the names.', 'javadoc', 'A.pick'],
      ['Text in B is still text', 'sentence', 'B.b'],
    ],
  );
});

test('extractJava: KineticDeviceTester.java excerpt (status lines, twins, an anonymous handler)', () => {
  const items = extractJava('robot/src/com/kinetic/ftc/KineticDeviceTester.java', fixture('real/KineticDeviceTester.excerpt.java'));
  assertShape(items);
  assert.equal(find(items, 'Stopping all motors and continuous servos').symbol, 'KineticDeviceTester.handler');
  assert.equal(find(items, 'Current limit X A').kind, 'sentence');
  assert.ok(find(items, "Unknown property 'X' (use X)"));
  // twin constants (item 6 C8) carry their field name, so S2 can tag them
  assert.ok(symbolMatches(find(items, 'no encoder change').symbol, 'KineticDeviceTester.NO_CHANGE'));
  assert.ok(find(items, 'power, position, velocity, stop, currentLimit, clearFault, signCheck, pairNudge, servoMin, servoMax, pwmLow, pwmHigh, or pwmEnable'));
  const doc = items.find((i) => i.kind === 'javadoc' && i.text.startsWith('Built-in OpMode'));
  assert.equal(doc.symbol, 'KineticDeviceTester');
  assertNone(items, [/^Kinetic Device Tester$/, /Tester\/Pair\/Result/, /^stop$|^clearFault$|^signCheck$/, /^ok$|^reversed$/]);
});

test('extractJava: KineticCore.java excerpt (rootPage HTML and public Javadoc)', () => {
  const items = extractJava('robot/src/com/kinetic/core/KineticCore.java', fixture('real/KineticCore.excerpt.java'));
  assertShape(items);
  const running = find(items, 'Kinetic is running');
  assert.deepEqual([running.kind, running.symbol], ['sentence', 'KineticCore.rootPage']);
  assert.ok(find(items, 'Open the Kinetic desktop app and connect to this robot (port'));
  assert.ok(find(items, '). WebSocket endpoint: X.'), '<code>/ws</code> reads as X');
  assert.equal(find(items, 'Kinetic Device Tester').symbol, 'KineticCore.DEVICE_TESTER_OPMODE');
  assert.ok(items.some((i) => i.kind === 'javadoc' && i.symbol === 'KineticCore.FALLBACK_PORT'));
  assert.ok(items.some((i) => i.kind === 'javadoc' && i.symbol === 'KineticCore.REASON_CONFIGURED'));
  assertNone(items, [/<|>/, /font-family|max-width|#eee/, /^\/api\//, /fallback-busy|^configured$/, /\$Stop\$/]);
});

// ------------------------------------------------------------------------------------------------ Markdown

test('extractMarkdown: headings, prose, list items, quotes, and table cells of sample.md', () => {
  const items = extractMarkdown('app/tests/copy-lint/fixtures/sample.md', fixture('sample.md'));
  assertShape(items);
  assert.deepEqual(
    items.map((i) => [i.line, i.col, i.kind, i.text]),
    [
      [1, 3, 'heading', 'Tuning The Flywheel'],
      [5, 1, 'prose', 'The colour of the centre line is grey. Use X and X in code only, and see the colour guide or X for more.'],
      [22, 3, 'prose', 'First item: drive, intake and shooter'],
      [23, 7, 'prose', 'A task item with a X value like X continued on the next line'],
      [25, 4, 'prose', 'Press **Settings > Network**, then wait.'],
      [27, 3, 'prose', 'A quoted tip: check the battery.'],
      [29, 3, 'prose', 'Topic'],
      [29, 11, 'prose', 'What it shows'],
      [31, 15, 'prose', 'The arm angle in degrees'],
      [32, 18, 'prose', 'The robot pose | field frame'],
      [36, 1, 'prose', 'Line one ends with a break and line two follows it.'],
      [41, 3, 'prose', 'Field drawing'],
    ],
  );
  const para = find(items, 'Line one ends with a break and line two follows it.');
  assert.deepEqual(positionAt(para, para.text.indexOf('follows')), { line: 37, col: 14 });
  const wrapped = items[1];
  assert.deepEqual(positionAt(wrapped, wrapped.text.indexOf('colour guide')), { line: 6, col: 6 });
  assert.ok(items.every((i) => i.symbol === null));
});

test('extractMarkdown: the C2 false positives are never extracted', () => {
  const items = extractMarkdown('app/tests/copy-lint/fixtures/sample.md', fixture('sample.md'));
  assertNone(items, [
    /Saved!/, // HTML comments, fences, and indented code
    /cancelled|aria-labelledby|className|JobStatus/, // inline code and code fences
    /notify|const |~~~|```/, // fenced code
    /colour-guide|\.md|#centre|example\.com|https?:/, // link targets, URLs, and reference definitions
    /Arm\/Angle|Drive\/Pose/, // topic names in table cells
    /the field|field\.png/, // image target and title
    /^[-|: ]+$/, // the table separator
    /\s{2,}/, // a Markdown line break is not a double space
  ]);
});

test('extractMarkdown: fences indented in list items, setext headings, and inline HTML code', () => {
  const src = [
    '- Step one:',
    '',
    '      ```java',
    '      Kinetic.put("Saved!");',
    '      ```',
    '',
    '  More text.',
    '',
    '1. Item',
    '   - nested',
    '',
    '        ~~~',
    '        code! here',
    '        ~~~',
    '',
    'Press <kbd>Ctrl</kbd>+<kbd>S</kbd> or run <code>gradlew build!</code> to save.',
    '',
    'Setext Heading',
    '==============',
    '',
    'A paragraph',
    'and its second line',
    '---',
    '',
    '- An item',
    '---',
  ].join('\n');
  const items = extractMarkdown('docs/a.md', src);
  assertShape(items);
  assert.deepEqual(
    items.map((i) => [i.line, i.kind, i.text]),
    [
      [1, 'prose', 'Step one:'],
      [7, 'prose', 'More text.'],
      [9, 'prose', 'Item'],
      [10, 'prose', 'nested'],
      [16, 'prose', 'Press X+X or run X to save.'],
      [18, 'heading', 'Setext Heading'],
      [21, 'heading', 'A paragraph and its second line'],
      [25, 'prose', 'An item'],
    ],
  );
  assertNone(items, [/Saved!|code!|gradlew|Ctrl/, /===|---/]);
});

test('extractMarkdown: docs/robot-api.md excerpt', () => {
  const items = extractMarkdown('docs/robot-api.md', fixture('real/robot-api.excerpt.md'));
  assertShape(items);
  assert.equal(find(items, 'Robot API').kind, 'heading');
  assert.equal(find(items, 'Send values').kind, 'heading');
  assert.ok(find(items, 'Graph or show any value'));
  assert.ok(find(items, 'X, X, or an adapter for Pedro Pathing, Road Runner, the Pinpoint, or the OTOS'), 'link text stays, code is X');
  assert.ok(items.some((i) => i.text.startsWith('**It never throws into your code.**')));
  assertNone(items, [/Kinetic\.put\(/, /Arrays\.asList/, /#send-values|#odometry|mechanisms\.md/, /Excerpt of/, /^Kinetic\.number/]);
});

// ------------------------------------------------------------------------------------------------ HTML, package.json, dispatch

test('extractHtml: title, meta description, attributes, and body text only', () => {
  const items = extractHtml('app/tests/copy-lint/fixtures/sample.html', fixture('sample.html'));
  assertShape(items);
  assert.deepEqual(
    items.map((i) => [i.line, i.kind, i.text]),
    [
      [5, 'sentence', 'A sample page for the copy lint.'],
      [6, 'label', 'Kinetic & friends'],
      [16, 'label', 'Loading the dashboard'],
      [17, 'label', 'Kinetic logo'],
    ],
  );
  assertNone(items, [/Saved!/, /cancelled|colour|grey/, /^a b$/, /^UTF-8$|^en$/]);
});

test('extractHtml and extractPackageJson: the app shell', () => {
  const html = extractHtml('app/index.html', readFileSync(join(REPO, 'app/index.html'), 'utf8'));
  assert.deepEqual(texts(html), ['Kinetic', 'Kinetic', 'Kinetic by Groundwork Robotics']);
  const pkg = extractPackageJson('app/package.json', readFileSync(join(REPO, 'app/package.json'), 'utf8'));
  assert.equal(pkg.length, 1);
  assert.equal(pkg[0].symbol, 'description');
  assert.match(pkg[0].text, /^Kinetic: /);
  assert.deepEqual(extractPackageJson('x/package.json', '{"name": "x"}'), []);
});

test('extractFile picks the extractor by name; classify and symbolMatches', () => {
  assert.deepEqual(texts(extractFile('a\\b.ts', "const x = { label: 'Save layout' };")), ['Save layout']);
  assert.equal(extractFile('a\\b.ts', "const x = { label: 'Save layout' };")[0].file, 'a/b.ts');
  assert.deepEqual(texts(extractFile('A.java', 'class A { String s = "Hello there"; }')), ['Hello there']);
  assert.deepEqual(texts(extractFile('a.md', '# Hello')), ['Hello']);
  assert.deepEqual(extractFile('a.css', '.a { color: grey; }'), []);
  assert.deepEqual(extractFile('a.d.ts', "declare const x: { label: 'Save layout' };"), []);
  assert.equal(classify('Save layout', 'label'), 'label');
  assert.equal(classify('Saved.', 'label'), 'sentence');
  assert.equal(classify('Pick one. Then save', 'label'), 'sentence');
  assert.equal(classify('A short hint', 'sentence'), 'sentence');
  assert.equal(classify('Open the default tabs as a new layout now', 'auto'), 'sentence');
  assert.equal(classify('Robot setup', 'auto'), 'label');
  assert.equal(classify('Anything.', 'javadoc'), 'javadoc');
  assert.ok(symbolMatches('KineticDeviceTester.NO_CHANGE', 'KineticDeviceTester'));
  assert.ok(symbolMatches('PATHFIND_ERRORS.nan', 'PATHFIND_ERRORS'));
  assert.ok(!symbolMatches('PATHFIND_ERRORS_X', 'PATHFIND_ERRORS'));
  assert.ok(!symbolMatches(null, 'X'));
});

// ------------------------------------------------------------------------------------------------ real sources

const SKIP_DIRS = new Set(['node_modules', 'build', 'dist', 'dist-electron', 'release']);
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** The representative sources of item 6 S1: always in the sample below. */
const REPRESENTATIVE = [
  'app/src/autobuilder/panels/Inspector.tsx',
  'app/src/dashboard/dashMenus.tsx',
  'app/src/components/notConnected.tsx',
  'robot/src/com/kinetic/ftc/KineticDeviceTester.java',
  'robot/src/com/kinetic/core/KineticCore.java',
  'docs/robot-api.md',
];

// A sample keeps npm test light: every Markdown and HTML file, every 4th code file, and the representative sources.
// The S2 lint test (copyLint.test.mjs) reads every file.
test('real sources extract without an error and with no code fences or comments (a sample of the repo)', (t) => {
  const all = [
    ...['app/src', 'app/shared', 'app/electron', 'robot/src', 'robot/sim/src', 'docs'].flatMap((d) => walk(join(REPO, d))),
    ...['README.md', 'DESIGN.md', 'robot/README.md', 'robot/sdkstubs/README.md', 'app/index.html', 'app/package.json'].map((f) => join(REPO, f)),
  ]
    .filter((f) => /\.(?:tsx?|java|md|html)$|package\.json$/.test(f) && !/\.d\.ts$/.test(f))
    .map((f) => relative(REPO, f).split(sep).join('/'))
    .sort();
  let code = 0;
  const files = all.filter((rel) => REPRESENTATIVE.includes(rel) || !/\.(?:tsx?|java)$/.test(rel) || code++ % 4 === 0);
  for (const rel of REPRESENTATIVE) assert.ok(files.includes(rel), rel);
  const sources = files.map((rel) => [rel, readFileSync(join(REPO, rel), 'utf8')]);
  const t0 = performance.now();
  let count = 0;
  const kinds = {};
  for (const [rel, src] of sources) {
    const items = extractFile(rel, src);
    assertShape(items);
    for (const it of items) {
      kinds[it.kind] = (kinds[it.kind] ?? 0) + 1;
      assert.ok(!/```|<!--|-->/.test(it.text), `${rel}:${it.line} ${it.text}`);
    }
    count += items.length;
  }
  const ms = performance.now() - t0;
  t.diagnostic(`${sources.length} files, ${count} items in ${Math.round(ms)} ms: ${JSON.stringify(kinds)}`);
  assert.ok(count > 3000, `items: ${count}`);
  for (const k of KINDS) assert.ok(kinds[k] > 0, `some ${k} items`);
  assert.ok(ms < 60000, `extracting the repo took ${Math.round(ms)} ms`);
});

// The Code Editor and Code & Deploy on macOS, with the platform injected so every computer gives the same result:
// the workbench's key map (editorKeys.ts editorKeyAction: Ctrl on Windows, Command on a Mac, and the Mac keys that
// avoid macOS's own), its labels in both forms (shortcutLabel), and POSIX project paths (/Users/name/robot/...): the
// breadcrumb and Quick Open paths, the package of a new Java file, javac and Kotlin messages from a Mac build, the
// Markdown preview's kinetic-file:// image URLs and relative links, the main process's decoding of those URLs, the PDF
// export's file:// URLs, and the URL filters (POSIX absolute paths pass; //host and file://host never do).
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { editorKeyAction, editorKeys } from '../../src/pages/editor/editorKeys.ts';
import { crumbParts, fuzzyScore, relPath } from '../../src/pages/editor/editorLogic.ts';
import { packageOf } from '../../src/pages/editor/templates.ts';
import { parseJavacOutput } from '../../src/pages/editor/lang/javacOutput.ts';
import { localUrlsToFileUrls, pdfDefaultPath } from '../../src/pages/editor/previewLogic.ts';
import { firstErrors } from '../../src/pages/code/logic.ts';
import { ariaShortcut, osWord, shortcutLabel, showInFolderLabel } from '../../src/lib/platform.ts';
import { isLocalFileUrl, localFileUrlPath } from '../../electron/lib/localUrl.ts';

// markdown.ts imports "@shared/names" (a Vite alias): resolve it to app/shared.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = pathToFileURL(path.resolve(HERE, '..', '..', 'shared') + path.sep).href;
const hook = [
  `const SHARED = ${JSON.stringify(SHARED)};`,
  'export async function resolve(spec, ctx, next) {',
  "  if (spec.startsWith('@shared/')) return { url: new URL(spec.slice(8) + '.ts', SHARED).href, shortCircuit: true };",
  '  return next(spec, ctx);',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));
const { PURIFY_URI, isSafeUrl, localFileUrl, renderMarkdown, resolvePath, folderOf, setDomWindow } = await import('../../src/pages/docs/markdown.ts');
const { packageForPath } = await import('../../src/pages/editor/lang/javaComplete.ts');

const MAC = true;
const WIN = false;
const press = (key, mods = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

// ---------------------------------------------------------------- keys

test('editorKeyAction on Windows: the Ctrl keys Kinetic always had', () => {
  const ctrl = (key, more = {}) => editorKeyAction(press(key, { ctrlKey: true, ...more }), WIN);
  assert.equal(ctrl('p'), 'quickOpen');
  assert.equal(ctrl('s'), 'save');
  assert.equal(ctrl('s', { altKey: true }), 'saveAll');
  assert.equal(ctrl('w'), 'closeTab');
  assert.equal(ctrl('E', { shiftKey: true }), 'explorer');
  assert.equal(ctrl('F', { shiftKey: true }), 'search');
  assert.equal(ctrl('O', { shiftKey: true }), 'outline');
  assert.equal(ctrl('M', { shiftKey: true }), 'problems');
  assert.equal(ctrl('B', { shiftKey: true }), 'build');
  assert.equal(ctrl('F9'), 'check');
  assert.equal(ctrl('F9', { shiftKey: true }), 'check');
  assert.equal(ctrl('`'), 'output');
  // Not shortcuts on Windows: Ctrl+B (a Mac-only Check key), Command-style Meta, plain letters, and Ctrl+Alt letters.
  assert.equal(ctrl('b'), null);
  assert.equal(editorKeyAction(press('p', { metaKey: true }), WIN), null);
  assert.equal(editorKeyAction(press('p'), WIN), null);
  assert.equal(ctrl('p', { altKey: true }), null);
  assert.equal(editorKeyAction(press('F9'), WIN), null);
});

test('editorKeyAction on a Mac: Command for every Ctrl key, and the Mac keys that differ', () => {
  const cmd = (key, more = {}) => editorKeyAction(press(key, { metaKey: true, ...more }), MAC);
  assert.equal(cmd('p'), 'quickOpen');
  assert.equal(cmd('s'), 'save');
  assert.equal(cmd('w'), 'closeTab');
  assert.equal(cmd('e', { shiftKey: true }), 'explorer');
  assert.equal(cmd('f', { shiftKey: true }), 'search');
  assert.equal(cmd('o', { shiftKey: true }), 'outline');
  assert.equal(cmd('m', { shiftKey: true }), 'problems');
  assert.equal(cmd('b', { shiftKey: true }), 'build');
  assert.equal(cmd('F9'), 'check');
  // Check without the F-keys (a Mac keyboard sends media keys for them unless Fn is held).
  assert.equal(cmd('b'), 'check');
  // Save all: Command+Option+S, where Option turns the character into "ß" (the physical key counts).
  assert.equal(cmd('ß', { altKey: true, code: 'KeyS' }), 'saveAll');
  assert.equal(cmd('s', { altKey: true, code: 'KeyS' }), 'saveAll');
  // The Output: Control+` (Command+` switches the app's windows on a Mac).
  assert.equal(editorKeyAction(press('`', { ctrlKey: true, code: 'Backquote' }), MAC), 'output');
  assert.equal(cmd('`', { code: 'Backquote' }), null);
  // Control is not Command on a Mac: Control+P, Control+S, and Control+F9 do nothing here.
  for (const k of ['p', 's', 'w', 'F9', 'b']) assert.equal(editorKeyAction(press(k, { ctrlKey: true }), MAC), null, `Control+${k}`);
  // Command with Control or Option is not a plain Command shortcut.
  assert.equal(cmd('p', { ctrlKey: true }), null);
  assert.equal(cmd('p', { altKey: true }), null);
});

test('editorKeyAction on a Mac leaves the macOS keys alone: Command+H, Command+M, Command+Q, Command+comma, and Command+`', () => {
  for (const k of ['h', 'm', 'q', ',', '`', 'g']) assert.equal(editorKeyAction(press(k, { metaKey: true }), MAC), null, `Command+${k}`);
});

test('editorKeys: Windows labels unchanged; Mac labels have no Ctrl and use VS Code Mac keys', () => {
  const win = editorKeys(WIN);
  assert.deepEqual(
    Object.fromEntries(Object.entries(win).map(([k, v]) => [k, shortcutLabel(v, WIN)])),
    {
      goToFile: 'Ctrl+P', save: 'Ctrl+S', saveAll: 'Ctrl+Alt+S', closeTab: 'Ctrl+W', explorer: 'Ctrl+Shift+E', search: 'Ctrl+Shift+F',
      outline: 'Ctrl+Shift+O', problems: 'Ctrl+Shift+M', check: 'Ctrl+F9', build: 'Ctrl+Shift+B', output: 'Ctrl+`', find: 'Ctrl+F',
      replace: 'Ctrl+H', goToLine: 'Ctrl+G', definition: 'F12 or Ctrl+click', comment: 'Ctrl+/', tabFocus: 'Ctrl+M', deleteFile: 'Del',
    },
  );
  const mac = Object.fromEntries(Object.entries(editorKeys(MAC)).map(([k, v]) => [k, shortcutLabel(v, MAC)]));
  for (const [k, v] of Object.entries(mac)) assert.doesNotMatch(v, /\bCtrl\b/, `${k}: ${v}`);
  assert.equal(mac.goToFile, '⌘P');
  assert.equal(mac.save, '⌘S');
  assert.equal(mac.saveAll, '⌥⌘S');
  assert.equal(mac.closeTab, '⌘W');
  assert.equal(mac.search, '⇧⌘F');
  assert.equal(mac.problems, '⇧⌘M');
  assert.equal(mac.check, '⌘B or ⌘F9');
  assert.equal(mac.build, '⇧⌘B');
  assert.equal(mac.output, '⌃`');
  assert.equal(mac.replace, '⌥⌘F');
  assert.equal(mac.goToLine, '⌃G');
  assert.equal(mac.definition, 'F12 or ⌘-click');
  assert.equal(mac.comment, '⌘/');
  assert.equal(mac.tabFocus, '⌥⇧M');
  assert.equal(mac.deleteFile, '⌘⌫');
  // None of the Mac keys is Command+H, Command+M, Command+Q, or Command+comma.
  for (const v of Object.values(mac)) assert.doesNotMatch(v, /^⌘[HMQ,]$/, v);
});

test('Code Editor texts in both forms: the close question, the Welcome hint, and aria-keyshortcuts', () => {
  const ask = 'Your changes to this file will be lost. Press Cancel, then Save (Ctrl+S), to keep them.';
  assert.equal(shortcutLabel(ask, WIN), ask);
  assert.equal(shortcutLabel(ask, MAC), 'Your changes to this file will be lost. Press Cancel, then Save (⌘S), to keep them.');
  const leave = (mac) => shortcutLabel(`Leave the editor (${editorKeys(mac).tabFocus}: Tab moves the focus)`, mac);
  assert.equal(leave(WIN), 'Leave the editor (Ctrl+M: Tab moves the focus)');
  assert.equal(leave(MAC), 'Leave the editor (⌥⇧M: Tab moves the focus)');
  assert.equal(ariaShortcut(editorKeys(WIN).goToFile, WIN), 'Control+P');
  assert.equal(ariaShortcut(editorKeys(MAC).goToFile, MAC), 'Meta+P');
});

test('System words: Recycle Bin / Trash and Show in folder / Show in Finder', () => {
  assert.equal(osWord('trash', WIN), 'Recycle Bin');
  assert.equal(osWord('trash', MAC), 'Trash');
  assert.equal(showInFolderLabel(WIN), 'Show in folder');
  assert.equal(showInFolderLabel(MAC), 'Show in Finder');
});

// ---------------------------------------------------------------- POSIX paths in the editor

const ROOT = '/Users/Jo Smith/FTC Robot';
const JAVA = `${ROOT}/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Drive.java`;

test('POSIX paths: breadcrumb, Quick Open, and Problems paths use forward slashes and no drive letter', () => {
  assert.equal(relPath(ROOT, JAVA), 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Drive.java');
  assert.deepEqual(crumbParts(ROOT, JAVA), ['TeamCode', 'src', 'main', 'java', 'org', 'firstinspires', 'ftc', 'teamcode', 'Drive.java']);
  // A file outside the project: its whole path, without an empty part for the leading "/".
  assert.deepEqual(crumbParts(ROOT, '/Users/Jo Smith/notes/plan.md'), ['Users', 'Jo Smith', 'notes', 'plan.md']);
  // Windows stays as it was.
  assert.deepEqual(crumbParts('C:\\FTC', 'C:\\FTC\\TeamCode\\A.java'), ['TeamCode', 'A.java']);
  assert.deepEqual(crumbParts('C:\\FTC', 'D:\\notes\\a.md'), ['D:', 'notes', 'a.md']);
  assert.ok(fuzzyScore('drive', relPath(ROOT, JAVA)) != null);
  assert.ok(fuzzyScore('tcdrv', relPath(ROOT, JAVA)) != null);
});

test('POSIX paths: the package of a new Java file and of the open file', () => {
  assert.equal(packageOf(JAVA), 'org.firstinspires.ftc.teamcode');
  assert.equal(packageForPath(JAVA), 'org.firstinspires.ftc.teamcode');
  assert.equal(pdfDefaultPath(`${ROOT}/README.md`), `${ROOT}/README.pdf`);
});

test('javac and Kotlin messages from a Mac build (/Users/... paths, spaces included)', () => {
  const diags = parseJavacOutput([
    '> Task :TeamCode:compileDebugJavaWithJavac',
    `${JAVA}:12: error: cannot find symbol`,
    '        leftFrnt.setPower(1);',
    '        ^',
    '  symbol:   variable leftFrnt',
    '  location: class Drive',
    '/Users/jo/robot/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Arm.java:7: warning: [deprecation] old() in Arm has been deprecated',
    'e: file:///Users/Jo%20Smith/FTC%20Robot/TeamCode/src/main/kotlin/Lift.kt:3:9 Unresolved reference: lift',
    '1 error',
    'BUILD FAILED in 4s',
  ]);
  assert.deepEqual(diags, [
    { file: JAVA, line: 12, column: 9, severity: 'error', message: 'cannot find symbol\nsymbol: variable leftFrnt\nlocation: class Drive' },
    {
      file: '/Users/jo/robot/TeamCode/src/main/java/org/firstinspires/ftc/teamcode/Arm.java', line: 7, severity: 'warning',
      message: '[deprecation] old() in Arm has been deprecated',
    },
    { file: `${ROOT}/TeamCode/src/main/kotlin/Lift.kt`, line: 3, column: 9, severity: 'error', message: 'Unresolved reference: lift' },
  ]);
  // Code & Deploy's short summary under the console.
  assert.deepEqual(firstErrors([`${JAVA}:12: error: cannot find symbol`]), ['Drive.java:12: cannot find symbol']);
});

// ---------------------------------------------------------------- Markdown images and links on a Mac

test('resolvePath and localFileUrl with POSIX folders', () => {
  const dir = folderOf(`${ROOT}/README.md`);
  assert.equal(dir, ROOT);
  assert.equal(resolvePath(dir, 'docs/wiring.png'), `${ROOT}/docs/wiring.png`);
  assert.equal(resolvePath(dir, './docs/../img/a%20b.png'), `${ROOT}/img/a b.png`);
  assert.equal(resolvePath(`${ROOT}/docs`, '../../../../../etc/x.png'), '/etc/x.png');
  assert.equal(resolvePath(dir, '/Users/jo/pic.png'), '/Users/jo/pic.png');
  // A README written on Windows (backslashes) still resolves.
  assert.equal(resolvePath(dir, 'docs\\wiring.png'), `${ROOT}/docs/wiring.png`);
  assert.equal(localFileUrl(`${ROOT}/docs/a#1?.png`), 'kinetic-file://local/Users/Jo%20Smith/FTC%20Robot/docs/a%231%3F.png');
});

test('kinetic-file URLs from POSIX paths decode back to the same path in the main process (macOS and Linux)', () => {
  for (const p of [`${ROOT}/docs/wiring.png`, '/Users/jo/robot/docs/a#1?.png', '/Users/jö/Roboter/Bild 1.png', '/home/team/robot/x%41.png']) {
    for (const platform of ['darwin', 'linux']) assert.equal(localFileUrlPath(localFileUrl(p), platform), p, `${platform}: ${p}`);
  }
  // Windows drive paths, as before.
  assert.equal(localFileUrlPath(localFileUrl('C:\\FTC Robot\\docs\\a.png'), 'win32'), 'C:\\FTC Robot\\docs\\a.png');
  // Never a network path on Windows, and never a relative one.
  assert.equal(localFileUrlPath('kinetic-file://local//host/share/a.png', 'win32'), null);
  assert.equal(localFileUrlPath('kinetic-file://local/%2F%2Fhost/share/a.png', 'win32'), null);
  const posixUnc = localFileUrlPath('kinetic-file://local//host/share/a.png', 'darwin');
  assert.ok(posixUnc === null || !posixUnc.startsWith('//'), String(posixUnc));
  assert.throws(() => localFileUrlPath('kinetic-file://local/Users/x%E0.png', 'darwin'));
});

test('PDF export: the preview image URLs become file:/// URLs the PDF window accepts on a Mac', () => {
  const html = `<img src="${localFileUrl(`${ROOT}/docs/wiring.png`)}">`;
  const out = localUrlsToFileUrls(html, 'kinetic-file');
  assert.equal(out, '<img src="file:///Users/Jo%20Smith/FTC%20Robot/docs/wiring.png">');
  assert.equal(isLocalFileUrl('file:///Users/Jo%20Smith/FTC%20Robot/docs/wiring.png', 'darwin'), true);
  assert.equal(isLocalFileUrl('file://host/share/wiring.png', 'darwin'), false);
});

test('isSafeUrl and PURIFY_URI: POSIX absolute paths pass; //host, \\\\host, and file:// never do', () => {
  for (const v of ['/Users/jo/robot/docs/a.png', '/Users/Jo%20Smith/a.md', `${ROOT}/docs/a.png`, '/home/team/a.png'])
    assert.ok(PURIFY_URI.test(v.replace(/\s/g, '')) && isSafeUrl(v), v);
  for (const v of ['//host/share/a.png', '%2F%2Fhost/a.png', '\\\\host\\a.png', 'file:///Users/jo/a.png', 'file://host/a.png', 'kinetic-file://local/Users/jo/a.png'])
    assert.ok(!isSafeUrl(v), v);
  for (const v of ['//host/share/a.png', '\\\\host\\a.png', 'file:///Users/jo/a.png', 'file://host/a.png']) assert.ok(!PURIFY_URI.test(v), v);
});

test('renderMarkdown of a README in a POSIX project: image URLs the main process serves, links to POSIX paths', () => {
  const win = new JSDOM('<!doctype html><html><head></head><body></body></html>', { runScripts: 'dangerously' }).window;
  setDomWindow(win);
  try {
    const md = [
      '# Robot',
      '',
      '![Wiring](docs/wiring%20diagram.png)',
      '![Abs](/Users/jo/pic.png)',
      '![Share](//host/share/x.png)',
      '',
      '[Guide](docs/guide.md#setup) and [Up](../other/notes.md)',
    ].join('\n');
    const { html } = renderMarkdown(md, `${ROOT}/README.md`);
    const doc = new win.DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
    const srcs = Array.from(doc.querySelectorAll('img'), (i) => i.getAttribute('src'));
    assert.deepEqual(srcs.slice(0, 2), [
      'kinetic-file://local/Users/Jo%20Smith/FTC%20Robot/docs/wiring%20diagram.png',
      'kinetic-file://local/Users/jo/pic.png',
    ]);
    // The network path never gets a URL.
    assert.ok(srcs.slice(2).every((s) => s == null || !/host/.test(s)), JSON.stringify(srcs));
    for (const s of srcs.slice(0, 2)) assert.ok(localFileUrlPath(s, 'darwin')?.startsWith('/Users/'), s);
    const links = Array.from(doc.querySelectorAll('a[data-doc]'), (a) => [a.getAttribute('data-doc'), a.getAttribute('data-hash')]);
    assert.deepEqual(links, [
      [`${ROOT}/docs/guide.md`, 'setup'],
      ['/Users/Jo Smith/other/notes.md', null],
    ]);
  } finally {
    setDomWindow(null);
  }
});

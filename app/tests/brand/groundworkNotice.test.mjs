// The one-time note after the update to the Groundwork colors (lib/groundworkNotice.ts): an existing install on the
// default theme sees it once, with a button to Iris Ink; a new install, or one with another theme, never does.  The
// module imports the app's stores without extensions, so it is checked in its source.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveThemeSetting } from '../../src/lib/themeModel.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const src = read('src/lib/groundworkNotice.ts');

/** shouldShowGroundworkNotice, taken from the source and run as plain JavaScript. */
const body = /export function shouldShowGroundworkNotice\([^)]*\): boolean \{\s*return ([^;]+);\s*\}/.exec(src);
const shouldShow = new Function('s', `return ${body?.[1]};`);

test('it shows only for an existing install on the default theme that has not seen it', () => {
  assert.ok(body, 'shouldShowGroundworkNotice is one return');
  for (const shown of [false, true]) {
    for (const existingInstall of [false, true]) {
      for (const isDefault of [false, true]) {
        assert.equal(shouldShow({ shown, existingInstall, isDefault }), !shown && existingInstall && isDefault, JSON.stringify({ shown, existingInstall, isDefault }));
      }
    }
  }
  // the default theme: no setting, the Groundwork preset, and an old Iris team color; Iris Ink and the others are not
  assert.equal(resolveThemeSetting(undefined, undefined).isDefault, true);
  assert.equal(resolveThemeSetting({ preset: 'iris' }).isDefault, true);
  assert.equal(resolveThemeSetting(undefined, '#6b4a94').isDefault, true);
  assert.equal(resolveThemeSetting({ preset: 'ink' }).isDefault, false);
  assert.equal(resolveThemeSetting({ preset: 'teal' }).isDefault, false);
});

test('the note: its words, one info toast, the flag written first, and the button switches to Iris Ink', () => {
  assert.match(src, /GROUNDWORK_NOTICE_KEY = 'groundworkNotice'/);
  assert.match(src, /'Kinetic now uses the Groundwork colors\. Iris Ink, the purple look, is in Settings > Appearance\.'/);
  assert.match(src, /GROUNDWORK_NOTICE_ACTION = 'Use Iris Ink'/);
  assert.match(src, /notify\(GROUNDWORK_NOTICE_TEXT, 'info', \{/);
  assert.match(src, /commitThemeColors\(\{ \.\.\.setting, preset: 'ink' \}\)/);
  // written before the check, so it shows at most once whatever the answer
  assert.ok(src.indexOf('setAppSetting(GROUNDWORK_NOTICE_KEY, true)') < src.indexOf('if (!shouldShowGroundworkNotice('));
  // "existing install" is read from storage when the module loads, so main.tsx imports it before the app
  assert.match(src, /localStorage\.key\(i\)\?\.startsWith\('kinetic\.'\)/);
  const main = read('src/main.tsx');
  assert.ok(main.indexOf("from './lib/groundworkNotice'") < main.indexOf("import App from './App'"), 'imported before App');
  assert.match(main, /void showGroundworkNoticeOnce\(\);/);
});

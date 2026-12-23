// The widget list, its menus, and the empty Shot session use the app's line icons, never emoji.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const src = new URL('../src/', import.meta.url);
const read = (p) => readFileSync(new URL(p, src), 'utf8');
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25A0}-\u{27BF}\u{FE0F}]/u;

test('every widget names a line icon', () => {
  let n = 0;
  for (const dir of ['widgets/basic/', 'widgets/special/']) {
    for (const f of readdirSync(new URL(dir, src)).filter((x) => x.endsWith('.tsx'))) {
      for (const [, icon] of read(dir + f).matchAll(/\n {2}icon: '([^']+)',/g)) {
        n++;
        assert.doesNotMatch(icon, EMOJI, `${f}: ${icon}`);
      }
    }
  }
  assert.ok(n > 40);
  assert.match(read('dashboard/types.ts'), /icon\?: IconName;/);
});

test('the widget list and the empty Shot session draw icons', () => {
  assert.doesNotMatch(read('dashboard/WidgetGallery.tsx'), EMOJI);
  assert.match(read('pages/shooter/ShotSession.tsx'), /<Empty icon=\{<Icon name="crosshair" size=\{24\} \/>\} title="No shots recorded yet"/);
});
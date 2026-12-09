// Test Day check ids in a checklist (DIAGNOSTICS-SPEC §4.8 and its parse.ts row; item 11 S14): indented
// "<!-- kinetic-check: <id> -->" lines become ChecklistItem.checks, never land in the body, follow the same indentation
// rules as other item lines, and keep ids Kinetic does not know (the page flags them).  Every other parse result is
// unchanged.  Synthetic checklists only.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { parseChecklist, CHECK_LINE } = await import('../../src/pages/testday/parse.ts');
const { isAutoCheckId } = await import('../../src/pages/testday/autoChecks.ts');

const MD = [
  '# Pre-match',
  '',
  '## Power',
  '',
  '- [ ] **1.1** Battery at rest: ____ V',
  '  <!-- kinetic-check: battery-rest -->',
  '  You should see: 12.6 V or more.',
  '  > **STOP** if it is below 12.0 V.',
  '- [ ] **1.2** Hubs respond and match',
  '    <!-- kinetic-check: hubs-responding -->',
  '  <!--kinetic-check:hub-voltage-match-->',
  '  <!-- KINETIC-CHECK: hub-firmware -->',
  '  <!-- kinetic-check: hubs-responding -->',
  '- [ ] **1.3** Grounding strap fitted',
  '',
].join('\n');

test('indented check lines become the item checks, in order, each once', () => {
  const list = parseChecklist(MD);
  const [a, b, c] = list.items;
  assert.deepEqual(a.checks, ['battery-rest']);
  assert.deepEqual(b.checks, ['hubs-responding', 'hub-voltage-match', 'hub-firmware']);
  assert.deepEqual(c.checks, [], 'an item without check lines has an empty list');
  for (const item of list.items) for (const id of item.checks) assert.ok(isAutoCheckId(id), id);
});

test('check lines never land in the body, the callouts, or the blank count', () => {
  const list = parseChecklist(MD);
  const [a, b] = list.items;
  assert.deepEqual(a.body, ['You should see: 12.6 V or more.']);
  assert.deepEqual(a.callouts, ['**STOP** if it is below 12.0 V.']);
  assert.equal(a.blanks, 1);
  assert.deepEqual(b.body, []);
  for (const block of list.blocks) if (block.kind === 'text') assert.doesNotMatch(block.markdown, /kinetic-check/);
});

test('every other parse result is the same as without the check lines', () => {
  const plain = MD.split('\n')
    .filter((l) => !/kinetic-check/i.test(l))
    .join('\n');
  const strip = (list) => ({ ...list, items: list.items.map(({ checks, ...rest }) => rest), blocks: list.blocks.map(({ checks, ...rest }) => rest) });
  assert.deepEqual(strip(parseChecklist(MD)), strip(parseChecklist(plain)));
  assert.equal(parseChecklist(MD).title, 'Pre-match');
});

test('indentation: a check line at the left margin or after a blank line is not the item’s (kept as text, as before)', () => {
  const md = ['- [ ] Battery', '<!-- kinetic-check: battery-rest -->', '- [ ] Hubs', '', '  <!-- kinetic-check: hub-firmware -->', ''].join('\n');
  const list = parseChecklist(md);
  assert.deepEqual(list.items[0].checks, []);
  assert.deepEqual(list.items[1].checks, []);
  const texts = list.blocks.filter((b) => b.kind === 'text').map((b) => b.markdown);
  assert.ok(texts.some((t) => t.includes('kinetic-check: battery-rest')));
  assert.ok(texts.some((t) => t.includes('kinetic-check: hub-firmware')));
  // one space is not an indent (the same rule as body lines), and a tab-indented line counts at two or more
  assert.deepEqual(parseChecklist('- [ ] A\n <!-- kinetic-check: versions -->\n').items[0].checks, []);
  assert.deepEqual(parseChecklist('- [ ] A\n\t\t<!-- kinetic-check: versions -->\n').items[0].checks, ['versions']);
});

test('ids Kinetic does not know are kept for the page to flag; a malformed comment stays a body line', () => {
  const md = ['- [ ] A', '  <!-- kinetic-check: battery-rset -->', '  <!-- kinetic-check: future.check_2 -->', '  <!-- kinetic-check: -->', '  <!-- a note -->', ''].join('\n');
  const [item] = parseChecklist(md).items;
  assert.deepEqual(item.checks, ['battery-rset', 'future.check_2']);
  assert.ok(!isAutoCheckId('battery-rset'));
  assert.deepEqual(item.body, ['<!-- kinetic-check: -->', '<!-- a note -->']);
});

test('the check line pattern: one id word, spaces optional, any case for the key', () => {
  assert.equal(CHECK_LINE.exec('<!-- kinetic-check: rc-name -->')[1], 'rc-name');
  assert.equal(CHECK_LINE.exec('<!--kinetic-check:rc-name-->')[1], 'rc-name');
  assert.equal(CHECK_LINE.exec('<!-- Kinetic-Check: rc-name -->')[1], 'rc-name');
  assert.equal(CHECK_LINE.exec('<!-- kinetic-check: rc-name versions -->'), null, 'one id per line');
  assert.equal(CHECK_LINE.exec('text <!-- kinetic-check: rc-name -->'), null, 'the whole line is the comment');
  assert.equal(CHECK_LINE.exec('<!-- kinetic-check: -rc -->'), null);
});

// Unit tests for the changelog step of `npm run version:set` (scripts/changelog-section.mjs).
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withVersionSection } from '../scripts/changelog-section.mjs';

const intro = '# Changelog\n\nWhat changed.\n\n';

test('renames the Unreleased heading to the version and keeps its bullets', () => {
  const before = `${intro}## Unreleased\n\n- New page.\n- A fix.\n\n## 1.1.0\n\n- Old.\n`;
  assert.equal(withVersionSection(before, '1.2.0'), `${intro}## 1.2.0\n\n- New page.\n- A fix.\n\n## 1.1.0\n\n- Old.\n`);
});

test('renames an Unreleased heading with Windows line endings', () => {
  const before = `# Changelog\r\n\r\n## Unreleased\r\n\r\n- New page.\r\n`;
  assert.equal(withVersionSection(before, '1.2.0'), `# Changelog\r\n\r\n## 1.2.0\r\n\r\n- New page.\r\n`);
});

test('without an Unreleased heading, adds a placeholder section before the first one', () => {
  const out = withVersionSection(`${intro}## 1.1.0\n\n- Old.\n`, '1.2.0');
  assert.ok(out.startsWith(`${intro}## 1.2.0 (unreleased)\n\n- Describe`));
  assert.ok(out.endsWith('## 1.1.0\n\n- Old.\n'));
});

test('leaves a changelog that already has the version alone', () => {
  const before = `${intro}## Unreleased\n\n- Next.\n\n## 1.2.0\n\n- Done.\n`;
  assert.equal(withVersionSection(before, '1.2.0'), before);
  assert.notEqual(withVersionSection(before, '1.2.1'), before);
});

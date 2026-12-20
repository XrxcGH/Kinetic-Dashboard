// The installer names Groundwork Robotics as its publisher (Windows CompanyName and the uninstall entry's Publisher
// come from package.json's author), while the copyright stays Eric Dean's, matching LICENSE and NOTICE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const notice = readFileSync(new URL('../../NOTICE', import.meta.url), 'utf8');

test('the installer publisher is Groundwork Robotics', () => {
  assert.equal(pkg.author, 'Groundwork Robotics');
});

test('the copyright stays Eric Dean, as in NOTICE', () => {
  assert.equal(pkg.build.copyright, 'Copyright © 2026 Eric Dean');
  assert.match(notice, /Copyright 2026 Eric Dean/);
});

// The OpMode controls' step number sits on the Start, INIT, and Stop buttons. A filled disc tinted with the text color
// lightened the light theme's Start button under the number below AA (4.01:1), so the number is drawn in a ring and
// keeps the button's own contrast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/widgets/basic/basic.css', import.meta.url), 'utf8');

test('the OpMode step number is a ring with no filled background', () => {
  const rule = css.match(/\n\.bw-op-step \{([^}]*)\}/);
  assert.ok(rule, '.bw-op-step rule');
  assert.doesNotMatch(rule[1], /background\s*:/);
  assert.match(rule[1], /box-shadow:\s*inset 0 0 0 1\.5px/);
});

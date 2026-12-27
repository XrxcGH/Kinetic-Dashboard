// Project settings > Constraints: the "Effective turning radius" row and its drivetrain hint, and the
// Auto Builder button on the Autos & Field Planned route card.  The hints must describe what
// physicalLimits computes for each drivetrain.  The components are .tsx (no JSX in node --test), so the wiring is
// checked in their source.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultProject, physicalLimits } from '../../src/autobuilder/model.ts';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const read = (rel) => readFileSync(join(src, rel), 'utf8');

/** The RADIUS_HINT table in projectSettings/ConstraintsTab.tsx, as { drivetrain: hint }. */
function radiusHints() {
  const text = read('autobuilder/panels/projectSettings/ConstraintsTab.tsx');
  const block = /const RADIUS_HINT: Record<DrivetrainType, string> = \{([\s\S]*?)\};/.exec(text);
  assert.ok(block, 'RADIUS_HINT is defined');
  return Object.fromEntries([...block[1].matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1], m[2]]));
}

test('effective turning radius: each drivetrain hint matches physicalLimits', () => {
  const hints = radiusHints();
  assert.deepEqual(Object.keys(hints).sort(), ['mecanum', 'swerve', 'tank', 'xdrive']);
  const tw = 12;
  const wb = 16;
  const radius = (drivetrain) => {
    const p = defaultProject();
    p.robot = { ...p.robot, drivetrain, trackWidthIn: tw, wheelbaseIn: wb };
    return physicalLimits(p).radiusIn;
  };
  const expected = {
    'Half the track width plus half the wheelbase': tw / 2 + wb / 2,
    'From the center to a wheel': Math.hypot(tw / 2, wb / 2),
    'Half the track width': tw / 2,
  };
  for (const [dt, hint] of Object.entries(hints)) {
    assert.ok(hint in expected, `${dt}: unknown hint "${hint}"`);
    assert.ok(Math.abs(radius(dt) - expected[hint]) < 1e-9, `${dt}: ${radius(dt)} vs ${expected[hint]} (${hint})`);
  }
});

test('effective turning radius: the Constraints tab label and hint', () => {
  const text = read('autobuilder/panels/projectSettings/ConstraintsTab.tsx');
  assert.match(text, /<dt>Effective turning radius<\/dt>/);
  assert.doesNotMatch(text, /<dt>Turning radius<\/dt>/);
  assert.match(text, /radiusHintText\(project\.robot\.drivetrain\)/);
});

test('Autos & Field: the Planned route card opens the Auto Builder', () => {
  const text = read('pages/AutosPage.tsx');
  const card = /<PanelCard\s+icon="list"\s+title="Planned route"[\s\S]*?<RouteSteps \/>/.exec(text);
  assert.ok(card, 'Planned route card found');
  assert.match(card[0], /label="Auto Builder"/);
  assert.match(card[0], /showLabel/);
  assert.match(card[0], /onClick=\{\(\) => navigate\('autobuilder'\)\}/);
});

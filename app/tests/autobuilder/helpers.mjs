// Shared by the cross-language fixture tests (fixtures.test.mjs, timeline-fixture.test.mjs): the fixture folder and
// the shared tolerance |a − b| <= 1e-6 · max(1, |b|).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrapDeg } from '../../src/autobuilder/math/trajectory.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** The one copy of the fixtures, shared with the Java tests. */
export const DIR = join(here, '..', '..', '..', 'robot', 'test', 'fixtures', 'auto');
export const EXP = join(DIR, 'expected');
export const TOL = 1e-6;

export const readText = (f) => readFileSync(join(DIR, f), 'utf8');

export function near(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b}`);
}
export function nearDeg(a, b, what) {
  assert.ok(Number.isFinite(a) && Math.abs(wrapDeg(a - b)) <= TOL * Math.max(1, Math.abs(b)), `${what}: TS ${a} vs Java ${b} (deg)`);
}

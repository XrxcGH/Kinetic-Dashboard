// Dev-only hook for the UI audit (item 7c plan S26; scripts/ui-audit/audit.mjs, the accuracyTest entry of
// VISION_TOOL_VISITS).  Loaded only in dev builds (AccuracyTest.tsx imports it behind import.meta.env.DEV) and only
// registered while the audit runs (globalThis.__kineticAudit).  window.__kineticAccuracyTestSeed() opens the accuracy
// test on the DECODE layout (its goal tags have published field poses, which the default season's layout may not) and
// fills its marks with made-up frames (tuning/visionAccuracy.ts syntheticFrames: a small bias, noise that grows
// with distance, and a few dropouts; the last mark gets too few samples), so the audit can lay out the results table and
// the suggestion in every window size and theme.  Nothing moves the robot and nothing is written.
import { MIN_SAMPLES, syntheticFrames, type FrameSample, type Mark } from '../../tuning/visionAccuracy';
import { seedAccuracyTest } from './AccuracyTest';

function seedFrames(marks: readonly Mark[]): Record<string, FrameSample[]> {
  const out: Record<string, FrameSample[]> = {};
  marks.forEach((m, i) => {
    const last = i === marks.length - 1 && marks.length > 1;
    out[m.id] = last ? syntheticFrames(m, MIN_SAMPLES * 2, i + 1, 2).slice(0, MIN_SAMPLES + 1) : syntheticFrames(m, 30, i + 1, i % 3 === 2 ? 6 : 0);
  });
  return out;
}

/** Opens the accuracy test with made-up results (the dialog applies them to its marks). */
function seed(): string {
  seedAccuracyTest({ layoutId: 'decode', frames: seedFrames });
  return 'seeded';
}

const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticAccuracyTestSeed?: () => string };
if (G.__kineticAudit) G.__kineticAccuracyTestSeed = seed;

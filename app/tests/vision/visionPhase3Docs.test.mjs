// VISION Phase 3 docs (item 11 S39, V33; PS3 amendment R40, R41, R42): docs/vision.md, docs/logs-replay.md,
// docs/changelog.md, and robot/README.md describe what the vision train ships, in the words and numbers the code uses.
// - The links themselves (files and headings) are docsRelativeLinks.test.mjs's check.
// - The Tools card order, the calibration file name, the Accuracy test's kd default, span, and CSV columns, the
//   what-if's chi-square choices, and the simulator's --odometry-error presets match the code.
// - No typical fitted kd is promised (no bench check yet), and S35 (reading a Limelight's calibration) is a
//   "Not in this version" note, since the V2(e) hardware step is open (plan S63).
// Run: npm test   (node --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calibrationFileName } from '../../src/pages/vision/calibrationCheckModel.ts';
import { CHI_SQUARE_CHOICES } from '../../src/pages/logs/fusionReplayModel.ts';
import { CSV_SUGGESTION_COLUMNS, ESTIMATOR_KD_IN2, FIT_MIN_SPAN_IN } from '../../src/tuning/visionAccuracy.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');
const vision = read('docs/vision.md');
const logs = read('docs/logs-replay.md');
const changelog = read('docs/changelog.md');
const robotReadme = read('robot/README.md');

/** The text of a "## " section (heading line included), up to the next "## " heading. */
function section(text, heading) {
  const at = text.indexOf(`\n## ${heading}\n`);
  assert.ok(at >= 0, `a "## ${heading}" section`);
  const end = text.indexOf('\n## ', at + 4);
  return text.slice(at + 1, end < 0 ? undefined : end);
}

// ---------------------------------------------------------------------------------------------- vision.md

test('the Vision guide lists the Tools in the order the Tools card shows them', () => {
  const tools = read('app/src/pages/vision/tools.ts');
  const list = /export const VISION_TOOLS[^=]*= \[([\s\S]*?)\];/.exec(tools);
  assert.ok(list, 'VISION_TOOLS in tools.ts');
  const labels = [...list[1].matchAll(/\.\.\.([A-Z_]+_TOOL)\b/g)].map(([, name]) => {
    const file = /import \{[^}]*\b(\w+)\b[^}]*\} from '\.\/(\w+)'/g;
    for (const imp of tools.matchAll(file)) {
      if (!imp[0].includes(name)) continue;
      const src = read(`app/src/pages/vision/${imp[2]}.tsx`);
      const m = new RegExp(`export const ${name} = \\{[\\s\\S]*?label: '([^']+)'`).exec(src);
      assert.ok(m, `${name}'s label`);
      return m[1];
    }
    assert.fail(`no import for ${name}`);
  });
  assert.equal(labels.length, 6);
  const toolsSection = section(vision, 'Tools');
  const named = [...toolsSection.matchAll(/\*\*([^*]+)\*\*|\[([^\]]+)\]\(#/g)].map((m) => m[1] ?? m[2]).filter((t) => labels.includes(t));
  assert.deepEqual(named, labels, 'the "## Tools" section names each tool in order');
  const row = vision.split('\n').find((l) => l.startsWith('| **Tools** |'));
  assert.deepEqual([...row.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]).filter((t) => labels.includes(t)), labels, 'the Vision page table row');
  for (const heading of ['Frame runs', 'Calibration check']) assert.match(vision, new RegExp(`^## ${heading}$`, 'm'));
});

test('frame runs: the export folder and files, and the unchecked VisionBench open', () => {
  const s = section(vision, 'Frame runs');
  for (const want of ['**Export for VisionBench**', '`kinetic-frame-run.json`', '`README.txt`', '`frame-001.png`', '**n/a**', 'up to 30']) {
    assert.ok(s.includes(want), want);
  }
  assert.match(s, /1 to 50 frames/);
  assert.match(s, /Opening the export in VisionBench has not been checked yet\./);
});

test('calibration check: the saved file name matches the code, and the hub upload is not yet checked', () => {
  assert.equal(calibrationFileName({ widthPx: 640, heightPx: 480 }, { vid: '0x046D', pid: '0x0825' }), 'webcam-calibration-0x046d-0x0825-640x480.xml');
  const s = section(vision, 'Calibration check');
  assert.ok(s.includes('`webcam-calibration-<vid>-<pid>-<w>x<h>.xml`'));
  assert.match(s, /Manage page/);
  assert.match(s, /have not been checked on a Control Hub yet/);
  assert.match(s, /578\.272/);
  for (const check of ['Values', 'Reprojection error', 'Field of view', 'Principal point', 'Aspect (fx / fy)', 'SDK default']) {
    assert.ok(s.includes(`| **${check}** |`), check);
  }
  assert.doesNotMatch(vision, /Read from the Limelight/, 'S35 is not built');
  const not = section(vision, 'Not in this version');
  assert.match(not, /Reading a Limelight's calibration into the calibration check/);
  assert.doesNotMatch(not, /A calibration check for a camera/);
});

test('accuracy test: the fitted distance scale, its Java line, and the kd_source column, with no typical kd', () => {
  const s = section(vision, 'Accuracy test');
  assert.ok(s.includes('`distanceScaleIn2(...)`'));
  assert.ok(s.includes(`${FIT_MIN_SPAN_IN} inches`), 'the span the fit needs');
  assert.deepEqual(CSV_SUGGESTION_COLUMNS.slice(-2), ['kd_in2', 'kd_source']);
  assert.ok(s.includes('`kd_in2` and `kd_source`'));
  assert.ok(s.includes('`fit`') && s.includes('`default`'));
  const kd = `${ESTIMATOR_KD_IN2.toLocaleString('en-US')} in²`;
  assert.ok(s.includes(kd), 'the default kd');
  const numbers = [...s.matchAll(/([\d,]+) in²/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(numbers)], [ESTIMATOR_KD_IN2.toLocaleString('en-US')], 'no typical fitted kd before a bench check');
});

test('the Vision guide links the vision-driven mechanisms guide, the range sensor section, and the what-if', () => {
  assert.ok(vision.split('\n')[2].includes('](vision-mechanisms.md)'), 'the intro links the guide');
  assert.match(vision, /^## Range sensors$/m);
  assert.ok(section(vision, 'Fusing vision with odometry').includes('](logs-replay.md#vision-fusion-what-if)'));
  assert.ok(section(vision, 'Try it with no robot').includes('`--odometry-error typical`'));
});

// ---------------------------------------------------------------------------------------------- logs-replay.md

test('the what-if section names the chi-square choices, the app-only gate, and the sim-only NEES', () => {
  const s = section(logs, 'Vision fusion what-if');
  for (const c of CHI_SQUARE_CHOICES) assert.ok(s.includes(`**${c.label}**`), c.label);
  assert.match(s, /runs only in the app/);
  assert.match(s, /\*\*NEES\*\* \(simulator recordings only\)/);
  assert.match(s, /About 3 is right/);
  for (const label of ['**Open the what-if**', '**Reset to starting settings**', '**More settings**', '**By JUMP recovery**']) {
    assert.ok(s.includes(label), label);
  }
});

// ---------------------------------------------------------------------------------------------- robot/README.md

test('robot/README.md gives the --odometry-error flag with the presets the simulator takes', () => {
  const model = read('robot/sim/src/com/kinetic/sim/physics/OdometryErrorModel.java');
  const ids = [...model.matchAll(/new Preset\("(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['off', 'calibrated', 'typical', 'rough']);
  assert.ok(robotReadme.includes(`\`--odometry-error ${ids.join('|')}\` (default \`off\`)`));
  assert.match(robotReadme, /run-sim\.ps1 --odometry-error typical/);
  assert.match(robotReadme, /The presets are estimates,\s+not measurements/);
});

// ---------------------------------------------------------------------------------------------- changelog.md

test('the changelog has one Unreleased section, first, covering the vision train', () => {
  assert.equal((changelog.match(/^## Unreleased$/gm) ?? []).length, 1);
  assert.match(changelog, /^## Unreleased$/m);
  assert.ok(changelog.indexOf('\n## Unreleased\n') < changelog.indexOf('\n## 1.'), 'above the released sections');
  const s = section(changelog, 'Unreleased');
  for (const want of ['**Frame runs**', '**Calibration check**', '`distanceScaleIn2`', '`kd_source`', '**Vision fusion what-if**', '`KineticRangeSensor`', '`--odometry-error', '**Vision-driven mechanisms**']) {
    assert.ok(s.includes(want), want);
  }
});

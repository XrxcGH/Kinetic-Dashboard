// The "Pre-match self-check" starter checklist (DIAGNOSTICS-SPEC §4.8, item 11 S16): the steps Kinetic can check from
// the live robot, each with its indented "<!-- kinetic-check: <id> -->" line (the ids of autoChecks.ts, so Test Day shows
// a suggestion chip on it), then the steps only the Driver Station or a look at the robot can answer, and last the
// "Kinetic competition mode is on" step, which Test Day's toolbar opens in Settings.  Generated text for any team: it
// names no team, robot, OpMode, or device, and has no quotes, bold names, or code spans (those would link a step to an
// OpMode or a telemetry line).  Pure: its only runtime import is robot/powerLimits.ts (no imports), so node tests load it
// as it is, and the step text quotes the same limits the checks use.
import type { AutoCheckId } from './autoChecks.ts';
import { BATTERY_WARN, HUB_FIRMWARE_FLOOR, HUB_GAP_V } from '../../robot/powerLimits.ts';
import { stampMarkdownTag, type FileTag } from '../../../shared/fileTag.ts';

/** The title of the self-check (its first heading, which Test Day shows and keys an unsaved session by). */
export const SELF_CHECK_TITLE = 'Pre-match self-check';

/** The step that turns on competition mode: Test Day shows an "Open competition mode" button for a checklist that has one. */
export const COMPETITION_STEP = 'Kinetic competition mode is on';
/** A checklist step about Kinetic's competition mode (any wording that names it). */
export const COMPETITION_STEP_RE = /\bcompetition mode\b/i;

/** One step Kinetic suggests a result for: the step's text and the check that reads it. */
interface AutoStep {
  text: string;
  check: AutoCheckId;
}

/** The auto-checked steps, in the §4.8 table's order (one per check id). */
const AUTO_STEPS: readonly AutoStep[] = [
  { check: 'battery-rest', text: `The battery reads ${BATTERY_WARN} V or more at rest, with no OpMode running` },
  { check: 'versions', text: 'The SDK and Robot Controller (RC) app versions are known, and meet the season minimums when the season pack sets them' },
  { check: 'rc-name', text: 'The Robot Controller name is your team number followed by -RC, the way Self-Inspect expects it' },
  { check: 'config-name', text: 'The active configuration is the one your code is written for' },
  { check: 'device-names', text: 'Every device has the name the code expects (Hardware page, Name check)' },
  { check: 'hubs-responding', text: 'Every hub reports, and none is shown as not responding' },
  { check: 'hub-firmware', text: `Every hub runs the same firmware, version ${HUB_FIRMWARE_FLOOR} or newer (update with REV Hardware Client 2)` },
  { check: 'hub-voltage-match', text: `The hub input voltages are within ${HUB_GAP_V} V of each other at rest` },
  { check: 'hub-warnings', text: 'No hub warnings are showing' },
  { check: 'bulk-caching', text: 'The bulk read mode of each hub is the one your code sets' },
  { check: 'no-faults', text: 'No brownout, over-current, or other fault was seen this session' },
  { check: 'robot-check', text: 'The Robot check on the Hardware page passed this session' },
];

/** The Driver Station steps (Kinetic cannot see the Driver Station), in the §4.8 order. */
const DRIVER_STATION_STEPS: readonly string[] = [
  'Self-Inspect on the Driver Station shows no red or orange items in the Driver Station and Robot Controller reports',
  'The Driver Station shows a 5 GHz channel: ____ (skip this step when the hub is mounted inside metal)',
  'At the far end of the field, the Driver Station signal view shows -67 dBm or better (Control Hub only)',
  'The Robot Controller password is not the default one',
  'Self-Inspect shows Yes for Matches DS Version',
  'The Driver Hub is charged',
];

/** The robot steps a team checks by looking, in the §4.8 order. */
const ROBOT_STEPS: readonly string[] = [
  'A camera, if the robot has one, is plugged into the USB 3.0 port',
  'The grounding strap is fitted',
  'No bare connector is within 10 mm of the frame',
  'The XT30 plugs are tight on every hub',
];

/** The check ids the self-check names, in order (each one is an id of autoChecks.ts AUTO_CHECK_IDS). */
export const SELF_CHECK_IDS: readonly AutoCheckId[] = AUTO_STEPS.map((s) => s.check);

/**
 * The Pre-match self-check as Markdown: Kinetic's checks (each step with its check comment), the Driver Station steps,
 * the robot steps, and last the competition mode step.  The team edits it and saves it in their project's docs folder.
 * `tag`: the file's program and platform tag line (item 12 plan P19), added only when it is not FTC's.
 */
export function selfCheckChecklist(tag?: Partial<FileTag> | null): string {
  const step = (n: number, i: number, text: string) => `- [ ] **${n}.${i + 1}** ${text}`;
  const lines: string[] = [
    `# ${SELF_CHECK_TITLE}`,
    '',
    'A starter checklist from Kinetic for the minutes before a match. On the steps it can check from the live robot,',
    'Kinetic suggests a result: press Accept to keep it. The other steps are answered on the Driver Station or by looking',
    'at the robot. Steps are "- [ ]" lines; "____" is a blank to fill in.',
    '',
    '## 1. Kinetic checks',
    '',
  ];
  AUTO_STEPS.forEach((s, i) => lines.push(step(1, i, s.text), `  <!-- kinetic-check: ${s.check} -->`));
  lines.push('', '## 2. Driver Station', '');
  DRIVER_STATION_STEPS.forEach((t, i) => lines.push(step(2, i, t)));
  lines.push('', '## 3. Robot', '');
  ROBOT_STEPS.forEach((t, i) => lines.push(step(3, i, t)));
  lines.push(
    '',
    '## 4. Last step',
    '',
    step(4, 0, COMPETITION_STEP),
    '  Use the Open competition mode button in the toolbar. Once it is on, Kinetic disconnects from the robot by design.',
    '',
  );
  return stampMarkdownTag(lines.join('\n'), tag);
}

// The starter checklist Test Day offers when the project has none, and how it finds a checklist by itself.
import { DEVICE_TESTER_OPMODE, DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE, type OpModeInfo } from '@shared/protocol';

/** Kinetic's own tool OpModes: never listed as the team's OpModes to run. */
const KINETIC_TOOL_OPMODES = new Set<string>([DEVICE_TESTER_OPMODE, DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE]);

/** Checklist file names Test Day opens by itself from the project's docs folder (the first one found). */
export const AUTO_NAMES = ['TEST_DAY.md', 'TEST-DAY.md', 'test_day.md', 'test-day.md'];
/** The starter's practice match step (Test Day's Practice Match button looks for a step that names a practice match). */
export const PRACTICE_MATCH_STEP = 'Run a full practice match on the Practice Match page';
/** A checklist step that is about a practice match (any wording that names one). */
export const PRACTICE_STEP_RE = /\bpractice match\b/i;
/** A checklist has at least one "- [ ]" (or "* [ ]") box. */
export const HAS_BOX = /^\s*[-*+]\s+\[[ xX]\]\s/m;

/**
 * A generic starter checklist for any robot.  With a live robot it names the real OpModes (in quotes, so each step
 * gets Run buttons) and the active configuration; without one it uses placeholders the team edits.
 */
export function starterChecklist(opModes: OpModeInfo[], configName: string | undefined): string {
  const user = opModes.filter((o) => o.flavor !== 'SYSTEM' && !o.name.startsWith('$') && !KINETIC_TOOL_OPMODES.has(o.name));
  const tele = user.filter((o) => o.flavor === 'TELEOP');
  const autos = user.filter((o) => o.flavor === 'AUTONOMOUS');
  const q = (o: OpModeInfo) => `"${o.name}"`;
  const lines: string[] = [
    '# Test day checklist',
    '',
    'A starter checklist from Kinetic. Edit it to fit your robot: add a step for each mechanism, and write OpMode names in quotes',
    '(like "TeleOp") so Test Day shows buttons to run them. Steps are "- [ ]" lines; "____" is a blank to fill in.',
    '',
    '## 1. Before power-on',
    '',
    '- [ ] **1.1** The battery is charged: ____ V (12.6 V or more is good)',
    '- [ ] **1.2** Wires, connectors, and the battery strap are secure, and nothing rubs on a moving part',
    '- [ ] **1.3** The robot is on blocks or has room to move, and everyone knows who presses STOP',
    '',
    '## 2. Connect',
    '',
    `- [ ] **2.1** The Driver Station and the Control Hub are paired, and the active configuration is ${configName ? `**${configName}**` : '____'}`,
    '- [ ] **2.2** Every device has the name the code expects (Hardware page, Name check)',
    '  > **STOP** if a name is wrong: fix the configuration before you drive.',
    '',
    '## 3. Drive',
    '',
    tele.length
      ? `- [ ] **3.1** Run ${q(tele[0])} and drive forward, back, left, and right slowly: every wheel turns the right way`
      : '- [ ] **3.1** Run your TeleOp and drive forward, back, left, and right slowly: every wheel turns the right way',
    '- [ ] **3.2** Turn in place both ways: the heading changes the right way',
    '- [ ] **3.3** STOP works from the Driver Station and from Kinetic',
    '- [ ] **3.4** Drive tuned this battery set: yes or no ____ (Drive Tuning page)',
    '',
    '## 4. Mechanisms',
    '',
    '- [ ] **4.1** Mechanism ____ moves through its whole range without binding',
    '- [ ] **4.2** Mechanism ____ moves through its whole range without binding',
    '',
    '## 5. Autonomous',
    '',
  ];
  if (autos.length) {
    autos.slice(0, 8).forEach((o, i) => {
      lines.push(`- [ ] **5.${i + 1}** Place the robot at the start pose of ${q(o)}, INIT, then START: it finishes and parks. Result: ____`);
    });
  } else {
    lines.push('- [ ] **5.1** Place the robot at the start pose, INIT your autonomous, then START: it finishes and parks. Result: ____');
  }
  const others = tele.slice(1, 9);
  if (others.length) {
    lines.push('', '## 6. Other OpModes', '');
    others.forEach((o, i) => lines.push(`- [ ] **6.${i + 1}** Run ${q(o)}: it starts, runs, and stops without errors`));
  }
  // The Practice Match page: the toolbar button opens it for this step, and saving the match attaches its summary here.
  const pm = others.length ? 7 : 6;
  lines.push(
    '',
    `## ${pm}. Practice match`,
    '',
    `- [ ] **${pm}.1** ${PRACTICE_MATCH_STEP}. Total: ____ points`,
    '  Use the Practice Match button in the toolbar; when the match is saved, its summary is attached to this step.',
  );
  const n = pm + 1;
  lines.push(
    '',
    `## ${n}. Wrap up`,
    '',
    `- [ ] **${n}.1** Battery at the end: ____ V`,
    `- [ ] **${n}.2** Notes for the next session are written down, and the report is exported`,
    '',
  );
  return lines.join('\n');
}

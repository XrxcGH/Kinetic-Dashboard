// The starter checklists Test Day offers (the generic test day one and the mechanism bring-up one), how it finds a
// checklist by itself, and the evidence the Mechanism checks card adds to a step (MECHANISM-TOOLS-SPEC §4.5: the check
// report and the final gains).  Pure: no React, so the tests run it as it is.
import { DEVICE_TESTER_OPMODE, DRIVE_TUNING_OPMODE, MECHANISM_TUNING_OPMODE, type OpModeInfo } from '@shared/protocol';
import { GAIN_KEYS, MECHANISM_TYPE_LABELS, UNIT_NAMES, isPositionType, toV2 } from '../../mechanisms/types';
import type { AnyKineticMechanism, GainKey, GainSource, MechanismType } from '../../mechanisms/types';
import { CHECK_LABELS, readChecks, type CheckLine } from '../../mechanisms/mechanismStore';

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
    '- [ ] **1.3** The robot is on blocks or has room to move, and you know how to stop the robot (practice it once)',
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

// ------------------------------------------------------------------------------------------------ mechanism bring-up

/** The built-in starters, in the order the welcome screen offers them, with the file each is saved as in docs/. */
export const STARTERS = [
  { id: 'testday', label: 'Test day', file: AUTO_NAMES[0] },
  { id: 'mechanisms', label: 'Mechanism bring-up', file: 'MECHANISM_BRING_UP.md' },
  { id: 'selfCheck', label: 'Pre-match self-check', file: 'PRE_MATCH_SELF_CHECK.md' },
] as const;
export type StarterId = (typeof STARTERS)[number]['id'];
export const starterFile = (id: StarterId): string => STARTERS.find((s) => s.id === id)?.file ?? AUTO_NAMES[0];

/** A checklist step that is about the mechanism checks (the Mechanism checks card adds its report to it). */
export const MECH_CHECKS_STEP_RE = /\bmechanism checks\b/i;

/** A mechanism the bring-up starter writes a section for (the project's set-up mechanisms). */
export interface BringUpMechanism {
  name: string;
  type: MechanismType;
  /** The values of its last mechanism checks run (the Mechanism checks card's report), when there is one. */
  checks?: unknown;
}

/**
 * The two blanks of a mechanism checks step ("____ passed, ____ failed") from a checks report's values, or null when
 * the report has no checks.  Warnings are not failures: the passed blank says how many of them passed with a warning.
 */
export function checksBlanks(values: unknown): [string, string] | null {
  const c = readChecks(values);
  if (!c.lines.length) return null;
  const passed = c.passed + c.warnings;
  return [c.warnings ? `${passed} (${c.warnings} with ${c.warnings === 1 ? 'a warning' : 'warnings'})` : String(passed), String(c.failed)];
}

/** A mechanism checks step's text with its two blanks filled from a report (unchanged without a report or blanks). */
export function fillChecksStep(text: string, values: unknown): string {
  const b = checksBlanks(values);
  if (!b || !/____ passed, ____ failed/.test(text)) return text;
  return text.replace('____ passed, ____ failed', `${b[0]} passed, ${b[1]} failed`);
}

/** The steps of one mechanism's section, by type (Devices, Calibrate, Check, the checks, Tune, and Save). */
function mechanismSteps(n: number, m: BringUpMechanism | null): string[] {
  const s = (i: number, text: string) => `- [ ] **${n}.${i}** ${text}`;
  const who = m ? `**${m.name}**` : 'the mechanism';
  const type = m?.type ?? null;
  const lines: string[] = [];
  lines.push(
    m
      ? type === 'servo'
        ? s(1, `The servo of ${who} has the name the code expects (Mechanisms page, Devices)`)
        : s(1, `Every motor and encoder${type && isPositionType(type) ? ' (and any limit switch)' : ''} of ${who} has the name the code expects (Mechanisms page, Devices)`)
      : s(1, 'Mechanism: ____. Every motor, encoder, and servo has the name the code expects (Mechanisms page, Devices)'),
  );
  if (!m) {
    // no set-up mechanism: one blank section that reads right for any type
    lines.push(s(2, 'It is calibrated: a lift, arm, or turret has its marks set inside its travel, a servo has its range found, and a flywheel or roller encoder counts when turned by hand (Mechanisms page, Calibrate)'));
    lines.push(s(3, 'It moves the way it should, and you and the encoder agree (Mechanisms page, Check)'));
  } else if (type === 'servo') {
    lines.push(s(2, `The range of ${who} is found, and it stops short of anything it would push against (Mechanisms page, Calibrate)`));
    lines.push(s(3, `When the position number goes up, ${who} moves toward the higher position (Mechanisms page, Check)`));
  } else if (type === 'flywheel' || type === 'roller') {
    // Calibrate has nothing to set for a speed mechanism (its speed is in encoder ticks per second), so the step checks
    // that the encoder counts at all
    lines.push(s(2, `When you turn ${who} by hand, its encoder count changes (it needs no calibration: its speed is in encoder ticks per second)`));
    lines.push(s(3, `A nudge spins ${who} the right way, and you and the encoder agree (Mechanisms page, Check)`));
  } else {
    // the marks the Calibrate step asks for: Zero and Top (arms add Horizontal; a turret's second mark is its far end)
    const marks = type === 'arm' ? 'zero, top, and horizontal marks' : type === 'turret' ? 'zero and far end marks' : 'zero and top marks';
    lines.push(s(2, `The ${marks} of ${who} are set, and the soft limits stay inside its travel (Mechanisms page, Calibrate)`));
    lines.push(s(3, `A nudge moves ${who} the right way, and you and the encoder agree (Mechanisms page, Check)`));
  }
  lines.push(
    // filled from the last report when the mechanism has one; blanks to fill in otherwise
    fillChecksStep(s(4, `Run the mechanism checks for ${who} from the Mechanism checks card: ____ passed, ____ failed`), m?.checks),
    '  On the card, pick this step and press Add to the step: the report and the gains are kept with it.',
    '  > **STOP** if a check fails: fix what its message says, then run the checks again.',
  );
  if (!m) {
    lines.push(s(5, 'It reaches each setpoint, set speed, or named position, and it holds there (Mechanisms page, Tune)'));
  } else if (type === 'servo') {
    lines.push(s(5, `Each named position of ${who} is where it should be (Mechanisms page, Tune)`));
  } else if (type === 'flywheel') {
    lines.push(s(5, `${who} reaches its set speed and recovers after a shot (Mechanisms page, Tune)`));
  } else if (type === 'roller') {
    lines.push(s(5, `${who} holds its set speed with a game piece in it (Mechanisms page, Tune)`));
  } else {
    lines.push(s(5, `${who} moves to each setpoint without overshoot, and it holds still at rest (Mechanisms page, Tune)`));
  }
  lines.push(s(6, `The ${!m ? 'gains (or servo positions)' : type === 'servo' ? 'positions' : 'gains'} of ${who} are saved in the code, and the robot runs with them (Mechanisms page, Save)`));
  return lines;
}

/**
 * The mechanism bring-up starter (MECHANISM-TOOLS-SPEC "Test Day Mechanism bring-up"): one section per set-up mechanism
 * of the project (or one with blanks when there are none) with the order the Mechanisms page uses, and a step for the
 * mechanism checks that the Mechanism checks card adds its report to.  Generic for any robot.
 */
export function mechanismBringUpChecklist(mechanisms: readonly BringUpMechanism[], configName: string | undefined): string {
  const list = mechanisms.slice(0, 12);
  const lines: string[] = [
    '# Mechanism bring-up',
    '',
    'A starter checklist from Kinetic for bringing up each mechanism, in the order the Mechanisms page uses: devices, calibrate,',
    'check, the mechanism checks, tune, and save. Steps are "- [ ]" lines; "____" is a blank to fill in.',
    '',
    '## 1. Before power-on',
    '',
    '- [ ] **1.1** The battery is charged: ____ V (Kinetic runs mechanism tests at 12.0 V or more)',
    '- [ ] **1.2** The robot is on blocks or every mechanism is free to move, and you know how to stop the robot (practice it once)',
    '- [ ] **1.3** Wires, belts, and set screws are secure, and nothing rubs on a moving part',
    '',
    '## 2. Connect',
    '',
    `- [ ] **2.1** The Driver Station and the Control Hub are paired, and the active configuration is ${configName ? `**${configName}**` : '____'}`,
    `- [ ] **2.2** INIT "${MECHANISM_TUNING_OPMODE}": the checks card on Test Day says it is ready`,
    '',
  ];
  const sections: (BringUpMechanism | null)[] = list.length ? list : [null];
  sections.forEach((m, i) => {
    const n = i + 3;
    lines.push(`## ${n}. ${m ? `${m.name} (${MECHANISM_TYPE_LABELS[m.type]})` : 'Mechanism'}`, '', ...mechanismSteps(n, m), '');
  });
  const end = sections.length + 3;
  lines.push(
    `## ${end}. Wrap up`,
    '',
    `- [ ] **${end}.1** Battery at the end: ____ V`,
    `- [ ] **${end}.2** STOP the tuning OpMode, then run your own TeleOp: every mechanism moves the same way it did here`,
    `- [ ] **${end}.3** Notes for the next session are written down, and the report is exported`,
    '',
  );
  return lines.join('\n');
}

/** A step for the Mechanism checks card's report, in the order a step is chosen. */
interface StepLike {
  id: string;
  text: string;
}

/**
 * The step the Mechanism checks card adds its report to by default: the mechanism checks step that names the
 * mechanism, else the first mechanism checks step, else the selected step, else the first step (null for none).
 */
export function checksStepFor(items: readonly StepLike[], mechanism: string, selected: string | null): string | null {
  const checks = items.filter((i) => MECH_CHECKS_STEP_RE.test(i.text));
  const name = mechanism.trim().toLowerCase();
  // the bold name the bring-up starter writes, else the name as a whole word ("Lift" never picks "Lift2" or "Uplift")
  const word = new RegExp(`(?:^|[^\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');
  const named = name ? (checks.find((i) => i.text.toLowerCase().includes(`**${name}**`)) ?? checks.find((i) => word.test(i.text))) : undefined;
  return named?.id ?? checks[0]?.id ?? (selected && items.some((i) => i.id === selected) ? selected : null) ?? items[0]?.id ?? null;
}

const RESULT_WORD: Record<CheckLine['result'], string> = { pass: 'PASS', warn: 'WARNING', fail: 'FAIL', skip: 'SKIPPED' };
const GAIN_SOURCE_WORDS: Record<GainSource, string> = {
  default: 'the defaults (not tuned yet)',
  holdProbe: 'the hold probe',
  fit: 'Measure automatically',
  tuned: 'live tuning',
  typed: 'typed values',
};
const g4 = (x: number) => String(Number(x.toPrecision(4)));

/** The gains of a mechanism as one line of words (kG only with a gravity model; servo positions have none). */
export function gainsText(m: AnyKineticMechanism, applied: Partial<Record<GainKey, number>> = {}): string[] {
  const k = toV2(m);
  if (k.type === 'servo') {
    const r = k.servoRange;
    return [r ? `Servo range: ${g4(r.min)} to ${g4(r.max)}` : 'Servo range: not found yet'];
  }
  const keys = GAIN_KEYS.filter((g) => g !== 'kG' || k.gains.gravity !== 'NONE');
  const gravity = k.gains.gravity === 'STATIC' ? ' (static gravity)' : k.gains.gravity === 'COSINE' ? ' (cosine gravity)' : '';
  const out = [
    `Gains (volts, ${UNIT_NAMES[k.units]}), from ${GAIN_SOURCE_WORDS[k.gains.source] ?? k.gains.source}: ${keys
      .map((g) => `${g} ${g4(k.gains[g])}${g === 'kG' ? gravity : ''}`)
      .join(', ')}`,
  ];
  const pending = GAIN_KEYS.filter((g) => Number.isFinite(applied[g]));
  if (pending.length) out.push(`Applied on the robot, not saved yet: ${pending.map((g) => `${g} ${g4(applied[g] as number)}`).join(', ')}`);
  return out;
}

/**
 * The evidence the Mechanism checks card adds to a step: which mechanism, the counts, each check with its result in
 * words and its message (which carries the fix), and the final gains.  Plain text, kept as a Test Day capture.
 */
export function checksEvidenceText(name: string, m: AnyKineticMechanism, values: unknown, applied: Partial<Record<GainKey, number>> = {}): string {
  const k = toV2(m);
  const c = readChecks(values);
  const lines = [
    `Mechanism checks: ${name} (${MECHANISM_TYPE_LABELS[k.type]})`,
    `${c.passed} passed, ${c.warnings} ${c.warnings === 1 ? 'warning' : 'warnings'}, ${c.failed} failed`,
  ];
  for (const l of c.lines) {
    lines.push(`${RESULT_WORD[l.result]}  ${CHECK_LABELS[l.id] ?? l.id}: ${l.message}`.trimEnd());
    if (l.modes) lines.push(`  Run modes: ${Object.entries(l.modes).map(([motor, mode]) => `${motor} ${mode ?? 'unknown'}`).join(', ')}`);
  }
  if (!c.lines.length) lines.push('The robot reported no checks.');
  lines.push(...gainsText(k, applied));
  return lines.join('\n');
}

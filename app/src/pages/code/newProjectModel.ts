// The New project dialog's model: "New robot project from the Kinetic template".  Pure and
// test-importable (node --test; app/tests/template/newProjectModel.test.mjs): no React and no IPC.
//
//   defaults(identity, currentDir)  the form a fresh dialog starts with (team number and name from Settings, robot
//                                   name "Robot" like the template's ROBOT_NAME, the parent of the open project)
//   folderNameFrom(robot, number)   the folder name the form suggests until the student types one
//   buildRequest(form)              the TemplateCreateRequest template.create takes (javaPackage left out when blank)
//   problems(form)                  field -> sentences, from checkTemplateRequest (electron/lib/templateCreate.ts), so
//                                   the dialog says exactly what the main process would refuse
//   planLines(form, info)           the "What Kinetic will do" list
//   pickKit(form, choices, name)    a chassis preset fills in its drivetrain, drive motor, and localizer
//   editDrive(form, patch, choices) a drivetrain or motor that no longer matches the kit clears the kit (its localizer stays)
//   driveMotorGroups(choices)       the drive motor list, by vendor, in the catalog's words
//   localizerOptions, localizerHint where the robot's position comes from, in words, and what follows from the choice
//   resultActions(result, ...)      what the success view offers, and the git result in words
//
// Settings allows a 6-digit team number (lib/teamIdentity.ts) and the template takes 1 to 5 digits: a 6-digit number is
// prefilled as it is and shows TEAM_NUMBER_PROBLEM, never cut silently.
import type { TemplateChassisPreset, TemplateCreateRequest, TemplateCreateResult, TemplateInfo, TemplateNewProjectChoices } from '../../../shared/ipc.ts';
import { PRODUCT } from '../../../shared/names.ts';
import catalogJson from '../../../shared/motorCatalog.json' with { type: 'json' };
import { parseMotorCatalog } from '../../../shared/motorCatalog.ts';
import { checkTemplateRequest, DRIVE_MOTOR_TARGET, LOCALIZER_TARGET, TEMPLATE_PACKAGE } from '../../../electron/lib/templateCreate.ts';
import { dirName, joinPath } from '../../lib/paths.ts';
import type { TeamIdentity } from '../../lib/teamIdentity.ts';
import { LOCALIZER_LABELS } from '../drivetuning/setupModel.ts';

/** The template's own robot name (RobotConstants.Team.ROBOT_NAME). */
export const DEFAULT_ROBOT_NAME = 'Robot';

/**
 * electron/ipc/template.ts TEMPLATE_MISSING, which the renderer cannot import (that module loads Electron).  The same
 * sentence; app/tests/template/newProjectModel.test.mjs keeps the two equal.
 */
export const TEMPLATE_MISSING_TEXT = `This copy of ${PRODUCT} has no robot template. Update ${PRODUCT} to create a project from the template.`;

/** The dialog's own sentence for a missing parent folder (the main process answers a blank one with BAD_REQUEST). */
export const PARENT_EMPTY = 'Choose the folder the new project goes in.';

export interface NewProjectForm {
  parentDir: string;
  folderName: string;
  /** True once the student typed a folder name: it then stops following the robot name and team number. */
  folderTouched: boolean;
  teamNumber: string;
  teamName: string;
  robotName: string;
  /** Blank: the Java packages stay org.firstinspires.ftc.teamcode. */
  javaPackage: string;
  gitInit: boolean;
  /** robot.drivetrain ('' when the template asks nothing about the drive). */
  drivetrain: string;
  /** Setup.DRIVE_MOTOR ('' when the template has no drive motor choice). */
  driveMotor: string;
  /** Localizer.TYPE ('' when the template has no localizer choice). */
  localizer: string;
  /** The chosen chassis preset's name ('' for none). */
  chassisPreset: string;
}

export type NewProjectField = 'parentDir' | 'folderName' | 'teamNumber' | 'teamName' | 'robotName' | 'javaPackage';
export const NEW_PROJECT_FIELDS: readonly NewProjectField[] = ['parentDir', 'folderName', 'teamNumber', 'teamName', 'robotName', 'javaPackage'];

export type NewProjectProblems = Partial<Record<NewProjectField, string[]>>;

/** A robot name as part of a folder name: letters, digits, dashes, and underscores, words joined by dashes. */
function folderPart(s: string): string {
  return s
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "Robot-12345" from the robot name and team number; either part alone when the other is blank; '' when both are. */
export function folderNameFrom(robot: string, number: string): string {
  const parts = [folderPart(robot), folderPart(number)].filter(Boolean);
  return parts.join('-');
}

/** The form a fresh dialog starts with (the drive as the template ships it, no kit). */
export function defaults(identity: TeamIdentity, currentDir: string, choices?: TemplateNewProjectChoices | null): NewProjectForm {
  const teamNumber = identity.number ?? '';
  return {
    parentDir: currentDir ? dirName(currentDir) : '',
    folderName: folderNameFrom(DEFAULT_ROBOT_NAME, teamNumber),
    folderTouched: false,
    teamNumber,
    teamName: identity.name ?? '',
    robotName: DEFAULT_ROBOT_NAME,
    javaPackage: '',
    gitInit: true,
    drivetrain: choices?.drivetrain ?? '',
    driveMotor: choices?.driveMotor?.value ?? '',
    localizer: choices?.localizer?.value ?? '',
    chassisPreset: '',
  };
}

/** The form after one field changed; an untouched folder name follows the robot name and team number. */
export function editForm(form: NewProjectForm, patch: Partial<NewProjectForm>): NewProjectForm {
  const next = { ...form, ...patch };
  if (patch.folderName !== undefined) next.folderTouched = true;
  if (!next.folderTouched) next.folderName = folderNameFrom(next.robotName, next.teamNumber);
  return next;
}

/** The request template.create takes. */
export function buildRequest(form: NewProjectForm): TemplateCreateRequest {
  const req: TemplateCreateRequest = {
    parentDir: form.parentDir,
    folderName: form.folderName,
    teamNumber: form.teamNumber.trim(),
    teamName: form.teamName.trim(),
    robotName: form.robotName.trim(),
    gitInit: !!form.gitInit,
  };
  const pkg = form.javaPackage.trim();
  if (pkg) req.javaPackage = pkg;
  if (form.chassisPreset) req.chassisPreset = form.chassisPreset;
  if (form.drivetrain) req.drivetrain = form.drivetrain;
  if (form.driveMotor) req.driveMotor = form.driveMotor;
  if (form.localizer) req.localizer = form.localizer;
  return req;
}

// ------------------------------------------------------------------------------------------------ the drive

/** The chassis preset a form names, or null. */
export function chosenKit(form: Pick<NewProjectForm, 'chassisPreset'>, choices: TemplateNewProjectChoices | null | undefined): TemplateChassisPreset | null {
  return (form.chassisPreset && choices?.chassisPresets.find((p) => p.name === form.chassisPreset)) || null;
}

/** The form with a kit picked ('' for none): the kit fills in its drivetrain, drive motor, and localizer; none changes nothing else. */
export function pickKit(form: NewProjectForm, choices: TemplateNewProjectChoices | null | undefined, name: string): NewProjectForm {
  const kit = choices?.chassisPresets.find((p) => p.name === name);
  if (!kit) return { ...form, chassisPreset: '' };
  const motor = kit.values[DRIVE_MOTOR_TARGET];
  const localizer = kit.values[LOCALIZER_TARGET];
  return {
    ...form,
    chassisPreset: kit.name,
    drivetrain: kit.drivetrain ?? form.drivetrain,
    driveMotor: motor !== undefined && choices?.driveMotor?.choices.includes(motor) ? motor : form.driveMotor,
    localizer: localizer !== undefined && choices?.localizer?.choices.includes(localizer) ? localizer : form.localizer,
  };
}

/** The form after the drivetrain or drive motor changed: a value the kit does not have clears the kit. */
export function editDrive(form: NewProjectForm, patch: Partial<Pick<NewProjectForm, 'drivetrain' | 'driveMotor'>>, choices: TemplateNewProjectChoices | null | undefined): NewProjectForm {
  const next = { ...form, ...patch };
  const kit = chosenKit(next, choices);
  if (!kit) return next;
  const motor = kit.values[DRIVE_MOTOR_TARGET];
  const differs = (kit.drivetrain !== null && next.drivetrain !== kit.drivetrain) || (motor !== undefined && next.driveMotor !== motor);
  return differs ? { ...next, chassisPreset: '' } : next;
}

/** "mecanum", "X-drive", or "tank": a drivetrain in words. */
export function drivetrainWord(id: string): string {
  return id === 'xdrive' ? 'X-drive' : id;
}

const MOTORS = parseMotorCatalog(catalogJson).motors;
/** The drive motor values that are not catalog motors, in words. */
export const MOTOR_OTHER_LABELS: Readonly<Record<string, string>> = {
  sdk: 'The motor type in the robot configuration',
  custom: 'Another motor (type its ticks per revolution)',
};

/** A drive motor choice in words: the catalog's vendor and model, or the sdk and custom sentences. */
export function driveMotorLabel(id: string): string {
  const m = MOTORS.find((x) => x.id === id);
  return m ? `${m.vendor} ${m.model}` : (MOTOR_OTHER_LABELS[id] ?? id);
}

/** What a drive motor that is not in the catalog needs before the robot drives ('' for one that needs nothing). */
export function driveMotorHint(id: string): string {
  if (id === 'custom') return 'INIT stops until you type the motor in the code: Drive.TICKS_PER_REV in RobotConstants.java.';
  if (id === 'sdk') return 'For REV spur, Core Hex, NeveRest, and similar motors. With a goBILDA or UltraPlanetary motor INIT stops: choose it in the list.';
  return '';
}

/** The drive motor list by vendor (in catalog order; each label whole, as the closed list shows it), then "Other". */
export function driveMotorGroups(choices: TemplateNewProjectChoices | null | undefined): { label: string; options: { value: string; label: string }[] }[] {
  const groups: { label: string; options: { value: string; label: string }[] }[] = [];
  const other: { value: string; label: string }[] = [];
  for (const id of choices?.driveMotor?.choices ?? []) {
    const m = MOTORS.find((x) => x.id === id);
    if (!m) {
      other.push({ value: id, label: MOTOR_OTHER_LABELS[id] ?? id });
      continue;
    }
    let g = groups.find((x) => x.label === m.vendor);
    if (!g) groups.push((g = { label: m.vendor, options: [] }));
    g.options.push({ value: id, label: `${m.vendor} ${m.model}` });
  }
  if (other.length) groups.push({ label: 'Other', options: other });
  return groups;
}

/** The localizer choices in words, in the map's order (empty when the template has no localizer choice). */
export function localizerOptions(choices: TemplateNewProjectChoices | null | undefined): { value: string; label: string }[] {
  const label = (id: string) => (id === 'driveEncoders' ? `${LOCALIZER_LABELS.driveEncoders} (no sensor)` : ((LOCALIZER_LABELS as Record<string, string>)[id] ?? id));
  return (choices?.localizer?.choices ?? []).map((value) => ({ value, label: label(value) }));
}

/** What follows from a localizer choice, in one or two sentences ('' for one that needs none). */
export function localizerHint(id: string, choices: TemplateNewProjectChoices | null | undefined): string {
  if (id === 'driveEncoders') return 'The position drifts when wheels slip, so a sensor is better for autos. You can add one later.';
  if (id === 'auto') return 'The robot code takes the first it finds: a Pinpoint, a SparkFun OTOS, three dead wheels, two dead wheels with the IMU, then the drive encoders. A sensor that is missing, or a dead wheel with another name, is replaced by the next one. A Pinpoint or an OTOS with another name stops INIT, and the message says how to rename it.';
  if (!id) return '';
  const none = choices?.localizer?.choices.includes('driveEncoders') ? ` No sensor? Choose ${LOCALIZER_LABELS.driveEncoders}.` : '';
  return `INIT stops if the robot does not have this.${none}`;
}

/** The full path of the new project folder ('' until both parts are there). */
export function targetPath(form: NewProjectForm): string {
  return form.parentDir && form.folderName ? joinPath(form.parentDir, form.folderName) : '';
}

/** Values every check accepts: problems(form) checks one field at a time against these. */
const VALID = { folderName: 'Robot', teamNumber: '1', teamName: 'Team', robotName: 'Robot' };

/**
 * Every problem with the form, per field.  The sentences are checkTemplateRequest's own (each field is checked with
 * the others set to accepted values, so a sentence lands under the field it is about); the parent folder's is
 * PARENT_EMPTY.
 */
export function problems(form: NewProjectForm): NewProjectProblems {
  const req = buildRequest(form);
  const out: NewProjectProblems = {};
  const put = (field: NewProjectField, list: string[]) => {
    if (list.length) out[field] = list;
  };
  put('parentDir', req.parentDir.trim() ? [] : [PARENT_EMPTY]);
  put('folderName', checkTemplateRequest({ ...VALID, folderName: req.folderName }));
  put('teamNumber', checkTemplateRequest({ ...VALID, teamNumber: req.teamNumber }));
  put('teamName', checkTemplateRequest({ ...VALID, teamName: req.teamName }));
  put('robotName', checkTemplateRequest({ ...VALID, robotName: req.robotName }));
  put('javaPackage', req.javaPackage ? checkTemplateRequest({ ...VALID, javaPackage: req.javaPackage }) : []);
  return out;
}

/** True when nothing stops Create. */
export const hasProblems = (p: NewProjectProblems): boolean => NEW_PROJECT_FIELDS.some((f) => (p[f]?.length ?? 0) > 0);

/** The first problem in field order (Create's tooltip while it is disabled), or null. */
export function firstProblem(p: NewProjectProblems): string | null {
  for (const f of NEW_PROJECT_FIELDS) if (p[f]?.length) return p[f]![0];
  return null;
}

/**
 * The problems to show under the fields: a field's problems show once it has a value or the student left it, so a
 * fresh form is not covered in red for the fields nobody has filled in yet (Create stays disabled either way).
 */
export function visibleProblems(p: NewProjectProblems, form: NewProjectForm, touched: Partial<Record<NewProjectField, boolean>>): NewProjectProblems {
  const out: NewProjectProblems = {};
  for (const f of NEW_PROJECT_FIELDS) {
    if (!p[f]?.length || f === 'parentDir') continue;
    if (touched[f] || String(form[f] ?? '') !== '') out[f] = p[f];
  }
  return out;
}

/** One line of "What Kinetic will do". */
export interface PlanLine {
  id: 'target' | 'template' | 'placeholders' | 'drive' | 'localizer' | 'package' | 'library' | 'git';
  text: string;
  /** A path, package, or code value shown in the monospace font after the text. */
  code?: string;
}

/** The "What Kinetic will do" list, built from the request the form makes. */
export function planLines(form: NewProjectForm, info: Pick<TemplateInfo, 'version' | 'name'> | null): PlanLine[] {
  const req = buildRequest(form);
  const target = targetPath(form);
  const lines: PlanLine[] = [];
  lines.push(target ? { id: 'target', text: 'Create the folder', code: target } : { id: 'target', text: 'Create the project folder (choose where first)' });
  lines.push({ id: 'template', text: info?.version ? `Copy the starter template ${info.version}` : 'Copy the starter template' });
  lines.push({ id: 'placeholders', text: 'Put the team number, team name, and robot name in the code' });
  if (req.drivetrain && req.driveMotor) {
    const motor = driveMotorLabel(req.driveMotor);
    const words = MOTOR_OTHER_LABELS[req.driveMotor] ? motor.charAt(0).toLowerCase() + motor.slice(1) : motor;
    lines.push({ id: 'drive', text: `Set the drivetrain to ${drivetrainWord(req.drivetrain)} and the drive motor to ${words}` });
  } else if (req.drivetrain) {
    lines.push({ id: 'drive', text: `Set the drivetrain to ${drivetrainWord(req.drivetrain)}` });
  }
  if (req.localizer) lines.push({ id: 'localizer', text: 'Set where the position comes from', code: `${LOCALIZER_TARGET} = "${req.localizer}"` });
  lines.push(
    req.javaPackage
      ? { id: 'package', text: 'Move the Java code to the package', code: req.javaPackage }
      : { id: 'package', text: 'Keep the Java package unchanged', code: TEMPLATE_PACKAGE },
  );
  lines.push({ id: 'library', text: `Copy in the ${PRODUCT} robot library from this app` });
  lines.push({ id: 'git', text: req.gitInit ? 'Start a Git repository and make the first commit' : 'No Git repository' });
  return lines;
}

/** The git result in words (result.git); the log has the details, such as the git config commands for initOnly. */
export function gitResultText(git: TemplateCreateResult['git']): string {
  switch (git) {
    case 'committed':
      return 'Started a Git repository and made the first commit.';
    case 'initOnly':
      return 'Started a Git repository without a first commit. The log says what Git needs first.';
    case 'off':
      return 'No Git repository.';
    case 'missing':
      return 'No Git repository: Git is not installed, or it did not start. The log says which.';
  }
}

/** What the success view offers. */
export interface ResultActions {
  /** The project folder ("Open as project"). */
  projectDir: string;
  /** The guide to open, START_HERE.md before README.md; null when the project has neither. */
  doc: { label: string; path: string } | null;
  /** "Open in Android Studio" (only when Android Studio was found). */
  androidStudio: boolean;
  gitText: string;
}

/** The project's guides, in the order the success view prefers them. */
export function docPaths(projectDir: string): { startHere: string; readme: string } {
  return { startHere: joinPath(projectDir, 'docs/START_HERE.md'), readme: joinPath(projectDir, 'README.md') };
}

/** The success view's actions from the result, which guides exist, and whether Android Studio was found. */
export function resultActions(result: TemplateCreateResult, exists: { startHere: boolean; readme: boolean }, tools: { androidStudio: boolean }): ResultActions {
  const docs = docPaths(result.projectDir);
  const doc = exists.startHere
    ? { label: 'Open START_HERE.md', path: docs.startHere }
    : exists.readme
      ? { label: 'Open README.md', path: docs.readme }
      : null;
  return { projectDir: result.projectDir, doc, androidStudio: !!tools.androidStudio, gitText: gitResultText(result.git) };
}

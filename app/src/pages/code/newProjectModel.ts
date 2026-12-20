// The New project dialog's model (item 9 S15, TPL-10 UI): "New robot project from the Kinetic template".  Pure and
// test-importable (node --test; app/tests/template/newProjectModel.test.mjs): no React and no IPC.
//
//   defaults(identity, currentDir)  the form a fresh dialog starts with (team number and name from Settings, robot
//                                   name "Robot" like the template's ROBOT_NAME, the parent of the open project)
//   folderNameFrom(robot, number)   the folder name the form suggests until the student types one
//   buildRequest(form)              the TemplateCreateRequest template.create takes (javaPackage left out when blank)
//   problems(form)                  field -> sentences, from checkTemplateRequest (electron/lib/templateCreate.ts), so
//                                   the dialog says exactly what the main process would refuse
//   planLines(form, info)           the "What Kinetic will do" list
//   resultActions(result, ...)      what the success view offers, and the git result in words
//
// Settings allows a 6-digit team number (lib/teamIdentity.ts) and the template takes 1 to 5 digits: a 6-digit number is
// prefilled as it is and shows TEAM_NUMBER_PROBLEM, never cut silently.
import type { TemplateCreateRequest, TemplateCreateResult, TemplateInfo } from '../../../shared/ipc.ts';
import { PRODUCT } from '../../../shared/names.ts';
import { checkTemplateRequest, TEMPLATE_PACKAGE } from '../../../electron/lib/templateCreate.ts';
import { dirName, joinPath } from '../../lib/paths.ts';
import type { TeamIdentity } from '../../lib/teamIdentity.ts';

/** The template's own robot name (RobotConstants.Team.ROBOT_NAME, TEMPLATE-SPEC C3). */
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
  /** Blank: the Java packages stay org.firstinspires.ftc.teamcode (C14). */
  javaPackage: string;
  gitInit: boolean;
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

/** The form a fresh dialog starts with. */
export function defaults(identity: TeamIdentity, currentDir: string): NewProjectForm {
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
  return req;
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
  id: 'target' | 'template' | 'placeholders' | 'package' | 'library' | 'git';
  text: string;
  /** A path or package shown in the monospace font after the text. */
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

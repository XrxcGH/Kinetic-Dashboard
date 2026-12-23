// Dev-only layout hook for the UI audit (scripts/ui-audit/visits/code.mjs visitNewProject).  Loaded only in dev
// builds (CodePage.tsx imports it behind import.meta.env.DEV) and only registered while the audit runs
// (globalThis.__kineticAudit), like bridgeAuditSeed.dev.ts.  A plain browser shows Code & Deploy's desktop-only
// fallback, so window.__kineticNewProjectSeed(state) lays out the Template tab and the New project dialog there through
// NewProjectDialog's preview (CodePage mounts NewProjectPreviewHost in dev builds):
//   unavailable (the tab without a template), form (prefilled), kit (a chassis preset picked, with its description),
//   advanced (open, with a package), problems (a reserved
//   folder name, a 6-digit team number, and a bad package), running, success (committed, with START_HERE.md and Android
//   Studio), successInitOnly, error (the folder is not empty), and reset (closes it).
// A preview is a layout only: the dialog makes no native call and nothing is created.  Generic names only.
import type { TemplateCreateResult, TemplateInfo } from '@shared/ipc';
import { newProjectPreview, type NewProjectPreview } from './NewProjectDialog';
import { defaults, editForm, pickKit, targetPath } from './newProjectModel';

export type NewProjectSeedState = 'unavailable' | 'form' | 'kit' | 'advanced' | 'problems' | 'running' | 'success' | 'successInitOnly' | 'error' | 'reset';

/** The drive questions, as template.info reads them from a template with one chassis preset. */
const DRIVE: NonNullable<TemplateInfo['newProject']> = {
  drivetrain: 'mecanum',
  drivetrains: ['mecanum', 'tank'],
  driveMotor: {
    value: 'gobilda-5203-312',
    choices: ['gobilda-5203-435', 'gobilda-5203-312', 'gobilda-5203-223', 'rev-hd-hex-20-spur', 'rev-hd-hex-up-20', 'rev-hd-hex-up-60', 'sdk', 'custom'],
  },
  localizer: { value: 'pinpoint', choices: ['pinpoint', 'otos', 'deadWheels3', 'deadWheels2', 'driveEncoders'] },
  chassisPresets: [
    {
      name: 'kit-starter',
      label: 'Starter kit',
      description: "The kit's robot: a tank drive on the kit's drive motors. Measure the wheels and type their diameter.",
      drivetrain: 'tank',
      values: { 'Setup.DRIVE_MOTOR': 'gobilda-5203-312', 'Localizer.TYPE': 'driveEncoders' },
    },
  ],
};
const INFO: TemplateInfo = { available: true, name: 'Kinetic FTC template', version: '1.0.0', kineticVersion: '1.10.0', newProject: DRIVE };
const CURRENT = 'C:\\Users\\Student\\Documents\\Robotics\\FtcRobotController';
const TOOLS = { git: true, androidStudio: true };

/** The prefilled form, as Settings > Network would fill it in. */
const form = () => defaults({ number: '12345', name: 'Robotics club' }, CURRENT, DRIVE);

/** A made-up log in the main process's words (electron/ipc/template.ts and templateCreate.ts). */
function log(dir: string, git: TemplateCreateResult['git']): string[] {
  const out = [
    'Read the template 1.0.0: 142 files.',
    'Set the team number in TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java (1 place).',
    'Set the team name in TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java (1 place).',
    'Set the robot name in TeamCode/src/main/java/org/firstinspires/ftc/teamcode/RobotConstants.java (1 place).',
    `Wrote 142 files to ${dir}.`,
    'Installed the Kinetic robot library into TeamCode.',
    'Started a git repository.',
  ];
  if (git === 'committed') out.push('Made the first commit: "Start from the Kinetic FTC template 1.0.0".');
  else
    out.push(
      'Git does not know your name and email yet, so Kinetic made no first commit. Run git config --global user.name "Your Name" and git config --global user.email "you@example.com", then commit.',
    );
  return out;
}

function layout(s: Exclude<NewProjectSeedState, 'reset'>): NewProjectPreview {
  const base = { key: s, kind: 'dialog' as const, info: INFO, currentDir: CURRENT, tools: TOOLS };
  const f = form();
  const dir = targetPath(f);
  switch (s) {
    case 'unavailable':
      return { ...base, kind: 'tab', info: { available: false } };
    case 'form':
      return { ...base, form: f };
    case 'kit':
      return { ...base, form: pickKit(f, DRIVE, 'kit-starter') };
    case 'advanced':
      return { ...base, form: editForm(f, { javaPackage: 'org.example.robot' }), advancedOpen: true };
    case 'problems':
      return { ...base, form: editForm(f, { folderName: 'con', teamNumber: '123456', javaPackage: 'Org.Example' }), advancedOpen: true, touchedAll: true };
    case 'running':
      return { ...base, form: f, phase: 'running' };
    case 'success':
      return {
        ...base,
        form: f,
        phase: 'done',
        result: { ok: true, projectDir: dir, git: 'committed', log: log(dir, 'committed') },
        docs: { startHere: true, readme: true },
      };
    case 'successInitOnly':
      return {
        ...base,
        tools: { git: true, androidStudio: false },
        form: f,
        phase: 'done',
        result: { ok: true, projectDir: dir, git: 'initOnly', log: log(dir, 'initOnly') },
        docs: { startHere: false, readme: true },
      };
    case 'error':
      return {
        ...base,
        form: f,
        phase: 'form',
        // electron/ipc/template.ts TARGET_NOT_EMPTY (that module loads Electron, so the sentence is written out here).
        result: { ok: false, projectDir: dir, git: 'off', log: [], error: 'A folder with that name is already there and is not empty. Choose another name or an empty folder.' },
      };
  }
}

function seed(s: NewProjectSeedState): string {
  newProjectPreview(null);
  if (s === 'reset') return 'ok';
  const p = layout(s);
  if (!p) return `Unknown state ${String(s)}`;
  newProjectPreview(p);
  return 'ok';
}

const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticNewProjectSeed?: (state: NewProjectSeedState) => string };
if (G.__kineticAudit) G.__kineticNewProjectSeed = seed;

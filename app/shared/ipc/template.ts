// New robot project from the Kinetic template (template.*).

// --- template --- (types)

/** app/shared/templateInfo.json plus where the bundled zip is. */
export interface TemplateInfo {
  /** The zip is in the app's resources (process.resourcesPath/template packaged, app/resources/template in dev). */
  available: boolean;
  name?: string;
  version?: string;
  commit?: string;
  /** The Kinetic library version the template was built against. */
  kineticVersion?: string;
  sha256?: string;
  /** The drive questions New project asks, read from the bundled template (absent when it has none, or it is unreadable). */
  newProject?: TemplateNewProjectChoices;
}
/** The drive choices of the bundled template (2.8; electron/lib/templateCreate.ts). */
export interface TemplateNewProjectChoices {
  /** kinetic.project.json robot.drivetrain as the template ships it. */
  drivetrain: string;
  /** The drivetrains New project offers, the shipped one first. */
  drivetrains: string[];
  /** Setup.DRIVE_MOTOR as shipped and its choices (catalog ids, then sdk and custom); null when the map has none. */
  driveMotor: { value: string; choices: string[] } | null;
  /** Localizer.TYPE (where the robot's position comes from) as shipped and its choices; null when the map has none. */
  localizer: { value: string; choices: string[] } | null;
  /** The chassis presets New project offers, in file order: only those whose every value the map lists. */
  chassisPresets: TemplateChassisPreset[];
}
/** One chassis preset (kinetic.template.json chassisPresets.<name>): written once as literals, ids only. */
export interface TemplateChassisPreset {
  name: string;
  label: string;
  description: string | null;
  /** robot.drivetrain, or null when the preset leaves it. */
  drivetrain: string | null;
  /** Target id to the id it writes, e.g. {"Setup.DRIVE_MOTOR": "gobilda-5203-312"}. */
  values: Record<string, string>;
}
export interface TemplateCreateRequest {
  /** Absolute folder the project folder goes in. */
  parentDir: string;
  /** The new project folder's name (no path characters); it must not exist or must be empty. */
  folderName: string;
  /** 1 to 5 digits. */
  teamNumber: string;
  teamName: string;
  robotName: string;
  /** Moves the team's Java packages (the Android namespace stays); omitted: unchanged. */
  javaPackage?: string;
  /**
   * A chassis preset of the template (TemplateChassisPreset.name), written once as literals; drivetrain, driveMotor,
   * and localizer below win over its values.  Omitted: none.
   */
  chassisPreset?: string;
  /** kinetic.project.json robot.drivetrain: mecanum, xdrive, or tank.  Omitted: as the template ships it. */
  drivetrain?: string;
  /** Setup.DRIVE_MOTOR: one of its map choices that Kinetic's motor catalog has, sdk, or custom.  Omitted: as shipped. */
  driveMotor?: string;
  /** Localizer.TYPE: one of its map choices.  Omitted: as shipped. */
  localizer?: string;
  /** git init, git add -A, and a first commit when git has a user identity (otherwise init only). */
  gitInit: boolean;
}
export interface TemplateCreateResult {
  ok: boolean;
  /** The created project folder. */
  projectDir: string;
  /** committed, initOnly (git has no user identity), off (gitInit false), or missing (git is not installed). */
  git: 'committed' | 'initOnly' | 'off' | 'missing';
  /** What was done, one line each, for the progress log. */
  log: string[];
  /** One sentence when ok is false. */
  error?: string;
}

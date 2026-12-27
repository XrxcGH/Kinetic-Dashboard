// Reading and writing the team's source code: tunables, tuning writers, backups, and the Controllers page's files.

export interface TunableChange {
  className: string; // JVM class name, e.g. org.firstinspires.ftc.teamcode.RobotConstants$Shooter
  field: string;
  type: string; // TunableType
  value: unknown;
}
export interface SourceEdit {
  file: string; // absolute path
  field: string;
  className: string;
  line: number; // 1-based
  before: string; // the original declaration line(s)
  after: string;
  ok: boolean;
  error?: string;
  /** ok, but worth showing (for example "2 comments between rows were dropped", or an expression replaced by a literal). */
  warning?: string;
  /** ok, and the source already holds this value: nothing is written for this field. */
  unchanged?: boolean;
  /** autoFileHash of the file's bytes when it was read: pass it back in opts.baseHashes to re-check before a write. */
  baseHash?: string;
  /** The file changed since opts.baseHashes said; nothing was written to it. */
  stale?: boolean;
  /** Where the old file was copied before this write (only on a real write that changed the file). */
  backup?: string;
}

/** The optional last argument of source.writeTunables and source.writeTargets. */
export interface SourceWriteOptions {
  /**
   * The baseHash each file had in the preview (dry run), keyed by the absolute path the preview returned (`file`) or by
   * the path the request used.  A file whose bytes changed since then is not written: its results say `stale`.
   */
  baseHashes?: Record<string, string>;
}
export interface FieldDoc { className: string; field: string; doc: string; marker?: string; file: string; line: number }

// ---------------------------------------------------------------------------------------------------------------
// Drive Tuning and Mechanisms writers.  source.writeTargets edits
// one value per TargetEdit in the team's Java or Kotlin code through app/electron/lib/javaPatterns.ts (a .kt file in its
// Kotlin mode): scoped by file + class chain + member (never a name alone); only the value tokens
// change; comments, line endings, and indentation are kept; a second run changes nothing.
// ---------------------------------------------------------------------------------------------------------------

/**
 * One step into a call inside a value expression: the call must be the whole expression, then the writer continues
 * in argument `index` (0-based).  `call` is "new PIDFCoefficients", "new SparkFunOTOS.Pose2D", "Controller.proportional",
 * "Vector2D.cartesian", "Matrix.diag", "OptionalDouble.of", ...  A shorter or longer qualified name in the code matches
 * when one ends with the other ("new Pose2D" matches "new SparkFunOTOS.Pose2D"; "proportional" matches
 * "Controller.proportional").
 */
export interface ArgStep {
  call: string;
  index: number;
}

/** Where a value expression is, inside the edit's class chain. */
export type ValueSite =
  /** `<modifiers> <Type> <member> = <expr>;` directly in the class (static: true or false requires it; absent: either). */
  | { at: 'field'; static?: boolean }
  /**
   * `<receiver>.<member>.set(<expr>)` anywhere in the class, bound by the receiver's type (a lambda parameter of
   * `<configType>.create(c -> ...)` or `new <configType>(...)`, a field or local of that type), never by its name.
   */
  | { at: 'configVar'; configType?: string }
  /** `[this.]<member> = <expr>;` inside `method` (default: the constructors of the last class of the chain). */
  | { at: 'assignment'; method?: string }
  /** Argument `index` of the one call `[<receiver>.]<member>(...)` in the class. */
  | { at: 'call'; receiver?: string; index: number };

/**
 * The writer shape of a target.  `path` drills into constructor or factory arguments of the
 * value expression.  getterSet and builderCall always return status "manual" (NextFTC getters, Pedro 2
 * builders) with the exact text to type.
 */
export type TargetShape =
  /** `public static <type> NAME = <literal>;` (static final too: source only). */
  | { kind: 'staticField'; path?: ArgStep[] }
  /** `public <type> name = <literal or replaceable default>;` in a nested class (Road Runner `MecanumDrive.Params`). */
  | { kind: 'instanceField'; path?: ArgStep[] }
  /** `new PIDFCoefficients(a, b, c, d)`, `new Pose(x, y)`, `new RevHubIMU(new RevHubOrientationOnRobot(<Logo>, <Usb>))`. */
  | { kind: 'constructorArgs'; site: ValueSite; path: ArgStep[] }
  /** `Controller.proportional(x)`, `Vector2D.cartesian(a, b)`, `Matrix.diag(a, b)`, `OptionalDouble.of(x)`. */
  | { kind: 'factoryArgs'; site: ValueSite; path: ArgStep[] }
  /** Pedro 3 `c.<member>.set(<value>)`; configType binds the receiver (MecanumConfig, PinpointConfig, ...). */
  | { kind: 'configVar'; configType?: string; path?: ArgStep[] }
  /**
   * `Controller.piecewise(<secondary>).put(<threshold>, <primary>)`, each operand inline or through a local variable
   * whose declaration is edited.  gain: the path to the number inside an operand (default Controller.proportional, 0).
   */
  | { kind: 'piecewiseLocal'; site: ValueSite; role: 'secondary' | 'primary' | 'threshold'; gain?: ArgStep[] }
  /** An enum constant (value = the constant's name): `DcMotorSimple.Direction.REVERSE`; the code's qualifier is kept. */
  | { kind: 'enumConstant'; site: ValueSite; enumType: string; path?: ArgStep[] }
  /** Pedro `Encoder.FORWARD` / `Encoder.REVERSE` (value "FORWARD", "REVERSE", 1, or -1). */
  | { kind: 'encoderConstant'; site: ValueSite; path?: ArgStep[] }
  /**
   * `<member>.setDirection(<enumType>.<value>);` in `method` (default: the constructors): an active statement is
   * edited, else a commented example is uncommented, else a statement is inserted after `<member> = ...;`.
   * defaultValue (default "FORWARD") needs no statement.
   */
  | { kind: 'setDirection'; method?: string; enumType?: string; defaultValue?: string }
  /** `[this.]<member> = <value>;` in a constructor (Road Runner `initialParDirection = ...`); enumType for enum values. */
  | { kind: 'constructorAssignment'; method?: string; enumType?: string; path?: ArgStep[] }
  /** The whole expression at the site is replaced by the value, which is Java code (`new PinpointLocalizer(...)`). */
  | { kind: 'lineReplace'; site: ValueSite }
  /** Argument `index` of the one call `[<receiver>.]<member>(...)`: `setOffsets`, `setLinearScalar`, `odometryStdDevs`. */
  | { kind: 'callArgs'; receiver?: string; index: number; path?: ArgStep[] }
  /** `<receiver>.<getter>().set(<value>)` (NextFTC): manual until verified. */
  | { kind: 'getterSet'; getter: string }
  /** `.<member>(<value>)` in the chain of a named builder (Pedro 2): manual until verified. */
  | { kind: 'builderCall'; builder: string };

/** One value to write. */
export interface TargetEdit {
  /** Optional caller id, echoed in the result (a target-map id such as "inPerTick"). */
  id?: string;
  /**
   * The .java or .kt file, relative to the project folder (TeamCode/src/main/java/... or TeamCode/src/main/kotlin/...)
   * or absolute inside it.
   */
  file: string;
  /** Outer class first: ["MecanumDrive", "Params"]. */
  classChain: string[];
  /** Field, ConfigVar, variable, or method name the shape edits. */
  member: string;
  shape: TargetShape;
  /** A finite number, a boolean, an enum constant name (enum shapes), Java code (lineReplace), or a string literal. */
  value: number | boolean | string;
  /** The value Kinetic wrote last time; a different value in the code now is "you changed this in code". */
  lastWritten?: number | boolean | string;
  /** Expressions the writer may replace with a literal for this member (`inPerTick`, `Math.PI`). */
  replaceableDefaults?: string[];
  /** One line kept above the statement as `// Kinetic: <comment>` (updated in place; written only with a value change). */
  comment?: string;
  /** "You changed this in code" choice: keep yours (default) or use Kinetic's value. */
  ownership?: 'keepYours' | 'useKinetic';
}

/**
 * The result of one TargetEdit (`field` = member, `className` = the class chain joined with '$').  status: ok (written,
 * or would be in a dry run), unchanged (the code already holds the value), yoursChanged (the code differs from
 * lastWritten and from the value: kept), manual (an expression, a value that does not fit the code, a shape Kinetic
 * does not write, a file that is neither .java nor .kt, or a file that could not be saved:manualText is the text to type when there is one), reference (the code uses another constant: never written), missing (no such file, class, member, or
 * statement), stale (the file changed since the preview: nothing written).
 */
export interface TargetEditResult extends SourceEdit {
  id?: string;
  status: 'ok' | 'unchanged' | 'yoursChanged' | 'manual' | 'reference' | 'missing' | 'stale';
  /** The value expression as the code has it now (for the preview). */
  current?: string;
  /** For manual: the statement as it should read, or the call to add. */
  manualText?: string;
  /** autoFileHash of the file's bytes when it was read ('' when the file could not be read). */
  baseHash: string;
  /** Set on a real write that changed the file (`backup` holds the same path). */
  backupInfo?: BackupInfo;
}

/** A copy of a source file made before Kinetic changed it. */
export interface BackupInfo {
  /** The file that was changed. */
  file: string;
  /** The copy: `<file>.kinetic-bak`, or a copy in the app's data folder when the project folder is read-only. */
  backup: string;
  inAppData: boolean;
  /** ms since the epoch. */
  time: number;
}

/** source.createFile: created false when the file already exists (it is never replaced). */
export interface CreateFileResult {
  file: string;
  created: boolean;
  /** autoFileHash of the file now: the new text, or the existing file's bytes. */
  hash: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Controllers page (controls.json in the project, source scan).
// ---------------------------------------------------------------------------------------------------------------

/** One gamepad use found in the team's source by source.scanControls (a guess the user confirms). */
export interface ControlScanHit {
  opMode: string;
  file: string;
  line: number;
  snippet: string; // one line, at most 160 characters
  pad: 1 | 2 | null;
  control: string;
  with?: string[];
  mode: 'press' | 'hold' | 'toggle' | 'axis' | 'other';
  action: string; // '' when unknown
}
export interface ControlsFileInfo {
  file: string; // absolute path of controls.json
  exists: boolean;
}
export interface ControlsFileRead {
  text: string;
  hash: string; // autoFileHash of the bytes
  mtime: number; // ms since the epoch
}
export interface ControlsWriteResult {
  file: string;
  before: string | null; // the file's text now, null when it does not exist
  after: string; // the text that is (or would be) written
  hash: string; // autoFileHash of `after`
  baseHash: string | null; // autoFileHash of the file's bytes now (null = no file): pass it back as opts.baseHash
  written: boolean;
  stale: boolean; // the file changed since baseHash; nothing was written
  backup: string | null; // path of the backup copy, when one was made
}

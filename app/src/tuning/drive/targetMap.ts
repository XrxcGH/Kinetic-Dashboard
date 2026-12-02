// Drive Tuning target maps (DRIVE-TUNING-SPEC §3.8 to §3.12, §5.1; TEMPLATE-SPEC "Target map" drive fields).
// A target map says, for every value a drive test measures, where it lives in the team's code (file + class chain +
// member, never a name alone), how to write it, its units, when a live apply takes effect, and how the robot reaches it
// at run time.  Types only for now: item 7 S6 fills the profiles (profiles/*.ts) and adds the kinetic.template.json
// loader here.  Pure module (node tests import it): `import type` only from @shared.
import type { Applies, TargetAccessKind } from '@shared/protocol';

/** Drive library profiles (DRIVE-TUNING-SPEC §3.1).  Phase 1 builds pedro3, rr1, kinetic, and measure. */
export type ProfileId = 'pedro3' | 'pedro2' | 'rr1' | 'rr05' | 'kinetic' | 'template' | 'nextftc' | 'measure';

/**
 * The writer shape of a target (DRIVE-TUNING-SPEC §5.6).  Item 7 S5 defines the TargetShape union in
 * app/shared/ipc.ts (the writer runs in the main process); until then a shape is its id string.
 */
export type DriveTargetShape = string;

/** How the robot reaches a target live (testApply / testRead through TargetAccess). */
export interface DriveTargetRuntime {
  /** e.g. "org.firstinspires.ftc.teamcode.MecanumDrive.PARAMS.inPerTick", or a topic name for kind "topic". */
  path: string;
  kind: TargetAccessKind;
}

/** Validation before a write or a live apply.  sign: the value must be positive, negative, or either. */
export interface DriveTargetValid {
  min?: number;
  max?: number;
  sign?: 'positive' | 'negative' | 'any';
}

/** One value a drive test can write (TEMPLATE-SPEC target-map entry with the drive fields, item 7 plan P3). */
export interface DriveTarget {
  /** Stable id within the profile, e.g. "inPerTick", "par0YTicks", "kV". */
  id: string;
  /** Path relative to the project root (TeamCode/src/main/java/...), or kinetic.project.json for the Kinetic follower. */
  file: string;
  /** Outer class first, e.g. ["MecanumDrive", "Params"]. */
  classChain: string[];
  /** Field, call, or JSON key the shape edits. */
  member: string;
  shape: DriveTargetShape;
  /** Units as shown to the student, e.g. "in per tick", "V per tick/s". */
  units: string;
  applies: Applies;
  /** Absent: the value is source only (applies "deploy"). */
  runtime?: DriveTargetRuntime;
  valid?: DriveTargetValid;
  /** Expressions the writer may replace with a literal (RR `lateralInPerTick = inPerTick`, `maxAngVel = Math.PI`). */
  replaceableDefaults?: string[];
}

/** The target map of one profile. */
export interface TargetMap {
  profile: ProfileId;
  targets: DriveTarget[];
}

// Controllers page data model (CONTROLLERS-SPEC sections 3.2 to 3.4): live input, bindings (action labels), profiles,
// the app setting `controls`, and the project copy controls.json.  Type-only: no runtime code, so every pure module
// and node test can import it.
import type { ControlId } from '@shared/protocol';
import type { FileTag } from '@shared/fileTag';

export type { ControlId } from '@shared/protocol';

/** Drawn geometries (controllers/geometry/*); variants of one family reuse its geometry and change only the names. */
export type FamilyId = 'xbox' | 'playstation' | 'f310' | 'switch' | 'generic';
export type FamilyVariant =
  | 'xbox'
  | 'xbox360'
  | 'xboxone'
  | 'ds4'
  | 'dualsense'
  | 'ps4compat'
  | 'f310'
  | 'switchpro'
  | 'generic';

// ------------------------------------------------------------------------------------------------ live input

/** What every live source (this laptop, the robot) produces for one gamepad. */
export interface PadInput {
  /** -1..1; y NEGATIVE = up, exactly like the SDK. */
  axes: { lx: number; ly: number; rx: number; ry: number };
  /** 0..1 */
  triggers: { lt: number; rt: number };
  /** Digital controls, including the touchpad. */
  buttons: Partial<Record<ControlId, boolean>>;
  /** -1..1; y UP positive (the SDK touchpad convention). */
  touch?: { f1?: [number, number]; f2?: [number, number] };
  /** Laptop only, for the non-standard view. */
  raw?: { buttons: number[]; axes: number[]; mapping: string };
}

export interface PadStatus {
  source: 'laptop' | 'robot';
  slot: 1 | 2;
  /** Laptop: present in getGamepads(); robot: the snapshot topic is live and assigned. */
  connected: boolean;
  /** Robot: gamepad.id != -1 (a controller is assigned to this user on the Driver Station). */
  assigned?: boolean;
  /** Robot: a Kinetic virtual gamepad (any app window) is driving this slot. */
  injected?: boolean;
  /** From Gamepad.id (laptop) or Gamepad.Type (robot). */
  detected?: FamilyVariant;
  /** "Xbox 360 Controller (XInput STANDARD GAMEPAD)", "XBOX_360" */
  deviceText?: string;
  /** Laptop only. */
  standardMapping?: boolean;
  /** performance.now() of the last CHANGE in any value, measured in the app; null before the first. */
  lastInputAt: number | null;
}

// ------------------------------------------------------------------------------------------------ bindings

export type BindMode = 'press' | 'hold' | 'toggle' | 'axis' | 'other';
/** user = typed in the app; robot = Kinetic.controls; tunable and scan = unconfirmed guesses until confirmed or edited. */
export type BindSource = 'user' | 'robot' | 'tunable' | 'scan';

export interface Binding {
  /** Stable id, unique within its profile. */
  id: string;
  pad: 1 | 2;
  /** A string that is not a ControlId is an unknown control, kept verbatim ("Not on the diagram"). */
  control: ControlId | string;
  /** Modifiers held first ("LB + A" = with ['left_bumper'], control 'a'). */
  with?: ControlId[];
  /** "Reverse intake" (60 characters shown; the full text in the table). */
  action: string;
  mode: BindMode;
  /** Works during INIT only ("INIT: Red alliance"). */
  initOnly?: boolean;
  /** At most 200 characters. */
  note?: string;
  source: BindSource;
  /** user and robot = true; tunable and scan = false until the user confirms or edits. */
  confirmed: boolean;
  ref?: { topic?: string; tunableId?: string; file?: string; line?: number; snippet?: string };
}

/** One gamepad of a map.  role defaults to "Driver" (pad 1) and "Operator" (pad 2). */
export interface PadMap {
  role: string;
  family: FamilyVariant | 'auto';
  bindings: Binding[];
}

/** The labels of one OpMode (or "All TeleOps" when opMode is undefined). */
export interface ControlMap {
  id: string;
  name: string;
  opMode?: string;
  pads: { 1: PadMap; 2: PadMap };
  /** ms since the epoch */
  updated: number;
}

export interface ControlProfile {
  id: string;
  name: string;
  /** Used for the robot whose hello.robot.name equals this (unless a profile is pinned). */
  robotName?: string;
  maps: ControlMap[];
  /** ms since the epoch */
  updated: number;
}

/** App setting `controls` (settings.json, shared by every window). */
export interface ControlsSettings {
  version: 1;
  profiles: ControlProfile[];
  activeProfileId: string | null;
  /** "Use this profile for every robot". */
  pinned: boolean;
}

/**
 * TeamCode/src/main/assets/kinetic/controls.json in the linked project folder.  Unconfirmed guesses are left out.
 * removed: tombstones (profile id -> delete time, ms), so a profile deleted on one laptop does not come back from a
 * teammate's older copy.
 */
/** controls.json.  The tag keys (program, units, platform; shared/fileTag.ts) are present only when the file has them. */
export interface ControlsProjectFile extends Partial<FileTag> {
  kinetic: 'controls';
  version: 1;
  profiles: ControlProfile[];
  removed?: Record<string, number>;
}

// The app-wide Field and robot defaults as plain types and constants (no React, zustand, IPC, or window), so pure
// modules such as widgets/special/fieldConfig.ts can import them under a node test.  lib/appSettings re-exports them
// with the store and hook that read and write the setting.
import { FTC_DEFAULT_ROBOT_SIZE_IN } from '../../shared/program/ftc.ts';

/** 'auto': the frame the robot code names (Kinetic.setFieldFrame), else Pedro. */
export type FieldFrameSetting = 'auto' | 'pedro' | 'ftc';

/**
 * App-wide defaults of the Field widgets and the Autos page (Settings > Project > Field and robot).  A field stores its
 * own value only when the user overrides it in its settings; unset keys follow these.  Unset here: the built-in
 * season field, 'auto', and the size the robot code publishes (else 18 × 18 in, the FTC maximum).
 */
export interface FieldAppDefaults {
  preset?: string;
  frame?: FieldFrameSetting;
  robotW?: number;
  robotL?: number;
}

/**
 * Robot footprint (in) when neither the widget, the robot code, nor the app setting gives one: the FTC size limit
 * (shared/program/ftc.ts, item 12 plan P3).
 */
export const DEFAULT_ROBOT_SIZE_IN = FTC_DEFAULT_ROBOT_SIZE_IN;

// The starter template's mechanism classes as text, used to create a class the team's project is missing.  Each is the
// Kinetic FTC Template's own subsystems/mechanisms/<Section>.java (template main 2e770b5), so a re-created class keeps
// the API that the template's Robot, Superstructure, and tests call.  One file per class: templateClass<Section>.ts.
// java/templateClass.ts generateTemplateClass fills the placeholders: @PKG@ (the class's package), @ROOT@ (the package of
// RobotConstants), @HEADER@ (the dated "created by Kinetic" line), and @SETPOINTS@ (the Setpoint enum, built from the
// setpoint members the template's map lists).  Generic names only (the template's own); no team data.
import { TEMPLATE_LIFT_JAVA } from './templateClassLift.ts';
import { TEMPLATE_ARM_JAVA } from './templateClassArm.ts';
import { TEMPLATE_FLYWHEEL_JAVA } from './templateClassFlywheel.ts';
import { TEMPLATE_TURRET_JAVA } from './templateClassTurret.ts';
import { TEMPLATE_INTAKE_JAVA } from './templateClassIntake.ts';
import { TEMPLATE_CLAW_JAVA } from './templateClassClaw.ts';

/** The newest template version these texts fit.  A newer template's classes do more (encoder watch, saved zero). */
export const TEMPLATE_CLASS_VERSION = '1.0.0';

/** The class text of each starter-template section, with the placeholders above. */
export const TEMPLATE_CLASS_JAVA = {
  Lift: TEMPLATE_LIFT_JAVA,
  Arm: TEMPLATE_ARM_JAVA,
  Flywheel: TEMPLATE_FLYWHEEL_JAVA,
  Turret: TEMPLATE_TURRET_JAVA,
  Intake: TEMPLATE_INTAKE_JAVA,
  Claw: TEMPLATE_CLAW_JAVA,
} as const;

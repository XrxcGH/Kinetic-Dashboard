// The project file follows the drive motor (TEMPLATE-SPEC "Amendment FB-L6"; FTC backends design 2.6 rule 7).  Shared
// by the renderer (Tunables, through lib/templateSetup.ts) and the main process (New project, electron/lib/
// templateCreate.ts), so both write the same kinetic.project.json values for a new Setup.DRIVE_MOTOR.
// Pure module (node tests import it): no React, no IPC, and no fs; the motor catalog is passed in.
import type { CatalogMotor } from './motorCatalog.ts';

/** A kinetic.project.json value to set (the shape drivetuning/applyModel.ts setProjectValues takes). */
export interface SetupProjectValue {
  path: readonly string[];
  key: string;
  value: number | string | boolean;
}

/** kinetic.project.json robot values the app may replace when a selector changes (design 1.4 and 2.6 rule 7). */
const REPLACEABLE = new Set(['estimated', 'datasheet']);

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * The kinetic.project.json values that follow a new drive motor (design 2.6 rule 7: the selection and the project file
 * agree): robot.motor.rpm becomes the catalog free speed, and robot.maxWheelSpeedIn the free wheel speed through the
 * project's own gear ratio and wheel diameter, tagged `datasheet`, unless the team measured or typed it.  Empty for
 * `sdk`, `custom`, `auto`, or a motor the catalog does not have.
 */
export function driveMotorProjectValues(motorId: string, projectJson: Readonly<Record<string, unknown>> | null | undefined, motors: readonly CatalogMotor[]): SetupProjectValue[] {
  const motor = motors.find((m) => m.id === motorId);
  const robot = projectJson && typeof projectJson.robot === 'object' && projectJson.robot ? (projectJson.robot as Record<string, unknown>) : null;
  if (!motor || !robot) return [];
  const out: SetupProjectValue[] = [];
  const m = robot.motor && typeof robot.motor === 'object' ? (robot.motor as Record<string, unknown>) : null;
  const gear = positive(m?.gearRatio) ? m.gearRatio : 1;
  if (m?.rpm !== motor.freeRpm) out.push({ path: ['robot', 'motor'], key: 'rpm', value: motor.freeRpm });
  if (!m || m.gearRatio === undefined) out.push({ path: ['robot', 'motor'], key: 'gearRatio', value: gear });
  const prov = robot.provenance && typeof robot.provenance === 'object' ? (robot.provenance as Record<string, unknown>).maxWheelSpeedIn : undefined;
  const d = robot.wheelDiameterIn;
  if ((prov === undefined || REPLACEABLE.has(String(prov))) && positive(d)) {
    const speed = ((motor.freeRpm / 60) * Math.PI * d) / gear;
    if (robot.maxWheelSpeedIn !== speed) out.push({ path: ['robot'], key: 'maxWheelSpeedIn', value: speed });
    if (prov !== 'datasheet') out.push({ path: ['robot', 'provenance'], key: 'maxWheelSpeedIn', value: 'datasheet' });
  }
  return out;
}

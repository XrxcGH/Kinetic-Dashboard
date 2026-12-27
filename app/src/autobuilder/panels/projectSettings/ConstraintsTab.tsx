// Project settings, Constraints: the global movement limits against what the robot can physically do.
import type { DrivetrainType } from '@shared/protocol';
import { useAutoBuilder } from '../../store';
import { ConstraintsEditor } from '../ConstraintsEditor';
import { NumberField } from '../controls';
import { usePhysical, useProjectEditor } from '../hooks';
import { formatNumber } from '../logic';

/** How each drivetrain's effective turning radius is measured (matches physicalLimits and KineticProject.effectiveRadiusIn). */
const RADIUS_HINT: Record<DrivetrainType, string> = {
  mecanum: 'Half the track width plus half the wheelbase',
  xdrive: 'From the center to a wheel',
  swerve: 'From the center to a wheel',
  tank: 'Half the track width',
};

/** The drivetrain's name inside a sentence. */
const DRIVETRAIN_IN_TEXT: Record<DrivetrainType, string> = { mecanum: 'mecanum', xdrive: 'X-drive', swerve: 'swerve', tank: 'tank' };

/** "Effective turning radius for mecanum: half the track width plus half the wheelbase." */
function radiusHintText(dt: DrivetrainType): string {
  const h = RADIUS_HINT[dt];
  return `Effective turning radius for ${DRIVETRAIN_IN_TEXT[dt]}: ${h.charAt(0).toLowerCase()}${h.slice(1)}.`;
}

export function ConstraintsTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const physical = usePhysical();
  return (
    <div className="ab-ps-cols">
      <div>
        <h3 className="ab-ps-h">Default constraints</h3>
        <p className="hint">Every path uses these unless it sets its own. Constraint zones override them along part of a path.</p>
        <ConstraintsEditor
          label="Default constraints"
          value={project.defaultConstraints}
          physical={physical}
          onChange={(c, g) => edit((p) => ({ ...p, defaultConstraints: c }), g)}
          onDone={done}
        />
      </div>
      <div>
        <h3 className="ab-ps-h">Physical limits</h3>
        <NumberField
          className="row"
          label="Battery-safe scale"
          unit="%"
          value={Math.round(project.batteryScale * 1000) / 10}
          min={50}
          max={100}
          step={1}
          bigStep={5}
          decimals={1}
          slider={{ min: 50, max: 100, step: 1 }}
          hint="Scales the robot's top speed so paths still work on a tired battery"
          onChange={(v, g) => edit((p) => ({ ...p, batteryScale: Math.round(v! * 10) / 1000 }), g)}
          onDone={done}
        />
        <dl className="ab-dl">
          <dt>Max wheel speed</dt>
          <dd className="mono">{formatNumber(project.robot.maxWheelSpeedIn, 1)} in/s</dd>
          <dt>Velocity cap</dt>
          <dd className="mono">{formatNumber(physical.velIn, 1)} in/s</dd>
          <dt>Turning cap</dt>
          <dd className="mono">{formatNumber(physical.angVelDeg, 0)}°/s</dd>
          <dt>Effective turning radius</dt>
          <dd className="mono">{formatNumber(physical.radiusIn, 2)} in</dd>
        </dl>
        <p className="hint">{radiusHintText(project.robot.drivetrain)}</p>
        <p className="hint">The caps come from the robot's wheel speed and size and apply even when a path is unlimited.</p>
      </div>
    </div>
  );
}

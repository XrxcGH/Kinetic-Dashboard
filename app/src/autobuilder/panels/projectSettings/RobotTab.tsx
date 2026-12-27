// Project settings, Robot: the drivetrain, sizes, and mechanisms, with a live top view.
import type { DrivetrainType, KMechanism, KProject, KRobotConfig } from '@shared/protocol';
import { motorWheelSpeedIn } from '../../model';
import { useAutoBuilder } from '../../store';
import { Msg, NumberField, Segmented, SwitchRow, TextField, newGesture } from '../controls';
import { usePhysical, useProjectEditor } from '../hooks';
import { formatNumber, patchRobot, robotWarnings } from '../logic';
import { RobotDiagram } from '../RobotDiagram';

export function RobotTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const physical = usePhysical();
  const r = project.robot;
  const setRobot = (patch: Partial<KRobotConfig>, g: string, extra?: Partial<KProject>) => edit((p) => ({ ...p, ...extra, robot: patchRobot(p.robot, patch) }), g);
  const warnings = robotWarnings(r);
  const sameAsFrame = r.bumperIn === 0;
  const mech = (i: number, patch: Partial<KMechanism>, g: string) => {
    const mechanisms = r.mechanisms.slice();
    mechanisms[i] = { ...mechanisms[i], ...patch };
    setRobot({ mechanisms }, g);
  };
  return (
    <div className="ab-ps-robot">
      <div className="ab-ps-form">
        <fieldset className="ab-fs">
          <legend>Frame and bumpers</legend>
          <div className="ab-grid2">
            <NumberField label="Frame width" unit="in" value={r.widthIn} min={0} minExclusive max={60} step={0.5} decimals={3} hint="Side to side" onChange={(v, g) => setRobot({ widthIn: v! }, g)} onDone={done} />
            <NumberField label="Frame length" unit="in" value={r.lengthIn} min={0} minExclusive max={60} step={0.5} decimals={3} hint="Front to back" onChange={(v, g) => setRobot({ lengthIn: v! }, g)} onDone={done} />
          </div>
          <SwitchRow
            label="Bumpers or perimeter same as the frame"
            checked={sameAsFrame}
            onChange={(v) => {
              setRobot({ bumperIn: v ? 0 : 0.75 }, newGesture('bumper'));
              done();
            }}
          />
          {!sameAsFrame && (
            <NumberField className="row" label="Bumper thickness" unit="in" value={r.bumperIn} min={0} max={6} step={0.25} decimals={3} hint="Added on every side" onChange={(v, g) => setRobot({ bumperIn: v! }, g)} onDone={done} />
          )}
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Drivetrain</legend>
          <Segmented<DrivetrainType>
            label="Type"
            block
            columns={2}
            value={r.drivetrain}
            options={[
              { value: 'mecanum', label: 'Mecanum' },
              { value: 'xdrive', label: 'X-drive' },
              { value: 'swerve', label: 'Swerve' },
              { value: 'tank', label: 'Tank' },
            ]}
            onChange={(v) => {
              setRobot({ drivetrain: v }, newGesture('drivetrain'), { holonomic: v !== 'tank' });
              done();
            }}
          />
          <SwitchRow
            label="Holonomic paths by default"
            checked={project.holonomic}
            hint={project.holonomic ? 'Paths can strafe and turn freely; a path can still override this' : 'Paths face their direction of travel (tank-style)'}
            onChange={(v) => {
              edit((p) => ({ ...p, holonomic: v }), newGesture('holonomic'));
              done();
            }}
          />
          <div className="ab-grid2">
            <NumberField label="Track width" unit="in" value={r.trackWidthIn} min={0} minExclusive max={60} step={0.25} decimals={3} hint="Left to right wheel contact" onChange={(v, g) => setRobot({ trackWidthIn: v! }, g)} onDone={done} />
            <NumberField label="Wheelbase" unit="in" value={r.wheelbaseIn} min={0} minExclusive max={60} step={0.25} decimals={3} hint="Front to back wheel contact" onChange={(v, g) => setRobot({ wheelbaseIn: v! }, g)} onDone={done} />
            <NumberField label="Wheel diameter" unit="in" value={r.wheelDiameterIn} min={0} minExclusive max={12} step={0.1} decimals={3} onChange={(v, g) => setRobot({ wheelDiameterIn: v! }, g)} onDone={done} />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Top speed</legend>
          <Segmented
            label="Max wheel speed from"
            block
            value={r.motor ? 'motor' : 'measured'}
            options={[
              { value: 'motor', label: 'Motor and gearing' },
              { value: 'measured', label: 'Measured speed' },
            ]}
            onChange={(v) => {
              setRobot({ motor: v === 'motor' ? { rpm: 312, gearRatio: 1 } : null }, newGesture('speed-mode'));
              done();
            }}
          />
          {r.motor ? (
            <>
              <div className="ab-grid2">
                <NumberField label="Motor speed" unit="RPM" value={r.motor.rpm} min={0} minExclusive max={10000} step={1} bigStep={100} decimals={1} hint="Free speed" onChange={(v, g) => setRobot({ motor: { ...r.motor!, rpm: v! } }, g)} onDone={done} />
                <NumberField
                  label="Gear ratio"
                  unit=":1"
                  value={r.motor.gearRatio}
                  min={0}
                  minExclusive
                  max={100}
                  step={0.1}
                  decimals={3}
                  hint="Motor turns per wheel turn"
                  onChange={(v, g) => setRobot({ motor: { ...r.motor!, gearRatio: v! } }, g)}
                  onDone={done}
                />
              </div>
              <div className="ab-computed" aria-live="polite">
                <span className="ab-stat-k">Max wheel speed</span>
                <span className="mono">{formatNumber(motorWheelSpeedIn(r.motor.rpm, r.motor.gearRatio, r.wheelDiameterIn), 1)} in/s</span>
              </div>
            </>
          ) : (
            <NumberField className="row" label="Max wheel speed" unit="in/s" value={r.maxWheelSpeedIn} min={0} minExclusive max={500} step={1} decimals={1} hint="Measured at the wheel surface" onChange={(v, g) => setRobot({ maxWheelSpeedIn: v! }, g)} onDone={done} />
          )}
          <p className="hint">
            Physical caps at {Math.round(project.batteryScale * 100)}% battery scale: {formatNumber(physical.velIn, 1)} in/s and {formatNumber(physical.angVelDeg, 0)}°/s turning.
          </p>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Mass</legend>
          <div className="ab-grid2">
            <NumberField label="Mass" unit="lb" value={r.massLb} min={0} minExclusive max={100} step={0.5} decimals={2} onChange={(v, g) => setRobot({ massLb: v! }, g)} onDone={done} />
            <NumberField
              label="Moment of inertia"
              unit="lb·in²"
              value={r.moiLbIn2 ?? null}
              optional
              placeholder="Optional"
              min={0}
              minExclusive
              step={10}
              decimals={1}
              onChange={(v, g) => setRobot({ moiLbIn2: v }, g)}
              onDone={done}
            />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Tracking point</legend>
          <p className="hint">Where the odometry pose is measured, from the frame center (forward and left are positive).</p>
          <div className="ab-grid2">
            <NumberField label="Forward offset" unit="in" value={r.trackingOffset.xIn} min={-30} max={30} step={0.25} decimals={3} onChange={(v, g) => setRobot({ trackingOffset: { ...r.trackingOffset, xIn: v! } }, g)} onDone={done} />
            <NumberField label="Left offset" unit="in" value={r.trackingOffset.yIn} min={-30} max={30} step={0.25} decimals={3} onChange={(v, g) => setRobot({ trackingOffset: { ...r.trackingOffset, yIn: v! } }, g)} onDone={done} />
          </div>
        </fieldset>

        <fieldset className="ab-fs">
          <legend>Mechanism points</legend>
          <p className="hint">Named points (intake, shooter, camera) drawn on the robot; point-towards zones can aim them.</p>
          {r.mechanisms.length === 0 && <p className="ab-empty">No mechanism points yet.</p>}
          <ul className="ab-mech-list">
            {r.mechanisms.map((m, i) => (
              <li key={i} className="ab-mech">
                <div className="ab-mech-head">
                  <TextField
                    label={`Mechanism ${i + 1} name`}
                    value={m.name}
                    validate={(v) => (!v.trim() ? 'Enter a name' : r.mechanisms.some((o, j) => j !== i && o.name === v.trim()) ? 'That name is already used' : null)}
                    onChange={(v, g) => mech(i, { name: v.trim() }, g)}
                    onDone={done}
                  />
                  <button
                    type="button"
                    className="btn ghost icon small"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => {
                      setRobot({ mechanisms: r.mechanisms.filter((_, j) => j !== i) }, newGesture('mech-remove'));
                      done();
                    }}
                  >
                    <span aria-hidden>×</span>
                  </button>
                </div>
                <div className="ab-grid3">
                  <NumberField label="Forward" unit="in" value={m.xIn} min={-40} max={40} step={0.5} decimals={2} onChange={(v, g) => mech(i, { xIn: v! }, g)} onDone={done} />
                  <NumberField label="Left" unit="in" value={m.yIn} min={-40} max={40} step={0.5} decimals={2} onChange={(v, g) => mech(i, { yIn: v! }, g)} onDone={done} />
                  <NumberField label="Facing" unit="°" value={m.headingDeg} min={-180} max={180} step={15} decimals={1} onChange={(v, g) => mech(i, { headingDeg: v! }, g)} onDone={done} />
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              const names = new Set(r.mechanisms.map((m) => m.name));
              const base = ['Intake', 'Shooter', 'Camera'].find((n) => !names.has(n)) ?? `Mechanism ${r.mechanisms.length + 1}`;
              setRobot({ mechanisms: [...r.mechanisms, { name: base, xIn: r.lengthIn / 2, yIn: 0, headingDeg: 0 }] }, newGesture('mech-add'));
              done();
            }}
          >
            <span aria-hidden>+</span> Add mechanism point
          </button>
        </fieldset>
      </div>
      <aside className="ab-ps-diagram" aria-label="Robot diagram">
        <RobotDiagram robot={r} size={260} />
        <ul className="ab-legend">
          <li>
            <span className="ab-lg frame" aria-hidden /> Frame
          </li>
          {r.bumperIn > 0 && (
            <li>
              <span className="ab-lg bumper" aria-hidden /> Bumpers
            </li>
          )}
          <li>
            <span className="ab-lg wheel" aria-hidden /> Wheels
          </li>
          <li>
            <span className="ab-lg track" aria-hidden /> Tracking point
          </li>
          {r.mechanisms.length > 0 && (
            <li>
              <span className="ab-lg mech" aria-hidden /> Mechanisms
            </li>
          )}
        </ul>
        {warnings.map((w) => (
          <Msg key={w} kind="warn">
            {w}
          </Msg>
        ))}
      </aside>
    </div>
  );
}

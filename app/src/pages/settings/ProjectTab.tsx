// Settings > Project: the FTC project folder and the field and robot defaults.
import { useEffect, useState } from 'react';
import { isElectron, native } from '../../lib/ipc';
import { notify, notifyError } from '../../components/toast';
import { chooseProjectDir, DEFAULT_ROBOT_SIZE_IN, useFieldAppDefaults, useProjectDir, type FieldFrameSetting } from '../../lib/appSettings';
import { DEFAULT_FIELD_PRESET, FIELD_PRESETS } from '../../field/presets';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { Card, IC, Icon, Row } from './blocks';

export function ProjectTab() {
  const [dir, setDir] = useProjectDir();
  return (
    <div className="settings-cards">
      <Card id="project" title="Project folder" sub="Your FTC robot code: the folder that contains TeamCode." icon={IC.folder} wide>
        <div className={`settings-path ${dir ? '' : 'unset'}`} title={dir || 'Not set'}>
          <Icon d={IC.folder} size={18} />
          <span className="mono truncate">{dir || 'No folder chosen yet'}</span>
        </div>
        <div className="toolbar settings-actions">
          <button
            className="btn primary"
            disabled={!isElectron}
            onClick={() =>
              void chooseProjectDir(dir).then(
                (d) => d && notify(`Project folder set to ${d}.`, 'ok'),
                (e) => notifyError('Could not choose a folder', e),
              )
            }
          >
            Choose folder…
          </button>
          {dir && isElectron && (
            <button className="btn" onClick={() => void native.shell.openPath(dir).catch((e) => notifyError('Could not open the folder', e))}>
              Show in file manager
            </button>
          )}
          <button className="btn ghost" disabled={!dir} onClick={() => setDir('')}>
            Clear
          </button>
          {!isElectron && <span className="hint">Choosing a folder needs the Kinetic desktop app.</span>}
        </div>
        <ul className="settings-uses">
          <li>
            <strong>Tunables</strong>: Write to code rewrites the constants in your Java files, and field docs come from your comments.
          </li>
          <li>
            <strong>Code &amp; Deploy</strong>: builds this project and installs it on the robot.
          </li>
        </ul>
      </Card>
      <FieldDefaultsCard />
    </div>
  );
}

const FIELD_FRAMES: readonly FieldFrameSetting[] = ['auto', 'pedro', 'ftc'];
const FIELD_FRAME_TEXT: Record<FieldFrameSetting, { label: string; title: string }> = {
  auto: { label: 'Automatic', title: 'The frame the robot code names with Kinetic.setFieldFrame, else Pedro' },
  pedro: { label: 'Pedro', title: 'Origin in the red alliance wall / audience corner, 0 to 144 in' },
  ftc: { label: 'FTC field frame', title: 'Origin at the field center, -72 to 72 in, +y from the red wall toward blue' },
};
const SIZE_MODES = ['auto', 'custom'] as const;

/** Robot size input: a number field that commits on blur or Enter (an empty or bad value goes back). */
function InchInput({ id, value, onCommit, label }: { id: string; value: number; onCommit(v: number): void; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v) && v >= 1 && v <= 40) onCommit(Math.round(v * 100) / 100);
    else setText(String(value));
  };
  return (
    <input
      id={id}
      className="input mono"
      type="number"
      min={1}
      max={40}
      step={0.1}
      value={text}
      aria-label={label}
      style={{ width: 88 }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

function FieldDefaultsCard() {
  const [fd, setFd] = useFieldAppDefaults();
  const frame = fd.frame ?? 'auto';
  const sizeMode = fd.robotW && fd.robotL ? 'custom' : 'auto';
  const w = fd.robotW ?? DEFAULT_ROBOT_SIZE_IN;
  const l = fd.robotL ?? DEFAULT_ROBOT_SIZE_IN;
  const isDefault = !fd.preset && !fd.frame && sizeMode === 'auto';
  return (
    <Card
      id="field"
      title="Field and robot"
      sub="Defaults for every Field widget and the Autos page. A field can still override them in its own settings."
      icon={IC.grid}
      wide
    >
      <div className="settings-rows">
        <Row
          label="Field drawing"
          hint="BIOBUZZ 2026-27 is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed). Choose Plain tiles for another season or a practice field."
          htmlFor="set-field-preset"
        >
          <select id="set-field-preset" className="select" style={{ maxWidth: '100%' }} value={fd.preset ?? DEFAULT_FIELD_PRESET} onChange={(e) => setFd({ preset: e.target.value === DEFAULT_FIELD_PRESET ? undefined : e.target.value })}>
            {FIELD_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === 'plain' ? 'Plain tiles (12 ft, 6 × 6)' : p.name}
              </option>
            ))}
          </select>
        </Row>
        <Row
          label="Field frame"
          hint="How to read poses whose robot code names no frame. Use the FTC field frame for Road Runner, SparkFun OTOS, or SDK AprilTag poses, and Pedro for Pedro Pathing. Code that calls Kinetic.setFieldFrame always wins."
          labelId="set-field-frame-label"
          stack
        >
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-field-frame-label" onKeyDown={(e) => rovingKeyDown(e, FIELD_FRAMES, frame, (v) => setFd({ frame: v === 'auto' ? undefined : v }))}>
            {FIELD_FRAMES.map((f, i) => (
              <button
                key={f}
                role="radio"
                aria-checked={frame === f}
                tabIndex={rovingTabIndex(FIELD_FRAMES, frame, i)}
                className={frame === f ? 'active' : ''}
                title={FIELD_FRAME_TEXT[f].title}
                onClick={() => setFd({ frame: f === 'auto' ? undefined : f })}
              >
                {FIELD_FRAME_TEXT[f].label}
              </button>
            ))}
          </div>
        </Row>
        <Row
          label="Robot size"
          hint={
            sizeMode === 'auto'
              ? `The size the robot code publishes (Kinetic.setRobotSize, or a route's robot size), else the Auto Builder project's robot (with bumpers), else ${DEFAULT_ROBOT_SIZE_IN} × ${DEFAULT_ROBOT_SIZE_IN} in, the FTC maximum.`
              : 'Width (side to side) by length (front to back), in inches. Used when the robot code does not publish its size and there is no Auto Builder project.'
          }
          labelId="set-robot-size-label"
          stack
        >
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div
              className="seg settings-seg"
              role="radiogroup"
              aria-labelledby="set-robot-size-label"
              onKeyDown={(e) => rovingKeyDown(e, SIZE_MODES, sizeMode, (m) => setFd(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l }))}
            >
              {SIZE_MODES.map((m, i) => (
                <button
                  key={m}
                  role="radio"
                  aria-checked={sizeMode === m}
                  tabIndex={rovingTabIndex(SIZE_MODES, sizeMode, i)}
                  className={sizeMode === m ? 'active' : ''}
                  onClick={() => setFd(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l })}
                >
                  {m === 'auto' ? 'Automatic' : 'Custom'}
                </button>
              ))}
            </div>
            {sizeMode === 'custom' && (
              <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                <InchInput id="set-robot-w" value={w} label="Robot width (in)" onCommit={(v) => setFd({ robotW: v, robotL: l })} />
                <span aria-hidden="true">×</span>
                <InchInput id="set-robot-l" value={l} label="Robot length (in)" onCommit={(v) => setFd({ robotW: w, robotL: v })} />
                <span className="hint">in</span>
              </span>
            )}
          </div>
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button className="btn ghost" disabled={isDefault} onClick={() => setFd({ preset: undefined, frame: undefined, robotW: undefined, robotL: undefined })}>
          Reset field and robot defaults
        </button>
      </div>
    </Card>
  );
}

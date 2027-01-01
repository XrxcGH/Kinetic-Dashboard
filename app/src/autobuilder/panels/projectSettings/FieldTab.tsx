// Project settings, Field: the preset, frame, wall margin, and alliances.
import { useRef } from 'react';
import type { AllianceColor, AllianceFlip, AutoFrame, CollisionMode } from '@shared/protocol';
import { FIELD_PRESETS } from '../../../field/presets';
import { ALLIANCE_FLIP_LABELS } from '../../model';
import { flipFix, flipHint, withFieldPreset } from '../../presets';
import { useAutoBuilder } from '../../store';
import { Msg, NumberField, Segmented, SelectField, newGesture } from '../controls';
import { useProjectEditor } from '../hooks';
import { changeProjectFrame, syncMirrors, withAllianceFlip } from '../logic';

export function FieldTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const preset = FIELD_PRESETS.find((p) => p.id === project.fieldPreset);
  const presetSized = !!preset && preset.size > 0;
  const fix = flipFix(project);
  const alliancesRef = useRef<HTMLDivElement>(null);
  return (
    <div className="ab-ps-cols">
      <div>
        <h3 className="ab-ps-h">Field</h3>
        <SelectField
          label="Field preset"
          value={preset ? preset.id : project.fieldPreset}
          options={[
            ...FIELD_PRESETS.map((p) => ({ value: p.id, label: p.name })),
            ...(preset ? [] : [{ value: project.fieldPreset, label: `${project.fieldPreset} (not built in)` }]),
          ]}
          hint="Draws the season's field and offers its no-go areas"
          onChange={(id) => {
            edit((pr) => withFieldPreset(pr, id), newGesture('preset'));
            done();
          }}
        />
        <div className="ab-grid2">
          <NumberField
            label="Field size"
            unit="in"
            value={project.fieldSizeIn}
            min={48}
            max={300}
            step={0.5}
            decimals={3}
            disabled={presetSized}
            hint={presetSized ? 'Set by the preset' : 'Wall to wall'}
            onChange={(v, g) => edit((p) => syncMirrors({ ...p, fieldSizeIn: v! }), g)}
            onDone={done}
          />
          <NumberField
            label="Tiles per side"
            value={project.fieldTiles}
            min={1}
            max={12}
            integer
            step={1}
            decimals={0}
            disabled={presetSized}
            onChange={(v, g) => edit((p) => ({ ...p, fieldTiles: v! }), g)}
            onDone={done}
          />
        </div>
        <Segmented<AutoFrame>
          label="Coordinate frame"
          block
          value={project.frame}
          options={[
            { value: 'pedro', label: 'Corner origin (Pedro)', text: 'Origin in the red audience corner, 0 to the field size' },
            { value: 'ftc', label: 'Center origin (FTC)', text: 'The official FTC frame with the origin at the field center' },
          ]}
          onChange={(v) => {
            edit((p) => changeProjectFrame(p, v), newGesture('frame'));
            done();
          }}
        />
        <p className="hint">No-go areas and linked waypoints are converted. Existing paths keep their own frame; new paths use this one.</p>
        <NumberField
          className="row"
          label="Wall margin"
          unit="in"
          value={project.wallMarginIn}
          min={0}
          max={24}
          step={0.5}
          decimals={2}
          hint="Clearance the robot keeps from the field walls"
          onChange={(v, g) => edit((p) => ({ ...p, wallMarginIn: v! }), g)}
          onDone={done}
        />
      </div>
      <div ref={alliancesRef}>
        <h3 className="ab-ps-h">Alliances</h3>
        <Segmented<AllianceColor>
          label="Paths are drawn for"
          block
          value={project.defaultAlliance}
          options={[
            { value: 'red', label: 'Red alliance' },
            { value: 'blue', label: 'Blue alliance' },
          ]}
          onChange={(v) => {
            edit((p) => ({ ...p, defaultAlliance: v }), newGesture('alliance'));
            done();
          }}
        />
        <SelectField
          label="The other alliance's version"
          value={project.allianceFlip}
          options={(Object.keys(ALLIANCE_FLIP_LABELS) as AllianceFlip[]).map((f) => ({ value: f, label: ALLIANCE_FLIP_LABELS[f] }))}
          hint={flipHint(project)}
          onChange={(v) => {
            edit((p) => withAllianceFlip(p, v), newGesture('flip'));
            done();
          }}
        />
        {fix && (
          <>
            <Msg kind="warn">{fix.text}</Msg>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                edit((p) => withAllianceFlip(p, fix.flip), newGesture('flip'));
                done();
                // the button goes away with the fix: keep the keyboard focus on the list it set
                alliancesRef.current?.querySelector('select')?.focus();
              }}
            >
              Use Rotate 180°
            </button>
          </>
        )}
        <Segmented<CollisionMode>
          label="When an auto hits a no-go area on the robot"
          block
          value={project.collisionMode}
          options={[
            { value: 'warn', label: 'Warn and run' },
            { value: 'refuse', label: 'Refuse to start' },
          ]}
          onChange={(v) => {
            edit((p) => ({ ...p, collisionMode: v }), newGesture('collision-mode'));
            done();
          }}
        />
      </div>
    </div>
  );
}

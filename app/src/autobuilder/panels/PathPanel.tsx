// Path settings: constraints (project defaults or a per-path override with presets), ideal starting state, goal end
// state, holonomic / non-holonomic, reversed, and folder.  Shows the path's length and time from the trajectory.
import { useMemo } from 'react';
import type { KPath } from '@shared/protocol';
import { usePathTrajectory } from '../derived';
import { OptimizeLink, SlowerNote } from '../optimize/ui/OptimizeButton';
import { fileKey, useAutoBuilder } from '../store';
import { ConstraintsEditor } from './ConstraintsEditor';
import { Msg, NumberField, SelectField, SwitchRow, TextField, newGesture } from './controls';
import { folderFor } from '../ioCore';
import { otherFolders, usePathEditor, usePhysical } from './hooks';
import { capWarnings, formatNumber, formatSeconds } from './logic';
import { secondsLabel, useSeasonTiming } from '../../lib/season';

export function PathPanel({ pathName }: { pathName: string }) {
  const path = useAutoBuilder((s) => s.files[fileKey('path', pathName)]?.doc as KPath | undefined);
  const project = useAutoBuilder((s) => s.project);
  const files = useAutoBuilder((s) => s.files);
  const setDialog = useAutoBuilder((s) => s.setDialog);
  const { edit, done } = usePathEditor(pathName);
  const physical = usePhysical();
  const traj = usePathTrajectory(pathName);
  const { autoS } = useSeasonTiming();
  const folders = useMemo(
    () => [...new Set(Object.values(files).map((e) => (e.doc as { folder?: string | null }).folder).filter((f): f is string => !!f))].sort(),
    [files],
  );
  if (!path) return null;
  const holonomic = path.holonomic ?? project.holonomic;
  const set = (patch: Partial<KPath>, g: string) => edit((p) => ({ ...p, ...patch }), g);
  const defaults = project.defaultConstraints;
  const defWarn = capWarnings(defaults, physical);

  return (
    <div className="ab-path-settings">
      <div className="ab-stats" aria-label="Path summary">
        {traj?.traj ? (
          <>
            <span>
              <span className="ab-stat-k">Length</span> <span className="mono">{formatNumber(traj.traj.lengthIn, 1)} in</span>
            </span>
            <span>
              <span className="ab-stat-k">Time</span> <span className="mono">{formatSeconds(traj.traj.totalTimeS)}</span>
            </span>
            <OptimizeLink fileKey={fileKey('path', pathName)} />
          </>
        ) : (
          traj?.error && <Msg kind="error">{traj.error}</Msg>
        )}
      </div>
      {traj?.traj && <SlowerNote path={path} timeS={traj.traj.totalTimeS} />}
      {traj?.traj && traj.traj.totalTimeS > autoS && <Msg kind="warn">{`This path alone is longer than the ${secondsLabel(autoS)} AUTO period.`}</Msg>}

      <h4 className="ab-sub">Constraints</h4>
      <SwitchRow
        label="Use the project defaults"
        checked={path.useDefaultConstraints}
        hint={path.useDefaultConstraints ? 'Turn off to set limits for this path only' : 'This path uses its own limits'}
        onChange={(v) => {
          // Turning the override on starts from the current defaults, so the path does not jump.
          set(v ? { useDefaultConstraints: true } : { useDefaultConstraints: false, globalConstraints: { ...defaults } }, newGesture('use-defaults'));
          done();
        }}
      />
      {path.useDefaultConstraints ? (
        <div className="ab-defaults-card">
          <div className="ab-kv mono">
            {defaults.unlimited ? (
              <span>Unlimited (physical limits only)</span>
            ) : (
              <>
                <span>{formatNumber(defaults.maxVelIn, 1)} in/s</span>
                <span>{formatNumber(defaults.maxAccIn, 1)} in/s²</span>
                <span>{formatNumber(defaults.maxAngVelDeg, 0)}°/s</span>
                <span>{formatNumber(defaults.maxAngAccDeg, 0)}°/s²</span>
              </>
            )}
          </div>
          {defWarn.velocity && <Msg kind="warn">{defWarn.velocity}</Msg>}
          <button type="button" className="ab-link" onClick={() => setDialog({ kind: 'project', tab: 'constraints' })}>
            Edit the project defaults
          </button>
        </div>
      ) : (
        <ConstraintsEditor label="Path constraints" value={path.globalConstraints} physical={physical} onChange={(c, g) => set({ globalConstraints: c }, g)} onDone={done} />
      )}

      <h4 className="ab-sub">Start and end</h4>
      <div className="ab-grid2">
        <NumberField
          label="Start velocity"
          unit="in/s"
          value={path.idealStartingState.velocityIn}
          min={0}
          step={1}
          decimals={1}
          onChange={(v, g) => set({ idealStartingState: { ...path.idealStartingState, velocityIn: v! } }, g)}
          onDone={done}
        />
        <NumberField
          label="Start rotation"
          unit="°"
          value={path.idealStartingState.rotationDeg}
          min={-180}
          max={180}
          step={15}
          bigStep={45}
          decimals={1}
          disabled={!holonomic}
          onChange={(v, g) => set({ idealStartingState: { ...path.idealStartingState, rotationDeg: v! } }, g)}
          onDone={done}
        />
        <NumberField
          label="End velocity"
          unit="in/s"
          value={path.goalEndState.velocityIn}
          min={0}
          step={1}
          decimals={1}
          hint={path.goalEndState.velocityIn > 0 ? 'Keeps moving into the next step' : undefined}
          onChange={(v, g) => set({ goalEndState: { ...path.goalEndState, velocityIn: v! } }, g)}
          onDone={done}
        />
        <NumberField
          label="End rotation"
          unit="°"
          value={path.goalEndState.rotationDeg}
          min={-180}
          max={180}
          step={15}
          bigStep={45}
          decimals={1}
          disabled={!holonomic}
          onChange={(v, g) => set({ goalEndState: { ...path.goalEndState, rotationDeg: v! } }, g)}
          onDone={done}
        />
      </div>
      {!holonomic && <p className="hint">A non-holonomic robot faces its direction of travel, so rotations come from the path.</p>}

      <h4 className="ab-sub">Options</h4>
      <SelectField
        label="Drive style"
        value={path.holonomic === true ? 'on' : path.holonomic === false ? 'off' : 'project'}
        options={[
          { value: 'project', label: `Project default (${project.holonomic ? 'holonomic' : 'non-holonomic'})` },
          { value: 'on', label: 'Holonomic (can strafe and turn freely)' },
          { value: 'off', label: 'Non-holonomic (faces its direction of travel)' },
        ]}
        onChange={(v) => {
          edit((p) => {
            const next = { ...p };
            if (v === 'project') delete next.holonomic;
            else next.holonomic = v === 'on';
            return next;
          }, newGesture('holonomic'));
          done();
        }}
      />
      <SwitchRow
        label="Reversed"
        checked={path.reversed}
        disabled={holonomic}
        hint={holonomic ? 'Only for non-holonomic paths' : 'Drive the path backward (the back of the robot leads)'}
        onChange={(v) => {
          set({ reversed: v }, newGesture('reversed'));
          done();
        }}
      />
      <TextField
        label="Folder"
        value={path.folder ?? ''}
        placeholder="No folder"
        list={folders}
        hint="Groups files in the list; it does not change the file name"
        onChange={(v, g) =>
          edit((p) => {
            const next = { ...p };
            if (v.trim()) next.folder = v.trim();
            else delete next.folder;
            return next;
          }, g)
        }
        onDone={() => {
          edit((p) => {
            const folder = folderFor(p.folder, otherFolders('path', pathName));
            return folder && folder !== p.folder ? { ...p, folder } : p;
          });
          done();
        }}
      />
    </div>
  );
}

// The path's lists (rotation targets, event markers, constraint zones, point-towards zones): compact rows that select
// an item, an "Add" button that places the new item at the preview position, and the editor of each item kind.
// Positions t are in waypoint units (0 = first waypoint, 1 = second, 1.5 = halfway between the second and third).
import type { AllianceColor, KCommandNode, KConstraintZone, KEventMarker, KPath, KPointTowardsZone, KProject, KRotationTarget } from '@shared/protocol';
import { pathTrajectory } from '../derived';
import { sampleAt } from '../math/trajectory';
import { addConstraintZone, addEventMarker, addPointTowardsZone, addRotationTarget, removeItem, updateItem } from '../pathEdit';
import { fileKey, useAutoBuilder, type Selection } from '../store';
import { MarkerCommandTree } from './CommandTree';
import { ConstraintsEditor } from './ConstraintsEditor';
import { Msg, NameCombo, NumberField, Segmented, SelectField, SwitchRow, TextField, newGesture } from './controls';
import { useCommandSuggestions, usePathEditor, usePhysical, useRegisteredCommands } from './hooks';
import { formatNumber } from './logic';

export type ListKind = 'rotationTarget' | 'eventMarker' | 'constraintZone' | 'pointTowardsZone';
const LIST_KEY = {
  rotationTarget: 'rotationTargets',
  eventMarker: 'eventMarkers',
  constraintZone: 'constraintZones',
  pointTowardsZone: 'pointTowardsZones',
} as const;
export const LIST_TITLE: Record<ListKind, string> = {
  rotationTarget: 'Rotation targets',
  eventMarker: 'Event markers',
  constraintZone: 'Constraint zones',
  pointTowardsZone: 'Point-towards zones',
};
export const ITEM_NAME: Record<ListKind, string> = {
  rotationTarget: 'Rotation target',
  eventMarker: 'Event marker',
  constraintZone: 'Constraint zone',
  pointTowardsZone: 'Point-towards zone',
};
const GLYPH: Record<ListKind, string> = { rotationTarget: '⟳', eventMarker: '⚐', constraintZone: '▤', pointTowardsZone: '⌖' };
const EMPTY: Record<ListKind, string> = {
  rotationTarget: 'Turn the robot to a heading at a point along the path (holonomic paths).',
  eventMarker: 'Run a command when the robot reaches a point; a zoned marker stops at its end.',
  constraintZone: 'Slow down or speed up between two points; the first zone in the list wins where zones overlap.',
  pointTowardsZone: 'Keep the robot (or a mechanism) aimed at a field point between two points.',
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Where a new item goes: the preview position on the path, else the middle.  Read when an item is added, not on
 *  every render: subscribing to the preview time re-rendered all four lists on every frame of playback. */
function previewT(path: KPath, project: KProject, alliance: AllianceColor | null): number {
  const max = path.waypoints.length - 1;
  const timeS = useAutoBuilder.getState().preview.timeS;
  const traj = timeS > 0 ? pathTrajectory(path, project, alliance).traj : null;
  if (traj && timeS < traj.totalTimeS) return r2(Math.min(max - 0.01, Math.max(0.01, sampleAt(traj, timeS).t)));
  return r2(max / 2);
}

export function ItemList({ pathName, kind }: { pathName: string; kind: ListKind }) {
  const path = useAutoBuilder((s) => s.files[fileKey('path', pathName)]?.doc as KPath | undefined);
  const selection = useAutoBuilder((s) => s.selection);
  const select = useAutoBuilder((s) => s.select);
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = usePathEditor(pathName);
  if (!path) return null;
  const list = path[LIST_KEY[kind]] as unknown[];
  const max = path.waypoints.length - 1;

  const addItem = () => {
    const t = previewT(path, project, useAutoBuilder.getState().view.alliance);
    const g = newGesture(`add-${kind}`);
    const lo = r2(Math.max(0, t - 0.25));
    const hi = r2(Math.min(max, t + 0.25));
    let index = 0;
    edit(
      (p) => {
        let next: KPath;
        switch (kind) {
          case 'rotationTarget': {
            const r: KRotationTarget = { t, rotationDeg: 0 };
            next = addRotationTarget(p, r);
            index = next.rotationTargets.indexOf(r);
            break;
          }
          case 'eventMarker': {
            const m: KEventMarker = { name: '', t, command: null };
            next = addEventMarker(p, m);
            index = next.eventMarkers.indexOf(m);
            break;
          }
          case 'constraintZone':
            next = addConstraintZone(p, { name: `Zone ${p.constraintZones.length + 1}`, minT: lo, maxT: hi, constraints: { ...(p.useDefaultConstraints ? project.defaultConstraints : p.globalConstraints), maxVelIn: 20 } });
            index = next.constraintZones.length - 1;
            break;
          case 'pointTowardsZone': {
            const S = project.fieldSizeIn;
            const center = project.frame === 'ftc' ? { x: 0, y: 0 } : { x: S / 2, y: S / 2 };
            next = addPointTowardsZone(p, { name: `Aim ${p.pointTowardsZones.length + 1}`, minT: lo, maxT: hi, x: r2(center.x), y: r2(center.y), offsetDeg: 0 });
            index = next.pointTowardsZones.length - 1;
            break;
          }
        }
        return next;
      },
      g,
    );
    select({ kind, index: Math.max(0, index) } as Selection);
    done();
  };

  return (
    <div className="ab-items">
      {list.length === 0 ? (
        <p className="ab-empty">{EMPTY[kind]}</p>
      ) : (
        <ul className="ab-item-list" aria-label={LIST_TITLE[kind]}>
          {list.map((it, i) => {
            const sel = selection.kind === kind && selection.index === i;
            const { title, meta } = summary(kind, it);
            return (
              <li key={i}>
                <button
                  type="button"
                  className={`ab-item${sel ? ' selected' : ''}`}
                  aria-pressed={sel}
                  onClick={() => select(sel ? { kind: 'none' } : ({ kind, index: i } as Selection))}
                >
                  <span className="ab-item-glyph" aria-hidden>
                    {GLYPH[kind]}
                  </span>
                  <span className="ab-item-title">{title}</span>
                  <span className="ab-item-meta mono">{meta}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="btn small" onClick={addItem}>
        <span aria-hidden>+</span> Add {ITEM_NAME[kind].toLowerCase()}
      </button>
    </div>
  );
}

function summary(kind: ListKind, it: unknown): { title: string; meta: string } {
  switch (kind) {
    case 'rotationTarget': {
      const r = it as KRotationTarget;
      return { title: `${formatNumber(r.rotationDeg, 1)}°`, meta: `at ${formatNumber(r.t, 2)}` };
    }
    case 'eventMarker': {
      const m = it as KEventMarker;
      const zoned = typeof m.endT === 'number';
      return { title: m.name || 'Unnamed marker', meta: zoned ? `${formatNumber(m.t, 2)}–${formatNumber(m.endT!, 2)}` : `at ${formatNumber(m.t, 2)}` };
    }
    case 'constraintZone': {
      const z = it as KConstraintZone;
      return { title: z.name || 'Zone', meta: `${formatNumber(z.minT, 2)}–${formatNumber(z.maxT, 2)} · ${z.constraints.unlimited ? 'unlimited' : `${formatNumber(z.constraints.maxVelIn, 1)} in/s`}` };
    }
    case 'pointTowardsZone': {
      const z = it as KPointTowardsZone;
      return { title: z.name || 'Aim', meta: `${formatNumber(z.minT, 2)}–${formatNumber(z.maxT, 2)}` };
    }
  }
}

/** Editor of the selected list item. */
export function ItemEditor({ pathName, kind, index }: { pathName: string; kind: ListKind; index: number }) {
  const path = useAutoBuilder((s) => s.files[fileKey('path', pathName)]?.doc as KPath | undefined);
  const project = useAutoBuilder((s) => s.project);
  const select = useAutoBuilder((s) => s.select);
  const { edit, done } = usePathEditor(pathName);
  const physical = usePhysical();
  const suggestions = useCommandSuggestions();
  const registered = useRegisteredCommands();
  if (!path) return null;
  const key = LIST_KEY[kind];
  const item = (path[key] as unknown[])[index];
  if (!item) return null;
  const max = path.waypoints.length - 1;
  const tSlider = { min: 0, max, step: 0.01 };
  const tHint = 'In waypoints: 0 is the start, 1 the second waypoint';
  const patch = (p: Record<string, unknown>, g: string) => edit((doc) => updateItem(doc, key, index, p as never), g);
  const remove = () => {
    edit((doc) => removeItem(doc, key, index), newGesture(`remove-${kind}`), { kind: 'none' });
    done();
    select({ kind: 'none' });
  };
  const holonomic = path.holonomic ?? project.holonomic;
  const tField = (label: string, value: number, field: string, extra?: { warning?: string }) => (
    <NumberField
      className="row"
      label={label}
      value={value}
      min={0}
      max={max}
      step={0.05}
      bigStep={0.5}
      decimals={2}
      slider={tSlider}
      hint={label === 'Position' || label === 'Start' ? tHint : undefined}
      warning={extra?.warning}
      onChange={(v, g) => patch({ [field]: v! }, g)}
      onDone={done}
    />
  );

  let body: JSX.Element;
  switch (kind) {
    case 'rotationTarget': {
      const r = item as KRotationTarget;
      body = (
        <>
          {!holonomic && <Msg kind="warn">This path is not holonomic, so rotation targets are ignored.</Msg>}
          {tField('Position', r.t, 't')}
          <NumberField className="row" label="Rotation" unit="°" value={r.rotationDeg} min={-180} max={180} step={15} bigStep={45} decimals={1} onChange={(v, g) => patch({ rotationDeg: v! }, g)} onDone={done} />
        </>
      );
      break;
    }
    case 'eventMarker': {
      const m = item as KEventMarker;
      const zoned = typeof m.endT === 'number';
      const custom = m.command !== null;
      body = (
        <>
          <NameCombo
            label="Name"
            value={m.name}
            placeholder="intake"
            suggestions={suggestions}
            known={custom ? null : registered.names}
            onChange={(v, g) => patch({ name: v }, g)}
            onDone={done}
          />
          {tField(zoned ? 'Start' : 'Position', m.t, 't')}
          <SwitchRow
            label="Zoned"
            checked={zoned}
            hint="A zoned marker interrupts its command at the end position"
            onChange={(v) => {
              edit((doc) => {
                const list = doc.eventMarkers.slice();
                const cur = { ...list[index] };
                if (v) cur.endT = r2(Math.min(max, cur.t + 0.5));
                else delete cur.endT;
                list[index] = cur;
                return { ...doc, eventMarkers: list };
              }, newGesture('zoned'));
              done();
            }}
          />
          {zoned && tField('End', m.endT!, 'endT', { warning: m.endT! < m.t ? 'The end is before the start' : undefined })}
          <Segmented
            label="When it is reached"
            block
            value={custom ? 'custom' : 'named'}
            options={[
              { value: 'named', label: m.name ? `Run “${m.name}”` : 'Run the named command', text: 'Run the named command with the marker name' },
              { value: 'custom', label: 'Custom commands' },
            ]}
            onChange={(v) => {
              const command: KCommandNode | null = v === 'named' ? null : { type: 'sequential', children: m.name ? [{ type: 'named', name: m.name }] : [] };
              patch({ command }, newGesture('marker-mode'));
              done();
            }}
          />
          {custom && <MarkerCommandTree root={m.command!} markerName={m.name || 'marker'} onChange={(next, g) => patch({ command: next }, g)} onDone={done} />}
          <p className="hint">Marker commands end when the path ends.</p>
        </>
      );
      break;
    }
    case 'constraintZone': {
      const z = item as KConstraintZone;
      const firstWins = path.constraintZones.findIndex((o, i) => i < index && o.minT < z.maxT && z.minT < o.maxT);
      body = (
        <>
          <TextField label="Name" value={z.name} onChange={(v, g) => patch({ name: v }, g)} onDone={done} />
          {tField('Start', z.minT, 'minT')}
          {tField('End', z.maxT, 'maxT', { warning: z.maxT <= z.minT ? 'The end must be after the start' : undefined })}
          {firstWins >= 0 && <Msg kind="info">“{path.constraintZones[firstWins].name}” comes first in the list, so it wins where they overlap.</Msg>}
          <ConstraintsEditor label={`${z.name || 'Zone'} constraints`} value={z.constraints} physical={physical} onChange={(c, g) => patch({ constraints: c }, g)} onDone={done} />
        </>
      );
      break;
    }
    case 'pointTowardsZone': {
      const z = item as KPointTowardsZone;
      const mechs = project.robot.mechanisms;
      body = (
        <>
          {!holonomic && <Msg kind="warn">This path is not holonomic, so point-towards zones are ignored.</Msg>}
          <TextField label="Name" value={z.name} onChange={(v, g) => patch({ name: v }, g)} onDone={done} />
          {tField('Start', z.minT, 'minT')}
          {tField('End', z.maxT, 'maxT', { warning: z.maxT <= z.minT ? 'The end must be after the start' : undefined })}
          <div className="ab-grid2">
            <NumberField label="Target X" unit="in" value={z.x} decimals={3} step={0.5} bigStep={6} onChange={(v, g) => patch({ x: v! }, g)} onDone={done} />
            <NumberField label="Target Y" unit="in" value={z.y} decimals={3} step={0.5} bigStep={6} onChange={(v, g) => patch({ y: v! }, g)} onDone={done} />
          </div>
          <NumberField className="row" label="Rotation offset" unit="°" value={z.offsetDeg} min={-180} max={180} step={5} bigStep={45} decimals={1} onChange={(v, g) => patch({ offsetDeg: v! }, g)} onDone={done} />
          <SelectField
            label="Aim with"
            value={z.mechanism ?? ''}
            options={[{ value: '', label: 'The robot front' }, ...mechs.map((m) => ({ value: m.name, label: m.name }))]}
            hint={mechs.length ? undefined : 'Add mechanism points (shooter, intake) in Project settings to aim them'}
            onChange={(v) => {
              edit((doc) => {
                const list = doc.pointTowardsZones.slice();
                const cur = { ...list[index] };
                if (v) cur.mechanism = v;
                else delete cur.mechanism;
                list[index] = cur;
                return { ...doc, pointTowardsZones: list };
              }, newGesture('aim-mech'));
              done();
            }}
          />
        </>
      );
      break;
    }
  }
  return (
    <div className="ab-item-editor">
      {body}
      <div className="ab-actions">
        <button type="button" className="btn small ab-danger" onClick={remove}>
          Delete {ITEM_NAME[kind].toLowerCase()}
        </button>
      </div>
    </div>
  );
}

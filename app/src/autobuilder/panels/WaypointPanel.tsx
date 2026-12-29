// Inspector for one waypoint: position, travel heading, control lengths, lock, linked name, and waypoint actions
// (insert after, route around to the next one, delete).  Linked waypoints move together in every path.
import type { KPath, KPoint } from '@shared/protocol';
import { own } from '../../lib/own';
import { askText } from '../../components/Modal';
import { notify } from '../../components/toast';
import { convertPoint } from '../math/frames';
import { applyLinkedMove, deleteWaypoint, insertWaypoint, moveAnchor, routeAround, setControlLength, setHeading, setLinked } from '../pathEdit';
import { fileKey, useAutoBuilder } from '../store';
import { Msg, NumberField, SelectField, SwitchRow, newGesture } from './controls';
import { usePathEditor } from './hooks';
import { formatNumber } from './logic';

const len = (a: KPoint, b: KPoint) => Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Travel heading at a waypoint (deg), from its next control, else its previous control; null when both are on the anchor. */
export function waypointHeading(p: KPath, i: number): number | null {
  const w = p.waypoints[i];
  if (!w) return null;
  if (w.nextControl && len(w.anchor, w.nextControl) > 1e-9) return (Math.atan2(w.nextControl.y - w.anchor.y, w.nextControl.x - w.anchor.x) * 180) / Math.PI;
  if (w.prevControl && len(w.prevControl, w.anchor) > 1e-9) return (Math.atan2(w.anchor.y - w.prevControl.y, w.anchor.x - w.prevControl.x) * 180) / Math.PI;
  return null;
}

const NEW_LINK = '\u0000new';
const NO_LINK = '\u0000none';

export function WaypointPanel({ pathName, index, handle }: { pathName: string; index: number; handle: 'anchor' | 'prev' | 'next' }) {
  const path = useAutoBuilder((s) => s.files[fileKey('path', pathName)]?.doc as KPath | undefined);
  const project = useAutoBuilder((s) => s.project);
  const viewAlliance = useAutoBuilder((s) => s.view.alliance);
  const select = useAutoBuilder((s) => s.select);
  const { edit, done } = usePathEditor(pathName);
  if (!path || !path.waypoints[index]) return null;
  const n = path.waypoints.length;
  const w = path.waypoints[index];
  const heading = waypointHeading(path, index);
  const locked = !!w.locked;
  const first = index === 0;
  const last = index === n - 1;

  /** Moves the anchor; a linked waypoint moves the shared position and every waypoint linked to it. */
  const moveTo = (x: number, y: number, g: string) => {
    const name = w.linkedName;
    if (!name) {
      edit((p) => moveAnchor(p, index, r3(x), r3(y)), g);
      return;
    }
    const st = useAutoBuilder.getState();
    const at = convertPoint(path.frame, st.project.frame, st.project.fieldSizeIn, x, y);
    st.editProject((pr) => ({ ...pr, linkedWaypoints: { ...pr.linkedWaypoints, [name]: { x: r3(at.x), y: r3(at.y) } } }), { gesture: g });
    for (const e of Object.values(st.files)) {
      if (e.kind !== 'path') continue;
      const p = e.doc as KPath;
      if (!p.waypoints.some((q) => q.linkedName === name)) continue;
      const q = convertPoint(path.frame, p.frame, st.project.fieldSizeIn, x, y);
      const moved = applyLinkedMove({ [p.name]: p }, name, r3(q.x), r3(q.y))[p.name];
      if (moved) st.editPath(p.name, () => moved, { gesture: g });
    }
  };
  const doneAll = () => {
    done();
    if (w.linkedName) {
      const st = useAutoBuilder.getState();
      st.endGesture('project');
      for (const e of Object.values(st.files)) if (e.kind === 'path') st.endGesture(fileKey('path', e.name));
    }
  };

  const linkNames = Object.keys(project.linkedWaypoints).sort((a, b) => a.localeCompare(b));
  const onLink = async (v: string) => {
    if (v === NO_LINK) {
      edit((p) => setLinked(p, index, null, project), newGesture('unlink'));
      done();
      return;
    }
    if (v !== NEW_LINK) {
      edit((p) => setLinked(p, index, v, useAutoBuilder.getState().project), newGesture('link'));
      done();
      return;
    }
    const name = await askText({
      title: 'New linked waypoint',
      label: 'Name',
      placeholder: 'Score spot',
      okLabel: 'Link',
      validate: (t) => (!t.trim() ? 'Enter a name' : own(useAutoBuilder.getState().project.linkedWaypoints, t.trim()) ? 'That name is already used' : null),
    });
    if (!name) return;
    const st = useAutoBuilder.getState();
    const at = convertPoint(path.frame, st.project.frame, st.project.fieldSizeIn, w.anchor.x, w.anchor.y);
    const g = newGesture('new-link');
    st.editProject((pr) => ({ ...pr, linkedWaypoints: { ...pr.linkedWaypoints, [name.trim()]: { x: r3(at.x), y: r3(at.y) } } }), { gesture: g });
    edit((p) => setLinked(p, index, name.trim(), useAutoBuilder.getState().project), g);
    doneAll();
  };
  const linkUses = w.linkedName
    ? Object.values(useAutoBuilder.getState().files).filter((e) => e.kind === 'path' && (e.doc as KPath).waypoints.some((q) => q.linkedName === w.linkedName)).length
    : 0;

  return (
    <div className="ab-waypoint">
      <div className="ab-sel-sub">
        {first ? 'Start' : last ? 'End' : `Waypoint ${index + 1} of ${n}`}
        {handle !== 'anchor' && ` · ${handle === 'prev' ? 'incoming' : 'outgoing'} control selected`}
      </div>
      {locked && <Msg kind="info">Locked: unlock it to move it here or on the field.</Msg>}
      <div className="ab-grid2">
        <NumberField label="X" unit="in" value={w.anchor.x} decimals={3} step={0.5} bigStep={6} disabled={locked && !w.linkedName} onChange={(v, g) => moveTo(v!, w.anchor.y, g)} onDone={doneAll} />
        <NumberField label="Y" unit="in" value={w.anchor.y} decimals={3} step={0.5} bigStep={6} disabled={locked && !w.linkedName} onChange={(v, g) => moveTo(w.anchor.x, v!, g)} onDone={doneAll} />
      </div>
      <NumberField
        className="row"
        label="Heading of travel"
        unit="°"
        value={heading === null ? null : Math.round(heading * 100) / 100}
        min={-180}
        max={180}
        step={15}
        bigStep={45}
        decimals={1}
        disabled={locked}
        placeholder="None"
        hint={heading === null ? 'Set a heading to add control points' : undefined}
        onChange={(v, g) => {
          if (v === null) return;
          let h = v;
          if (h > 180) h -= 360;
          edit((p) => setHeading(p, index, h), g);
        }}
        onDone={done}
      />
      <div className="ab-grid2">
        <NumberField
          label="Incoming control"
          unit="in"
          value={w.prevControl ? Math.round(len(w.anchor, w.prevControl) * 1000) / 1000 : first ? null : 0}
          min={0}
          step={1}
          decimals={2}
          placeholder="None"
          disabled={locked || first}
          hint={first ? 'The start has no incoming control' : undefined}
          className={handle === 'prev' ? 'highlight' : undefined}
          onChange={(v, g) => edit((p) => setControlLength(p, index, 'prev', v ?? 0), g)}
          onDone={done}
        />
        <NumberField
          label="Outgoing control"
          unit="in"
          value={w.nextControl ? Math.round(len(w.anchor, w.nextControl) * 1000) / 1000 : last ? null : 0}
          min={0}
          step={1}
          decimals={2}
          placeholder="None"
          disabled={locked || last}
          hint={last ? 'The end has no outgoing control' : undefined}
          className={handle === 'next' ? 'highlight' : undefined}
          onChange={(v, g) => edit((p) => setControlLength(p, index, 'next', v ?? 0), g)}
          onDone={done}
        />
      </div>
      <SwitchRow
        label="Lock"
        checked={locked}
        hint="A locked waypoint cannot be dragged on the field"
        onChange={(v) => {
          edit((p) => {
            const waypoints = p.waypoints.slice();
            const nw = { ...waypoints[index] };
            if (v) nw.locked = true;
            else delete nw.locked;
            waypoints[index] = nw;
            return { ...p, waypoints };
          }, newGesture('lock'));
          done();
        }}
      />
      <SelectField
        label="Linked waypoint"
        value={w.linkedName ?? NO_LINK}
        options={[
          { value: NO_LINK, label: 'Not linked' },
          ...linkNames.map((l) => ({ value: l, label: l })),
          { value: NEW_LINK, label: 'New linked waypoint…' },
        ]}
        hint={
          w.linkedName
            ? `Moves together with ${linkUses > 1 ? `${linkUses - 1} other ${linkUses === 2 ? 'path' : 'paths'}` : 'any path that links it'}`
            : 'Waypoints with the same link share one position in every path'
        }
        onChange={(v) => void onLink(v)}
      />
      <div className="ab-actions">
        <button
          type="button"
          className="btn small"
          disabled={last}
          title="Adds a waypoint halfway to the next one without changing the curve"
          onClick={() => {
            edit((p) => insertWaypoint(p, index + 0.5), newGesture('insert'), { kind: 'waypoint', index: index + 1, handle: 'anchor' });
            done();
          }}
        >
          Insert after
        </button>
        <button
          type="button"
          className="btn small"
          disabled={last}
          title="Replaces the curve to the next waypoint with a route around the no-go areas"
          onClick={() => {
            const st = useAutoBuilder.getState();
            const alliance = viewAlliance ?? st.project.defaultAlliance;
            const res = routeAround(path, index, index + 1, st.project, alliance);
            if (res.error) {
              notify(res.error, 'err');
              return;
            }
            edit(() => res.path, newGesture('route'));
            done();
            if (res.warning) notify(res.warning, 'warn');
            else notify('Routed around the no-go areas', 'ok');
          }}
        >
          Route around to next
        </button>
        <button
          type="button"
          className="btn small ab-danger"
          disabled={n <= 2}
          title={n <= 2 ? 'A path needs at least two waypoints' : 'Delete this waypoint (Delete key on the field)'}
          onClick={() => {
            edit((p) => deleteWaypoint(p, index), newGesture('delete-wp'), { kind: 'none' });
            done();
            select({ kind: 'none' });
          }}
        >
          Delete
        </button>
      </div>
      <div className="ab-readout mono" aria-label="Control points">
        {w.prevControl && <span>In ({formatNumber(w.prevControl.x, 1)}, {formatNumber(w.prevControl.y, 1)})</span>}
        {w.nextControl && <span>Out ({formatNumber(w.nextControl.x, 1)}, {formatNumber(w.nextControl.y, 1)})</span>}
      </div>
    </div>
  );
}

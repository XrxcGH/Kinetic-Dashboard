// No-go areas of the project (kinetic.project.json keepOut): a list with enable switches and an editor for the selected
// one (name, shape and its numbers, margin, alliance scope, AUTO only, enabled, preset source, mirror for the other
// alliance, delete).  Areas can also be drawn on the field with the canvas tools.
import { useMemo, useRef } from 'react';
import type { AllianceScope, KKeepOut, KKeepOutShape, KPoint } from '@shared/protocol';
import { askConfirm } from '../../components/Modal';
import { PopupMenu, useMenu, type MenuEntry } from '../../components/Menu';
import { fieldPreset } from '../../field/presets';
import { keepOutsForProject, PRESET_KEEP_OUTS } from '../presets';
import { useAutoBuilder } from '../store';
import { Msg, NumberField, Segmented, SwitchRow, TextField, newGesture } from './controls';
import { listText } from '../../lib/text';
import { useProjectEditor } from './hooks';
import { changeShapeType, mirrorKeepOut, newKeepOutAtCenter, removeKeepOut, SCOPE_LABEL, shapeSummary, updateKeepOut } from './logic';

const SHAPE_GLYPH: Record<KKeepOutShape['type'], string> = { rect: '▭', circle: '◯', polygon: '⬠' };
const SHAPE_NAME: Record<KKeepOutShape['type'], string> = { rect: 'Rectangle', circle: 'Circle', polygon: 'Polygon' };

/**
 * wide: list and editor side by side (Project settings).  inlineEditor: show the selected area's editor under its row
 * (off in the inspector, which shows the editor in its selection card).
 */
export function KeepOutPanel({ wide, inlineEditor = true }: { wide?: boolean; inlineEditor?: boolean } = {}) {
  const project = useAutoBuilder((s) => s.project);
  const selection = useAutoBuilder((s) => s.selection);
  const select = useAutoBuilder((s) => s.select);
  const setTool = useAutoBuilder((s) => s.setTool);
  const { edit, done } = useProjectEditor();
  const addMenu = useMenu();
  const addBtn = useRef<HTMLButtonElement>(null);
  const selectedId = selection.kind === 'keepOut' ? selection.id : null;
  const selected = selectedId ? project.keepOut.find((k) => k.id === selectedId) ?? null : null;

  const presetItems = useMemo(() => {
    const all = keepOutsForProject(project.fieldPreset, project.frame, project.fieldSizeIn);
    return all.map((k) => ({ k, present: project.keepOut.some((e) => e.source === k.source) }));
  }, [project.fieldPreset, project.frame, project.fieldSizeIn, project.keepOut]);
  const presetName = fieldPreset(project.fieldPreset)?.name ?? project.fieldPreset;

  const add = (k: KKeepOut) => {
    edit((p) => ({ ...p, keepOut: [...p.keepOut, k] }), newGesture('add-keepout'), { kind: 'keepOut', id: k.id, vertex: null });
    done();
  };
  const menuItems: MenuEntry[] = [
    { label: 'Rectangle', icon: SHAPE_GLYPH.rect, onSelect: () => add(newKeepOutAtCenter(useAutoBuilder.getState().project, 'rect')) },
    { label: 'Circle', icon: SHAPE_GLYPH.circle, onSelect: () => add(newKeepOutAtCenter(useAutoBuilder.getState().project, 'circle')) },
    { label: 'Polygon', icon: SHAPE_GLYPH.polygon, onSelect: () => add(newKeepOutAtCenter(useAutoBuilder.getState().project, 'polygon')) },
    { kind: 'sep' },
    { label: 'Draw a rectangle on the field', onSelect: () => setTool('keepOutRect') },
    { label: 'Draw a circle on the field', onSelect: () => setTool('keepOutCircle') },
    { label: 'Draw a polygon on the field', onSelect: () => setTool('keepOutPolygon') },
    ...(presetItems.length
      ? ([
          { kind: 'sep' },
          { kind: 'title', label: `From ${presetName}` },
          ...presetItems.map(
            ({ k, present }): MenuEntry => ({
              label: k.name,
              desc: present ? 'Already in the project' : SCOPE_LABEL[k.alliance] + (k.autoOnly ? ', AUTO only' : ''),
              disabled: present,
              onSelect: () => {
                const cur = useAutoBuilder.getState().project;
                const id = cur.keepOut.some((e) => e.id === k.id) ? `${k.id}-${Date.now().toString(36)}` : k.id;
                add({ ...k, id });
              },
            }),
          ),
        ] as MenuEntry[])
      : []),
  ];

  return (
    <div className={`ab-keepouts${wide ? ' wide' : ''}`}>
      <div className="ab-list-head">
        <span className="ab-count">
          {project.keepOut.length === 0
            ? 'No no-go areas yet'
            : `${project.keepOut.filter((k) => k.enabled).length} of ${project.keepOut.length} enabled`}
        </span>
        <button
          ref={addBtn}
          type="button"
          className="btn small"
          aria-haspopup="menu"
          aria-expanded={!!addMenu.at}
          onClick={(e) => addMenu.openBelow(e.currentTarget)}
        >
          <span aria-hidden>+</span> Add no-go area
        </button>
      </div>
      {project.keepOut.length === 0 && (
        <p className="ab-empty">
          No-go areas keep paths away from field structures and the other alliance's side. Add one here or draw it on the field.
          {PRESET_KEEP_OUTS[project.fieldPreset]?.length ? ` The ${presetName} preset has ready-made areas in the add menu.` : ''}
        </p>
      )}
      <div className={wide ? 'ab-ko-split' : undefined}>
      <ul className="ab-ko-list" aria-label="No-go areas">
        {project.keepOut.map((k) => {
          const sel = k.id === selectedId;
          return (
            <li key={k.id} className={`ab-ko-item${sel ? ' selected' : ''}${k.enabled ? '' : ' off'}`}>
              <div className="ab-ko-row">
                <label className="switch" title={k.enabled ? 'Enabled' : 'Disabled'}>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={k.enabled}
                    aria-label={`${k.name} enabled`}
                    onChange={(e) => {
                      edit((p) => updateKeepOut(p, k.id, { enabled: e.target.checked }), newGesture('ko-enabled'));
                      done();
                    }}
                  />
                  <span className="switch-track" aria-hidden />
                </label>
                <button
                  type="button"
                  className="ab-ko-pick"
                  aria-pressed={sel}
                  aria-label={`${k.name}: ${shapeSummary(k.shape)}, ${SCOPE_LABEL[k.alliance]}${k.autoOnly ? ', AUTO only' : ''}${k.enabled ? '' : ', disabled'}. ${sel ? 'Selected' : 'Select to edit'}`}
                  onClick={() => select(sel ? { kind: 'none' } : { kind: 'keepOut', id: k.id, vertex: null })}
                >
                  <span className="ab-ko-glyph" aria-hidden>
                    {SHAPE_GLYPH[k.shape.type]}
                  </span>
                  <span className="ab-ko-text">
                    <span className="ab-ko-name truncate">{k.name}</span>
                    <span className="ab-ko-meta">
                      {SCOPE_LABEL[k.alliance]}
                      {k.marginIn > 0 ? ` · ${k.marginIn} in margin` : ''}
                    </span>
                  </span>
                  <span className="ab-ko-tags">
                    {k.autoOnly && <span className="ab-tag">AUTO</span>}
                    {k.source && <span className="ab-tag muted">Preset</span>}
                    {!k.enabled && <span className="ab-tag muted">Off</span>}
                  </span>
                </button>
              </div>
              {sel && inlineEditor && !wide && <KeepOutEditor k={k} />}
            </li>
          );
        })}
      </ul>
      {wide && (
        <div className="ab-ko-pane">
          {selected ? (
            <>
              <h3 className="ab-ps-h">{selected.name}</h3>
              <KeepOutEditor k={selected} />
            </>
          ) : (
            project.keepOut.length > 0 && <p className="ab-empty">Select a no-go area to edit it.</p>
          )}
        </div>
      )}
      </div>
      {addMenu.at && <PopupMenu x={addMenu.at.x} y={addMenu.at.y} items={menuItems} onClose={addMenu.close} label="Add a no-go area" minWidth={240} returnFocus={() => addBtn.current} />}
    </div>
  );
}

/** Editor for one keep-out (also used by the inspector's selection section). */
export function KeepOutEditor({ k }: { k: KKeepOut }) {
  const project = useAutoBuilder((s) => s.project);
  const selection = useAutoBuilder((s) => s.selection);
  const select = useAutoBuilder((s) => s.select);
  const { edit, done } = useProjectEditor();
  const patch = (p: Partial<KKeepOut>, g: string) => edit((pr) => updateKeepOut(pr, k.id, p), g);
  const setShape = (s: KKeepOutShape, g: string) => patch({ shape: s }, g);
  const original = k.mirrorOf ? project.keepOut.find((e) => e.id === k.mirrorOf) : null;
  const mirrors = project.keepOut.filter((e) => e.mirrorOf === k.id);
  const presetName = k.source?.startsWith('preset:') ? fieldPreset(k.source.split(':')[1])?.name ?? k.source.split(':')[1] : null;
  const vertex = selection.kind === 'keepOut' && selection.id === k.id ? selection.vertex : null;
  const locked = !!original; // mirrors follow their original's shape

  const s = k.shape;
  const pt = (i: number, q: Partial<KPoint>, g: string) => {
    if (s.type !== 'polygon') return;
    const points = s.points.slice();
    points[i] = { ...points[i], ...q };
    setShape({ type: 'polygon', points }, g);
  };

  return (
    <div className="ab-ko-editor" role="group" aria-label={`Edit ${k.name}`}>
      <TextField
        label="Name"
        value={k.name}
        validate={(v) => (v.trim() ? null : 'Enter a name')}
        onChange={(v, g) => patch({ name: v }, g)}
        onDone={done}
      />
      <Segmented
        label="Shape"
        block
        value={s.type}
        disabled={locked}
        options={(['rect', 'circle', 'polygon'] as const).map((t) => ({ value: t, label: SHAPE_NAME[t] }))}
        onChange={(t) => {
          setShape(changeShapeType(s, t), newGesture('ko-shape'));
          done();
        }}
      />
      {locked && <Msg kind="info">This area mirrors “{original!.name}”; edit that one to change the shape.</Msg>}
      {s.type === 'rect' && (
        <div className="ab-grid2">
          <NumberField label="Center X" unit="in" value={s.cx} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, cx: v! }, g)} onDone={done} />
          <NumberField label="Center Y" unit="in" value={s.cy} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, cy: v! }, g)} onDone={done} />
          <NumberField label="Width" unit="in" value={s.w} min={0} minExclusive decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, w: v! }, g)} onDone={done} />
          <NumberField label="Height" unit="in" value={s.h} min={0} minExclusive decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, h: v! }, g)} onDone={done} />
          <NumberField label="Rotation" unit="°" value={s.rotationDeg} min={-180} max={180} decimals={1} step={5} disabled={locked} onChange={(v, g) => setShape({ ...s, rotationDeg: v! }, g)} onDone={done} />
        </div>
      )}
      {s.type === 'circle' && (
        <div className="ab-grid2">
          <NumberField label="Center X" unit="in" value={s.cx} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, cx: v! }, g)} onDone={done} />
          <NumberField label="Center Y" unit="in" value={s.cy} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, cy: v! }, g)} onDone={done} />
          <NumberField label="Radius" unit="in" value={s.r} min={0} minExclusive decimals={3} step={0.5} disabled={locked} onChange={(v, g) => setShape({ ...s, r: v! }, g)} onDone={done} />
        </div>
      )}
      {s.type === 'polygon' && (
        <div className="ab-poly">
          <div className="ab-field-label" id={`ko-${k.id}-corners`}>
            Corners (X and Y, in)
          </div>
          <ol className="ab-poly-list" aria-labelledby={`ko-${k.id}-corners`}>
            {s.points.map((q, i) => (
              <li key={i} className={`ab-poly-row${vertex === i ? ' selected' : ''}`}>
                <button
                  type="button"
                  className="ab-poly-idx"
                  aria-pressed={vertex === i}
                  aria-label={`Corner ${i + 1}${vertex === i ? ', selected' : ''}`}
                  onClick={() => select({ kind: 'keepOut', id: k.id, vertex: vertex === i ? null : i })}
                >
                  {i + 1}
                </button>
                <NumberField label={`Corner ${i + 1} X`} hideLabel unit="in" value={q.x} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => pt(i, { x: v! }, g)} onDone={done} />
                <NumberField label={`Corner ${i + 1} Y`} hideLabel unit="in" value={q.y} decimals={3} step={0.5} disabled={locked} onChange={(v, g) => pt(i, { y: v! }, g)} onDone={done} />
                <button
                  type="button"
                  className="btn ghost icon small"
                  aria-label={`Remove corner ${i + 1}`}
                  title={s.points.length <= 3 ? 'A polygon needs at least three corners' : 'Remove corner'}
                  disabled={locked || s.points.length <= 3}
                  onClick={() => {
                    setShape({ type: 'polygon', points: s.points.filter((_, j) => j !== i) }, newGesture('ko-remove-corner'));
                    done();
                  }}
                >
                  <span aria-hidden>×</span>
                </button>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="btn small"
            disabled={locked}
            onClick={() => {
              const at = vertex ?? s.points.length - 1;
              const a = s.points[at];
              const b = s.points[(at + 1) % s.points.length];
              const m = { x: Math.round(((a.x + b.x) / 2) * 1000) / 1000, y: Math.round(((a.y + b.y) / 2) * 1000) / 1000 };
              const points = s.points.slice();
              points.splice(at + 1, 0, m);
              setShape({ type: 'polygon', points }, newGesture('ko-add-corner'));
              select({ kind: 'keepOut', id: k.id, vertex: at + 1 });
              done();
            }}
          >
            <span aria-hidden>+</span> Add corner {vertex !== null ? `after ${vertex + 1}` : ''}
          </button>
        </div>
      )}
      <NumberField
        className="row"
        label="Margin"
        unit="in"
        value={k.marginIn}
        min={0}
        step={0.5}
        decimals={2}
        disabled={locked}
        hint="Extra clearance around the area"
        onChange={(v, g) => patch({ marginIn: v! }, g)}
        onDone={done}
      />
      <Segmented<AllianceScope>
        label="Robots that must avoid it"
        block
        value={k.alliance}
        options={[
          { value: 'both', label: 'Both' },
          { value: 'red', label: 'Red only' },
          { value: 'blue', label: 'Blue only' },
        ]}
        onChange={(v) => {
          patch({ alliance: v }, newGesture('ko-alliance'));
          done();
        }}
      />
      <SwitchRow
        label="AUTO only"
        checked={k.autoOnly}
        disabled={locked}
        hint="Only during the autonomous period, for example the other alliance's side"
        onChange={(v) => {
          patch({ autoOnly: v }, newGesture('ko-auto'));
          done();
        }}
      />
      <SwitchRow
        label="Enabled"
        checked={k.enabled}
        disabled={locked}
        onChange={(v) => {
          patch({ enabled: v }, newGesture('ko-enabled'));
          done();
        }}
      />
      {(presetName || original || mirrors.length > 0) && (
        <div className="ab-ko-source">
          {presetName && <Msg kind="info">From the {presetName} field preset.</Msg>}
          {original && <Msg kind="info">Mirror of “{original.name}” for the other alliance.</Msg>}
          {mirrors.length > 0 && <Msg kind="info">Mirrored as {listText(mirrors.map((m) => `“${m.name}”`))}.</Msg>}
        </div>
      )}
      <div className="ab-actions">
        <button
          type="button"
          className="btn small"
          disabled={project.allianceFlip === 'none' || !!original}
          title={project.allianceFlip === 'none' ? 'The project does not flip paths for the other alliance' : 'Adds a flipped copy that follows this area'}
          onClick={() => {
            const m = mirrorKeepOut(useAutoBuilder.getState().project, k);
            if (!m) return;
            edit((p) => ({ ...p, keepOut: [...p.keepOut, m] }), newGesture('ko-mirror'), { kind: 'keepOut', id: m.id, vertex: null });
            done();
          }}
        >
          Mirror for the other alliance
        </button>
        <button
          type="button"
          className="btn small ab-danger"
          onClick={async () => {
            const ok = await askConfirm({
              title: 'Delete this no-go area?',
              message: `“${k.name}” is removed from the project. You can undo this.`,
              okLabel: 'Delete',
              danger: true,
            });
            if (!ok) return;
            edit((p) => removeKeepOut(p, k.id), newGesture('ko-delete'), { kind: 'none' });
            done();
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

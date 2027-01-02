// The Components editor (see ComponentsPanel.tsx): one component's fields, in a dialog.
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { Modal, askConfirm } from '../../components/Modal';
import { Seg } from '../../components/pickers';
import {
  ANGLE_UNITS, LENGTH_UNITS, type Component, type ComponentKind, type ComponentUnits, type Vec3,
} from '../../../shared/robot3d';
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol';
import { componentReversed, componentUnitText, parentChoices, withReversed } from '../../field/3d/components';
import { useModelStore } from '../../field/3d/modelStore';
import { useRobot } from '../../robot/store';
import { parseDecimal } from '../../lib/num';
import { useTypedValue } from '../../components/NumberBox';
import { useComponentsView, editComponent, DEMO_PARTS, removeComponent, setTest, plain } from './componentsView';
import { COMPONENTS_TEXT } from './componentsText';

const KIND_LABEL: Record<ComponentKind, string> = { rotate: 'Turns', slide: 'Slides' };
const UNIT_LABEL: Record<ComponentUnits, string> = { deg: 'Degrees', rad: 'Radians', in: 'Inches', mm: 'Millimeters', m: 'Meters' };
const AXES: { id: 'x' | 'y' | 'z'; label: string; vec: Vec3 }[] = [
  { id: 'x', label: 'X', vec: [1, 0, 0] },
  { id: 'y', label: 'Y', vec: [0, 1, 0] },
  { id: 'z', label: 'Z', vec: [0, 0, 1] },
];
const SPEED_UNIT_LABEL: Record<ComponentUnits, string> = {
  deg: 'Degrees per second', rad: 'Radians per second', in: 'Inches per second', mm: 'Millimeters per second', m: 'Meters per second',
};
/** The topic roles listed first in the value picker: a mechanism's values (a position, or a measured value). */
const MECHANISM_ROLES = ['position', 'measured'];

// ------------------------------------------------------------------------------------------------ the editor

/** The number topics, mechanism values first (by role), then the rest by name. */
function numberTopics(topics: Record<string, TopicInfo>): { role: string[]; other: string[] } {
  const role: string[] = [];
  const other: string[] = [];
  for (const t of Object.values(topics)) {
    if (t.type !== 'double') continue;
    (MECHANISM_ROLES.includes(roleMetaOf(t).role ?? '') ? role : other).push(t.name);
  }
  role.sort((a, b) => a.localeCompare(b));
  other.sort((a, b) => a.localeCompare(b));
  return { role, other };
}

export function ComponentEditor(p: {
  c: Component;
  list: Component[];
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const { c, list } = p;
  const id = useId();
  const topics = useRobot((s) => s.topics);
  const parts = useModelStore((s) => s.sidecar?.parts ?? null);
  const owner = useComponentsView((s) => s.owner);
  const edit = (patch: Partial<Component>) => editComponent(c.name, patch);
  // A scale of 0 has no sign, and typing 0.5 passes through 0: the direction from before it counts.
  const reversed = useRef(false);
  if (c.scale !== 0) reversed.current = componentReversed(c);
  const choices = parentChoices(list, c.name);
  const { role, other } = numberTopics(topics);
  const known = role.includes(c.topic) || other.includes(c.topic);
  const partNames = owner === 'demo' ? DEMO_PARTS : (parts ?? []).map((x) => ({ name: x.name, color: x.color }));
  const takenBy = new Map<string, string>();
  for (const o of list) if (o !== c) for (const n of o.parts) if (!takenBy.has(n)) takenBy.set(n, o.name);
  const axisId = AXES.find((a) => a.vec.every((v, k) => v === c.axis[k]))?.id;
  const turns = c.kind === 'rotate';
  const units: readonly ComponentUnits[] = c.kind === 'rotate' ? ANGLE_UNITS : LENGTH_UNITS;
  const [limitProblem, setLimitProblem] = useState('');

  const setLimit = (key: 'min' | 'max', v: number | null) => {
    const next = { min: c.min, max: c.max, [key]: v ?? undefined };
    if (next.min !== undefined && next.max !== undefined && next.min > next.max) {
      setLimitProblem(COMPONENTS_TEXT.limitOrder);
      return false;
    }
    setLimitProblem('');
    edit({ [key]: v ?? undefined });
    return true;
  };

  return (
    <Modal
      title={
        <span className="cmp-editor-title">
          <Icon name={c.kind === 'rotate' ? 'refresh' : 'arrowRight'} size={16} />
          <span>Edit {c.name}</span>
        </span>
      }
      onClose={p.onClose}
      width={540}
      returnFocus={() => document.querySelector<HTMLElement>(`[data-cmp-row="${CSS.escape(c.name)}"]`) ?? document.querySelector<HTMLElement>('[data-cmp-add]')}
      actions={
        <>
          <button
            type="button"
            className="btn ghost"
            onClick={async () => {
              const ok = await askConfirm({ title: COMPONENTS_TEXT.deleteTitle(c.name), message: COMPONENTS_TEXT.deleteMessage, okLabel: 'Delete', danger: true, focusCancel: true });
              if (!ok) return;
              removeComponent(c.name);
              p.onDeleted(c.name);
            }}
            data-cmp-delete
          >
            <Icon name="trash" size={14} />
            Delete component
          </button>
          <button type="button" className="btn primary" onClick={p.onClose} data-cmp-done>
            Done
          </button>
        </>
      }
    >
      <div className="cmp-editor" data-cmp-editor>
        <NameField
          value={c.name}
          others={list.filter((o) => o !== c).map((o) => o.name)}
          onCommit={(name) => edit({ name })}
        />

        <div className="cmp-field">
          <span className="cmp-label">Moves</span>
          <Seg
            value={c.kind}
            ariaLabel="Moves"
            options={(['rotate', 'slide'] as const).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
            onChange={(kind) => {
              if (kind === c.kind) return;
              edit({ kind, units: kind === 'rotate' ? 'deg' : 'in', min: undefined, max: undefined });
              setTest(c.name, null);
            }}
          />
        </div>

        <fieldset className="cmp-group" data-cmp-parts>
          <legend>Parts</legend>
          <p className="hint cmp-wrap">{COMPONENTS_TEXT.partsHint}</p>
          {partNames.length === 0 ? (
            <p className="cmp-line">
              <Icon name="info" size={15} />
              <span>{COMPONENTS_TEXT.noParts}</span>
            </p>
          ) : (
            <ul className="cmp-parts">
              {partNames.map((part) => {
                const taken = takenBy.get(part.name);
                const on = c.parts.includes(part.name);
                return (
                  <li key={part.name}>
                    <label className={`cmp-part${taken && !on ? ' is-taken' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!!taken && !on}
                        onChange={(e) => edit({ parts: e.currentTarget.checked ? [...c.parts, part.name] : c.parts.filter((n) => n !== part.name) })}
                        data-cmp-part={part.name}
                      />
                      <span className="cmp-swatch" style={{ background: part.color }} aria-hidden />
                      <span className="cmp-part-text">
                        <span>{part.name}</span>
                        {taken && !on && <span className="cmp-part-note">{COMPONENTS_TEXT.partTaken(taken)}</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>

        <div className="cmp-field">
          <label htmlFor={`${id}-parent`}>Rides on</label>
          <select
            id={`${id}-parent`}
            className="select small"
            value={c.parent ?? ''}
            onChange={(e) => edit({ parent: e.currentTarget.value || undefined })}
            data-cmp-parent
          >
            <option value="">The robot</option>
            {choices.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="cmp-group">
          <legend>Robot value</legend>
          <div className="cmp-field">
            <label htmlFor={`${id}-topic`}>Topic</label>
            <select id={`${id}-topic`} className="select small" value={c.topic} onChange={(e) => edit({ topic: e.currentTarget.value })} data-cmp-topic>
              <option value="">{COMPONENTS_TEXT.topicNone}</option>
              {c.topic && !known && <option value={c.topic}>{COMPONENTS_TEXT.topicMissing(c.topic)}</option>}
              {role.length > 0 && (
                <optgroup label={COMPONENTS_TEXT.topicGroupRole}>
                  {role.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              )}
              {other.length > 0 && (
                <optgroup label={COMPONENTS_TEXT.topicGroupOther}>
                  {other.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <label className="checkbox cmp-check">
            <input type="checkbox" checked={!!c.speed} onChange={(e) => edit({ speed: e.currentTarget.checked || undefined })} data-cmp-speed />
            <span>{COMPONENTS_TEXT.speed}</span>
          </label>
          <div className="cmp-grid3">
            <div className="cmp-field">
              <label htmlFor={`${id}-units`}>Units</label>
              <select
                id={`${id}-units`}
                className="select small"
                value={c.units}
                onChange={(e) => {
                  edit({ units: e.currentTarget.value as ComponentUnits });
                  setTest(c.name, null);
                }}
                data-cmp-units
              >
                {units.map((u) => (
                  <option key={u} value={u}>
                    {(c.speed ? SPEED_UNIT_LABEL : UNIT_LABEL)[u]}
                  </option>
                ))}
              </select>
            </div>
            <NumField
              label="Scale"
              value={Math.abs(c.scale)}
              check={(v) => (v < 0 ? COMPONENTS_TEXT.scaleNegative : '')}
              onCommit={(v) => edit({ scale: reversed.current ? -v : v })}
              data="scale"
            />
            <NumField label="Offset" unit={componentUnitText(c.units).trim()} value={c.offset} onCommit={(v) => edit({ offset: v })} data="offset" />
          </div>
          <p className="hint cmp-wrap">{c.speed ? COMPONENTS_TEXT.speedHint : COMPONENTS_TEXT.topicHint}</p>
          <label className="checkbox cmp-check">
            <input type="checkbox" checked={componentReversed(c)} disabled={c.scale === 0} onChange={(e) => edit({ scale: withReversed(c, e.currentTarget.checked).scale })} data-cmp-reverse />
            <span>Reverse direction</span>
          </label>
        </fieldset>

        <fieldset className="cmp-group">
          <legend>Limits</legend>
          <div className="cmp-grid2">
            <NumField label="Lowest" unit={componentUnitText(c.units).trim()} value={c.min ?? null} onCommit={(v) => setLimit('min', v)} onClear={() => setLimit('min', null)} data="min" />
            <NumField label="Highest" unit={componentUnitText(c.units).trim()} value={c.max ?? null} onCommit={(v) => setLimit('max', v)} onClear={() => setLimit('max', null)} data="max" />
          </div>
          {limitProblem && <Problem text={limitProblem} />}
          <p className="hint cmp-wrap">{COMPONENTS_TEXT.limitsHint}</p>
        </fieldset>

        <fieldset className="cmp-group">
          <legend>{turns ? 'Pivot and axis' : 'Direction'}</legend>
          {/* a slide moves the same way from any point, so it has no point to set (the file keeps the one it has) */}
          <p className="hint cmp-wrap">{turns ? COMPONENTS_TEXT.frame : COMPONENTS_TEXT.axes}</p>
          {turns && (
            <div className="cmp-grid3">
              {(['X', 'Y', 'Z'] as const).map((axis, k) => (
                <NumField
                  key={axis}
                  label={axis}
                  unit="in"
                  value={c.pivotIn[k]}
                  onCommit={(v) => {
                    const next = [...c.pivotIn] as Vec3;
                    next[k] = v;
                    edit({ pivotIn: next });
                  }}
                  data={`pivot${axis}`}
                />
              ))}
            </div>
          )}
          <div className="cmp-field">
            {turns && <span className="cmp-label">Axis</span>}
            <Seg
              value={axisId ?? 'custom'}
              ariaLabel={turns ? 'Axis' : 'Direction'}
              options={[
                ...AXES.map((a) => ({ value: a.id as string, label: a.label })),
                ...(axisId ? [] : [{ value: 'custom', label: `Custom (${c.axis.map(plain).join(', ')})` }]),
              ]}
              onChange={(v) => {
                const a = AXES.find((x) => x.id === v);
                if (a) edit({ axis: [...a.vec] as Vec3 });
              }}
            />
          </div>
          <p className="hint cmp-wrap">{turns ? COMPONENTS_TEXT.turnHint : COMPONENTS_TEXT.slideHint}</p>
        </fieldset>
      </div>
    </Modal>
  );
}

function Problem({ id, text }: { id?: string; text: string }) {
  if (!text) return null;
  return (
    <p id={id} className="cmp-problem">
      <Icon name="alert" size={14} />
      <span>{text}</span>
    </p>
  );
}

function NameField({ value, others, onCommit }: { value: string; others: string[]; onCommit: (name: string) => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState('');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  return (
    <div className="cmp-field">
      <label htmlFor={id}>Name</label>
      <input
        id={id}
        className="input small"
        type="text"
        value={text}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          setText(value);
          setProblem('');
        }}
        onChange={(e) => {
          const v = e.currentTarget.value;
          setText(v);
          const name = v.trim();
          const m = !name ? COMPONENTS_TEXT.nameEmpty : others.includes(name) ? COMPONENTS_TEXT.nameTaken : '';
          setProblem(m);
          if (!m && name !== value) onCommit(name);
        }}
        data-cmp-field="name"
      />
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

/** A number field: commits each valid number as it is typed, and the old one again when the text turns invalid; with `onClear`, an empty field means "none". */
function NumField(p: {
  label: string;
  unit?: string;
  value: number | null;
  onCommit: (v: number) => boolean | void;
  onClear?: () => boolean | void;
  /** A problem with a number before it commits, or '' for none. */
  check?: (v: number) => string;
  data: string;
}) {
  const id = useId();
  const shown = (v: number | null) => (v === null ? '' : plain(v));
  const [text, setText] = useState(shown(p.value));
  const [problem, setProblem] = useState('');
  const typed = useTypedValue(p.value, (v: number | null) => void (v === null ? p.onClear?.() : p.onCommit(v)));
  const refuse = (why: string) => {
    setProblem(why);
    typed.refuse();
  };
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(shown(p.value));
  }, [p.value]);
  return (
    <div className="cmp-field cmp-num">
      <label htmlFor={id}>
        {p.label}
        {p.unit ? <span aria-hidden> ({p.unit})</span> : null}
      </label>
      <input
        id={id}
        className="input small cmp-num-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={text}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          setText(shown(p.value));
          setProblem('');
          typed.end();
        }}
        onChange={(e) => {
          const v = e.currentTarget.value;
          setText(v);
          if (!v.trim() && p.onClear) {
            setProblem('');
            typed.store(null);
            return;
          }
          const n = parseDecimal(v);
          if (!Number.isFinite(n)) return refuse(COMPONENTS_TEXT.numberBad);
          const bad = p.check?.(n) ?? '';
          if (bad) return refuse(bad);
          setProblem('');
          typed.store(n);
        }}
        data-cmp-num={p.data}
      />
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

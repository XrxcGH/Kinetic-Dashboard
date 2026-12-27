// The 3D Field page's Components panel (ROBOT3D-SPEC §3 "Articulated components"; item 8 plan S24, amendment R01 with
// K12-03 and K12-04): the parts of the robot model that move with a robot value, like a turret, an arm, or a lift.
//
// - The list: each component with what moves it and its value now (live or replayed, read four times a second), as a
//   button that opens the editor. The value is words and numbers, never color alone.
// - The editor (a dialog, so the side column and the 3D view keep their height): name, turns or slides, the model parts
//   it moves, the component it rides on (a parent; a choice that would make a loop is not offered), the robot value (a
//   number topic, mechanism values first), its units, scale, and offset, "Reverse direction" (the sign of the scale),
//   optional lowest and highest values, and the pivot and axis (a turn) or the direction (a slide) in the robot frame.
// - Test (in the panel, under the list, so the 3D view stays in plain sight): a component picker and a slider that shows
//   a value without the robot (never saved). The component last opened in the editor is picked.
// - Where the components live: an imported or saved model's robot3d.json (field/3d/modelStore.ts; Align and save's
//   Save writes them), or, for the demo robot, a copy kept until the page closes. The box robot has none.
// - "Smooth live motion": off by default; eases the parts between live values and never changes a replay
//   (field/3d/components.ts ComponentSmoother). It smooths the components only, not the robot pose.
// - The 3D view: `useComponentsInScene` moves the model's parts (field/3d/components.ts ComponentRig) in the page's
//   scene on each frame the values change, like ObjectsPanel's `useObjectsInScene`.
// - UI audit states (only while the audit runs): the list and the editor, over the demo robot. A later audit group
//   closes the editor with `closeComponentsEditor`.
//
// Every field is a native control with a visible label, so Tab reaches it and screen readers read its name; a number
// that is not valid shows a message in words under its field and changes nothing until it is.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Object3D } from 'three';
import { create } from 'zustand';
import { Icon } from '../../components/icons';
import { Modal, askConfirm } from '../../components/Modal';
import { Seg } from '../../components/pickers';
import demoSidecar from '../../assets/robot3d/demo-robot3d.json';
import {
  ANGLE_UNITS, LENGTH_UNITS, parseRobot3d, robot3dToJson, uniqueComponentName, type Component, type ComponentKind, type ComponentUnits, type Vec3,
} from '../../../shared/robot3d';
import { roleMetaOf, type TopicInfo } from '../../../shared/protocol';
import {
  ComponentRig, ComponentSmoother, clampComponentValue, componentModelValue, componentPlan, componentReversed, componentUnitText, parentChoices, poseComponents,
  setRobotValuesReader, withReversed, type ComponentPlan, type ComponentValue, type RigNode,
} from '../../field/3d/components';
import { useModelStore } from '../../field/3d/modelStore';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { readJSON, writeJSON } from '../../lib/storage';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, showDemoRobot, type Field3dAuditState } from './auditStates';
import type { Field3dScene } from './Field3dScene';
import type { Field3dPanelContext } from './panels';
import { parseDecimal } from '../../lib/num';
import { useTypedValue } from '../../components/NumberBox';
import './components.css';

/** Words (sentence case, American English; the copy lint reads them). */
export const COMPONENTS_TEXT = {
  intro: 'Parts of the model that move with a robot value, like a turret, an arm, or a lift.',
  loading: 'Loading the robot model…',
  noModel: 'The box robot has no moving parts. Use the demo robot or import a CAD model to add some.',
  notSaved: 'Save this model in Align to add moving parts.',
  empty: 'No components yet. Add one, then pick its parts and the value that moves it.',
  add: 'Add component',
  demoNote: 'Changes to the demo robot last until you leave the page.',
  modelNote: 'Save the model in Align and save to keep these changes.',
  smooth: 'Smooth live motion',
  smoothHint: 'Eases the parts between live values. A replay always shows each recorded value as it is.',
  notBound: 'No robot value yet',
  noValue: 'No value',
  atMin: 'At its lowest value',
  atMax: 'At its highest value',
  turns: (topic: string) => `Turns with ${topic}`,
  slides: (topic: string) => `Slides with ${topic}`,
  ridesOn: (name: string) => `on ${name}`,
  test: 'Test',
  testPick: 'Component',
  testHint: 'Shows a value in the 3D view without the robot. It is never saved.',
  useRobot: 'Use the robot value',
  frame: 'Inches from the tracking point: +X forward, +Y left, +Z up.',
  axes: 'In the robot frame: +X forward, +Y left, +Z up.',
  turnHint: 'A positive value turns counterclockwise, seen from the tip of the axis.',
  slideHint: 'A positive value slides toward the axis direction.',
  limitsHint: 'Leave a limit empty for none. The 3D view never moves the parts past a limit.',
  partsHint: 'The model’s parts, as saved. A part moves with one component.',
  noParts: 'This model has no parts list.',
  partTaken: (name: string) => `moves with ${name}`,
  topicNone: 'None',
  topicGroupRole: 'Mechanism values',
  topicGroupOther: 'Other numbers',
  topicMissing: (topic: string) => `${topic} (not seen yet)`,
  topicHint: 'Model value = robot value × scale + offset.',
  added: (name: string) => `Added ${name}.`,
  deleted: (name: string) => `Deleted ${name}.`,
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteMessage: 'The parts it moves stay in the model and stop moving. Components that ride on it ride on its parent.',
  nameEmpty: 'Enter a name.',
  nameTaken: 'Another component has this name.',
  scaleNegative: 'Use Reverse direction instead of a negative scale.',
  numberBad: 'Enter a number, like 1.5.',
  limitOrder: 'The lowest value must not be above the highest.',
} as const;

const KIND_LABEL: Record<ComponentKind, string> = { rotate: 'Turns', slide: 'Slides' };
const UNIT_LABEL: Record<ComponentUnits, string> = { deg: 'Degrees', rad: 'Radians', in: 'Inches', mm: 'Millimeters', m: 'Meters' };
const AXES: { id: 'x' | 'y' | 'z'; label: string; vec: Vec3 }[] = [
  { id: 'x', label: 'X', vec: [1, 0, 0] },
  { id: 'y', label: 'Y', vec: [0, 1, 0] },
  { id: 'z', label: 'Z', vec: [0, 0, 1] },
];
/** The topic roles listed first in the value picker: a mechanism's values (a position, or a measured value). */
const MECHANISM_ROLES = ['position', 'measured'];
/** How often the list reads the robot store (ms). */
const READ_MS = 250;
const SMOOTH_KEY = 'kinetic.field3d.smoothLive';

// the 3D view's target ghosts and the cameraPose role read the robot values (live or replayed) through this reader
setRobotValuesReader(() => useRobot.getState());

const DEMO = parseRobot3d(demoSidecar).value;
const DEMO_COMPONENTS: Component[] = DEMO?.components ?? [];
/** The demo robot's parts, for the editor's parts list. */
const DEMO_PARTS: { name: string; color: string }[] = (DEMO?.parts ?? []).map((x) => ({ name: x.name, color: x.color }));

// ------------------------------------------------------------------------------------------------ the shared state

type Owner = 'box' | 'demo' | 'model';

interface ComponentsViewState {
  /** Whose components the panel and the view show: the box (none), the demo robot, or the model store's model. */
  owner: Owner;
  /** The demo robot's components for this page visit. */
  demo: Component[];
  /** Test values by component name (model units), shown in place of the robot value; never saved. */
  test: Record<string, number>;
  /** "Smooth live motion" (kept on this computer). */
  smooth: boolean;
}

export const useComponentsView = create<ComponentsViewState>(() => ({
  owner: 'box',
  demo: DEMO_COMPONENTS,
  test: {},
  smooth: readJSON<unknown>(SMOOTH_KEY, false) === true,
}));

const NONE: Component[] = [];

/** Closes the open editor of the panel on screen (set while the panel is mounted). */
let closeEditor: (() => void) | null = null;

/** Closes the Components editor if it is open, so a later UI audit group starts with no dialog up. */
export function closeComponentsEditor(): void {
  closeEditor?.();
}

/** The components shown now (the same list object until one changes). */
export function activeComponents(view: Pick<ComponentsViewState, 'owner' | 'demo'> = useComponentsView.getState()): Component[] {
  if (view.owner === 'demo') return view.demo;
  if (view.owner === 'model') return useModelStore.getState().sidecar?.components ?? NONE;
  return NONE;
}

/**
 * Replaces the components of the robot shown. A model's go into the model store's robot3d.json (not saved until Save;
 * the store marks the model changed the same way its own setters do).
 */
function setComponents(next: Component[]): void {
  const view = useComponentsView.getState();
  if (view.owner === 'demo') {
    useComponentsView.setState({ demo: next });
    return;
  }
  if (view.owner !== 'model') return;
  const s = useModelStore.getState();
  if (!s.sidecar) return;
  const sidecar = { ...s.sidecar, components: next };
  useModelStore.setState({ sidecar, dirty: !s.saved || robot3dToJson(sidecar) !== s.saved.sidecarText });
}

/** Changes one component; a new name carries over to the components that ride on it and to its test value. */
function editComponent(name: string, patch: Partial<Component>): void {
  const list = activeComponents();
  const renamed = patch.name !== undefined && patch.name !== name ? patch.name : null;
  setComponents(
    list.map((c) => {
      if (c.name === name) return dropEmpty({ ...c, ...patch });
      if (renamed && c.parent === name) return { ...c, parent: renamed };
      return c;
    }),
  );
  if (renamed) {
    const test = { ...useComponentsView.getState().test };
    if (name in test) {
      test[renamed] = test[name];
      delete test[name];
      useComponentsView.setState({ test });
    }
  }
}

/** Optional keys set to undefined are removed, so the file never gets a null or an empty key. */
function dropEmpty(c: Component): Component {
  const out = { ...c };
  for (const k of ['parent', 'min', 'max'] as const) if (out[k] === undefined) delete out[k];
  return out;
}

function addComponent(): Component {
  const list = activeComponents();
  const c: Component = { name: uniqueComponentName(list, 'Component'), parts: [], kind: 'rotate', pivotIn: [0, 0, 0], axis: [0, 0, 1], topic: '', scale: 1, offset: 0, units: 'deg' };
  setComponents([...list, c]);
  return c;
}

/** Removes a component; the ones that rode on it ride on its parent. */
function removeComponent(name: string): void {
  const list = activeComponents();
  const gone = list.find((c) => c.name === name);
  if (!gone) return;
  setComponents(list.filter((c) => c !== gone).map((c) => (c.parent === name ? dropEmpty({ ...c, parent: gone.parent }) : c)));
  setTest(name, null);
}

function setTest(name: string, value: number | null): void {
  const test = { ...useComponentsView.getState().test };
  if (value === null) delete test[name];
  else test[name] = value;
  useComponentsView.setState({ test });
}

/** The value a component shows now: its test value, else its robot value (both held inside its limits). */
function valueNow(c: Component, values: Record<string, unknown>, test: Record<string, number>): ComponentValue {
  const t = test[c.name];
  if (t !== undefined) return clampComponentValue(c, t);
  return componentModelValue(c, c.topic ? values[c.topic] : undefined);
}

function fmt(v: number, units: ComponentUnits): string {
  const digits = units === 'rad' || units === 'm' ? 3 : units === 'in' ? 2 : 1;
  const r = Math.round(v * 10 ** digits) / 10 ** digits + 0;
  return `${r.toFixed(digits)}${componentUnitText(units)}`;
}

const plain = (v: number) => String(Math.round(v * 1000) / 1000);

// ------------------------------------------------------------------------------------------------ the panel

export default function ComponentsPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const { kind, name, loading } = ctx.robot;
  const view = useComponentsView();
  const sidecar = useModelStore((s) => s.sidecar);
  const modelName = useModelStore((s) => s.model?.name ?? null);
  // a model shown without the model store's record (a preview not taken yet, while the store may still hold the model
  // before it) has nowhere to keep components; the same check as AlignStep.tsx's `shown`
  const ownsModel = kind === 'model' && !!sidecar && modelName !== null && name.trim() === modelName;
  const owner: Owner = loading || (kind === 'model' && !ownsModel) ? 'box' : kind;
  const smoothHintId = useId();
  // the editor's component by its place in the list, so a new name keeps it open
  const [openAt, setOpenAt] = useState<number | null>(null);
  // the Test component by its place in the list (the last one opened in the editor)
  const [testAt, setTestAt] = useState(0);
  const [status, setStatus] = useState('');
  const [tick, setTick] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  useEffect(() => {
    if (useComponentsView.getState().owner === owner) return;
    useComponentsView.setState({ owner, test: {} });
    setOpenAt(null);
  }, [owner]);

  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), READ_MS);
    return () => window.clearInterval(t);
  }, []);
  // leaving the page drops the demo robot's changes and every test value
  useEffect(() => () => useComponentsView.setState({ owner: 'box', demo: DEMO_COMPONENTS, test: {} }), []);
  useEffect(() => {
    const close = () => setOpenAt(null);
    closeEditor = close;
    return () => {
      if (closeEditor === close) closeEditor = null;
    };
  }, []);
  useEffect(() => {
    if (openAt !== null) setTestAt(openAt);
  }, [openAt]);

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addComponentsAuditStates({
      showDemo: () => showDemoRobot(() => ctxRef.current.robot),
      open: (name) => setOpenAt(name === null ? null : activeComponents().findIndex((c) => c.name === name)),
      scrollTo: () => rootRef.current?.scrollIntoView({ block: 'nearest' }),
    });
  }, [started]);

  const list = view.owner === 'model' ? sidecar?.components ?? NONE : activeComponents(view);
  const values = useMemo(() => {
    void tick;
    return useRobot.getState().values as Record<string, unknown>;
  }, [tick]);
  const open = openAt === null ? null : list[openAt] ?? null;

  return (
    <div className="cmp" ref={rootRef} data-cmp-panel>
      <p className="hint cmp-wrap">{COMPONENTS_TEXT.intro}</p>
      {loading ? (
        <p className="cmp-line" role="status">
          <Icon name="refresh" size={15} />
          <span>{COMPONENTS_TEXT.loading}</span>
        </p>
      ) : owner === 'box' ? (
        <p className="cmp-line" data-cmp-state={kind === 'model' ? 'unsaved' : 'box'}>
          <Icon name="info" size={15} />
          <span>{kind === 'model' ? COMPONENTS_TEXT.notSaved : COMPONENTS_TEXT.noModel}</span>
        </p>
      ) : (
        <>
          {list.length === 0 ? (
            <p className="cmp-line" data-cmp-state="empty">
              <Icon name="info" size={15} />
              <span>{COMPONENTS_TEXT.empty}</span>
            </p>
          ) : (
            <ul className="cmp-list" aria-label="Components" data-cmp-list>
              {list.map((c) => (
                <Row key={c.name} c={c} now={valueNow(c, values, view.test)} testing={view.test[c.name] !== undefined} onOpen={() => setOpenAt(list.indexOf(c))} />
              ))}
            </ul>
          )}
          <div className="cmp-actions">
            <button
              type="button"
              className="btn small"
              onClick={() => {
                const c = addComponent();
                setStatus(COMPONENTS_TEXT.added(c.name));
                setOpenAt(activeComponents().length - 1);
              }}
              data-cmp-add
            >
              <Icon name="plus" size={14} />
              {COMPONENTS_TEXT.add}
            </button>
          </div>
          <p className="hint cmp-wrap">{owner === 'demo' ? COMPONENTS_TEXT.demoNote : COMPONENTS_TEXT.modelNote}</p>
          {list.length > 0 && <TestTool list={list} c={list[testAt] ?? list[0]} values={values} test={view.test} onPick={setTestAt} />}
        </>
      )}
      <div className="cmp-setting">
        <label className="checkbox cmp-smooth">
          <input
            type="checkbox"
            checked={view.smooth}
            aria-describedby={smoothHintId}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              useComponentsView.setState({ smooth: on });
              writeJSON(SMOOTH_KEY, on);
            }}
            data-cmp-smooth
          />
          <span>{COMPONENTS_TEXT.smooth}</span>
        </label>
        <p id={smoothHintId} className="hint cmp-wrap">
          {COMPONENTS_TEXT.smoothHint}
        </p>
      </div>
      <div className="cmp-status" role="status" aria-live="polite">
        {status && (
          <p className="cmp-line">
            <Icon name="info" size={15} />
            <span>{status}</span>
          </p>
        )}
      </div>
      {open && (
        <ComponentEditor
          c={open}
          list={list}
          onClose={() => setOpenAt(null)}
          onDeleted={(name) => {
            setOpenAt(null);
            setStatus(COMPONENTS_TEXT.deleted(name));
          }}
        />
      )}
    </div>
  );
}

function rowDetail(c: Component): string {
  const what = c.topic ? (c.kind === 'rotate' ? COMPONENTS_TEXT.turns(c.topic) : COMPONENTS_TEXT.slides(c.topic)) : COMPONENTS_TEXT.notBound;
  return c.parent ? `${what}, ${COMPONENTS_TEXT.ridesOn(c.parent)}` : what;
}

function Row({ c, now, testing, onOpen }: { c: Component; now: ComponentValue; testing: boolean; onOpen: () => void }) {
  const value = now.value === null ? COMPONENTS_TEXT.noValue : fmt(now.value, c.units);
  return (
    <li className="cmp-row">
      <button type="button" className="cmp-pick" aria-haspopup="dialog" onClick={onOpen} data-cmp-row={c.name}>
        <Icon name={c.kind === 'rotate' ? 'refresh' : 'arrowRight'} size={15} />
        <span className="cmp-row-text">
          <span className="cmp-row-name">{c.name}</span>
          <span className="cmp-row-detail">{rowDetail(c)}</span>
          {now.atLimit && (
            <span className="cmp-row-detail" data-cmp-limit={now.atLimit}>
              {now.atLimit === 'min' ? COMPONENTS_TEXT.atMin : COMPONENTS_TEXT.atMax}
            </span>
          )}
        </span>
        <span className="cmp-row-value" data-cmp-value={c.name}>
          {testing && <span className="cmp-row-test">{COMPONENTS_TEXT.test} </span>}
          {value}
        </span>
      </button>
    </li>
  );
}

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

/** The Test slider's range and step: the limits when set, else a turn either way or 24 in of travel. */
function testRange(c: Component): { min: number; max: number; step: number } {
  const unitsPer: Record<ComponentUnits, number> = { deg: 1, rad: Math.PI / 180, in: 1, mm: 25.4, m: 0.0254 };
  const k = unitsPer[c.units];
  const min = c.min ?? (c.kind === 'rotate' ? -180 * k : 0);
  const max = c.max ?? (c.kind === 'rotate' ? 180 * k : 24 * k);
  const step = c.units === 'rad' ? 0.01 : c.units === 'm' ? 0.001 : c.units === 'deg' || c.units === 'mm' ? 1 : 0.1;
  return { min, max: Math.max(max, min), step };
}

function ComponentEditor(p: {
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
                    {UNIT_LABEL[u]}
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
          <p className="hint cmp-wrap">{COMPONENTS_TEXT.topicHint}</p>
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

/** Test: shows a value of one component in the 3D view without the robot (never saved). */
function TestTool(p: { list: Component[]; c: Component; values: Record<string, unknown>; test: Record<string, number>; onPick: (at: number) => void }) {
  const { c } = p;
  const id = useId();
  const now = valueNow(c, p.values, p.test);
  const testing = p.test[c.name] !== undefined;
  const range = testRange(c);
  const shown = now.value === null ? COMPONENTS_TEXT.noValue : fmt(now.value, c.units);
  return (
    <div className="cmp-setting">
      <fieldset className="cmp-group" data-cmp-test>
        <legend>{COMPONENTS_TEXT.test}</legend>
        <div className="cmp-field">
          <label htmlFor={`${id}-pick`}>{COMPONENTS_TEXT.testPick}</label>
          <select id={`${id}-pick`} className="select small" value={c.name} onChange={(e) => p.onPick(Math.max(0, p.list.findIndex((o) => o.name === e.currentTarget.value)))} data-cmp-test-pick>
            {p.list.map((o) => (
              <option key={o.name} value={o.name}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div className="cmp-test">
          <input
            id={`${id}-test`}
            type="range"
            className="cmp-range"
            min={range.min}
            max={range.max}
            step={range.step}
            value={now.value ?? 0}
            aria-label={`Test value of ${c.name}`}
            aria-valuetext={shown}
            aria-describedby={`${id}-test-hint`}
            onChange={(e) => setTest(c.name, Number(e.currentTarget.value))}
            data-cmp-test-range
          />
          <output htmlFor={`${id}-test`} className="cmp-test-value">
            {shown}
          </output>
        </div>
        <p id={`${id}-test-hint`} className="hint cmp-wrap">
          {COMPONENTS_TEXT.testHint}
        </p>
        <div className="cmp-actions">
          <button type="button" className="btn small ghost" disabled={!testing} onClick={() => setTest(c.name, null)} data-cmp-test-off>
            {COMPONENTS_TEXT.useRobot}
          </button>
        </div>
      </fieldset>
    </div>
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

// ------------------------------------------------------------------------------------------------ the 3D view

/**
 * Moves the model's parts in one 3D view (see the file comment): on each frame, when the robot values, the components,
 * a test value, or the smoothing changed, it poses every component and writes the nodes' matrices. With smoothing still
 * on its way, it asks for another frame.
 */
class ComponentSceneBinding {
  private readonly scene: Field3dScene;
  private readonly offFrame: () => void;
  private readonly offStores: (() => void)[] = [];
  private readonly smoother = new ComponentSmoother();
  private robotGroup: Object3D | null = null;
  private modelFrame: Object3D | null = null;
  private list: Component[] | null = null;
  private plan: ComponentPlan<Component> | null = null;
  private rig: ComponentRig | null = null;
  private last: { values: unknown; test: unknown; smooth: boolean; source: string } | null = null;
  private disposed = false;

  constructor(scene: Field3dScene) {
    this.scene = scene;
    const poke = () => scene.invalidate();
    this.offStores.push(useComponentsView.subscribe(poke), useModelStore.subscribe((s, p) => s.sidecar !== p.sidecar && poke()));
    this.offFrame = scene.renderer.onFrame((_dt, now) => this.frame(now));
    poke();
  }

  private frame(now: number) {
    if (this.disposed) return;
    this.robotGroup ??= this.scene.renderer.scene.getObjectByName('robot3d.robot') ?? null;
    const modelFrame = this.robotGroup?.children[0]?.getObjectByName('robot3d.modelFrame') ?? null;
    const view = useComponentsView.getState();
    const list = activeComponents(view);
    if (modelFrame !== this.modelFrame || list !== this.list) {
      if (modelFrame === this.modelFrame) this.rig?.reset();
      this.modelFrame = modelFrame;
      this.list = list;
      this.plan = componentPlan(list);
      this.rig = modelFrame && list.length ? new ComponentRig(modelFrame as unknown as RigNode, list) : null;
      this.smoother.reset();
      this.last = null;
    }
    const rig = this.rig;
    const plan = this.plan;
    if (!rig || !plan) return;
    const st = useRobot.getState();
    const l = this.last;
    if (l && l.values === st.values && l.test === view.test && l.smooth === view.smooth && l.source === st.source && !this.smoother.moving) return;
    this.last = { values: st.values, test: view.test, smooth: view.smooth, source: st.source };
    const values = st.values as Record<string, unknown>;
    const now0 = new Map<string, ComponentValue>();
    const targets = new Map<string, number | null>();
    for (const c of list) {
      const v = valueNow(c, values, view.test);
      now0.set(c.name, v);
      // a test value shows at once; smoothing is for live robot values only, never a replay
      targets.set(c.name, v.value);
    }
    const anyTest = Object.keys(view.test).length > 0;
    const shown = this.smoother.step(targets, now, view.smooth && st.source === 'live' && !anyTest);
    rig.apply(poseComponents(list, (c) => ({ value: shown.get(c.name) ?? null, atLimit: now0.get(c.name)?.atLimit ?? null }), plan));
    this.scene.invalidate();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFrame();
    for (const off of this.offStores) off();
    this.rig?.reset();
    this.scene.invalidate();
  }
}

/** Moves the components of the robot model in the page's 3D view (one call in Field3dView.tsx, like useObjectsInScene). */
export function useComponentsInScene(scene: Field3dScene | null): void {
  useEffect(() => {
    if (!scene) return;
    const b = new ComponentSceneBinding(scene);
    return () => b.dispose();
  }, [scene]);
}

// ------------------------------------------------------------------------------------------------ UI audit states

/** The audit state names, in order. */
export const COMPONENTS_AUDIT_STATES = ['Components: list', 'Components: editor'] as const;

interface ComponentsAuditHooks {
  showDemo(): Promise<void>;
  open(name: string | null): void;
  scrollTo(): void;
}

/**
 * Registers the Components states (a no-op outside the audit), after the view's and the other panels'. They use the
 * demo robot's own components with a test value, so nothing is saved. Returns the unregister.
 */
function addComponentsAuditStates(h: ComponentsAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (editor: boolean) => {
    // a confirmation an earlier state left open is cancelled first; this panel's editor closes by its own state
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click();
    }
    h.open(null);
    await h.showDemo();
    await frames();
    const first = DEMO_COMPONENTS[0]?.name;
    useComponentsView.setState({ demo: DEMO_COMPONENTS, test: first ? { [first]: 35 } : {} });
    h.scrollTo();
    await frames();
    if (editor && first) {
      h.open(first);
      await frames();
    }
  };
  const states: Field3dAuditState[] = [
    { name: COMPONENTS_AUDIT_STATES[0], enter: () => prepare(false) },
    { name: COMPONENTS_AUDIT_STATES[1], enter: () => prepare(true) },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s24-components', states);
  });
  return () => {
    gone = true;
    off?.();
    h.open(null);
    useComponentsView.setState({ test: {} });
  };
}

// The 3D Field page's Components panel:
// the parts of the robot model that move with a robot value, like a turret, an arm, or a lift.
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
import { Icon } from '../../components/icons';
import type { Component, ComponentUnits } from '../../../shared/robot3d';
import { setRobotValuesReader, wrappedValue, type ComponentValue } from '../../field/3d/components';
import { useModelStore } from '../../field/3d/modelStore';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { writeJSON } from '../../lib/storage';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, showDemoRobot, type Field3dAuditState } from './auditStates';
import type { Field3dPanelContext } from './panels';
import {
  useComponentsView, type Owner, DEMO_COMPONENTS, activeComponents, NONE, valueNow, addComponent, SMOOTH_KEY, fmt,
  setTest,
} from './componentsView';
import { COMPONENTS_TEXT } from './componentsText';
import { ComponentEditor } from './ComponentEditor';
import './components.css';

/** How often the list reads the robot store (ms). */
const READ_MS = 250;

// the 3D view's target ghosts and the cameraPose role read the robot values (live or replayed) through this reader
setRobotValuesReader(() => useRobot.getState());

/** Closes the open editor of the panel on screen (set while the panel is mounted). */
let closeEditor: (() => void) | null = null;

/** Closes the Components editor if it is open, so a later UI audit group starts with no dialog up. */
export function closeComponentsEditor(): void {
  closeEditor?.();
}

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
  const turns = c.speed ? COMPONENTS_TEXT.turnsAtSpeed : COMPONENTS_TEXT.turns;
  const slides = c.speed ? COMPONENTS_TEXT.slidesAtSpeed : COMPONENTS_TEXT.slides;
  const what = c.topic ? (c.kind === 'rotate' ? turns(c.topic) : slides(c.topic)) : COMPONENTS_TEXT.notBound;
  return c.parent ? `${what}, ${COMPONENTS_TEXT.ridesOn(c.parent)}` : what;
}

function Row({ c, now, testing, onOpen }: { c: Component; now: ComponentValue; testing: boolean; onOpen: () => void }) {
  const value = now.value === null ? COMPONENTS_TEXT.noValue : fmt(wrappedValue(c, now.value), c.units);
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

/** The Test slider's range and step: the limits when set, else a turn either way or 24 in of travel. */
function testRange(c: Component): { min: number; max: number; step: number } {
  const unitsPer: Record<ComponentUnits, number> = { deg: 1, rad: Math.PI / 180, in: 1, mm: 25.4, m: 0.0254 };
  const k = unitsPer[c.units];
  const min = c.min ?? (c.kind === 'rotate' ? -180 * k : 0);
  const max = c.max ?? (c.kind === 'rotate' ? 180 * k : 24 * k);
  const step = c.units === 'rad' ? 0.01 : c.units === 'm' ? 0.001 : c.units === 'deg' || c.units === 'mm' ? 1 : 0.1;
  return { min, max: Math.max(max, min), step };
}

/** Test: shows a value of one component in the 3D view without the robot (never saved). */
function TestTool(p: { list: Component[]; c: Component; values: Record<string, unknown>; test: Record<string, number>; onPick: (at: number) => void }) {
  const { c } = p;
  const id = useId();
  const now = valueNow(c, p.values, p.test);
  const testing = p.test[c.name] !== undefined;
  const range = testRange(c);
  const value = now.value === null ? null : wrappedValue(c, now.value);
  const shown = value === null ? COMPONENTS_TEXT.noValue : fmt(value, c.units);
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
            value={value ?? 0}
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

// ------------------------------------------------------------------------------------------------ UI audit states

/** The audit state names, in order. */
export const COMPONENTS_AUDIT_STATES = ['Components: list', 'Components: editor', 'Components: speed topic'] as const;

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
  const prepare = async (editor: boolean, speed = false) => {
    // a confirmation an earlier state left open is cancelled first; this panel's editor closes by its own state
    for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')?.click();
    }
    h.open(null);
    await h.showDemo();
    await frames();
    const first = DEMO_COMPONENTS[0]?.name;
    const demo = speed ? DEMO_COMPONENTS.map((c, i) => (i ? c : { ...c, speed: true })) : DEMO_COMPONENTS;
    useComponentsView.setState({ demo, test: first ? { [first]: 35 } : {} });
    h.scrollTo();
    await frames();
    if (editor && first) {
      h.open(first);
      await frames();
      if (speed) document.querySelector<HTMLElement>('[data-cmp-speed]')?.scrollIntoView({ block: 'center' });
    }
  };
  const states: Field3dAuditState[] = [
    { name: COMPONENTS_AUDIT_STATES[0], enter: () => prepare(false) },
    { name: COMPONENTS_AUDIT_STATES[1], enter: () => prepare(true) },
    { name: COMPONENTS_AUDIT_STATES[2], enter: () => prepare(true, true) },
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

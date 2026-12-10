// The 3D Field page's Objects panel (ROBOT3D-SPEC §3b "Object list UX"; item 8 plan S26, amendment W18-e):
// AdvantageScope-style objects drawn from robot values on top of the built-in layers (field/3d/objectStore.ts,
// objectTypes.ts, objectObjects.ts).
//
// - The list: each row has its icon, name, type, and topic, a Show switch (the eye), Move up and Move down, Edit (name,
//   color from the palette or a custom #rrggbb with its label contrast in both themes, icon, and a component set's
//   robot), and Delete, each a native control named for keyboards and screen readers. Rows also reorder by dragging.
// - "Add object": choose a type, then a topic from the ones that fit (the keyboard path). A topic dragged from a topics
//   list (dashboard/dragState.ts) can be dropped on the panel too; it becomes the first type it fits. A topic that fits
//   no type is refused with the reason in words.
// - Clear all asks first (components/Modal askConfirm). The "?" button lists each type and the data it expects.
// - The 3D view: `useObjectsInScene` (called from Field3dView.tsx's one r3-objects block) adds the list's objects to the
//   page's scene only (the 3D Field card's scene has none), outside the layer registry (W18-e), updates them with the
//   live or replayed values, and frees them with the view. Their labels are DOM chips (C14) with the object's icon and
//   name, laid out like labels.ts's (objectObjects.ts layoutObjectLabels), with the fieldView.ts Placer (clear of the
//   view's own labels) and readableInk; the
//   Labels layer switch hides them too.
// - UI audit states (only while the audit runs): an empty list, a robot, a ghost, and a trajectory over the demo robot,
//   the help open, and Clear all's confirmation.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Object3D } from 'three';
import { create } from 'zustand';
import { Icon, type IconName } from '../../components/icons';
import { askConfirm } from '../../components/Modal';
import { TOPIC_MIME, getDragPayload, onDragPayloadChange } from '../../dashboard/dragState';
import { placedKey, viewProjection, type PlacedLabel } from '../../field/3d/labels';
import { DEFAULT_ROBOT_SHAPE, ObjectList, layoutObjectLabels, robotShapeOf, type ObjectSceneInput, type RobotShape } from '../../field/3d/objectObjects';
import {
  OBJECT_LABEL_THEMES, OBJECT_PALETTE, objectColorProblem, objectLabelInk, objectLabelInks, useObjectStore, type ObjectEntry, type ObjectTheme,
} from '../../field/3d/objectStore';
import { OBJECT_ICONS, OBJECT_ICON_LABEL, OBJECT_TYPE_LIST, fittingTopics, firstFittingType, objectType, type ObjectIconName } from '../../field/3d/objectTypes';
import { Placer, readableInk } from '../../field/fieldView';
import { palette, uiFont, useStyleVersion } from '../../lib/canvas';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { useRobot } from '../../robot/store';
import { addField3dAuditStates, type Field3dAuditState } from './auditStates';
import type { Field3dScene } from './Field3dView';
import type { Field3dPanelContext } from './panels';
import './objects.css';

// Every object icon is an icon of components/icons (a compile-time check).
const ICON_CHECK: readonly IconName[] = OBJECT_ICONS;
void ICON_CHECK;

export const OBJECTS_TEXT = {
  intro: 'Draw robots, ghosts, trajectories, and component sets from robot values, on top of the layers.',
  empty: 'No objects yet. Choose a type and a topic under Add object, or drop a topic here.',
  dropHere: 'Drop the topic here to add it.',
  helpName: 'Help: the kinds of objects and the data each one needs',
  helpIntro: 'Each object reads one robot topic, live or from a recording. Poses use the topic’s frame (Pedro or FTC), else the Field frame in Settings.',
  noFit: (type: string, expects: string) => `No topic fits a ${type.toLowerCase()} now. It needs: ${expects}`,
  added: (label: string) => `Added ${label}.`,
  deleted: (label: string) => `Deleted ${label}.`,
  cleared: 'Cleared the list.',
  moved: (label: string, place: number, of: number) => `Moved ${label} to place ${place} of ${of}.`,
  clearTitle: 'Clear all objects?',
  clearMessage: 'This takes every object off the list and out of the 3D view. Topics on the robot do not change.',
  colorHint: 'The label text is the color, darkened or lightened until it reads at 4.5:1 or better.',
  mainRobot: 'The main robot pose',
} as const;

const THEME_NAME: Record<ObjectTheme, string> = { light: 'Light theme', dark: 'Dark theme' };
const SEP = '\u0001';

const typeLabel = (id: string) => objectType(id)?.label ?? id;

/** The row's second line: the type, the topic, and "hidden" for a hidden object. */
function rowDetail(e: ObjectEntry): string {
  return `${typeLabel(e.type)}, ${e.topic}${e.visible ? '' : ', hidden'}`;
}

export default function ObjectsPanel({ ctx }: { ctx: Field3dPanelContext }) {
  const id = useId();
  const objects = useObjectStore((s) => s.objects);
  const [addType, setAddType] = useState<string>(OBJECT_TYPE_LIST[0]?.id ?? 'robot');
  const [addTopic, setAddTopic] = useState('');
  const [status, setStatus] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [topicDrag, setTopicDrag] = useState(false);
  const [rowDrag, setRowDrag] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // the topics that fit the chosen type (re-rendering only when that list changes)
  const fitsJoined = useRobot((s) => fittingTopics(addType, s.topics, s.values).join(SEP));
  const fits = useMemo(() => (fitsJoined ? fitsJoined.split(SEP) : []), [fitsJoined]);
  useEffect(() => {
    if (!fits.includes(addTopic)) setAddTopic(fits[0] ?? '');
  }, [fits, addTopic]);

  // a topic dragged from a topics list shows the drop hint
  useEffect(() => onDragPayloadChange((p) => setTopicDrag(p?.kind === 'topic')), []);

  // UI audit states (a no-op outside the audit), once the 3D view has started
  const started = ctx.layers.length > 0;
  useEffect(() => {
    if (!started || !canvasAuditOn()) return;
    return addObjectAuditStates({
      async showDemo() {
        const robot = () => ctxRef.current.robot;
        if (robot().kind !== 'demo') document.querySelector<HTMLButtonElement>('[data-f3-use-demo]')?.click();
        for (let i = 0; i < 200 && (robot().kind !== 'demo' || robot().loading); i++) await new Promise((r) => setTimeout(r, 40));
      },
      allLayers() {
        for (const r of ctxRef.current.layers) if (!r.on) ctxRef.current.setLayer(r.id, true);
      },
      setHelp: setHelpOpen,
      closeEditor: () => setEditing(null),
      scrollTo(part) {
        const el = part === 'help' ? rootRef.current?.querySelector('[data-obj-help]') : rootRef.current;
        el?.scrollIntoView({ block: 'nearest' });
      },
    });
  }, [started]);

  const say = (text: string) => setStatus(text);

  const add = (type: string, topic: string) => {
    const st = useRobot.getState();
    const r = useObjectStore.getState().add({ type, topic, info: st.topics[topic], value: st.values[topic] });
    say(r.ok ? OBJECTS_TEXT.added(r.entry.label) : r.reason);
  };

  const onDropTopic = (e: ReactDragEvent<HTMLDivElement>) => {
    const name = e.dataTransfer.getData(TOPIC_MIME) || (getDragPayload()?.kind === 'topic' ? (getDragPayload() as { name: string }).name : '');
    if (!name) return;
    e.preventDefault();
    setTopicDrag(false);
    const st = useRobot.getState();
    const pick = firstFittingType(name, st.topics[name], st.values[name], addType);
    if (pick.type === null) return say(pick.reason);
    add(pick.type, name);
  };

  const moveBy = (e: ObjectEntry, delta: -1 | 1) => {
    const list = useObjectStore.getState().objects;
    const from = list.findIndex((x) => x.id === e.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return;
    useObjectStore.getState().move(e.id, delta);
    say(OBJECTS_TEXT.moved(e.label, to + 1, list.length));
  };

  const clearAll = async () => {
    const ok = await askConfirm({ title: OBJECTS_TEXT.clearTitle, message: OBJECTS_TEXT.clearMessage, okLabel: 'Clear all', danger: true, focusCancel: true });
    if (!ok) return;
    useObjectStore.getState().clear();
    setEditing(null);
    say(OBJECTS_TEXT.cleared);
  };

  const def = objectType(addType);

  return (
    <div
      className={`obj${topicDrag ? ' obj-dropping' : ''}`}
      ref={rootRef}
      data-obj-panel
      onDragOver={(e) => {
        if (getDragPayload()?.kind === 'topic' || e.dataTransfer.types.includes(TOPIC_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={onDropTopic}
    >
      <div className="obj-intro">
        <p className="hint">{OBJECTS_TEXT.intro}</p>
        <button
          type="button"
          className={`btn small icon${helpOpen ? ' primary' : ''}`}
          aria-label={OBJECTS_TEXT.helpName}
          title={OBJECTS_TEXT.helpName}
          aria-expanded={helpOpen}
          aria-controls={`${id}-help`}
          onClick={() => setHelpOpen((v) => !v)}
          data-obj-help-toggle
        >
          ?
        </button>
      </div>
      {helpOpen && (
        <section id={`${id}-help`} className="obj-help" aria-label="Kinds of objects" data-obj-help>
          <p className="hint">{OBJECTS_TEXT.helpIntro}</p>
          <ul className="obj-help-list">
            {OBJECT_TYPE_LIST.map((t) => (
              <li key={t.id}>
                <p className="obj-help-name">
                  <Icon name={t.icon} size={15} />
                  <span>{t.label}</span>
                </p>
                <p className="obj-help-text">{t.expects}</p>
                <p className="obj-help-text">{t.looks}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {topicDrag && (
        <p className="obj-line obj-drop" data-obj-drop>
          <Icon name="plus" size={15} />
          <span>{OBJECTS_TEXT.dropHere}</span>
        </p>
      )}

      {objects.length === 0 ? (
        <p className="obj-line" data-obj-empty>
          <Icon name="info" size={15} />
          <span>{OBJECTS_TEXT.empty}</span>
        </p>
      ) : (
        <ol className="obj-list" aria-label="Objects" data-obj-list>
          {objects.map((e, i) => (
            <li
              key={e.id}
              className={`obj-row${rowDrag === e.id ? ' dragging' : ''}${editing === e.id ? ' editing' : ''}`}
              onDragOver={(ev) => {
                if (rowDrag && rowDrag !== e.id) {
                  ev.preventDefault();
                  ev.dataTransfer.dropEffect = 'move';
                }
              }}
              onDrop={(ev) => {
                if (!rowDrag) return;
                ev.preventDefault();
                ev.stopPropagation();
                const moving = objects.find((x) => x.id === rowDrag);
                useObjectStore.getState().moveTo(rowDrag, i);
                setRowDrag(null);
                if (moving) say(OBJECTS_TEXT.moved(moving.label, i + 1, objects.length));
              }}
              data-obj-row={e.id}
            >
              {/* the drag handle is the icon and name only, so the editor's text fields select text as usual */}
              <div
                className="obj-row-main"
                draggable
                onDragStart={(ev) => {
                  ev.dataTransfer.setData('application/x-kinetic-object', e.id);
                  ev.dataTransfer.effectAllowed = 'move';
                  setRowDrag(e.id);
                }}
                onDragEnd={() => setRowDrag(null)}
              >
                <span className="obj-swatch" style={{ background: e.color }} aria-hidden />
                <Icon name={e.icon} size={15} />
                <span className="obj-row-text">
                  <span className="obj-row-name">{e.label}</span>
                  <span className="obj-row-detail">{rowDetail(e)}</span>
                </span>
              </div>
              <div className="obj-row-actions" role="group" aria-label={`${e.label}: actions`}>
                <label className="obj-show" title={e.visible ? `Hide ${e.label} in the 3D view` : `Show ${e.label} in the 3D view`}>
                  <input type="checkbox" checked={e.visible} aria-label={`Show ${e.label}`} onChange={(ev) => useObjectStore.getState().setVisible(e.id, ev.currentTarget.checked)} data-obj-show />
                  <Icon name="eye" size={14} />
                  <span className="obj-show-state">{e.visible ? 'Shown' : 'Hidden'}</span>
                </label>
                <button type="button" className="btn small ghost icon obj-up" aria-label={`Move ${e.label} up`} title="Move up" disabled={i === 0} onClick={() => moveBy(e, -1)} data-obj-up>
                  <Icon name="arrowDown" size={14} />
                </button>
                <button type="button" className="btn small ghost icon" aria-label={`Move ${e.label} down`} title="Move down" disabled={i === objects.length - 1} onClick={() => moveBy(e, 1)} data-obj-down>
                  <Icon name="arrowDown" size={14} />
                </button>
                <button
                  type="button"
                  className="btn small ghost icon"
                  aria-label={`Edit ${e.label}`}
                  title="Edit the name, color, and icon"
                  aria-expanded={editing === e.id}
                  aria-controls={`${id}-edit-${e.id}`}
                  onClick={() => setEditing((v) => (v === e.id ? null : e.id))}
                  data-obj-edit
                >
                  <Icon name="pencil" size={14} />
                </button>
                <button
                  type="button"
                  className="btn small ghost icon"
                  aria-label={`Delete ${e.label}`}
                  title="Delete"
                  onClick={() => {
                    useObjectStore.getState().remove(e.id);
                    if (editing === e.id) setEditing(null);
                    say(OBJECTS_TEXT.deleted(e.label));
                  }}
                  data-obj-delete
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
              {editing === e.id && <ObjectEditor key={e.id} entry={e} others={objects} id={`${id}-edit-${e.id}`} />}
            </li>
          ))}
        </ol>
      )}

      <fieldset className="obj-group obj-add" data-obj-add>
        <legend>Add object</legend>
        <div className="obj-field">
          <label htmlFor={`${id}-type`}>Type</label>
          <select id={`${id}-type`} className="select small" value={addType} onChange={(e) => setAddType(e.currentTarget.value)} data-obj-add-type>
            {OBJECT_TYPE_LIST.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="obj-field">
          <label htmlFor={`${id}-topic`}>Topic</label>
          <select id={`${id}-topic`} className="select small" value={addTopic} disabled={fits.length === 0} onChange={(e) => setAddTopic(e.currentTarget.value)} aria-describedby={fits.length ? undefined : `${id}-nofit`} data-obj-add-topic>
            {fits.length === 0 && <option value="">No topic fits</option>}
            {fits.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        {fits.length === 0 && def && (
          <p id={`${id}-nofit`} className="obj-line">
            <Icon name="info" size={15} />
            <span>{OBJECTS_TEXT.noFit(def.label, def.expects)}</span>
          </p>
        )}
        <div className="obj-actions">
          <button type="button" className="btn small" disabled={!addTopic} onClick={() => add(addType, addTopic)} data-obj-add-button>
            <Icon name="plus" size={14} />
            Add object
          </button>
        </div>
      </fieldset>

      <div className="obj-actions obj-footer">
        <button type="button" className="btn small ghost" disabled={objects.length === 0} onClick={() => void clearAll()} data-obj-clear>
          <Icon name="trash" size={14} />
          Clear all
        </button>
      </div>

      <div className="obj-status" role="status" aria-live="polite">
        {status && (
          <p className="obj-line">
            <Icon name="info" size={15} />
            <span>{status}</span>
          </p>
        )}
      </div>
      <ObjectChips />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the editor

function ObjectEditor({ entry, others, id }: { entry: ObjectEntry; others: readonly ObjectEntry[]; id: string }) {
  const [label, setLabel] = useState(entry.label);
  const [hex, setHex] = useState(entry.color);
  const [problem, setProblem] = useState('');
  const styleVersion = useStyleVersion();
  const patch = useObjectStore.getState().patch;
  useEffect(() => setHex(entry.color), [entry.color]);
  const inks = useMemo(() => objectLabelInks(entry.color), [entry.color]);
  // the label as it reads in the theme in use now (custom theme colors too)
  const live = useMemo(() => {
    const P = palette();
    return { bg: P.panel, ...objectLabelInk(entry.color, P.panel, P.text) };
  }, [entry.color, styleVersion]);
  const robots = others.filter((o) => o.id !== entry.id && objectType(o.type)?.draw === 'robot');
  const def = objectType(entry.type);
  const custom = !OBJECT_PALETTE.some((c) => c.hex === entry.color);
  const defaultTheme = live.bg.toLowerCase() === OBJECT_LABEL_THEMES.light.bg || live.bg.toLowerCase() === OBJECT_LABEL_THEMES.dark.bg;
  return (
    <div id={id} className="obj-editor" data-obj-editor>
      <div className="obj-field">
        <label htmlFor={`${id}-label`}>Name</label>
        <input
          id={`${id}-label`}
          className="input small"
          type="text"
          value={label}
          onChange={(e) => setLabel(e.currentTarget.value)}
          onBlur={() => {
            if (label.trim()) patch(entry.id, { label });
            else setLabel(entry.label);
          }}
          data-obj-label
        />
      </div>
      <fieldset className="obj-group">
        <legend>Color</legend>
        <div className="obj-swatches" role="radiogroup" aria-label="Object color">
          {OBJECT_PALETTE.map((c) => (
            <label key={c.hex} className="obj-swatch-pick" title={c.name}>
              <input type="radio" name={`${id}-color`} checked={entry.color === c.hex} onChange={() => patch(entry.id, { color: c.hex })} aria-label={c.name} data-obj-color={c.hex} />
              <span className="obj-swatch-dot" style={{ background: c.hex }} aria-hidden />
            </label>
          ))}
        </div>
        <div className="obj-field">
          <label htmlFor={`${id}-hex`}>{custom ? 'Custom color (in use)' : 'Custom color'}</label>
          <input
            id={`${id}-hex`}
            className="input small mono"
            type="text"
            value={hex}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setHex(v);
              const m = objectColorProblem(v);
              setProblem(m);
              if (!m) patch(entry.id, { color: v });
            }}
            onBlur={() => {
              setHex(entry.color);
              setProblem('');
            }}
            data-obj-hex
          />
          {problem && (
            <p id={`${id}-problem`} className="obj-problem">
              <Icon name="alert" size={14} />
              <span>{problem}</span>
            </p>
          )}
        </div>
        <div className="obj-inks" role="group" aria-label="Label contrast">
          {(['light', 'dark'] as const).map((t) => (
            <div key={t} className="obj-ink">
              <span className="obj-chip" style={{ background: OBJECT_LABEL_THEMES[t].bg, color: inks[t].ink }}>
                {entry.label}
              </span>
              <span className="obj-ink-text">
                <Icon name={inks[t].ok ? 'check' : 'alert'} size={13} />
                {THEME_NAME[t]}: {inks[t].ratio.toFixed(1)}:1{inks[t].ok ? '' : ', hard to read'}
              </span>
            </div>
          ))}
          {!defaultTheme && (
            <div className="obj-ink">
              <span className="obj-chip" style={{ background: live.bg, color: live.ink }}>
                {entry.label}
              </span>
              <span className="obj-ink-text">
                <Icon name={live.ok ? 'check' : 'alert'} size={13} />
                Your theme: {live.ratio.toFixed(1)}:1{live.ok ? '' : ', hard to read'}
              </span>
            </div>
          )}
        </div>
        <p className="hint">{OBJECTS_TEXT.colorHint}</p>
      </fieldset>
      <div className="obj-field">
        <label htmlFor={`${id}-icon`}>Icon</label>
        <div className="obj-icon-pick">
          <Icon name={entry.icon} size={16} />
          <select id={`${id}-icon`} className="select small" value={entry.icon} onChange={(e) => patch(entry.id, { icon: e.currentTarget.value as ObjectIconName })} data-obj-icon>
            {OBJECT_ICONS.map((n) => (
              <option key={n} value={n}>
                {OBJECT_ICON_LABEL[n]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {def?.needsRobot && (
        <div className="obj-field">
          <label htmlFor={`${id}-robot`}>Moves with</label>
          <select id={`${id}-robot`} className="select small" value={entry.robotId ?? ''} onChange={(e) => patch(entry.id, { robotId: e.currentTarget.value || null })} data-obj-robot>
            <option value="">{OBJECTS_TEXT.mainRobot}</option>
            {robots.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the 3D view

/** The object labels laid out now, and the element they go in (the binding's), for the chips below. */
const useObjectChips = create<{ host: HTMLElement | null; placed: PlacedLabel[] }>(() => ({ host: null, placed: [] }));

/** The object labels as DOM chips over the 3D view: the object's icon and name (C14). */
function ObjectChips() {
  const host = useObjectChips((s) => s.host);
  const placed = useObjectChips((s) => s.placed);
  const objects = useObjectStore((s) => s.objects);
  if (!host) return null;
  return createPortal(
    placed.map((p) => {
      const e = objects.find((o) => `obj:${o.id}` === p.id);
      return (
        <span
          key={p.id}
          className="f3-label f3-obj-label"
          data-kind={p.kind}
          style={{ transform: `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`, width: p.w, height: p.h, color: p.ink, background: p.bg, borderColor: p.border }}
        >
          {e && <Icon name={e.icon} size={12} />}
          <span>{p.text}</span>
        </span>
      );
    }),
    host,
  );
}

/** Label text size (px) and chip padding, as the view's own labels; the icon and its gap. */
const LABEL_PX = 12;
const LABEL_PAD_X = 6;
const LABEL_PAD_Y = 3;
const LABEL_ICON_PX = 12 + 4;

/** Binds the Objects list to one page scene (see the file comment). */
class ObjectSceneBinding {
  private readonly list = new ObjectList();
  private readonly labelsEl: HTMLDivElement;
  private readonly placer = new Placer(1, 1);
  private readonly placed: PlacedLabel[] = [];
  private readonly vp: number[] = new Array<number>(16).fill(0);
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly sizeCache = new Map<string, { w: number; h: number }>();
  private readonly offFrame: () => void;
  private readonly offStore: () => void;
  private robotGroup: Object3D | null = null;
  private robotRoot: Object3D | null | undefined = undefined;
  private shape: RobotShape = DEFAULT_ROBOT_SHAPE;
  private dirty = true;
  private last: { values: unknown; topics: unknown; frame: unknown; S: number; entries: unknown; main: unknown } | null = null;
  private labelsKey = 'stale';
  private bg = '';
  private ink = '';
  private font = '';
  private disposed = false;

  private readonly scene: Field3dScene;
  private readonly host: HTMLElement;

  constructor(scene: Field3dScene, host: HTMLElement) {
    this.scene = scene;
    this.host = host;
    scene.renderer.scene.add(this.list.root);
    const el = document.createElement('div');
    el.className = 'f3-labels f3-obj-labels';
    el.setAttribute('aria-hidden', 'true');
    el.dataset.f3ObjectLabels = '';
    host.appendChild(el);
    this.labelsEl = el;
    this.measureCtx = document.createElement('canvas').getContext('2d');
    this.restyle();
    useObjectChips.setState({ host: el, placed: [] });
    this.offStore = useObjectStore.subscribe((s, p) => {
      if (s.objects !== p.objects) this.poke();
    });
    // after the view's own frame callback: the pose is fresh and the view's labels are written
    this.offFrame = scene.renderer.onFrame(() => this.frame());
    this.poke();
  }

  private poke() {
    this.dirty = true;
    this.scene.invalidate();
  }

  /** The theme changed: new label colors and font. */
  restyle() {
    const P = palette();
    this.bg = P.panel;
    this.ink = P.text;
    this.font = uiFont(LABEL_PX, 600);
    this.sizeCache.clear();
    this.labelsKey = 'stale';
    this.poke();
  }

  private frame() {
    if (this.disposed) return;
    const robotRoot = this.currentRobotRoot();
    if (robotRoot !== this.robotRoot) {
      this.robotRoot = robotRoot;
      this.shape = robotShapeOf(robotRoot) ?? DEFAULT_ROBOT_SHAPE;
      this.dirty = true;
    }
    const pose = this.scene.binding.ctx.pose;
    const main = this.scene.binding.mainPose();
    const entries = useObjectStore.getState().objects;
    const l = this.last;
    if (this.dirty || !l || l.values !== pose.values || l.topics !== pose.topics || l.frame !== pose.frame || l.S !== pose.S || l.entries !== entries || l.main !== main) {
      this.dirty = false;
      this.last = { values: pose.values, topics: pose.topics, frame: pose.frame, S: pose.S, entries, main };
      const input: ObjectSceneInput = { topics: pose.topics, values: pose.values, S: pose.S, frame: pose.frame ?? 'pedro', main };
      this.list.sync(entries, input, this.shape);
    }
    this.drawLabels();
  }

  /** The robot shown now (the box or a model): the root under the view's robot group, or null. */
  private currentRobotRoot(): Object3D | null {
    if (!this.robotGroup) this.robotGroup = this.scene.renderer.scene.getObjectByName('robot3d.robot') ?? null;
    return this.robotGroup?.children[0] ?? null;
  }

  private measure = (text: string): { w: number; h: number } => {
    const hit = this.sizeCache.get(text);
    if (hit) return hit;
    let tw = text.length * LABEL_PX * 0.6;
    const ctx = this.measureCtx;
    if (ctx) {
      ctx.font = this.font;
      tw = ctx.measureText(text).width;
    }
    // the border on each side, the icon and its gap, and a little slack (the DOM may lay text out a hair wider)
    const size = { w: Math.ceil(tw) + 2 * LABEL_PAD_X + LABEL_ICON_PX + 6, h: Math.round(LABEL_PX * 1.3) + 2 * LABEL_PAD_Y + 2 };
    if (this.sizeCache.size > 200) this.sizeCache.clear();
    this.sizeCache.set(text, size);
    return size;
  };

  private labelsOn(): boolean {
    return this.scene.layerRows().find((r) => r.id === 'labels')?.on !== false;
  }

  private drawLabels() {
    const w = this.labelsEl.clientWidth;
    const h = this.labelsEl.clientHeight;
    let placed: PlacedLabel[] = this.placed;
    if (!this.labelsOn() || !(w > 0) || !(h > 0)) placed.length = 0;
    else {
      const cam = this.scene.renderer.camera;
      cam.updateMatrixWorld();
      viewProjection(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements, this.vp);
      this.placer.reset(w, h);
      // the view's own labels are placed first: ours keep clear of them
      for (const el of this.host.querySelectorAll<HTMLElement>('.f3-labels:not([data-f3-object-labels]) > .f3-label')) {
        if (el.hidden) continue;
        const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
        const bw = parseFloat(el.style.width);
        const bh = parseFloat(el.style.height);
        if (m && bw > 0 && bh > 0) this.placer.box({ x: Number(m[1]), y: Number(m[2]), w: bw, h: bh });
      }
      placed = layoutObjectLabels(this.list.labels(), this.vp, w, h, { placer: this.placer, readableInk, measure: this.measure, bg: this.bg, ink: this.ink, em: LABEL_PX }, this.placed);
    }
    const key = placedKey(placed);
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    useObjectChips.setState({ placed: placed.map((p) => ({ ...p })) });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.offFrame();
    this.offStore();
    this.list.dispose();
    this.labelsEl.remove();
    if (useObjectChips.getState().host === this.labelsEl) useObjectChips.setState({ host: null, placed: [] });
    this.scene.invalidate();
  }
}

/**
 * Draws the Objects list in the page's 3D view (Field3dView.tsx's r3-objects block, amendment W18-e): made when the
 * page's scene starts, recolored on a theme change, and freed with the view.
 */
export function useObjectsInScene(scene: Field3dScene | null, viewRef: RefObject<HTMLDivElement | null>): void {
  const styleVersion = useStyleVersion();
  const bound = useRef<ObjectSceneBinding | null>(null);
  useEffect(() => {
    const host = viewRef.current;
    if (!scene || !host) return;
    const b = new ObjectSceneBinding(scene, host);
    bound.current = b;
    return () => {
      b.dispose();
      if (bound.current === b) bound.current = null;
    };
  }, [scene, viewRef]);
  const seen = useRef(styleVersion);
  useEffect(() => {
    if (seen.current === styleVersion) return;
    seen.current = styleVersion;
    bound.current?.restyle();
  }, [styleVersion]);
}

// ------------------------------------------------------------------------------------------------ UI audit states

/** The Objects state names, in order. */
export const OBJECT_AUDIT_STATES = ['Objects: empty list', 'Objects: robot, ghost, and trajectory', 'Objects: help open', 'Objects: Clear all confirmation'] as const;

interface ObjectAuditHooks {
  showDemo(): Promise<void>;
  allLayers(): void;
  setHelp(open: boolean): void;
  closeEditor(): void;
  scrollTo(part: 'panel' | 'help'): void;
}

/** A list over the demo robot from the topics the robot has now: a robot, a ghost, and a trajectory (made-up names when it has none). */
export function auditObjectList(topics: Parameters<typeof fittingTopics>[1], values: Parameters<typeof fittingTopics>[2]): ObjectEntry[] {
  const poses = fittingTopics('robot', topics, values);
  const paths = fittingTopics('trajectory', topics, values);
  const robot = poses[0] ?? 'Field/Robot';
  // the ghost on another pose where the robot has one (a pose that only repeats the main one would hide under it)
  const same = (t: string) => JSON.stringify(values[t]) === JSON.stringify(values[robot]);
  const ghost = poses.find((t) => t !== robot && !same(t)) ?? poses.find((t) => t !== robot) ?? robot;
  const path = paths[0] ?? 'Field/Auto';
  return [
    { id: 'obj-1', type: 'robot', topic: robot, label: 'Robot copy', color: OBJECT_PALETTE[0].hex, icon: 'robot', visible: true, robotId: null },
    { id: 'obj-2', type: 'ghost', topic: ghost, label: 'Ghost pose', color: OBJECT_PALETTE[1].hex, icon: 'box', visible: true, robotId: null },
    { id: 'obj-3', type: 'trajectory', topic: path, label: 'Planned path', color: OBJECT_PALETTE[2].hex, icon: 'route', visible: true, robotId: null },
  ];
}

/** Cancels Clear all's confirmation when it is open (a later state reads as before). */
function closeClearConfirm() {
  for (const d of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
    if (!d.textContent?.includes(OBJECTS_TEXT.clearTitle)) continue;
    const cancel = [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel');
    cancel?.click();
  }
}

/** Registers the Objects states (a no-op outside the audit), after the view's and the other panels'. Returns the unregister. */
function addObjectAuditStates(h: ObjectAuditHooks): () => void {
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (list: 'empty' | 'three', help: boolean) => {
    closeClearConfirm();
    await h.showDemo();
    h.allLayers();
    h.closeEditor();
    const st = useRobot.getState();
    useObjectStore.getState().replace(list === 'empty' ? [] : auditObjectList(st.topics, st.values));
    document.querySelector<HTMLButtonElement>('[data-f3-reset]')?.click();
    h.setHelp(help);
    await frames();
    h.scrollTo(help ? 'help' : 'panel');
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: OBJECT_AUDIT_STATES[0], enter: () => prepare('empty', false) },
    { name: OBJECT_AUDIT_STATES[1], enter: () => prepare('three', false) },
    { name: OBJECT_AUDIT_STATES[2], enter: () => prepare('three', true) },
    {
      name: OBJECT_AUDIT_STATES[3],
      enter: async () => {
        await prepare('three', false);
        document.querySelector<HTMLButtonElement>('[data-obj-clear]')?.click();
        await frames();
      },
    },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s26-objects', states);
  });
  return () => {
    gone = true;
    off?.();
    closeClearConfirm();
  };
}

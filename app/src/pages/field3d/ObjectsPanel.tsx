// The 3D Field page's Objects panel:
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
// - The 3D view: `useObjectsInScene` (called from Field3dView.tsx) adds the list's objects to the
//   page's scene only (the 3D Field card's scene has none), outside the layer registry, updates them with the
//   live or replayed values, and frees them with the view. Their labels are DOM chips with the object's icon and
//   name, laid out like labels.ts's (objectObjects.ts layoutObjectLabels), with the placer.ts Placer (clear of the
//   view's own labels) and readableInk; the
//   Labels layer switch hides them too.
// - UI audit states (only while the audit runs): an empty list, a robot, a ghost, and a trajectory over the demo robot,
//   the help open, and Clear all's confirmation.
// - More types (field/3d/extraObjects.ts, imported here so its drawers are registered): the binding passes the drawers'
//   context (the robot model's camera points, the field's tags, the season's elements, the piece settings, and the
//   pose history) as `input.extra`; a game-pieces object takes its element's color when added and has Game piece and
//   Diameter fields in its editor; two more audit states show those kinds and the piece editor.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { askConfirm } from '../../components/Modal';
import { TOPIC_MIME, getDragPayload, onDragPayloadChange } from '../../dashboard/dragState';
import { useObjectStore, type ObjectEntry } from '../../field/3d/objectStore';
import {
  OBJECT_ICONS, OBJECT_TYPE_LIST, fittingTopics, firstFittingType, objectType,
} from '../../field/3d/objectTypes';
import { usePieceSettings } from '../../field/3d/extraObjects';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { useRobot } from '../../robot/store';
import { showDemoRobot } from './auditStates';
import type { Field3dPanelContext } from './panels';
import { type ObjectAuditHooks, addObjectAuditStates, addExtraObjectAuditStates } from './objectsAudit';
import { defaultObjectColor, ObjectChips } from './objectsScene';
import { OBJECTS_TEXT } from './objectsText';
import { ObjectEditor } from './ObjectEditor';
import './objects.css';

// Every object icon is an icon of components/icons (a compile-time check).
const ICON_CHECK: readonly IconName[] = OBJECT_ICONS;
void ICON_CHECK;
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
    const hooks: ObjectAuditHooks = {
      showDemo: () => showDemoRobot(() => ctxRef.current.robot),
      allLayers() {
        for (const r of ctxRef.current.layers) if (!r.on) ctxRef.current.setLayer(r.id, true);
      },
      setHelp: setHelpOpen,
      closeEditor: () => setEditing(null),
      scrollTo(part) {
        const el = part === 'help' ? rootRef.current?.querySelector('[data-obj-help]') : rootRef.current;
        el?.scrollIntoView({ block: 'nearest' });
      },
    };
    const offObjects = addObjectAuditStates(hooks);
    const offExtra = addExtraObjectAuditStates({
      ...hooks,
      openEditor: (objectId) => setEditing(objectId),
      scrollToEditor: () => rootRef.current?.querySelector('[data-obj-editor]')?.scrollIntoView({ block: 'nearest' }),
    });
    return () => {
      offObjects();
      offExtra();
    };
  }, [started]);

  const say = (text: string) => setStatus(text);

  const add = (type: string, topic: string) => {
    const st = useRobot.getState();
    const r = useObjectStore.getState().add({ type, topic, info: st.topics[topic], value: st.values[topic], color: defaultObjectColor(type, topic) });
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
    for (const o of useObjectStore.getState().objects) usePieceSettings.getState().forget(o.id);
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
                    usePieceSettings.getState().forget(e.id);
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
